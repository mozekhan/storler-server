// middleware/platformAuth.js
const PlatformJWTService = require('../config/platformJwt');
const PlatformAdmin = require('../models/PlatformAdmin');
const { isPlatformSuperAdmin, normalizePlatformRole } = require('../config/roles');
const { AUTH_DENIAL_CODES, denyWithDiagnostic } = require('../utils/authDiagnostics');

const protectPlatform = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    const token =
      authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.substring(7)
        : req.cookies?.platformAccessToken || null;

    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Platform authentication required',
      });
    }

    const decoded = PlatformJWTService.verifyAccessToken(token);

    const admin = await PlatformAdmin.findById(decoded.adminId)
      .select('-password -refreshToken -twoFactorSecret');

    if (!admin) {
      return res.status(401).json({ success: false, message: 'Admin not found' });
    }
    if (!admin.isActive) {
      return denyWithDiagnostic(res, {
        status: 403,
        code: AUTH_DENIAL_CODES.INVALID_PLATFORM_ROLE,
        message: 'Admin account deactivated',
        req,
      });
    }

    admin.normalizedRole = normalizePlatformRole(admin.role);
    req.platformAdmin = admin;
    next();
  } catch (error) {
    if (error.errorCode === 'TOKEN_EXPIRED') {
      return res.status(401).json({ success: false, message: 'Token expired', code: 'TOKEN_EXPIRED' });
    }
    return res.status(401).json({
      success: false,
      message: error.message || 'Invalid token',
    });
  }
};

/**
 * Require one of the allowed platform roles (PLATFORM_SUPER_ADMIN, PLATFORM_ADMIN).
 */
const requirePlatformRole = (...allowedRoles) => {
  const flat = allowedRoles.flat().map(normalizePlatformRole);
  return (req, res, next) => {
    if (!req.platformAdmin) {
      return res.status(401).json({ success: false, message: 'Platform authentication required' });
    }
    const adminNormRole = normalizePlatformRole(req.platformAdmin.role);
    if (isPlatformSuperAdmin(req.platformAdmin.role)) {
      return next();
    }
    if (!flat.includes(adminNormRole)) {
      return denyWithDiagnostic(res, {
        status: 403,
        code: AUTH_DENIAL_CODES.INVALID_PLATFORM_ROLE,
        message: 'Insufficient platform role privileges',
        req,
        details: { requiredRoles: flat, actualRole: adminNormRole },
      });
    }
    next();
  };
};

/**
 * Require a specific platform permission.
 * PLATFORM_SUPER_ADMIN bypasses granular permission checks;
 * PLATFORM_ADMIN must hold the explicit permission.
 */
const requirePlatformPermission = (permission) => (req, res, next) => {
  if (!req.platformAdmin) {
    return res.status(401).json({ success: false, message: 'Not authenticated' });
  }
  if (!req.platformAdmin.hasPermission(permission)) {
    return denyWithDiagnostic(res, {
      status: 403,
      code: AUTH_DENIAL_CODES.INVALID_PLATFORM_ROLE,
      message: `Platform permission required: ${permission}`,
      req,
      details: { requiredPermission: permission },
    });
  }
  next();
};

module.exports = { protectPlatform, requirePlatformRole, requirePlatformPermission };
