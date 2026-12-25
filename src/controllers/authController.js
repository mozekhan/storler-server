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
const {
  setAuthCookies,
  clearAuthCookies,
  ensureDeviceIdCookie,
} = require('../utils/authCookies');
const LoginSecurityService = require('../services/loginSecurityService');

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
      emailVerified: false,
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

    // Set cookies (for web clients) using unified cookie helper
    setAuthCookies(res, accessToken, refreshToken);
    ensureDeviceIdCookie(req, res);

    // Response
    const userResponse = user.toObject();
    delete userResponse.password;
    delete userResponse.refreshToken;
    delete userResponse.refreshTokens;
    delete userResponse.emailVerificationTokenHash;

    // Non-blocking welcome + email verification via Resend
    const emailService = require('../services/emailService');
    emailService
      .sendWelcomeEmail({
        to: user.email,
        name: user.firstName || user.name || user.email,
      })
      .catch(() => {});

    const registerSource = sanitizeVerificationSource(req.body?.source || req.headers['x-client-source']);
    issueAndSendEmailVerification(user, null, registerSource).catch(() => {});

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
    const deviceId = ensureDeviceIdCookie(req, res);
    const result = await AuthService.login(
      email,
      password,
      req.ip,
      req.headers['user-agent'],
      deviceId
    );

    // Fetch once, reconcile only if incomplete, and populate in place (avoids 3 sequential User queries)
    const user = await User.findById(result.user._id).select('-password -refreshToken');
    if (user) {
      let dirty = false;
      if (!user.currentStoreId && user.storeId) {
        user.currentStoreId = user.storeId;
        dirty = true;
      } else if (!user.currentStoreId && user.assignedStores && user.assignedStores.length > 0) {
        user.currentStoreId = user.assignedStores[0];
        dirty = true;
      }
      if (dirty) await user.save();

      if (user.onboardingStep !== 'completed' || !user.currentBusinessId || !user.currentStoreId) {
        await reconcileOnboardingState(user);
      }

      await user.populate([
        { path: 'currentStoreId', select: 'name code' },
        { path: 'storeId', select: 'name code' },
      ]);
    }
    const populatedUser = user;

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

    // ✅ Unified httpOnly cookie auth (consistent across login, register, refresh & logout)
    setAuthCookies(res, result.accessToken, result.refreshToken);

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

    // Device-aware security notification: ONLY emails on new/unrecognized device or suspicious login
    if (populatedUser?._id) {
      LoginSecurityService.evaluateAndNotifyLogin({
        user: populatedUser,
        accountType: 'USER',
        req,
        deviceId,
        businessId: result.activeBusiness?._id || populatedUser.currentBusinessId || null,
        previousLastLogin: result.previousLastLogin || null,
      }).catch(() => {});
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
    const deviceId = String(req.headers['x-device-id'] || req.cookies?.storler_device_id || '').trim();
    const result = await AuthService.refreshToken(
      refreshToken,
      req.ip,
      req.headers['user-agent'],
      deviceId
    );

    setAuthCookies(res, result.accessToken, result.refreshToken);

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

    clearAuthCookies(res);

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
 * GET /api/auth/devices — List recognized login devices for the current user
 */
exports.listDevices = async (req, res) => {
  try {
    const devices = await LoginSecurityService.listDevices(req.user._id, 'USER');
    res.json({ success: true, data: { devices } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * DELETE /api/auth/devices/:id — Revoke a recognized device
 */
exports.revokeDevice = async (req, res) => {
  try {
    const revoked = await LoginSecurityService.revokeDevice(req.user._id, req.params.id, 'USER');
    if (!revoked) {
      return res.status(404).json({ success: false, message: 'Device not found' });
    }
    res.json({ success: true, message: 'Device revoked successfully', data: { device: revoked } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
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
      emailVerified, emailVerifiedAt, pendingEmail,
    } = req.user;

    // Resolve active-business membership role & authoritative permissions so Web & Mobile
    // always reflect the user's exact permissions for the selected business.
    let effectiveBusinessRole = req.user.effectiveBusinessRole || role;
    let effectivePermissions = Array.isArray(permissions) ? permissions : [];
    const activeBizId = req.headers['x-business-id'] || currentBusinessId || null;
    if (activeBizId) {
      try {
        const BusinessMembership = require('../models/BusinessMembership');
        const { Roles, RolePermissions } = require('../config/roles');
        const membership = await BusinessMembership.findOne({
          businessId: activeBizId,
          userId: _id,
          status: 'ACTIVE',
        }).lean();
        if (membership) {
          effectiveBusinessRole =
            membership.role === 'OWNER'
              ? Roles.BUSINESS_OWNER
              : membership.legacyRole || (membership.role === 'ADMIN' ? Roles.ADMIN : role);
          const rolePerms = RolePermissions[effectiveBusinessRole] || [];
          const customPerms = Array.isArray(membership.permissions) ? membership.permissions : [];
          effectivePermissions = Array.from(new Set([...rolePerms, ...customPerms]));
        }
      } catch (_) {}
    }

    res.json({
      success: true,
      data: {
        _id, firstName, lastName, email, phone, role,
        effectiveBusinessRole,
        storeId, currentStoreId, currentBusinessId, assignedStores,
        onboardingStep,
        permissions: effectivePermissions,
        effectivePermissions,
        activeStoreId, isActive, lastLogin, createdAt,
        emailVerified: emailVerified === true,
        emailVerifiedAt: emailVerifiedAt || null,
        pendingEmail: pendingEmail || null,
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
      const DevicePushToken = require('../models/DevicePushToken');
      await DevicePushToken.updateMany(
        { userId: user._id },
        { $set: { isActive: false, deactivatedAt: new Date() } },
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
    clearAuthCookies(res);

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

// ============================================================
// Email Verification Helpers & Endpoints (Phase 6)
// ============================================================
const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const EMAIL_VERIFICATION_COOLDOWN_MS = 60 * 1000; // 60 seconds

function hashVerificationToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken || '')).digest('hex');
}

const ALLOWED_VERIFICATION_SOURCES = ['public', 'enterprise', 'mobile'];

function sanitizeVerificationSource(raw) {
  const s = String(raw || '').trim().toLowerCase();
  return ALLOWED_VERIFICATION_SOURCES.includes(s) ? s : 'public';
}

function resolvePostVerificationDestination(source) {
  const { getNotificationConfig } = require('../config/notificationConfig');
  const cfg = getNotificationConfig();
  const cleanSource = sanitizeVerificationSource(source);
  const enterpriseBase = (
    process.env.ENTERPRISE_WEB_URL ||
    process.env.ENTERPRISE_PORTAL_URL ||
    'https://enterprise.storler.com'
  ).replace(/\/+$/, '');
  const mobileScheme = String(cfg.mobileAppScheme || 'storler://').replace(/\/+$/, '');

  if (cleanSource === 'enterprise') {
    return { source: 'enterprise', redirectUrl: `${enterpriseBase}/overview`, label: 'Go to Enterprise Portal' };
  }
  if (cleanSource === 'mobile') {
    const deepLink = mobileScheme.includes('://') ? `${mobileScheme}/email-verified` : `${mobileScheme}://email-verified`;
    return { source: 'mobile', redirectUrl: deepLink, label: 'Open Storler Mobile App' };
  }
  return { source: 'public', redirectUrl: `${cfg.appPublicUrl}/login`, label: 'Continue to Sign In' };
}

/**
 * Generates a cryptographically secure single-use verification token, stores ONLY
 * its SHA-256 hash on the User document, and dispatches the branded verification email.
 * Never logs the raw token.
 */
async function issueAndSendEmailVerification(userDoc, targetEmail = null, source = 'public') {
  if (!userDoc || !userDoc._id) return { sent: false };
  const recipientEmail = String(targetEmail || userDoc.pendingEmail || userDoc.email || '')
    .trim()
    .toLowerCase();
  if (!recipientEmail) return { sent: false };

  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashVerificationToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + EMAIL_VERIFICATION_TTL_MS);

  await User.updateOne(
    { _id: userDoc._id },
    {
      $set: {
        emailVerificationTokenHash: tokenHash,
        emailVerificationExpiry: expiresAt,
        emailVerificationSentAt: now,
      },
    },
  );

  const { getNotificationConfig } = require('../config/notificationConfig');
  const ResendEmailAdapter = require('../services/resendEmailAdapter');
  const cfg = getNotificationConfig();
  const safeSource = sanitizeVerificationSource(source);
  const baseVerifyHost =
    safeSource === 'enterprise'
      ? (process.env.ENTERPRISE_WEB_URL || process.env.ENTERPRISE_PORTAL_URL || cfg.appPublicUrl).replace(/\/+$/, '')
      : cfg.appPublicUrl;
  const verifyUrl = `${baseVerifyHost}/verify-email?token=${encodeURIComponent(rawToken)}&source=${encodeURIComponent(safeSource)}`;

  const delivery = await ResendEmailAdapter.sendTrackedEmail({
    to: recipientEmail,
    templateKey: 'email_verification',
    templateData: {
      userName: userDoc.firstName || userDoc.name || 'there',
      expiresIn: '24 hours',
      verifyUrl,
    },
    category: 'SECURITY',
    isMandatory: true,
    businessId: userDoc.currentBusinessId || userDoc.businessId || null,
    recipientUserId: userDoc._id,
  });

  return { sent: true, deliveryStatus: delivery?.status || 'SENT', expiresAt };
}

/**
 * POST /api/auth/verify-email
 * Public — scanner-safe POST confirmation (does not mutate on GET).
 * Body: { token }
 */
exports.verifyEmail = async (req, res) => {
  try {
    const rawToken = String(req.body?.token || '').trim();
    if (!rawToken || rawToken.length < 32) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_VERIFICATION_TOKEN',
        message: 'Verification link is invalid or malformed. Please request a new verification email.',
      });
    }

    const tokenHash = hashVerificationToken(rawToken);
    const user = await User.findOne({ emailVerificationTokenHash: tokenHash })
      .select('+emailVerificationTokenHash +emailVerificationExpiry +emailVerificationSentAt');

    if (!user) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_OR_USED_TOKEN',
        message: 'This verification link is invalid or has already been used. Please request a new verification email if needed.',
      });
    }

    if (user.emailVerificationExpiry && user.emailVerificationExpiry.getTime() < Date.now()) {
      // Clear expired token so it cannot be retried
      user.emailVerificationTokenHash = undefined;
      user.emailVerificationExpiry = undefined;
      await user.save();

      return res.status(400).json({
        success: false,
        code: 'VERIFICATION_TOKEN_EXPIRED',
        message: 'This verification link has expired. Please request a new verification email.',
      });
    }

    const verifiedAt = new Date();
    const previousEmail = user.email;

    // If verifying a pending email change, ensure it is not taken by another account
    if (user.pendingEmail && user.pendingEmail !== user.email) {
      const conflict = await User.findOne({
        email: user.pendingEmail,
        _id: { $ne: user._id },
      }).lean();
      if (conflict) {
        return res.status(409).json({
          success: false,
          code: 'EMAIL_ALREADY_IN_USE',
          message: 'This email address is already registered to another account.',
        });
      }
      user.email = user.pendingEmail;
      user.pendingEmail = undefined;
    }

    user.emailVerified = true;
    user.emailVerifiedAt = verifiedAt;
    user.emailVerificationTokenHash = undefined;
    user.emailVerificationExpiry = undefined;
    await user.save();

    // Sync owned Business documents whose contact email matches (or owner is this user)
    try {
      const Business = require('../models/Business');
      await Business.updateMany(
        {
          $or: [
            { ownerId: user._id, email: { $in: [user.email, null, ''] } },
            { email: user.email },
          ],
        },
        {
          $set: {
            emailVerified: true,
            emailVerifiedAt: verifiedAt,
          },
        },
      );
    } catch (_) {}

    // Invalidate auth middleware cache so subsequent requests immediately see emailVerified: true
    try {
      const { protect } = require('../middleware/auth');
      if (typeof protect?.invalidateUserAuthCache === 'function') {
        protect.invalidateUserAuthCache(user._id);
      }
    } catch (_) {}

    await AuditLog.create({
      businessId: user.currentBusinessId || user.businessId || null,
      actorId: user._id,
      actorRole: user.role,
      action: 'UPDATE',
      resourceType: 'User',
      resourceId: user._id,
      details: {
        before: { email: previousEmail, emailVerified: false },
        after: { email: user.email, emailVerified: true, emailVerifiedAt: verifiedAt },
        metadata: {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
          source: 'email_verification',
        },
      },
    }).catch(() => {});

    const destination = resolvePostVerificationDestination(req.body?.source || req.query?.source);

    return res.json({
      success: true,
      message: 'Your email address has been verified successfully.',
      data: {
        verified: true,
        email: user.email,
        emailVerified: true,
        emailVerifiedAt: verifiedAt,
        source: destination.source,
        redirectUrl: destination.redirectUrl,
        redirectLabel: destination.label,
      },
    });
  } catch (error) {
    console.error('[verifyEmail] error:', error);
    return res.status(500).json({
      success: false,
      message: 'Could not verify email right now. Please try again.',
    });
  }
};

/**
 * POST /api/auth/resend-verification
 * Authenticated — enforces 60s cooldown, invalidates previous token, sends a fresh link.
 */
exports.resendVerification = async (req, res) => {
  try {
    const user = await User.findById(req.user._id).select(
      '+emailVerificationSentAt +emailVerificationTokenHash +emailVerificationExpiry',
    );
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    if (user.emailVerified === true && !user.pendingEmail) {
      return res.json({
        success: true,
        alreadyVerified: true,
        message: 'Your email address is already verified.',
        data: {
          emailVerified: true,
          emailVerifiedAt: user.emailVerifiedAt || null,
          email: user.email,
        },
      });
    }

    if (user.emailVerificationSentAt) {
      const elapsed = Date.now() - new Date(user.emailVerificationSentAt).getTime();
      if (elapsed < EMAIL_VERIFICATION_COOLDOWN_MS) {
        const retryAfterSeconds = Math.ceil((EMAIL_VERIFICATION_COOLDOWN_MS - elapsed) / 1000);
        return res.status(429).json({
          success: false,
          code: 'VERIFICATION_COOLDOWN',
          retryAfterSeconds,
          message: `Please wait ${retryAfterSeconds} seconds before requesting another verification email.`,
        });
      }
    }

    const resendSource = sanitizeVerificationSource(req.body?.source || req.headers['x-client-source']);
    const result = await issueAndSendEmailVerification(user, user.pendingEmail || user.email, resendSource);

    return res.json({
      success: true,
      message: `Verification email sent to ${user.pendingEmail || user.email}.`,
      data: {
        email: user.pendingEmail || user.email,
        deliveryStatus: result.deliveryStatus,
        expiresAt: result.expiresAt,
        cooldownSeconds: Math.floor(EMAIL_VERIFICATION_COOLDOWN_MS / 1000),
      },
    });
  } catch (error) {
    console.error('[resendVerification] error:', error);
    return res.status(500).json({
      success: false,
      message: 'Could not send verification email right now. Please try again.',
    });
  }
};

/**
 * GET /api/auth/verification-status
 * Authenticated — returns current verification status & resend cooldown info.
 */
exports.getVerificationStatus = async (req, res) => {
  try {
    const user = await User.findById(req.user._id)
      .select('email pendingEmail emailVerified emailVerifiedAt +emailVerificationSentAt')
      .lean();
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    let retryAfterSeconds = 0;
    if (user.emailVerificationSentAt) {
      const elapsed = Date.now() - new Date(user.emailVerificationSentAt).getTime();
      if (elapsed < EMAIL_VERIFICATION_COOLDOWN_MS) {
        retryAfterSeconds = Math.ceil((EMAIL_VERIFICATION_COOLDOWN_MS - elapsed) / 1000);
      }
    }

    return res.json({
      success: true,
      data: {
        email: user.email,
        pendingEmail: user.pendingEmail || null,
        emailVerified: user.emailVerified === true,
        emailVerifiedAt: user.emailVerifiedAt || null,
        canResend: retryAfterSeconds === 0 && (user.emailVerified !== true || Boolean(user.pendingEmail)),
        retryAfterSeconds,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to load email verification status',
    });
  }
};

// Export helper for tests & internal reuse
exports._issueAndSendEmailVerification = issueAndSendEmailVerification;
exports._hashVerificationToken = hashVerificationToken;