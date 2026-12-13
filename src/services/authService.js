// ============================================================
// services/authService.js - Unified authentication service
// ============================================================

const User = require('../models/User');
const Store = require('../models/Store');
const JWTService = require('../config/jwt');
const BaseService = require('./baseService');
const BusinessMembership = require('../models/BusinessMembership');
const { AppError } = require('../middleware/errorHandler');
const crypto = require('crypto');

class AuthService extends BaseService {
  /**
   * Login user - ENHANCED with store context
   */
  async login(email, password, ip, userAgent) {
    const user = await User.findOne({ email })
      .populate('storeId')
      .populate('currentStoreId')
      .select('+password +refreshToken');

    if (!user) {
      throw new AppError('Invalid credentials', 401);
    }

    const isValidPassword = await user.comparePassword(password);
    if (!isValidPassword) {
      throw new AppError('Invalid credentials', 401);
    }

    if (!user.isActive) {
      throw new AppError('Account is deactivated', 403);
    }

    // Set current store if not set
    if (!user.currentStoreId && user.storeId) {
      user.currentStoreId = user.storeId._id || user.storeId;
    } else if (!user.currentStoreId && user.assignedStores && user.assignedStores.length > 0) {
      user.currentStoreId = user.assignedStores[0];
    }

    const accessToken = JWTService.generateAccessToken(user._id);
    const refreshToken = JWTService.generateRefreshToken(user._id);
    
    user.refreshToken = refreshToken;
    user.lastLogin = new Date();
    await user.save();

    // Unified audit log
    await this.auditLog(
      user._id,
      user.role,
      'LOGIN',
      'User',
      user._id,
      user.currentStoreId || user.storeId,
      { metadata: { ipAddress: ip, userAgent } }
    );

    const userResponse = user.toObject();
    delete userResponse.password;
    delete userResponse.refreshToken;

    // ✅ Phase 3: attach the user's first active business context
    const membership = await BusinessMembership.findOne({
      userId: user._id,
      status: 'ACTIVE',
    })
      .sort({ role: 1, createdAt: 1 })
      .populate('businessId');

    return {
      user: userResponse,
      accessToken,
      refreshToken,
      activeBusiness: membership
        ? {
            _id: membership.businessId._id,
            name: membership.businessId.name,
            slug: membership.businessId.slug,
            role: membership.role,
          }
        : null,
    };
  }

  /**
   * Refresh access token
   */
  async refreshToken(refreshToken, ip, userAgent) {
    if (!refreshToken) {
      throw new AppError('Refresh token required', 401);
    }

    const decoded = JWTService.verifyRefreshToken(refreshToken);
    const user = await User.findById(decoded.userId)
      .populate('storeId')
      .populate('currentStoreId');

    if (!user || user.refreshToken !== refreshToken) {
      throw new AppError('Invalid refresh token', 401);
    }

    if (!user.isActive) {
      throw new AppError('Account is deactivated', 403);
    }

    const newAccessToken = JWTService.generateAccessToken(user._id);
    const newRefreshToken = JWTService.generateRefreshToken(user._id);

    user.refreshToken = newRefreshToken;
    await user.save();

    // ✅ Phase 3: re-resolve business context
    const membership = await BusinessMembership.findOne({
      userId: user._id,
      status: 'ACTIVE',
    })
      .sort({ role: 1, createdAt: 1 })
      .populate('businessId');

    return {
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
      activeBusiness: membership
        ? {
            _id: membership.businessId._id,
            name: membership.businessId.name,
            slug: membership.businessId.slug,
            role: membership.role,
          }
        : null,
    };
  }

  /**
   * Logout user
   */
  async logout(userId, refreshToken, ip, userAgent) {
    const user = await User.findById(userId);
    if (user && user.refreshToken === refreshToken) {
      user.refreshToken = null;
      await user.save();
    }

    await this.auditLog(
      userId,
      null,
      'LOGOUT',
      'User',
      userId,
      null,
      { metadata: { ipAddress: ip, userAgent } }
    );

    return true;
  }

  /**
   * Change user password
   */
  async changePassword(userId, currentPassword, newPassword, ip, userAgent) {
    const user = await User.findById(userId).select('+password');
    if (!user) {
      throw new AppError('User not found', 404);
    }

    const isValid = await user.comparePassword(currentPassword);
    if (!isValid) {
      throw new AppError('Current password is incorrect', 400);
    }

    user.password = newPassword;
    await user.save();

    await this.auditLog(
      userId,
      null,
      'UPDATE',
      'User',
      userId,
      user.storeId,
      {
        metadata: { ipAddress: ip, userAgent, action: 'Password changed' }
      }
    );

    return true;
  }

  /**
   * Request password reset (hashes token in DB and dispatches reset link via Resend)
   */
  async resetPassword(email, ip, userAgent) {
    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (!normalizedEmail) return {};
    const user = await User.findOne({ email: normalizedEmail });

    // Never reveal whether the email exists (anti-enumeration)
    if (user) {
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
      const resetExpiry = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

      user.resetPasswordToken = tokenHash;
      user.resetPasswordExpiry = resetExpiry;
      await user.save();

      await this.auditLog(
        user._id,
        null,
        'UPDATE',
        'User',
        user._id,
        user.storeId,
        { metadata: { ipAddress: ip, userAgent, action: 'Password reset requested' } }
      );

      // Dispatch password reset email via Resend (non-blocking)
      try {
        const publicBase = (process.env.APP_PUBLIC_URL || 'https://storler.com').replace(/\/$/, '');
        const resetLink = `${publicBase}/reset-password?token=${rawToken}`;
        const ResendEmailAdapter = require('./resendEmailAdapter');
        if (ResendEmailAdapter && typeof ResendEmailAdapter.sendEmail === 'function') {
          await ResendEmailAdapter.sendEmail({
            to: user.email,
            subject: 'Reset your Storler password',
            html: `<p>Hi ${user.firstName || 'there'},</p><p>We received a request to reset your Storler password. Click the link below within 1 hour to set a new password:</p><p><a href="${resetLink}">${resetLink}</a></p><p>If you did not request this, you can safely ignore this email.</p>`,
            text: `Reset your Storler password within 1 hour: ${resetLink}`,
          }).catch(() => {});
        }
      } catch (_) {}

      if (process.env.NODE_ENV !== 'production') {
        console.log(`[AuthService.resetPassword] Dev token for ${normalizedEmail}: ${rawToken}`);
      }
    }

    return {};
  }

  /**
   * Confirm password reset using single-use token
   */
  async confirmResetPassword(token, newPassword, ip, userAgent) {
    const rawToken = String(token || '').trim();
    if (!rawToken || !newPassword || String(newPassword).length < 8) {
      throw new AppError('Valid reset token and a new password (min 8 characters) are required.', 400);
    }

    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const user = await User.findOne({
      resetPasswordToken: tokenHash,
      resetPasswordExpiry: { $gt: new Date() },
    }).select('+resetPasswordToken +resetPasswordExpiry');

    if (!user) {
      throw new AppError('Invalid or expired password reset token.', 400);
    }

    user.password = newPassword;
    user.resetPasswordToken = undefined;
    user.resetPasswordExpiry = undefined;
    user.refreshToken = null; // Invalidate active sessions
    await user.save();

    await this.auditLog(
      user._id,
      null,
      'UPDATE',
      'User',
      user._id,
      user.storeId,
      { metadata: { ipAddress: ip, userAgent, action: 'Password reset completed' } }
    );

    return { success: true };
  }
}

module.exports = new AuthService();