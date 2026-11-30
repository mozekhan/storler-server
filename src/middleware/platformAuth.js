// middleware/platformAuth.js
const PlatformJWTService = require('../config/platformJwt');
const PlatformAdmin = require('../models/PlatformAdmin');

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
      return res.status(403).json({ success: false, message: 'Admin account deactivated' });
    }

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
 * Require a specific platform permission.
 * SUPER_ADMIN bypasses all checks.
 */
const requirePlatformPermission = (permission) => (req, res, next) => {
  if (!req.platformAdmin) {
    return res.status(401).json({ success: false, message: 'Not authenticated' });
  }
  if (!req.platformAdmin.hasPermission(permission)) {
    return res.status(403).json({
      success: false,
      message: `Platform permission required: ${permission}`,
    });
  }
  next();
};

module.exports = { protectPlatform, requirePlatformPermission };