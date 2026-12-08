// middleware/storeContext.js
const mongoose = require('mongoose');
const Store = require('../models/Store');
const { isBusinessOwnerRole } = require('../config/roles');
const { AUTH_DENIAL_CODES, denyWithDiagnostic } = require('../utils/authDiagnostics');

module.exports = async function storeContext(req, res, next) {
  if (!req.user) return next();

  try {
    // Query parameter takes precedence over header so consolidated BI views (`?storeId=all`)
    // are not shadowed by an X-Store-Id header stored in browser localStorage.
    const rawRequested =
      req.query.storeId ||
      req.body?.storeId ||
      req.params?.storeId ||
      req.headers['x-store-id'] ||
      null;

    // Handle consolidated multi-store requests cleanly (`storeId=all`)
    if (rawRequested && String(rawRequested).toLowerCase() === 'all') {
      req.activeStoreId = null;
      req.consolidatedStoreRequested = true;
      return next();
    }

    const requested = rawRequested;

    const membership = req.businessMembership;
    const isOwner =
      membership?.role === 'OWNER' ||
      isBusinessOwnerRole(req.user.role) ||
      req.user.effectiveBusinessRole === 'BUSINESS_OWNER';
    const isAllStoreRole =
      isOwner ||
      (membership?.role === 'ADMIN' &&
        (!membership.storeAccess || membership.storeAccess.length === 0));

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
