const { AppError } = require('../middleware/errorHandler');

/**
 * Safely extract a canonical string ID from a raw ObjectId, string, or populated subdocument.
 * Returns null if the value is missing or invalid.
 */
function extractId(value) {
  if (!value) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === 'object') {
    if (value._id && value._id !== value) {
      return extractId(value._id);
    }
    if (typeof value.toString === 'function') {
      const str = value.toString();
      if (str && str !== '[object Object]') {
        return str;
      }
    }
  }
  return null;
}

/**
 * Resolve the authoritative businessId from either a user object, req object, or raw ID.
 */
function resolveBusinessId(userOrBusinessId) {
  if (!userOrBusinessId) return null;
  if (typeof userOrBusinessId === 'object' && 'businessId' in userOrBusinessId) {
    return extractId(userOrBusinessId.businessId);
  }
  return extractId(userOrBusinessId);
}

/**
 * Fail-closed check: returns true ONLY when both the record's businessId and
 * the expected businessId are present and strictly identical.
 */
function isSameBusiness(record, expectedBusinessId) {
  const recordBizId = extractId(record?.businessId);
  const targetBizId = resolveBusinessId(expectedBusinessId);
  if (!recordBizId || !targetBizId) {
    return false;
  }
  return recordBizId === targetBizId;
}

/**
 * Fail-closed business tenant assertion.
 * Throws 403 AppError whenever either businessId is missing or they do not match.
 */
function assertSameBusiness(
  record,
  expectedBusinessId,
  message = 'Access denied across business boundaries',
) {
  if (!isSameBusiness(record, expectedBusinessId)) {
    throw new AppError(message, 403);
  }
  return true;
}

/**
 * Check if a user holds a business-wide owner/admin role (still strictly bounded to their own businessId).
 */
function isBusinessWideRole(user) {
  if (!user) return false;
  const role = user.role;
  return (
    role === 'BUSINESS_OWNER' ||
    role === 'SUPER_ADMIN' ||
    role === 'ADMIN' ||
    user.effectiveBusinessRole === 'BUSINESS_OWNER'
  );
}

/**
 * Fail-closed business + store access check for an authenticated user.
 * 1. ALWAYS enforces businessId match first (including for BUSINESS_OWNER / SUPER_ADMIN / ADMIN).
 * 2. For non-owner staff, also enforces storeId match.
 */
function assertTenantAccess(record, user, expectedBusinessId = null) {
  const targetBizId = resolveBusinessId(expectedBusinessId) || resolveBusinessId(user);
  assertSameBusiness(record, targetBizId, 'Access denied across business boundaries');

  if (isBusinessWideRole(user)) {
    return true;
  }

  const recordStoreId = extractId(record?.storeId);
  const userStoreId = extractId(user?.storeId) || extractId(user?.activeStoreId);

  if (!recordStoreId || !userStoreId || recordStoreId !== userStoreId) {
    throw new AppError('Access denied', 403);
  }

  return true;
}

module.exports = {
  extractId,
  resolveBusinessId,
  isSameBusiness,
  assertSameBusiness,
  isBusinessWideRole,
  assertTenantAccess,
};
