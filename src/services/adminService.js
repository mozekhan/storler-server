const mongoose = require('mongoose');
const User = require('../models/User');
const BusinessMembership = require('../models/BusinessMembership');
const Store = require('../models/Store');
const Transaction = require('../models/Transaction');
const Product = require('../models/Product');
const Inventory = require('../models/Inventory');
const AuditLog = require('../models/AuditLog');
const BaseService = require('./baseService');
const { AppError } = require('../middleware/errorHandler');
const crypto = require('crypto');

class AdminService extends BaseService {
  /**
   * Get business-scoped system statistics
   */
  async getSystemStats(businessId, storeId = null) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);

    const bizFilter = businessId ? { businessId: new mongoose.Types.ObjectId(businessId) } : {};
    const storeFilter = storeId ? { ...bizFilter, storeId: new mongoose.Types.ObjectId(storeId) } : bizFilter;
    const storeDocFilter = storeId
      ? { ...bizFilter, _id: new mongoose.Types.ObjectId(storeId), isActive: true }
      : { ...bizFilter, isActive: true };

    const [
      totalUsers,
      totalStores,
      totalProducts,
      totalTransactions,
      completedTransactions,
      pendingTransactions,
      todayRevenue,
      monthRevenue,
      totalRevenue,
      inventoryStats
    ] = await Promise.all([
      businessId
        ? BusinessMembership.countDocuments({ ...bizFilter, status: 'ACTIVE' })
        : User.countDocuments({ isActive: true }),
      Store.countDocuments(storeDocFilter),
      Product.countDocuments({ ...storeFilter, isActive: true }),
      Transaction.countDocuments(storeFilter),
      Transaction.countDocuments({ ...storeFilter, status: 'COMPLETED' }),
      Transaction.countDocuments({
        ...storeFilter,
        status: { $in: ['PENDING', 'SALES_QR', 'PAYMENT_QR'] }
      }),
      Transaction.aggregate([
        {
          $match: {
            ...storeFilter,
            status: 'COMPLETED',
            createdAt: { $gte: today }
          }
        },
        { $group: { _id: null, total: { $sum: '$totalAmount' } } }
      ]),
      Transaction.aggregate([
        {
          $match: {
            ...storeFilter,
            status: 'COMPLETED',
            createdAt: { $gte: monthStart }
          }
        },
        { $group: { _id: null, total: { $sum: '$totalAmount' } } }
      ]),
      Transaction.aggregate([
        { $match: { ...storeFilter, status: 'COMPLETED' } },
        { $group: { _id: null, total: { $sum: '$totalAmount' } } }
      ]),
      Inventory.aggregate([
        { $match: storeFilter },
        {
          $group: {
            _id: null,
            totalItems: { $sum: '$quantity' },
            lowStockCount: {
              $sum: {
                $cond: [{ $lte: ['$quantity', '$reorderPoint'] }, 1, 0]
              }
            },
            outOfStockCount: {
              $sum: {
                $cond: [{ $eq: ['$quantity', 0] }, 1, 0]
              }
            }
          }
        }
      ])
    ]);

    return {
      users: totalUsers,
      stores: totalStores,
      products: totalProducts,
      transactions: {
        total: totalTransactions,
        completed: completedTransactions,
        pending: pendingTransactions
      },
      revenue: {
        today: todayRevenue[0]?.total || 0,
        thisMonth: monthRevenue[0]?.total || 0,
        allTime: totalRevenue[0]?.total || 0
      },
      inventory: inventoryStats[0] || {
        totalItems: 0,
        lowStockCount: 0,
        outOfStockCount: 0
      }
    };
  }

  /**
   * Get store-specific statistics
   */
    async getStoreStats(storeId, user) {
    // ✅ Phase 3: business-scoped access check
    if (user.role !== 'SUPER_ADMIN' &&
        storeId.toString() !== user.storeId?.toString()) {
      throw new AppError('Access denied', 403);
    }

    // Verify the store belongs to the user's business
    const store = await Store.findOne({ _id: storeId, businessId: user.businessId });
    if (!store) {
      throw new AppError('Store not found in your business', 404);
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);

    const [
      totalUsers,
      totalProducts,
      totalTransactions,
      completedTransactions,
      pendingTransactions,
      todayRevenue,
      monthRevenue,
      inventoryStats
    ] = await Promise.all([
      User.countDocuments({ storeId, isActive: true }),
      Product.countDocuments({ storeId, isActive: true }),
      Transaction.countDocuments({ storeId }),
      Transaction.countDocuments({ storeId, status: 'COMPLETED' }),
      Transaction.countDocuments({
        storeId,
        status: { $in: ['PENDING', 'SALES_QR', 'PAYMENT_QR'] }
      }),
      Transaction.aggregate([
        {
          $match: {
            storeId,
            status: 'COMPLETED',
            createdAt: { $gte: today }
          }
        },
        { $group: { _id: null, total: { $sum: '$totalAmount' } } }
      ]),
      Transaction.aggregate([
        {
          $match: {
            storeId,
            status: 'COMPLETED',
            createdAt: { $gte: monthStart }
          }
        },
        { $group: { _id: null, total: { $sum: '$totalAmount' } } }
      ]),
      Inventory.aggregate([
        { $match: { storeId } },
        {
          $group: {
            _id: null,
            totalItems: { $sum: '$quantity' },
            lowStockCount: {
              $sum: {
                $cond: [{ $lte: ['$quantity', '$reorderPoint'] }, 1, 0]
              }
            },
            outOfStockCount: {
              $sum: {
                $cond: [{ $eq: ['$quantity', 0] }, 1, 0]
              }
            }
          }
        }
      ])
    ]);

    return {
      store,
      users: totalUsers,
      products: totalProducts,
      transactions: {
        total: totalTransactions,
        completed: completedTransactions,
        pending: pendingTransactions
      },
      revenue: {
        today: todayRevenue[0]?.total || 0,
        thisMonth: monthRevenue[0]?.total || 0
      },
      inventory: inventoryStats[0] || {
        totalItems: 0,
        lowStockCount: 0,
        outOfStockCount: 0
      }
    };
  }

  /**
   * Get activity logs with filters
   */
  async getActivityLogs(query, user) {
    const {
      page = 1,
      limit = 50,
      action,
      resourceType,
      severity,
      startDate,
      endDate,
      storeId,
      actorId
    } = query;

    const filter = { businessId: user.businessId };      // ✅ Phase 3

    // Check access
    if (user.role !== 'SUPER_ADMIN') {
      filter.storeId = user.storeId;
    } else if (storeId) {
      filter.storeId = storeId;
    }

    if (action) filter.action = action;
    if (resourceType) filter.resourceType = resourceType;
    if (severity) filter.severity = severity;
    if (actorId) filter.actorId = actorId;

    if (startDate || endDate) {
      filter.timestamp = {};
      if (startDate) filter.timestamp.$gte = new Date(startDate);
      if (endDate) filter.timestamp.$lte = new Date(endDate);
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [logs, total] = await Promise.all([
      AuditLog.find(filter)
        .populate('actorId', 'firstName lastName email role')
        .populate('storeId', 'name code')
        .sort({ timestamp: -1 })
        .skip(skip)
        .limit(parseInt(limit)),
      AuditLog.countDocuments(filter)
    ]);

    return {
      logs,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit))
      }
    };
  }

  /**
   * Verify system integrity (business-scoped)
   */
  async verifySystemIntegrity(businessId = null) {
    const [auditLogs, transactions, inventory] = await Promise.all([
      this._verifyAuditIntegrity(businessId),
      this._verifyTransactionIntegrity(businessId),
      this._verifyInventoryIntegrity(businessId)
    ]);

    return {
      auditLogs,
      transactions,
      inventory,
      timestamp: new Date()
    };
  }

  /**
   * Verify audit log integrity
   */
  async _verifyAuditIntegrity(businessId = null) {
    const filter = businessId ? { businessId: new mongoose.Types.ObjectId(businessId) } : {};
    const logs = await AuditLog.find(filter).sort({ timestamp: 1 }).limit(1000);
    let previousHash = null;
    const corrupted = [];
    let valid = true;

    for (let i = 0; i < logs.length; i++) {
      const log = logs[i];

      const data = JSON.stringify({
        timestamp: log.timestamp,
        actorId: log.actorId,
        action: log.action,
        resourceId: log.resourceId,
        details: log.details
      });

      const hash = crypto.createHash('sha256');
      hash.update(data);
      if (previousHash) {
        hash.update(previousHash);
      }
      const expectedHash = hash.digest('hex');

      if (log.tamperProofHash !== expectedHash) {
        corrupted.push({
          id: log._id,
          expectedHash,
          actualHash: log.tamperProofHash
        });
        valid = false;
      }

      previousHash = log.tamperProofHash;
    }

    return {
      valid,
      checked: logs.length,
      corrupted: corrupted.length,
      details: corrupted
    };
  }

  /**
   * Verify transaction integrity
   */
  async _verifyTransactionIntegrity(businessId = null) {
    const bizFilter = businessId ? { businessId: new mongoose.Types.ObjectId(businessId) } : {};
    // Check for orphaned transactions
    const orphaned = await Transaction.aggregate([
      ...(businessId ? [{ $match: bizFilter }] : []),
      {
        $lookup: {
          from: 'stores',
          localField: 'storeId',
          foreignField: '_id',
          as: 'store'
        }
      },
      { $match: { store: { $size: 0 } } }
    ]);

    // Check for incomplete workflow (stuck for more than 24 hours)
    const stuckThreshold = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const incomplete = await Transaction.find({
      ...bizFilter,
      $or: [
        { status: 'SALES_QR', paymentStatus: 'PENDING' },
        { status: 'PAYMENT_QR', warehouseStatus: 'PENDING' }
      ],
      createdAt: { $lt: stuckThreshold }
    });

    return {
      orphanedTransactions: orphaned.length,
      incompleteTransactions: incomplete.length,
      details: {
        orphaned: orphaned.map(t => t.transactionNumber),
        incomplete: incomplete.map(t => ({
          transactionNumber: t.transactionNumber,
          status: t.status,
          createdAt: t.createdAt
        }))
      }
    };
  }

  /**
   * Verify inventory integrity
   */
  async _verifyInventoryIntegrity(businessId = null) {
    const bizFilter = businessId ? { businessId: new mongoose.Types.ObjectId(businessId) } : {};
    // Check for negative inventory
    const negative = await Inventory.find({ ...bizFilter, quantity: { $lt: 0 } });

    // Check for products without inventory
    const products = await Product.find({ ...bizFilter, isActive: true });
    const inventories = await Inventory.find(bizFilter);
    const productIds = products.map(p => p._id.toString());
    const inventoryProductIds = inventories.map(i => i.productId.toString());
    const missingInventory = productIds.filter(id => !inventoryProductIds.includes(id));

    // Check for reserved quantity exceeding available
    const overReserved = await Inventory.find({
      ...bizFilter,
      $expr: { $gt: ['$reservedQuantity', '$quantity'] }
    });

    return {
      negativeInventory: negative.length,
      missingInventory: missingInventory.length,
      overReserved: overReserved.length,
      details: {
        negative: negative.map(i => ({
          productId: i.productId,
          quantity: i.quantity
        })),
        missing: missingInventory,
        overReserved: overReserved.map(i => ({
          productId: i.productId,
          quantity: i.quantity,
          reservedQuantity: i.reservedQuantity
        }))
      }
    };
  }

  /**
   * Get user activity summary (business-scoped)
   */
  async getUserActivitySummary(userId, days = 30, businessId = null) {
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);
    const bizFilter = businessId ? { businessId: new mongoose.Types.ObjectId(businessId) } : {};

    const [transactions, actions, loginCount] = await Promise.all([
      Transaction.countDocuments({
        ...bizFilter,
        $or: [
          { salesAttendantId: userId },
          { financeAttendantId: userId },
          { warehouseStaffId: userId }
        ],
        createdAt: { $gte: startDate }
      }),
      AuditLog.countDocuments({
        ...bizFilter,
        actorId: userId,
        timestamp: { $gte: startDate }
      }),
      AuditLog.countDocuments({
        ...bizFilter,
        actorId: userId,
        action: 'LOGIN',
        timestamp: { $gte: startDate }
      })
    ]);

    return {
      userId,
      days,
      transactionsProcessed: transactions,
      totalActions: actions,
      loginCount,
      lastLogin: await this._getLastLogin(userId, businessId)
    };
  }

  /**
   * Get last login time
   */
  async _getLastLogin(userId, businessId = null) {
    const bizFilter = businessId ? { businessId: new mongoose.Types.ObjectId(businessId) } : {};
    const log = await AuditLog.findOne({
      ...bizFilter,
      actorId: userId,
      action: 'LOGIN'
    }).sort({ timestamp: -1 });
    return log?.timestamp || null;
  }
}

module.exports = new AdminService();