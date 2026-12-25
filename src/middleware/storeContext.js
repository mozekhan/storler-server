// middleware/storeContext.js
const mongoose = require('mongoose');
const Store = require('../models/Store');
const { isBusinessOwnerRole } = require('../config/roles');
const { AUTH_DENIAL_CODES, denyWithDiagnostic } = require('../utils/authDiagnostics');

module.exports = async function storeContext(req, res, next) {
  if (!req.user) return next();

  try {
    // Query/body/params take precedence over the ambient X-Store-Id header.
    const explicitRequested =
      req.query.storeId ||
      req.body?.storeId ||
      req.params?.storeId ||
      null;
    const headerRequested = req.headers['x-store-id'] || null;
    const rawRequested = explicitRequested || headerRequested || null;
    const isImplicitHeaderOnly = !explicitRequested && Boolean(headerRequested);

    const membership = req.businessMembership;
    const isOwner = membership
      ? membership.role === 'OWNER'
      : isBusinessOwnerRole(req.user.role) ||
        req.user.effectiveBusinessRole === 'BUSINESS_OWNER';
    // Only BUSINESS_OWNER (OWNER) holds unrestricted business-wide all-store authority.
    // ADMIN is a Store Administrator scoped strictly to their assigned/active store(s).
    const isAllStoreRole =
      isOwner ||
      (Array.isArray(req.user.permissions) && req.user.permissions.includes('store:view:all'));

    // Handle consolidated multi-store requests cleanly (`storeId=all`) ONLY for all-store roles.
    // Single-store staff cannot bypass store isolation by passing `?storeId=all`.
    if (rawRequested && String(rawRequested).toLowerCase() === 'all') {
      if (isAllStoreRole) {
        req.activeStoreId = null;
        req.consolidatedStoreRequested = true;
        return next();
      }
      // Fall through to enforce the staff member's assigned store instead of nullifying scope
    }

    const requested =
      rawRequested && String(rawRequested).toLowerCase() === 'all' ? null : rawRequested;

    const accessible = new Set();
    if (req.user.storeId) accessible.add(String(req.user.storeId._id || req.user.storeId));
    for (const s of req.user.assignedStores || []) {
      accessible.add(String(s._id || s));
    }
    if (membership?.storeAccess) {
      for (const s of membership.storeAccess) {
        accessible.add(String(s._id || s));
      }
    }

    if (requested) {
      if (!mongoose.Types.ObjectId.isValid(requested)) {
        return res.status(400).json({
          success: false,
          message: `Invalid storeId: ${requested}`,
        });
      }

      // Verify store exists AND strictly belongs to the authenticated active business
      const storeQuery = { _id: requested, isActive: true };
      if (req.businessId) storeQuery.businessId = req.businessId;

      const store = await Store.findOne(storeQuery).select('_id businessId').lean();
      if (!store) {
        // If this came ONLY from a stale ambient X-Store-Id header after switching businesses,
        // auto-heal to a valid active store inside req.businessId instead of trapping the user in 403s.
        // Explicit query/body/param storeId mismatches are still strictly denied.
        if (isImplicitHeaderOnly && req.businessId) {
          const fallbackQuery = { businessId: req.businessId, isActive: true };
          if (!isAllStoreRole && accessible.size > 0) {
            fallbackQuery._id = { $in: Array.from(accessible) };
          }
          const fallbackStore = await Store.findOne(fallbackQuery)
            .sort({ createdAt: 1 })
            .select('_id')
            .lean();
          req.activeStoreId = fallbackStore?._id || null;
          return next();
        }
        return denyWithDiagnostic(res, {
          status: 403,
          code: AUTH_DENIAL_CODES.STORE_ACCESS_DENIED,
          message: 'Store not found in the active business or inactive',
          req,
          details: { requestedStoreId: String(requested) },
        });
      }

      if (!isAllStoreRole && !accessible.has(String(requested))) {
        return denyWithDiagnostic(res, {
          status: 403,
          code: AUTH_DENIAL_CODES.STORE_ACCESS_DENIED,
          message: 'You do not have access to this store',
          req,
          details: { requestedStoreId: String(requested) },
        });
      }

      req.activeStoreId = store._id;
      return next();
    }

    req.activeStoreId =
      req.user.currentStoreId?._id ||
      req.user.currentStoreId ||
      req.user.storeId?._id ||
      req.user.storeId ||
      null;

    return next();
  } catch (error) {
    console.error('[storeContext] resolution failed:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to resolve store context',
    });
  }
};
