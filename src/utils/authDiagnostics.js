const logger = require('./logger');

const AUTH_DENIAL_CODES = {
  INVALID_PLATFORM_ROLE: 'INVALID_PLATFORM_ROLE',
  BUSINESS_ACCESS_DENIED: 'BUSINESS_ACCESS_DENIED',
  STORE_ACCESS_DENIED: 'STORE_ACCESS_DENIED',
  MISSING_PERMISSION: 'MISSING_PERMISSION',
  SUBSCRIPTION_INACTIVE: 'SUBSCRIPTION_INACTIVE',
  SUBSCRIPTION_EXPIRED: 'SUBSCRIPTION_EXPIRED',
  NO_SUBSCRIPTION: 'NO_SUBSCRIPTION',
  FEATURE_NOT_INCLUDED: 'FEATURE_NOT_INCLUDED',
  LIMIT_EXCEEDED: 'LIMIT_EXCEEDED',
  BUSINESS_CONTEXT_MISSING: 'BUSINESS_CONTEXT_MISSING',
};

const SUBSCRIPTION_CODES = new Set([
  AUTH_DENIAL_CODES.SUBSCRIPTION_INACTIVE,
  AUTH_DENIAL_CODES.SUBSCRIPTION_EXPIRED,
  AUTH_DENIAL_CODES.NO_SUBSCRIPTION,
  AUTH_DENIAL_CODES.FEATURE_NOT_INCLUDED,
  AUTH_DENIAL_CODES.LIMIT_EXCEEDED,
  'FEATURE_NOT_AVAILABLE',
  'PLAN_UPGRADE_REQUIRED',
  'QUOTA_EXCEEDED',
]);

/**
 * Logs structured internal authorization failure telemetry and sends a safe
 * structured JSON error response.
 * `details` is logged server-side only; `publicDetails` (optional) is returned
 * to the client for safe UI rendering (e.g., requiredPlan, currentUsage, limit).
 */
function denyWithDiagnostic(
  res,
  { status = 403, code, message, req, details = {}, publicDetails = null },
) {
  const requestId = req?.requestId || null;
  const category = SUBSCRIPTION_CODES.has(code) ? 'SUBSCRIPTION' : 'AUTHORIZATION';

  logger.warn('Authorization denied', {
    requestId,
    reasonCode: code,
    category,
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
    category,
    error: code,
    message,
    ...(publicDetails ? { details: publicDetails } : {}),
    requestId,
  });
}

module.exports = {
  AUTH_DENIAL_CODES,
  SUBSCRIPTION_CODES,
  denyWithDiagnostic,
};
