// services/warehouseService.js - Fixed version

const Transaction = require('../models/Transaction');
const Inventory = require('../models/Inventory');
const Product = require('../models/Product');
const StockMovement = require('../models/StockMovement');
const BaseService = require('./baseService');
const NotificationService = require('./notificationService');
const { AppError } = require('../middleware/errorHandler');
const { assertSameBusiness, assertTenantAccess, resolveBusinessId } = require('../utils/tenantAssert');

class WarehouseService extends BaseService {
  /**
   * Release stock for a transaction
   */
  async releaseStock(transactionId, userId, releasedItems, ip, userAgent, expectedBusinessId = null) {
    // Delegate to TransactionService.releaseStock so partial releases, remaining quantities,
    // release receipts, and inventory deductions stay 100% consistent across all endpoints.
    const TransactionService = require('./transactionService');
    return TransactionService.releaseStock(
      transactionId,
      userId,
      releasedItems,
      ip,
      userAgent,
      expectedBusinessId,
    );
  }

  /**
   * Process individual item release
   */
  async _processItemRelease(productId, quantity, storeId, userId) {
    const inventory = await Inventory.findOne({
      productId,
      storeId
    });

    if (!inventory) {
      throw new AppError(`Inventory not found for product ${productId}`, 404);
    }

    if (inventory.quantity < quantity) {
      throw new AppError(
        `Insufficient stock for product ${productId}. Available: ${inventory.quantity}, Requested: ${quantity}`,
        400
      );
    }

    // Deduct stock
    const beforeQuantity = inventory.quantity;
    inventory.quantity -= quantity;
    inventory.reservedQuantity = Math.max(0, (inventory.reservedQuantity || 0) - quantity);
    inventory.lastSoldAt = new Date();
    await inventory.save();

    const product = await Product.findById(productId);
    const unitCost = inventory.averageCost || product?.costPrice || 0;
    await StockMovement.create({
      businessId: inventory.businessId,
      storeId,
      productId,
      inventoryId: inventory._id,
      type: 'SALE_RELEASE',
      quantityDelta: -quantity,
      beforeQuantity,
      afterQuantity: inventory.quantity,
      unitCost,
      totalCost: -(unitCost * quantity),
      referenceType: 'Transaction',
      reason: 'Warehouse release',
      performedBy: userId,
    }).catch(() => {});

    // Log inventory movement
    await this.auditLog(
      userId,
      'WAREHOUSE_STAFF',
      'UPDATE',
      'Inventory',
      inventory._id,
      storeId,
      {
        before: { quantity: beforeQuantity, reservedQuantity: beforeQuantity },
        after: { quantity: inventory.quantity, reservedQuantity: inventory.reservedQuantity },
        metadata: {
          action: 'RELEASE_STOCK',
          productId,
          quantityReleased: quantity
        }
      },
      'INFO'
    );

    // Check low stock
    if (inventory.quantity <= inventory.reorderPoint && product) {
      await NotificationService.sendLowStockNotification(product, inventory);
    }

    return {
      productId,
      quantity,
      inventoryId: inventory._id,
      newQuantity: inventory.quantity,
      newReservedQuantity: inventory.reservedQuantity
    };
  }

  /**
   * Complete transaction (mark as completed)
   */
  async completeTransaction(transactionId, userId, ip, userAgent, expectedBusinessId = null) {
    const transaction = await Transaction.findById(transactionId);
    if (!transaction) {
      throw new AppError('Transaction not found', 404);
    }

    assertSameBusiness(
      transaction,
      expectedBusinessId,
      'Access denied across business boundaries',
    );

    if (transaction.status !== 'RELEASED' && transaction.status !== 'RELEASE_QR') {
      throw new AppError(`Transaction not ready for completion. Current status: ${transaction.status}`, 400);
    }

    transaction.finalInvoicePrinted = true;
    transaction.status = 'COMPLETED';
    transaction.completedAt = new Date();
    transaction.completedBy = userId;
    await transaction.save();

    await this.auditLog(
      userId,
      'WAREHOUSE_STAFF',
      'UPDATE',
      'Transaction',
      transaction._id,
      transaction.storeId,
      {
        after: { status: 'COMPLETED' },
        metadata: { ipAddress: ip, userAgent }
      },
      'INFO'
    );

    await NotificationService.sendTransactionNotification(transaction, 'completed');

    return transaction;
  }

