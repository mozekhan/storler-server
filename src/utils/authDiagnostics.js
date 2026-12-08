const logger = require('./logger');

const AUTH_DENIAL_CODES = {
  INVALID_PLATFORM_ROLE: 'INVALID_PLATFORM_ROLE',
  BUSINESS_ACCESS_DENIED: 'BUSINESS_ACCESS_DENIED',
  STORE_ACCESS_DENIED: 'STORE_ACCESS_DENIED',
  MISSING_PERMISSION: 'MISSING_PERMISSION',
  SUBSCRIPTION_INACTIVE: 'SUBSCRIPTION_INACTIVE',
  FEATURE_NOT_INCLUDED: 'FEATURE_NOT_INCLUDED',
  BUSINESS_CONTEXT_MISSING: 'BUSINESS_CONTEXT_MISSING',
};

/**
 * Logs structured internal authorization failure telemetry and sends a safe
 * structured JSON error response without exposing internal role/tenant internals.
 */
function denyWithDiagnostic(res, { status = 403, code, message, req, details = {} }) {
  logger.warn('Authorization denied', {
    reasonCode: code,
    status,
    method: req?.method,
    path: req?.originalUrl,
    userId: req?.user?._id ? String(req.user._id) : undefined,
    userRole: req?.user?.role,
    platformAdminId: req?.platformAdmin?._id ? String(req.platformAdmin._id) : undefined,
    platformRole: req?.platformAdmin?.role,
    businessId: req?.businessId ? String(req.businessId) : undefined,
    storeId: req?.activeStoreId ? String(req.activeStoreId) : undefined,
    ...details,
  });

  return res.status(status).json({
    success: false,
    code,
    error: code,
    message,
  });
}

module.exports = {
  AUTH_DENIAL_CODES,
  denyWithDiagnostic,
};
