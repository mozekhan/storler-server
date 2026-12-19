// ============================================================
// controllers/authController.js - Authentication controller
// ============================================================
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const JWTService = require('../config/jwt');
const User = require('../models/User');
const AuthService = require('../services/authService');
const { AppError } = require('../middleware/errorHandler');
const { validators } = require('../utils/validators');
const AuditLog = require('../models/AuditLog');

/**
 * POST /api/auth/register
 * Public — no auth required.
 * Body: { firstName, lastName, email, password, phone? }
 * Returns: { user, accessToken, refreshToken, activeBusiness: null }
 *
 * Note: the user has NO business after registration. The client must
 * call POST /businesses (mobile onboarding or web signup) to create one.
 */
exports.register = async (req, res) => {
  try {
    const { firstName, lastName, email, password, phone, acceptedTerms, acceptedPrivacy } = req.body;

    // Validate Terms of Service & Privacy Policy acceptance
    if (acceptedTerms === false || acceptedPrivacy === false) {
      return res.status(400).json({
        success: false,
        code: 'TERMS_NOT_ACCEPTED',
        message: 'You must accept the Terms of Service and Privacy Policy to create an account.',
      });
    }

    // Validate required fields
    if (!firstName?.trim() || !lastName?.trim() || !email?.trim() || !password) {
      return res.status(400).json({
        success: false,
        message: 'firstName, lastName, email, and password are required',
      });
    }

    // Email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid email format',
      });
    }

    // Password strength — match the security.js rules
    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 8 characters',
      });
    }
    if (!/[A-Z]/.test(password)) {
      return res.status(400).json({
        success: false,
        message: 'Password must contain an uppercase letter',
      });
    }
    if (!/[a-z]/.test(password)) {
      return res.status(400).json({
        success: false,
        message: 'Password must contain a lowercase letter',
      });
    }
    if (!/\d/.test(password)) {
      return res.status(400).json({
        success: false,
        message: 'Password must contain a number',
      });
    }

    // Check duplicate
    const existing = await User.findOne({ email: email.toLowerCase().trim() });
    if (existing) {
      return res.status(409).json({
        success: false,
        message: 'An account with this email already exists',
        error: 'EMAIL_EXISTS',
      });
    }

    const acceptedAt = acceptedTerms === true || acceptedPrivacy === true ? new Date() : null;

    // Create user — no storeId, no membership, no subscription yet.
    // The user is inactive-in-workspace until they create a business.
    const user = await User.create({
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      email: email.toLowerCase().trim(),
      password,
      phone: phone?.trim() || '',
      role: 'BUSINESS_OWNER',
      // ✅ Round 24: no store yet — will be assigned during onboarding
      storeId: undefined,
      currentStoreId: undefined,
      assignedStores: [],
      isActive: true,
      onboardingStep: 'registered',
      termsAcceptedAt: acceptedAt,
      privacyAcceptedAt: acceptedAt,
      legalVersion: acceptedAt ? '2026-01' : null,
    });

    // Generate tokens
    const accessToken = JWTService.generateAccessToken(user._id);
    const refreshToken = JWTService.generateRefreshToken(user._id);

    user.refreshToken = refreshToken;
    user.lastLogin = new Date();
    await user.save();

    // Audit log
    await AuditLog.create({
      businessId: user.businessId || user.currentBusinessId,
      actorId: user._id,
      actorRole: user.role,
      action: 'CREATE',
      resourceType: 'User',
      resourceId: user._id,
      details: {
        after: { email: user.email, firstName: user.firstName },
        metadata: {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
          source: 'registration',
        },
      },
    }).catch(() => {});

    // Set cookies (for web clients)
    res.cookie('accessToken', accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      maxAge: 15 * 60 * 1000,
      path: '/',
    });
    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000,
      path: '/',
    });

    // Response
    const userResponse = user.toObject();
    delete userResponse.password;
    delete userResponse.refreshToken;

    // Non-blocking welcome email via Resend
    const emailService = require('../services/emailService');
    emailService
      .sendWelcomeEmail({
        to: user.email,
        name: user.firstName || user.name || user.email,
      })
      .catch(() => {});

    res.status(201).json({
      success: true,
      data: {
        user: userResponse,
        accessToken,
        refreshToken,
        activeBusiness: null,   // client must create one
      },
      message: 'Account created. Please set up your business.',
    });
  } catch (error) {
    console.error('[register] error:', error);
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Auto-heal onboardingStep for users who already own/belong to a Business AND have >= 1 Store
 * (fixes accounts created via public website before complete-onboarding was unified).
 */
async function reconcileOnboardingState(userDoc) {
  if (!userDoc) return userDoc;
  try {
    const Business = require('../models/Business');
    const BusinessMembership = require('../models/BusinessMembership');
    const Store = require('../models/Store');

    let bizId = userDoc.currentBusinessId || null;
    if (!bizId) {
      const membership = await BusinessMembership.findOne({
        userId: userDoc._id,
        status: 'ACTIVE',
      }).lean();
      if (membership?.businessId) {
        bizId = membership.businessId;
      } else {
        const ownedBiz = await Business.findOne({ ownerId: userDoc._id }).select('_id').lean();
        if (ownedBiz?._id) bizId = ownedBiz._id;
      }
    }

    if (!bizId) return userDoc;

    const firstStore = await Store.findOne({ businessId: bizId, isActive: { $ne: false } })
      .select('_id')
      .lean();

    let dirty = false;
    if (!userDoc.currentBusinessId) {
      userDoc.currentBusinessId = bizId;
      dirty = true;
    }
    if (firstStore?._id) {
      if (!userDoc.storeId) {
        userDoc.storeId = firstStore._id;
        dirty = true;
      }
      if (!userDoc.currentStoreId) {
        userDoc.currentStoreId = firstStore._id;
        dirty = true;
      }
      if (userDoc.onboardingStep !== 'completed') {
        userDoc.onboardingStep = 'completed';
        dirty = true;
      }
      await Business.updateOne(
        { _id: bizId, onboardingStep: { $ne: 'completed' } },
        { $set: { onboardingStep: 'completed' } },
      );
    } else if (userDoc.onboardingStep === 'registered') {
      userDoc.onboardingStep = 'business_created';
      dirty = true;
    }

    if (dirty) await userDoc.save();
  } catch (err) {
    console.warn('[reconcileOnboardingState] warning:', err.message);
  }
  return userDoc;
}

/**
 * Login user - ENHANCED with store context
 */
exports.login = async (req, res) => {
  try {
    const { email, password } = req.body;
    const result = await AuthService.login(
      email,
      password,
      req.ip,
      req.headers['user-agent']
    );

    // Set currentStoreId & reconcile onboarding state if user already has business + store
    const user = await User.findById(result.user._id);
    if (user && !user.currentStoreId && user.storeId) {
      user.currentStoreId = user.storeId;
      await user.save();
    } else if (user && !user.currentStoreId && user.assignedStores && user.assignedStores.length > 0) {
      user.currentStoreId = user.assignedStores[0];
      await user.save();
    }
    await reconcileOnboardingState(user);

    // Populate store info in response
    const populatedUser = await User.findById(result.user._id)
      .populate('currentStoreId', 'name code')
      .populate('storeId', 'name code')
      .select('-password -refreshToken');

    // res.cookie('accessToken', result.accessToken, {
    //   httpOnly: true,
    //   secure: process.env.NODE_ENV === 'production',
    //   sameSite: 'strict',
    //   maxAge: 15 * 60 * 1000
    // });

    // res.cookie('refreshToken', result.refreshToken, {
    //   httpOnly: true,
    //   secure: process.env.NODE_ENV === 'production',
    //   sameSite: 'strict',
    //   maxAge: 7 * 24 * 60 * 60 * 1000
    // });

    // res.json({
    //   success: true,
    //   data: {
    //     user: populatedUser,
    //     accessToken: result.accessToken,
    //     activeBusiness: result.activeBusiness || null,   // ✅ Phase 3
    //   },
    // });

    // ✅ Phase 5: also set cookies so the web dashboard can use
    // httpOnly cookie auth (safer than localStorage).
    res.cookie('accessToken', result.accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      maxAge: 15 * 60 * 1000,
      path: '/',
    });
    res.cookie('refreshToken', result.refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000,
      path: '/',
    });

    // Resolve subscription summary for web/mobile portal routing
    let subscriptionSummary = null;
    if (result.activeBusiness?._id) {
      try {
        const SubscriptionService = require('../services/subscriptionService');
        const ent = await SubscriptionService.resolveBusinessEntitlements(result.activeBusiness._id);
        subscriptionSummary = {
          planCode: ent.planCode || 'FREE',
          planName: ent.planName || ent.planCode || 'Free',
          status: ent.status || (ent.isActive ? 'ACTIVE' : 'EXPIRED'),
          isActive: Boolean(ent.isActive),
          hasEnterpriseDashboard: Boolean(ent.isActive && ent.hasFeature('enterpriseDashboard')),
        };
      } catch (_) {
        subscriptionSummary = null;
      }
    }

    // Non-blocking security sign-in alert email via Resend
    const emailService = require('../services/emailService');
    if (populatedUser?.email) {
      emailService
        .sendLoginAlertEmail({
          to: populatedUser.email,
          name: populatedUser.firstName || populatedUser.name || populatedUser.email,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        })
        .catch(() => {});
    }

    res.json({
      success: true,
      data: {
        user: populatedUser,
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
        activeBusiness: result.activeBusiness || null,
        subscription: subscriptionSummary,
      },
    });
    
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Refresh access token
 */
exports.refreshToken = async (req, res) => {
  try {
    const refreshToken = req.cookies.refreshToken || req.body.refreshToken;
    const result = await AuthService.refreshToken(
      refreshToken,
      req.ip,
      req.headers['user-agent']
    );

    res.cookie('accessToken', result.accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 15 * 60 * 1000
    });

    res.cookie('refreshToken', result.refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 7 * 24 * 60 * 60 * 1000
    });

    res.json({
      success: true,
      data: {
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
      }
    });
  } catch (error) {
    res.status(error.statusCode || 401).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Logout user
 */
exports.logout = async (req, res) => {
  try {
    const refreshToken = req.cookies.refreshToken || req.body?.refreshToken;
    await AuthService.logout(
      req.user._id,
      refreshToken,
      req.ip,
      req.headers['user-agent']
    );

    res.clearCookie('accessToken');
    res.clearCookie('refreshToken');

    res.json({
      success: true,
      message: 'Logged out successfully'
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Get current user
 */
exports.getCurrentUser = async (req, res) => {
  try {
    if (req.user && req.user.onboardingStep !== 'completed') {
      const freshUser = await User.findById(req.user._id);
      if (freshUser) {
        await reconcileOnboardingState(freshUser);
        req.user.onboardingStep = freshUser.onboardingStep;
        req.user.currentBusinessId = freshUser.currentBusinessId;
        req.user.storeId = req.user.storeId || freshUser.storeId;
        req.user.currentStoreId = req.user.currentStoreId || freshUser.currentStoreId;
      }
    }

    const {
      _id, firstName, lastName, email, phone, role,
      storeId, currentStoreId, currentBusinessId, assignedStores,
      onboardingStep, permissions, activeStoreId, isActive, lastLogin, createdAt,
    } = req.user;

    res.json({
      success: true,
      data: {
        _id, firstName, lastName, email, phone, role,
        storeId, currentStoreId, currentBusinessId, assignedStores,
        onboardingStep, permissions, activeStoreId, isActive, lastLogin, createdAt,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Change password
 */
exports.changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    await AuthService.changePassword(
      req.user._id,
      currentPassword,
      newPassword,
      req.ip,
      req.headers['user-agent']
    );

    const emailService = require('../services/emailService');
    if (req.user?.email) {
      emailService
        .sendPasswordChangedEmail({
          to: req.user.email,
          name: req.user.firstName || req.user.name || req.user.email,
        })
        .catch(() => {});
    }

    res.json({
      success: true,
      message: 'Password changed successfully'
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Request password reset
 */
exports.resetPassword = async (req, res) => {
  try {
    const { email } = req.body;
    await AuthService.resetPassword(
      email,
      req.ip,
      req.headers['user-agent']
    );

    // ✅ Round 5 #5 / 8 #11: same message whether the email exists or not.
    res.json({
      success: true,
      message: 'If an account with that email exists, a password reset link has been sent.'
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Confirm password reset with token
 */
exports.confirmResetPassword = async (req, res) => {
  try {
    const { token, newPassword } = req.body || {};
    await AuthService.confirmResetPassword(
      token,
      newPassword,
      req.ip,
      req.headers['user-agent']
    );
    res.json({
      success: true,
      message: 'Password has been reset successfully. You can now sign in.',
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * DELETE / POST /api/auth/delete-account
 * Permanently deletes (deactivates + anonymizes) the authenticated user's account
 * after password confirmation. Required for Apple App Store & Google Play compliance.
 */
exports.deleteAccount = async (req, res, next) => {
  try {
    const { password, reason, backupConfirmed } = req.body || {};

    // Restrict self-service account deletion strictly to Business Owners / Super Admins
    const allowedOwnerRoles = ['SUPER_ADMIN', 'BUSINESS_OWNER'];
    if (!allowedOwnerRoles.includes(req.user?.role)) {
      return res.status(403).json({
        success: false,
        code: 'OWNER_ONLY_ACTION',
        category: 'AUTHORIZATION',
        message: 'Only business owners or super admins can delete an account. Please contact your business administrator.',
      });
    }

    if (backupConfirmed === false) {
      return res.status(400).json({
        success: false,
        code: 'BACKUP_CONFIRMATION_REQUIRED',
        message: 'Please back up your important business data and confirm before deleting your account.',
      });
    }

    if (!password || !String(password).trim()) {
      return res.status(400).json({
        success: false,
        code: 'PASSWORD_REQUIRED',
        message: 'Please enter your current password to confirm account deletion.',
      });
    }

    const user = await User.findById(req.user._id).select('+password');
    if (!user || !user.isActive) {
      return res.status(404).json({
        success: false,
        message: 'Account not found.',
      });
    }

    const valid = await user.comparePassword(String(password));
    if (!valid) {
      return res.status(401).json({
        success: false,
        code: 'INVALID_PASSWORD',
        message: 'The password you entered is incorrect.',
      });
    }

    const originalEmail = user.email;
    const timestamp = Date.now();

    // Soft-delete & anonymize personal identifiers so email can be re-registered later
    // while keeping financial/audit records referentially intact.
    user.isActive = false;
    user.deletedAt = new Date();
    user.deletionReason = reason ? String(reason).trim().slice(0, 500) : 'User requested account deletion';
    user.refreshToken = null;
    user.email = `deleted_${user._id}_${timestamp}@deleted.storler.local`;
    user.phone = '';
    user.twoFactorEnabled = false;
    user.twoFactorSecret = undefined;
    await user.save();

    // Deactivate business memberships & push tokens
    try {
      const BusinessMembership = require('../models/BusinessMembership');
      await BusinessMembership.updateMany(
        { userId: user._id },
        { $set: { status: 'INACTIVE' } },
      );
    } catch {}

    try {
      const PushToken = require('../models/PushToken');
      await PushToken.updateMany(
        { userId: user._id },
        { $set: { isActive: false } },
      );
    } catch {}

    await AuditLog.create({
      businessId: user.businessId || user.currentBusinessId || null,
      actorId: user._id,
      actorRole: user.role,
      action: 'DELETE',
      resourceType: 'User',
      resourceId: user._id,
      details: {
        before: { email: originalEmail, isActive: true },
        after: { isActive: false, deletedAt: user.deletedAt },
        metadata: {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
          reason: user.deletionReason,
          source: 'self_service_delete_account',
        },
      },
    }).catch(() => {});

    // Clear auth cookies if present
    res.clearCookie('accessToken');
    res.clearCookie('refreshToken');

    // Non-blocking account deletion confirmation email
    try {
      const ResendEmailAdapter = require('../services/resendEmailAdapter');
      if (originalEmail && typeof ResendEmailAdapter?.sendTrackedEmail === 'function') {
        ResendEmailAdapter.sendTrackedEmail({
          to: originalEmail,
          subject: 'Your Storler Account Has Been Deleted',
          templateKey: 'account_deleted',
          templateData: {
            firstName: user.firstName || 'there',
            deletedAt: user.deletedAt.toISOString(),
            note: 'Please retain any exported backups of your sales, inventory, and financial records for your own archives.',
          },
        }).catch(() => {});
      }
    } catch {}

    return res.json({
      success: true,
      message: 'Your account has been permanently deleted.',
    });
  } catch (error) {
    return next(error);
  }
};