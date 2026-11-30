// controllers/inventoryController.js
const InventoryService = require('../services/inventoryService');

/**
 * Get inventory list
 */
exports.getInventory = async (req, res) => {
  try {
    const result = await InventoryService.getInventory(req.query, req.user);

    res.json({
      success: true,
      data: result
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Adjust stock
 */
exports.adjustStock = async (req, res) => {
  try {
    const { productId, quantity, reason } = req.body;

    if (!reason) {
      return res.status(400).json({
        success: false,
        message: 'Reason is required for stock adjustment'
      });
    }

    // ✅ FIX: Get storeId based on user role
  // ✅ Round 15/19: storeContext middleware resolved this for us.
    const storeId = req.activeStoreId;
    if (!storeId) {
      return res.status(400).json({
        success: false,
        message: 'Store context required. Select a store first.',
      });
    }

    const result = await InventoryService.adjustStock(
      productId,
      storeId,
      quantity,
      reason,
      req.user._id,
      req.ip,
      req.headers['user-agent']
    );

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
 * Bulk adjust stock
 */
exports.bulkAdjustStock = async (req, res) => {
  try {
    const { adjustments } = req.body;

    if (!Array.isArray(adjustments) || adjustments.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Adjustments array is required'
      });
    }

    // ✅ FIX: Get storeId based on user role
       // ✅ Round 15/19: storeContext middleware resolved this for us.
    const storeId = req.activeStoreId;
    if (!storeId) {
      return res.status(400).json({
        success: false,
        message: 'Store context required. Select a store first.',
      });
    }

    const result = await InventoryService.bulkAdjustStock(
      adjustments,
      req.user._id,
      storeId,
      req.ip,
      req.headers['user-agent']
    );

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
 * Get low stock items
 */
exports.getLowStockItems = async (req, res) => {
  try {
    // ✅ FIX: Get storeId based on user role
        // ✅ Round 15/19: storeContext middleware resolved this for us.
    const storeId = req.activeStoreId;
    if (!storeId) {
      return res.status(400).json({
        success: false,
        message: 'Store context required. Select a store first.',
      });
    }

    const items = await InventoryService.getLowStockItems(storeId);

    res.json({
      success: true,
      data: items
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Get inventory summary
 */
exports.getInventorySummary = async (req, res) => {
  try {
    // ✅ FIX: Get storeId based on user role
       // ✅ Round 15/19: storeContext middleware resolved this for us.
    const storeId = req.activeStoreId;
    if (!storeId) {
      return res.status(400).json({
        success: false,
        message: 'Store context required. Select a store first.',
      });
    }

    const summary = await InventoryService.getInventorySummary(storeId);

    res.json({
      success: true,
      data: summary
    });
  } catch (error) {
    console.error('Get inventory summary error:', error);
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Get inventory by product
 */
exports.getInventoryByProduct = async (req, res) => {
  try {
    const { productId } = req.params;

    // ✅ FIX: Get storeId based on user role
        // ✅ Round 15/19: storeContext middleware resolved this for us.
    const storeId = req.activeStoreId;
    if (!storeId) {
      return res.status(400).json({
        success: false,
        message: 'Store context required. Select a store first.',
      });
    }

    const inventory = await InventoryService.getInventoryByProduct(
      productId,
      storeId
    );

    res.json({
      success: true,
      data: inventory
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message
    });
  }
};