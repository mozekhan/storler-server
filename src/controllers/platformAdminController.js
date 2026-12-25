// controllers/platformAdminController.js
const crypto = require('crypto');
const PlatformAdmin = require('../models/PlatformAdmin');
const PlatformJWTService = require('../config/platformJwt');
const AuditLog = require('../models/AuditLog');
const { AppError } = require('../middleware/errorHandler');
const TOTPService = require('../services/totpService');
const {
  setPlatformAuthCookies,
  clearPlatformAuthCookies,
  ensureDeviceIdCookie,
} = require('../utils/authCookies');
const LoginSecurityService = require('../services/loginSecurityService');

function hashPlatformRefreshToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}
const MAX_PLATFORM_REFRESH_TOKENS = 10;
const PLATFORM_REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * POST /api/platform/admin/login
 * Body: { email, password }
 */
exports.login = async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'Email and password required' });
    }

    const admin = await PlatformAdmin.findOne({ email: email.toLowerCase() }).select('+password +refreshTokens');
    if (!admin) {
      return res.status(401).json({ success: false, message: 'Invalid credentials' });
    }

    const valid = await admin.comparePassword(password);
    if (!valid) {
      // Log failed attempt
      await AuditLog.create({
        actorId: admin._id,
        actorRole: admin.role,
        action: 'LOGIN',
        resourceType: 'User',      // reuse for now — PlatformAdmin audit is a Phase 7 concern
        resourceId: admin._id,
        details: {
          metadata: {
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
            success: false,
            scope: 'platform',
          },
        },
        severity: 'WARNING',
      }).catch(() => {});

      return res.status(401).json({ success: false, message: 'Invalid credentials' });
    }

    if (!admin.isActive) {
      return res.status(403).json({ success: false, message: 'Admin account deactivated' });
    }

    // ✅ Phase 7: 2FA enforcement
    // If 2FA is enabled, password alone is not enough. Require a TOTP
    // or recovery code as the second factor. Client sends it as `token`.
    if (admin.twoFactorEnabled) {
      const { token } = req.body;
      if (!token) {
        return res.status(401).json({
          success: false,
          message: '2FA token required',
          error: '2FA_REQUIRED',
        });
      }

      const adminWithSecret = await PlatformAdmin.findById(admin._id)
        .select('+twoFactorSecret +recoveryCodes');
      let validFactor = false;

      if (token.length === 6 && /^\d+$/.test(token)) {
        validFactor = TOTPService.verify(adminWithSecret.twoFactorSecret, token);
      } else {
        const { valid: codeValid, index } = TOTPService.verifyRecoveryCode(
          token,
          adminWithSecret.recoveryCodes || [],
        );
        if (codeValid) {
          validFactor = true;
          // Consume the recovery code
          adminWithSecret.recoveryCodes.splice(index, 1);
          await adminWithSecret.save();
        }
      }

      if (!validFactor) {
        return res.status(401).json({
          success: false,
          message: 'Invalid 2FA token',
          error: 'INVALID_2FA',
        });
      }
    }

    const accessToken = PlatformJWTService.generateAccessToken(
      admin._id,
      admin.role,
      admin.permissions,
    );
    const refreshToken = PlatformJWTService.generateRefreshToken(admin._id);
    const deviceId = ensureDeviceIdCookie(req, res);
    const previousLastLogin = admin.lastLogin || null;
    const now = new Date();

    const activeTokens = Array.isArray(admin.refreshTokens)
      ? admin.refreshTokens.filter((t) => !t.expiresAt || new Date(t.expiresAt) > now)
      : [];
    const filteredTokens = deviceId
      ? activeTokens.filter((t) => t.deviceId !== deviceId)
      : activeTokens;
    filteredTokens.push({
      tokenHash: hashPlatformRefreshToken(refreshToken),
      deviceId,
      createdAt: now,
      expiresAt: new Date(now.getTime() + PLATFORM_REFRESH_TTL_MS),
    });

    admin.refreshTokens = filteredTokens.slice(-MAX_PLATFORM_REFRESH_TOKENS);
    admin.refreshToken = refreshToken;
    admin.lastLogin = now;
    await admin.save();

    await AuditLog.create({
      actorId: admin._id,
      actorRole: admin.role,
      action: 'LOGIN',
      resourceType: 'User',
      resourceId: admin._id,
      details: {
        metadata: {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
          success: true,
          scope: 'platform',
        },
      },
    }).catch(() => {});

    setPlatformAuthCookies(res, accessToken, refreshToken);

    LoginSecurityService.evaluateAndNotifyLogin({
      user: admin,
      accountType: 'PLATFORM_ADMIN',
      req,
      deviceId,
      previousLastLogin,
    }).catch(() => {});

    res.json({
      success: true,
      data: {
        admin: {
          _id: admin._id,
          email: admin.email,
          firstName: admin.firstName,
          lastName: admin.lastName,
          role: admin.role,
          permissions: admin.permissions,
        },
        accessToken,
      },
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

/**
 * POST /api/platform/admin/refresh
 */
exports.refresh = async (req, res) => {
  try {
    const refreshToken = req.cookies?.platformRefreshToken || req.body.refreshToken;
    if (!refreshToken) {
      return res.status(401).json({ success: false, message: 'Refresh token required' });
    }

    const decoded = PlatformJWTService.verifyRefreshToken(refreshToken);
    const admin = await PlatformAdmin.findById(decoded.adminId).select('+refreshTokens');
    if (!admin || !admin.isActive) {
      return res.status(401).json({ success: false, message: 'Invalid refresh token' });
    }

    const tokenHash = hashPlatformRefreshToken(refreshToken);
    const now = new Date();
    const activeTokens = Array.isArray(admin.refreshTokens)
      ? admin.refreshTokens.filter((t) => !t.expiresAt || new Date(t.expiresAt) > now)
      : [];
    const matchedIdx = activeTokens.findIndex((t) => t.tokenHash === tokenHash);
    const matchesLegacy = admin.refreshToken && admin.refreshToken === refreshToken;

    if (matchedIdx === -1 && !matchesLegacy) {
      return res.status(401).json({ success: false, message: 'Invalid refresh token' });
    }

    const accessToken = PlatformJWTService.generateAccessToken(
      admin._id,
      admin.role,
      admin.permissions,
    );
    const newRefreshToken = PlatformJWTService.generateRefreshToken(admin._id);
    const deviceId = String(req.headers['x-device-id'] || req.cookies?.storler_device_id || '').trim();

    if (matchedIdx !== -1) {
      activeTokens.splice(matchedIdx, 1);
    }
    activeTokens.push({
      tokenHash: hashPlatformRefreshToken(newRefreshToken),
      deviceId,
      createdAt: now,
      expiresAt: new Date(now.getTime() + PLATFORM_REFRESH_TTL_MS),
    });

    admin.refreshTokens = activeTokens.slice(-MAX_PLATFORM_REFRESH_TOKENS);
    admin.refreshToken = newRefreshToken;
    await admin.save();

    setPlatformAuthCookies(res, accessToken, newRefreshToken);

    res.json({ success: true, data: { accessToken } });
  } catch (error) {
    res.status(error.statusCode || 401).json({ success: false, message: error.message });
  }
};

/**
 * POST /api/platform/admin/logout
 */
exports.logout = async (req, res) => {
  try {
    const refreshToken = req.cookies?.platformRefreshToken || req.body?.refreshToken;
    if (req.platformAdmin) {
      const admin = await PlatformAdmin.findById(req.platformAdmin._id).select('+refreshTokens');
      if (admin) {
        if (refreshToken && Array.isArray(admin.refreshTokens)) {
          const targetHash = hashPlatformRefreshToken(refreshToken);
          admin.refreshTokens = admin.refreshTokens.filter((t) => t.tokenHash !== targetHash);
        }
        if (!refreshToken || admin.refreshToken === refreshToken) {
          admin.refreshToken = undefined;
        }
        await admin.save();
      }
    }
    clearPlatformAuthCookies(res);
    res.json({ success: true, message: 'Logged out' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * GET /api/platform/admin/me
 */
exports.me = async (req, res) => {
  try {
    const admin = req.platformAdmin;
    res.json({
      success: true,
      data: {
        _id: admin._id,
        email: admin.email,
        firstName: admin.firstName,
        lastName: admin.lastName,
        role: admin.role,
        permissions: admin.permissions,
        lastLogin: admin.lastLogin,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};


/**
 * POST /api/platform/admin/2fa/setup
 * Generates a secret + QR code. Does NOT enable 2FA yet — admin must
 * confirm with a valid TOTP code via /2fa/verify.
 */
exports.setup2FA = async (req, res) => {
  try {
    const admin = await PlatformAdmin.findById(req.platformAdmin._id);
    if (admin.twoFactorEnabled) {
      return res.status(400).json({
        success: false,
        message: '2FA is already enabled. Disable it before re-setting up.',
      });
    }

    const { secret, qrCodeDataUrl } = await TOTPService.generateSecret(admin);

    // Store the secret — but do NOT enable 2FA until verified
    admin.twoFactorSecret = secret;
    await admin.save();

    res.json({
      success: true,
      data: {
        secret,
        qrCodeDataUrl,
        message: 'Scan the QR code with your authenticator app, then verify with /2fa/verify.',
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * POST /api/platform/admin/2fa/verify
 * Body: { token }
 * Confirms the admin scanned the QR correctly, enables 2FA, and issues
 * 10 recovery codes.
 */
exports.verify2FA = async (req, res) => {
  try {
    const { token } = req.body;
    if (!token) return res.status(400).json({ success: false, message: 'Token required' });

    const admin = await PlatformAdmin.findById(req.platformAdmin._id);
    if (!admin.twoFactorSecret) {
      return res.status(400).json({ success: false, message: 'Call /2fa/setup first' });
    }
    if (admin.twoFactorEnabled) {
      return res.status(400).json({ success: false, message: '2FA already enabled' });
    }

    const valid = TOTPService.verify(admin.twoFactorSecret, token);
    if (!valid) {
      return res.status(400).json({ success: false, message: 'Invalid token — check your authenticator app' });
    }

    const { plaintext, hashed } = TOTPService.generateRecoveryCodes(10);
    admin.twoFactorEnabled = true;
    admin.recoveryCodes = hashed;
    await admin.save();

    await AuditLog.create({
      actorId: admin._id,
      actorRole: admin.role,
      action: 'UPDATE',
      resourceType: 'User',
      resourceId: admin._id,
      details: {
        metadata: { scope: 'platform', action: 'enable_2fa', ipAddress: req.ip },
      },
    }).catch(() => {});

    res.json({
      success: true,
      data: {
        recoveryCodes: plaintext,  // shown ONCE
        message: 'Save these recovery codes. They will not be shown again.',
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * POST /api/platform/admin/2fa/disable
 * Body: { token }  — requires a valid TOTP code to disable.
 */
exports.disable2FA = async (req, res) => {
  try {
    const { token } = req.body;
    const admin = await PlatformAdmin.findById(req.platformAdmin._id).select('+twoFactorSecret +recoveryCodes');
    if (!admin.twoFactorEnabled) {
      return res.status(400).json({ success: false, message: '2FA is not enabled' });
    }

    // Require either a valid TOTP or a valid recovery code
    let valid = false;
    if (token && token.length === 6) {
      valid = TOTPService.verify(admin.twoFactorSecret, token);
    } else if (token) {
      const { valid: codeValid } = TOTPService.verifyRecoveryCode(token, admin.recoveryCodes || []);
      valid = codeValid;
    }

    if (!valid) {
      return res.status(400).json({ success: false, message: 'Invalid token or recovery code' });
    }

    admin.twoFactorEnabled = false;
    admin.twoFactorSecret = undefined;
    admin.recoveryCodes = [];
    await admin.save();

    await AuditLog.create({
      actorId: admin._id,
      actorRole: admin.role,
      action: 'UPDATE',
      resourceType: 'User',
      resourceId: admin._id,
      details: {
        metadata: { scope: 'platform', action: 'disable_2fa', ipAddress: req.ip },
      },
      severity: 'WARNING',
    }).catch(() => {});

    res.json({ success: true, message: '2FA disabled' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};