  /**
   * Get warehouse dashboard stats - FIXED
   */
  async getWarehouseStats(storeId, businessId = null) {
    try {
      // Build filter for store / business
      const storeFilter = {};
      if (businessId) storeFilter.businessId = businessId;
      if (storeId) storeFilter.storeId = storeId;
      
      // Get pending releases - check for multiple possible statuses including partial releases
      const pendingReleases = await Transaction.countDocuments({
        ...storeFilter,
        status: { $in: ['PAID', 'PAYMENT_QR', 'PARTIALLY_RELEASED'] },
        warehouseStatus: { $ne: 'RELEASED' }
      });

      // Get total products
      const totalProducts = await Product.countDocuments({
        ...storeFilter,
        isActive: true
      });

      // Get total inventory value (joined with Product unitPrice and costPrice)
      const inventoryAggregation = await Inventory.aggregate([
        { $match: storeFilter },
        {
          $lookup: {
            from: 'products',
            localField: 'productId',
            foreignField: '_id',
            as: 'product',
          },
        },
        { $unwind: { path: '$product', preserveNullAndEmptyArrays: true } },
        {
          $group: {
            _id: null,
            totalStock: { $sum: '$quantity' },
            totalValue: {
              $sum: {
                $multiply: ['$quantity', { $ifNull: ['$product.unitPrice', 0] }],
              },
            },
            totalCostValue: {
              $sum: {
                $multiply: ['$quantity', { $ifNull: ['$product.costPrice', 0] }],
              },
            },
          },
        },
      ]);

      // Get total inventory from direct count
      const totalInventoryItems = await Inventory.countDocuments(storeFilter);

      // Get low stock items - FIXED with proper comparison
      const lowStockItems = await Inventory.countDocuments({
        ...storeFilter,
        $expr: { $lte: ['$quantity', '$reorderPoint'] }
      });

      // Get out of stock items
      const outOfStockItems = await Inventory.countDocuments({
        ...storeFilter,
        quantity: { $eq: 0 }
      });

      // Get recent transactions
      const recentTransactions = await Transaction.find({
        ...storeFilter,
        status: { $in: ['RELEASED', 'COMPLETED', 'PAYMENT_QR', 'PARTIALLY_RELEASED'] }
      })
        .sort({ updatedAt: -1 })
        .limit(10)
        .populate('salesAttendantId', 'firstName lastName')
        .populate('warehouseStaffId', 'firstName lastName')
        .populate('financeAttendantId', 'firstName lastName')
        .lean();

      // Get release queue details
      const releaseQueue = await Transaction.find({
        ...storeFilter,
        status: { $in: ['PAID', 'PAYMENT_QR', 'PARTIALLY_RELEASED'] },
        warehouseStatus: { $ne: 'RELEASED' }
      })
        .populate({
          path: 'items',
          populate: { path: 'productId', select: 'name sku unitPrice taxRate' }
        })
        .sort({ createdAt: 1 })
        .limit(20)
        .lean();

      const totalInventory = inventoryAggregation[0]?.totalStock || 0;
      const totalInventoryValue = inventoryAggregation[0]?.totalValue || 0;

      return {
        pendingReleases,
        totalProducts,
        totalInventory,
        totalInventoryValue,
        totalInventoryItems,
        lowStockItems,
        outOfStockItems,
        recentTransactions,
        releaseQueue,
        stats: {
          pendingReleases,
          totalProducts,
          totalInventory,
          totalInventoryValue,
          lowStockItems,
          outOfStockItems
        }
      };
    } catch (error) {
      console.error('Error getting warehouse stats:', error);
      // Return default values to prevent frontend crash
      return {
        pendingReleases: 0,
        totalProducts: 0,
        totalInventory: 0,
        totalInventoryValue: 0,
        totalInventoryItems: 0,
        lowStockItems: 0,
        outOfStockItems: 0,
        recentTransactions: [],
        releaseQueue: [],
        stats: {
          pendingReleases: 0,
          totalProducts: 0,
          totalInventory: 0,
          totalInventoryValue: 0,
          lowStockItems: 0,
          outOfStockItems: 0
        }
      };
    }
  }

