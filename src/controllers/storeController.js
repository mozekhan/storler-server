// ============================================================
// controllers/storeController.js - Store management controller
// ============================================================

const StoreService = require('../services/storeService');
const { AppError } = require('../middleware/errorHandler');

/**
 * Create a new store
 */
exports.createStore = async (req, res) => {
  try {
      const businessId = req.businessId;
       if (!businessId) {
         return res.status(400).json({
           success: false,
           message: 'Business context required',
         });
       }

    const store = await StoreService.createStore(
      req.body,
      req.user._id,
      businessId,
      req.ip,
      req.headers['user-agent']
    );

    // Sync user's primary/current store & auto-complete onboarding once business + store exist
    try {
      const User = require('../models/User');
      const Business = require('../models/Business');
      const user = await User.findById(req.user._id);
      if (user) {
        let dirty = false;
        if (!user.storeId) { user.storeId = store._id; dirty = true; }
        if (!user.currentStoreId) { user.currentStoreId = store._id; dirty = true; }
        if (!user.currentBusinessId) { user.currentBusinessId = businessId; dirty = true; }
        if (user.onboardingStep !== 'completed') {
          user.onboardingStep = 'completed';
          dirty = true;
        }
        if (dirty) await user.save();
      }
      await Business.updateOne(
        { _id: businessId, onboardingStep: { $ne: 'completed' } },
        { $set: { onboardingStep: 'completed' } },
      );
    } catch (syncErr) {
      console.warn('[storeController.createStore] onboarding sync warning:', syncErr.message);
    }

    res.status(201).json({
      success: true,
      data: store,
      message: 'Store created successfully'
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Get stores list
 */
exports.getStores = async (req, res) => {
  try {
    const result = await StoreService.getStores(req.query, req.user, req.businessId);

    res.json({
      success: true,
      data: result
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Get store by ID
 */
exports.getStoreById = async (req, res) => {
  try {
    const { id } = req.params;
    const store = await StoreService.getStoreById(id, req.user, req.businessId);

    res.json({
      success: true,
      data: store
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Update store
 */
exports.updateStore = async (req, res) => {
  try {
    const { id } = req.params;
    const store = await StoreService.updateStore(
      id,
      req.body,
      req.user._id,
      req.ip,
      req.headers['user-agent'],
      req.businessId
    );

    res.json({
      success: true,
      data: store,
      message: 'Store updated successfully'
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Delete (deactivate) store
 */
exports.deleteStore = async (req, res) => {
  try {
    const { id } = req.params;
    const store = await StoreService.deleteStore(
      id,
      req.user._id,
      req.ip,
      req.headers['user-agent']
    );

    res.json({
      success: true,
      data: store,
      message: 'Store deactivated successfully'
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Get store statistics
 */
// exports.getStoreStats = async (req, res) => {
//   try {
//     const { id } = req.params;
    
//     // Check access
//     await StoreService.validateStoreAccess(id, req.user);
    
//     // const stats = await StoreService.getStoreStats(id);
//     const stats = await StoreService.getStoreStats(id, req.user);

//     res.json({
//       success: true,
//       data: stats
//     });
//   } catch (error) {
//     res.status(error.statusCode || 500).json({
//       success: false,
//       message: error.message
//     });
//   }
// };

// controllers/storeController.js

/**
 * Get store statistics
 */
exports.getStoreStats = async (req, res) => {
  try {
    const { id } = req.params;
    // Enforce fail-closed business boundary check before returning store stats
    await StoreService.getStoreById(id, req.user, req.businessId);

    const stats = await StoreService.getStoreStats(id, req.user);

    res.json({
      success: true,
      data: stats,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Get store options for dropdowns (strictly scoped to req.businessId)
 */
exports.getStoreOptions = async (req, res) => {
  try {
    const options = await StoreService.getStoreOptions(req.user, req.businessId);

    res.json({
      success: true,
      data: options
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Get store by code (strictly scoped to req.businessId)
 */
exports.getStoreByCode = async (req, res) => {
  try {
    const { code } = req.params;
    const store = await StoreService.getStoreByCode(code, req.businessId);

    res.json({
      success: true,
      data: store
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message
    });
  }
};