// middleware/storeContext.js
const Store = require('../models/Store');

module.exports = async function storeContext(req, res, next) {
  if (!req.user) return next();

  try {
    const requested =
      req.query.storeId ||
      req.body?.storeId ||
      req.headers['x-store-id'] ||
      req.params.storeId ||
      null;

    if (req.user.role === 'SUPER_ADMIN') {
      if (!requested) {
        req.activeStoreId = null;
        return next();
      }
      const store = await Store.findOne({ _id: requested, isActive: true }).select('_id');
      if (!store) {
        return res.status(404).json({
          success: false,
          message: 'Store not found or inactive',
        });
      }
      req.activeStoreId = store._id;
      return next();
    }

    // Non-SUPER_ADMIN: only their accessible stores
    const accessible = new Set();
    if (req.user.storeId) accessible.add(String(req.user.storeId._id || req.user.storeId));
    for (const s of req.user.assignedStores || []) {
      accessible.add(String(s._id || s));
    }

    // ✅ Phase 3: also honour BusinessMembership.storeAccess
    if (req.businessMembership?.storeAccess) {
      for (const s of req.businessMembership.storeAccess) {
        accessible.add(String(s._id || s));
      }
    }

    // OWNER/ADMIN with empty storeAccess = all stores in the business
    const hasAllStoreAccess =
      req.businessMembership &&
      req.businessMembership.storeAccess?.length === 0 &&
      ['OWNER', 'ADMIN'].includes(req.businessMembership.role);

    if (requested && !accessible.has(String(requested)) && !hasAllStoreAccess) {
      return res.status(403).json({
        success: false,
        message: 'You do not have access to this store',
      });
    }

    req.activeStoreId =
      requested ||
      req.user.currentStoreId?._id ||
      req.user.currentStoreId ||
      req.user.storeId?._id ||
      req.user.storeId ||
      null;   // ✅ null is OK — the handler decides if it's required

    
    return next();
  } catch (error) {
    console.error('[storeContext] resolution failed:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to resolve store context',
    });
  }
};