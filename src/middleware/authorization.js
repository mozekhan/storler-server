// middleware/authorization.js
// Centralized entry point re-exporting separated Platform, Business, Store,
// Permission, and Subscription Feature authorization guards.

const {
  protectPlatform,
  requirePlatformRole,
  requirePlatformPermission,
} = require('./platformAuth');
const requireBusinessAccess = require('./tenantScope');
const requireStoreAccess = require('./storeContext');
const requireBusinessPermission = require('./rbac');
const { requireFeature, requireSubscriptionLimit, checkLimit } = require('./subscription');
const { AUTH_DENIAL_CODES, denyWithDiagnostic } = require('../utils/authDiagnostics');
const { isBusinessOwnerRole } = require('../config/roles');

const requireBusinessRole = (...allowedRoles) => {
  const flat = allowedRoles.flat().map((r) => String(r).toUpperCase());
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'User not authenticated' });
    }
    const effectiveRole = String(req.user.effectiveBusinessRole || req.user.role || '').toUpperCase();
    const membershipRole = String(req.businessMembership?.role || '').toUpperCase();

    const allowed =
      flat.includes(effectiveRole) ||
      flat.includes(membershipRole) ||
      (flat.includes('BUSINESS_OWNER') && (isBusinessOwnerRole(effectiveRole) || membershipRole === 'OWNER'));

    if (!allowed) {
      return denyWithDiagnostic(res, {
        status: 403,
        code: AUTH_DENIAL_CODES.MISSING_PERMISSION,
        message: 'You do not have the required business role for this action',
        req,
        details: { requiredBusinessRoles: flat, effectiveRole, membershipRole },
      });
    }
    return next();
  };
};

module.exports = {
  protectPlatform,
  requirePlatformRole,
  requirePlatformPermission,
  requireBusinessAccess,
  requireStoreAccess,
  requireBusinessRole,
  requireBusinessPermission,
  requireFeature,
  requireSubscriptionLimit,
  checkLimit,
};