  /**
   * Get transaction for warehouse processing
   */
  async getTransactionForWarehouse(transactionId, user) {
    const transaction = await Transaction.findById(transactionId)
      .populate({
        path: 'items',
        populate: { path: 'productId', select: 'name sku unitPrice taxRate' }
      })
      .populate('salesAttendantId', 'firstName lastName email')
      .populate('financeAttendantId', 'firstName lastName email')
      .lean();

    if (!transaction) {
      throw new AppError('Transaction not found', 404);
    }

    // Strict fail-closed business + store access check across all roles
    assertTenantAccess(transaction, user);

    // Get inventory status for each item
    const itemsWithInventory = await Promise.all(
      transaction.items.map(async (item) => {
        const productId = item.productId?._id || item.productId;
        const inventory = await Inventory.findOne({
          productId: productId,
          storeId: transaction.storeId
        }).lean();

        return {
          ...item,
          inventory: inventory ? {
            available: inventory.quantity || 0,
            reserved: inventory.reservedQuantity || 0,
            reorderPoint: inventory.reorderPoint || 0,
            warehouseLocation: inventory.warehouseLocation || {}
          } : {
            available: 0,
            reserved: 0,
            reorderPoint: 0,
            warehouseLocation: {}
          }
        };
      })
    );

    return {
      ...transaction,
      items: itemsWithInventory
    };
  }

  /**
   * Get warehouse transactions with filters
   */
  async getWarehouseTransactions(query, user) {
    const {
      page = 1,
      limit = 20,
      status,
      startDate,
      endDate,
      search
    } = query;

    const bizId = resolveBusinessId(user);
    if (!bizId) {
      throw new AppError('Business context is required', 403);
    }
    const filter = { businessId: bizId };

    const effectiveRole = user.effectiveBusinessRole || user.role;
    const isOwner = effectiveRole === 'SUPER_ADMIN' || effectiveRole === 'BUSINESS_OWNER';
    if (!isOwner) {
      filter.storeId = user.activeStoreId || user.storeId?._id || user.storeId;
    }

    // Only warehouse-related statuses
    if (status) {
      filter.status = status;
    } else {
      filter.status = {
        $in: ['PAID', 'PAYMENT_QR', 'PARTIALLY_RELEASED', 'RELEASED', 'RELEASE_QR', 'COMPLETED']
      };
    }

    if (startDate || endDate) {
      filter.createdAt = {};
      if (startDate) filter.createdAt.$gte = new Date(startDate);
      if (endDate) filter.createdAt.$lte = new Date(endDate);
    }

    if (search) {
      filter.$or = [
        { transactionNumber: { $regex: search, $options: 'i' } },
        { finalInvoiceNumber: { $regex: search, $options: 'i' } }
      ];
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [transactions, total] = await Promise.all([
      Transaction.find(filter)
        .populate('salesAttendantId', 'firstName lastName email')
        .populate('financeAttendantId', 'firstName lastName email')
        .populate('warehouseStaffId', 'firstName lastName email')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit))
        .lean(),
      Transaction.countDocuments(filter)
    ]);

