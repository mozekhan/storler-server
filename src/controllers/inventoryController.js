// controllers/inventoryController.js
const InventoryService = require('../services/inventoryService');

/**
 * Get inventory list
 */
exports.getInventory = async (req, res) => {
  try {
    const baseUser = req.user?.toObject ? req.user.toObject() : { ...req.user };
    const ctxUser = {
      ...baseUser,
      businessId: req.businessId || baseUser.businessId || baseUser.currentBusinessId || null,
      activeStoreId: req.activeStoreId || null,
    };
    const result = await InventoryService.getInventory(req.query, ctxUser);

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
    const { productId, quantity, reason, storeId: explicitStoreId } = req.body;

    if (!reason) {
      return res.status(400).json({
        success: false,
        message: 'Reason is required for stock adjustment'
      });
    }

    const storeId = explicitStoreId || req.activeStoreId;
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
 * Update warehouse location (aisle/shelf/bin/zone) and optional reorderPoint
 * PATCH /api/inventory/:id/location
 */
exports.updateLocation = async (req, res) => {
  try {
    const Inventory = require('../models/Inventory');
    const AuditLog = require('../models/AuditLog');
    const { aisle, shelf, bin, zone, reorderPoint } = req.body || {};

    const inv = await Inventory.findOne({
      _id: req.params.id,
      ...(req.businessId ? { businessId: req.businessId } : {}),
    });

    if (!inv) {
      return res.status(404).json({
        success: false,
        message: 'Inventory record not found',
      });
    }

    const before = {
      warehouseLocation: inv.warehouseLocation,
      reorderPoint: inv.reorderPoint,
    };

    inv.warehouseLocation = {
      ...(inv.warehouseLocation?.toObject ? inv.warehouseLocation.toObject() : inv.warehouseLocation || {}),
      ...(aisle !== undefined ? { aisle: String(aisle).trim() } : {}),
      ...(shelf !== undefined ? { shelf: String(shelf).trim() } : {}),
      ...(bin !== undefined ? { bin: String(bin).trim() } : {}),
      ...(zone !== undefined ? { zone: String(zone).trim() } : {}),
    };

    if (reorderPoint !== undefined && reorderPoint !== '' && !Number.isNaN(Number(reorderPoint))) {
      inv.reorderPoint = Math.max(0, Number(reorderPoint));
    }

    await inv.save();

    AuditLog.create({
      businessId: inv.businessId || req.businessId,
      storeId: inv.storeId,
      actorId: req.user._id,
      actorRole: req.user.role,
      action: 'UPDATE',
      resourceType: 'Inventory',
      resourceId: inv._id,
      details: {
        before,
        after: {
          warehouseLocation: inv.warehouseLocation,
          reorderPoint: inv.reorderPoint,
        },
        metadata: {
          action: 'update_warehouse_location',
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        },
      },
    }).catch(() => {});

    res.json({
      success: true,
      data: inv,
      message: 'Warehouse location updated successfully',
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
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
    const storeId = req.query.storeId || req.activeStoreId;
    if (!storeId) {
      return res.status(400).json({
        success: false,
        message: 'Store context required. Select a store first.',
      });
    }

    const inventory = await InventoryService.getInventoryByProduct(
      productId,
      storeId,
      req.businessId || null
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