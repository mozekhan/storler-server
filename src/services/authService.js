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
   * Request password reset
   */
    async resetPassword(email, ip, userAgent) {
    const user = await User.findOne({ email });

    // ✅ Round 5 #5 / 8 #11: do NOT return the reset token to the caller
    // and do NOT reveal whether the email exists (account enumeration).
    // Always resolve the same way. Email delivery is deferred to Phase 3
    // (mail provider integration); the token is logged to the audit trail
    // only when NODE_ENV !== 'production', for local testing.
    if (user) {
      const resetToken = crypto.randomBytes(32).toString('hex');
      const resetExpiry = new Date(Date.now() + 3600000);

      // These fields don't exist on the current User schema — guarded
      // so the write is a no-op until Phase 2 adds them.
      if (User.schema.path('resetPasswordToken')) {
        user.resetPasswordToken = resetToken;
        user.resetPasswordExpiry = resetExpiry;
        await user.save();
      }

      await this.auditLog(
        user._id,
        null,
        'UPDATE',
        'User',
        user._id,
        user.storeId,
        { metadata: { ipAddress: ip, userAgent, action: 'Password reset requested' } }
      );

      if (process.env.NODE_ENV !== 'production') {
        // Dev-only: log so you can test the reset flow locally.
        console.log(`[AuthService.resetPassword] Dev token for ${email}: ${resetToken}`);
      }
    }

    return {};
  }
}

module.exports = new AuthService();