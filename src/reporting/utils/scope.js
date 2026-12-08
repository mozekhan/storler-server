const mongoose = require('mongoose');
const Business = require('../../models/Business');
const Store = require('../../models/Store');
const { Permissions, isBusinessOwnerRole } = require('../../config/roles');
const { AppError } = require('../../middleware/errorHandler');

/**
 * Resolves authoritative server-side tenant, store, currency, timezone, and employee scope.
 * Never trusts client-supplied businessId directly or unauthorized storeIds.
 */
async function resolveReportScope(req, query = {}) {
  const businessId = req.businessId;
  if (!businessId) {
    throw new AppError('Business context is required for reporting', 400);
  }

  const business =
    req.business && req.business.currency
      ? req.business
      : await Business.findById(businessId)
          .select('_id name slug currency timezone category settings')
          .lean();

  if (!business) {
    throw new AppError('Business not found', 404);
  }

  const businessObjectId = new mongoose.Types.ObjectId(businessId);
  const currency = (business.currency || 'NGN').toUpperCase();
  const timeZone = business.timezone || 'Africa/Lagos';

  // Determine accessible stores for this user in this business
  const user = req.user || {};
  const membership = req.businessMembership;
  const isSuperOrOwnerOrAllAccess =
    isBusinessOwnerRole(user.role) ||
    user.role === 'ADMIN' ||
    user.permissions?.includes(Permissions.STORE_VIEW_ALL) ||
    (membership &&
      ['OWNER', 'ADMIN'].includes(membership.role) &&
      (!membership.storeAccess || membership.storeAccess.length === 0));

  const accessibleStoreSet = new Set();
  if (!isSuperOrOwnerOrAllAccess) {
    if (user.storeId) accessibleStoreSet.add(String(user.storeId._id || user.storeId));
    if (user.currentStoreId) accessibleStoreSet.add(String(user.currentStoreId._id || user.currentStoreId));
    for (const s of user.assignedStores || []) {
      accessibleStoreSet.add(String(s._id || s));
    }
    for (const s of membership?.storeAccess || []) {
      accessibleStoreSet.add(String(s._id || s));
    }
  }

  // Parse requested store filter(s)
  const rawStoreId = query.storeId && query.storeId !== 'all' ? query.storeId : null;
  const rawStoreIds = query.storeIds
    ? String(query.storeIds)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  let storeFilterIds = [];

  if (rawStoreIds.length > 0) {
    for (const id of rawStoreIds) {
      if (!mongoose.Types.ObjectId.isValid(id)) {
        throw new AppError(`Invalid storeId in storeIds: ${id}`, 400);
      }
      if (!isSuperOrOwnerOrAllAccess && !accessibleStoreSet.has(String(id))) {
        throw new AppError('Access denied to one or more requested stores', 403);
      }
      storeFilterIds.push(new mongoose.Types.ObjectId(id));
    }
  } else if (rawStoreId) {
    if (!mongoose.Types.ObjectId.isValid(rawStoreId)) {
      throw new AppError(`Invalid storeId: ${rawStoreId}`, 400);
    }
    if (!isSuperOrOwnerOrAllAccess && !accessibleStoreSet.has(String(rawStoreId))) {
      throw new AppError('You do not have access to this store', 403);
    }
    storeFilterIds = [new mongoose.Types.ObjectId(rawStoreId)];
  } else if (!isSuperOrOwnerOrAllAccess) {
    // Non-all-access roles are constrained to their accessible stores
    if (accessibleStoreSet.size === 0 && req.activeStoreId) {
      accessibleStoreSet.add(String(req.activeStoreId));
    }
    if (accessibleStoreSet.size === 0) {
      throw new AppError('No store access assigned for this report', 403);
    }
    storeFilterIds = Array.from(accessibleStoreSet).map((id) => new mongoose.Types.ObjectId(id));
  }

  // Verify requested stores actually belong to this business
  if (storeFilterIds.length > 0) {
    const validCount = await Store.countDocuments({
      _id: { $in: storeFilterIds },
      businessId: businessObjectId,
    });
    if (validCount !== storeFilterIds.length) {
      throw new AppError('One or more requested stores do not belong to the active business', 403);
    }
  }

  // Own-sales enforcement for staff without transaction:read:all
  const restrictToOwnSales =
    user.role === 'SALES_ATTENDANT' &&
    !user.permissions?.includes(Permissions.TRANSACTION_READ_ALL);

  const matchStore =
    storeFilterIds.length === 1
      ? storeFilterIds[0]
      : storeFilterIds.length > 1
        ? { $in: storeFilterIds }
        : undefined;

  return {
    businessId: businessObjectId,
    businessName: business.name,
    businessCategory: business.category || 'general',
    currency,
    timeZone,
    taxRate: business.settings?.taxRate ?? 0,
    storeIds: storeFilterIds,
    singleStoreId: storeFilterIds.length === 1 ? storeFilterIds[0] : null,
    matchStore,
    restrictToOwnSales,
    actorId: user._id ? new mongoose.Types.ObjectId(user._id) : null,
    actorRole: user.role,
    isConsolidated: storeFilterIds.length === 0 || storeFilterIds.length > 1,
  };
}

module.exports = {
  resolveReportScope,
};