    return {
      transactions,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit))
      }
    };
  }

  /**
   * Get inventory item details for warehouse
   */
  async getWarehouseInventoryItem(productId, storeId, user) {
    const effectiveRole = user.effectiveBusinessRole || user.role;
    const isOwner = effectiveRole === 'SUPER_ADMIN' || effectiveRole === 'BUSINESS_OWNER';
    const bizId = user.businessId || user.currentBusinessId;

    if (!isOwner) {
      const allowedStores = new Set();
      if (user.activeStoreId) allowedStores.add(String(user.activeStoreId._id || user.activeStoreId));
      if (user.storeId) allowedStores.add(String(user.storeId._id || user.storeId));
      for (const s of user.assignedStores || []) allowedStores.add(String(s._id || s));
      if (!storeId || !allowedStores.has(String(storeId))) {
        throw new AppError('Access denied', 403);
      }
    }

    const invQuery = { productId, storeId };
    if (bizId) invQuery.businessId = bizId;

    const inventory = await Inventory.findOne(invQuery)
      .populate('productId');

    if (!inventory) {
      throw new AppError('Inventory not found', 404);
    }

    // Get location details
    const location = inventory.warehouseLocation || {};

    return {
      ...inventory.toObject(),
      locationDetails: {
        aisle: location.aisle || 'N/A',
        shelf: location.shelf || 'N/A',
        bin: location.bin || 'N/A'
      },
      availableQuantity: inventory.quantity - (inventory.reservedQuantity || 0)
    };
  }

  /**
   * Bulk update inventory locations
   */
  async bulkUpdateLocations(updates, userId, storeId, ip, userAgent) {
    if (!Array.isArray(updates) || updates.length === 0) {
      throw new AppError('Updates array is required', 400);
    }

    const results = [];
    const errors = [];

    for (const update of updates) {
      try {
        const { productId, location } = update;

        if (!productId) {
          errors.push({
            productId: 'unknown',
            error: 'Product ID is required'
          });
          continue;
        }

        const inventory = await Inventory.findOne({ 
          productId, 
          storeId: storeId || update.storeId 
        });
        
        if (!inventory) {
          errors.push({
            productId,
            error: 'Inventory not found'
          });
          continue;
        }

        const before = inventory.toObject();
        inventory.warehouseLocation = {
          aisle: location?.aisle || inventory.warehouseLocation?.aisle || '',
          shelf: location?.shelf || inventory.warehouseLocation?.shelf || '',
          bin: location?.bin || inventory.warehouseLocation?.bin || ''
        };
        await inventory.save();

        await this.auditLog(
          userId,
          'WAREHOUSE_STAFF',
          'UPDATE',
          'Inventory',
          inventory._id,
          storeId,
          {
            before: { warehouseLocation: before.warehouseLocation },
            after: { warehouseLocation: inventory.warehouseLocation },
            metadata: { ipAddress: ip, userAgent }
          },
          'INFO'
        );

        results.push({
          productId,
          location: inventory.warehouseLocation,
          success: true
        });
      } catch (error) {
        errors.push({
          productId: update.productId || 'unknown',
          error: error.message
        });
      }
    }

    return {
      results,
      errors,
      totalProcessed: results.length,
      totalErrors: errors.length
    };
  }

  /**
   * Get release queue for warehouse
   */
  async getReleaseQueue(storeId, limit = 20, businessId = null) {
    const filter = {
      $or: [
        {
          status: { $in: ['PAID', 'PAYMENT_QR'] },
          warehouseStatus: { $ne: 'RELEASED' },
        },
        {
          status: 'PARTIALLY_RELEASED',
        },
      ],
    };

    if (businessId) {
      filter.businessId = businessId;
    }
    if (storeId) {
      filter.storeId = storeId;
    }

    const transactions = await Transaction.find(filter)
      .populate({
        path: 'items',
        populate: { path: 'productId', select: 'name sku unitPrice taxRate' }
      })
      .populate('salesAttendantId', 'firstName lastName email')
      .populate('financeAttendantId', 'firstName lastName email')
      .sort({ updatedAt: -1, createdAt: 1 })
      .limit(limit)
      .lean();

    // Get inventory availability & remaining release quantities for each item
    const transactionsWithInventory = await Promise.all(
      transactions.map(async (transaction) => {
        const itemsWithStock = await Promise.all(
          transaction.items.map(async (item) => {
            const productId = item.productId?._id || item.productId;
            const inventory = await Inventory.findOne({
              productId: productId,
              storeId: transaction.storeId
            }).lean();

            const orderedQty = Number(item.quantity || 0);
            const releasedQty = Number(item.releasedQuantity || 0);
            const remainingQty = Math.max(0, orderedQty - releasedQty);

            return {
              ...item,
              releasedQuantity: releasedQty,
              remainingQuantity: remainingQty,
              inventoryAvailable: inventory?.quantity || 0,
              inventoryReserved: inventory?.reservedQuantity || 0,
              hasStock: remainingQty === 0 || (inventory?.quantity || 0) > 0
            };
          })
        );

        const totalPurchasedQty = itemsWithStock.reduce((s, i) => s + Number(i.quantity || 0), 0);
        const totalReleasedQty = itemsWithStock.reduce((s, i) => s + Number(i.releasedQuantity || 0), 0);
        const remainingTotalQty = Math.max(0, totalPurchasedQty - totalReleasedQty);

        return {
          ...transaction,
          items: itemsWithStock,
          totalPurchasedQty,
          totalReleasedQty,
          remainingTotalQty,
          isPartialRelease:
            transaction.status === 'PARTIALLY_RELEASED' ||
            (totalReleasedQty > 0 && remainingTotalQty > 0),
          allItemsAvailable: itemsWithStock.every(item => item.hasStock)
        };
      })
    );

    return transactionsWithInventory;
  }
}

module.exports = new WarehouseService();