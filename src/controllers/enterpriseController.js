// controllers/enterpriseController.js
const Transaction = require("../models/Transaction");
const TransactionItem = require("../models/TransactionItem");
const Product = require("../models/Product");
const Inventory = require("../models/Inventory");
const Payment = require("../models/Payment");
const Store = require("../models/Store");
const User = require("../models/User");
const Business = require("../models/Business");
const BusinessMembership = require("../models/BusinessMembership");
const Subscription = require("../models/Subscription");
const Expense = require("../models/Expense");
const mongoose = require("mongoose");

/**
 * GET /api/enterprise/overview
 * Executive overview: totals across all stores for a given date range.
 *
 * Query: { startDate, endDate, storeId? }
 */
exports.getOverview = async (req, res) => {
  try {
    const { startDate, endDate, storeId } = req.query;
    const businessId = req.businessId;

    const match = { businessId, status: "COMPLETED" };
    if (startDate || endDate) {
      match.createdAt = {};
      if (startDate) match.createdAt.$gte = new Date(startDate);
      if (endDate) match.createdAt.$lte = new Date(endDate);
    }
    if (storeId) match.storeId = new mongoose.Types.ObjectId(storeId);

    const [
      revenueAgg,
      // txnCount,
      inventoryAgg,
      productCount,
      storeCount,
      staffCount,
      expensesAgg,
    ] = await Promise.all([
      // Transaction.aggregate([
      //   { $match: match },
      //   {
      //     $group: {
      //       _id: null,
      //       totalRevenue: { $sum: "$totalAmount" },
      //       totalTax: { $sum: "$taxTotal" },
      //       totalDiscount: { $sum: "$discountTotal" },
      //       averageOrderValue: { $avg: "$totalAmount" },
      //     },
      //   },
      // ]),
      // Transaction.countDocuments(match),
            // ✅ Phase 7: combine revenue metrics and transaction count in a
      // single aggregation — no separate countDocuments round-trip.
      Transaction.aggregate([
        { $match: match },
        {
          $group: {
            _id: null,
            totalRevenue: { $sum: '$totalAmount' },
            totalTax: { $sum: '$taxTotal' },
            totalDiscount: { $sum: '$discountTotal' },
            averageOrderValue: { $avg: '$totalAmount' },
            transactionCount: { $sum: 1 },
          },
        },
      ]),

      Inventory.aggregate([
        { $match: { businessId: new mongoose.Types.ObjectId(businessId) } },
        {
          $group: {
            _id: null,
            totalItems: { $sum: "$quantity" },
            totalReserved: { $sum: "$reservedQuantity" },
            lowStockCount: {
              $sum: { $cond: [{ $lte: ["$quantity", "$reorderPoint"] }, 1, 0] },
            },
            outOfStockCount: {
              $sum: { $cond: [{ $eq: ["$quantity", 0] }, 1, 0] },
            },
          },
        },
      ]),
      Product.countDocuments({ businessId, isActive: true }),
      Store.countDocuments({ businessId, isActive: true }),
      BusinessMembership.countDocuments({ businessId, status: "ACTIVE" }),
      (async () => {
        const Expense = require("../models/Expense");
        const expenseMatch = {
          businessId: new mongoose.Types.ObjectId(businessId),
          status: "APPROVED",
        };
        if (startDate || endDate) {
          expenseMatch.date = {};
          if (startDate) expenseMatch.date.$gte = new Date(startDate);
          if (endDate) expenseMatch.date.$lte = new Date(endDate);
        }
        if (storeId)
          expenseMatch.storeId = new mongoose.Types.ObjectId(storeId);
        return Expense.aggregate([
          { $match: expenseMatch },
          { $group: { _id: null, totalExpenses: { $sum: "$amount" } } },
        ]);
      })(),
    ]);

    const revenue = revenueAgg[0] || {};
    const expenses = expensesAgg[0] || {};

    res.json({
      success: true,
      data: {
        revenue: {
          total: revenue.totalRevenue || 0,
          tax: revenue.totalTax || 0,
          discount: revenue.totalDiscount || 0,
          averageOrderValue: revenue.averageOrderValue || 0,
        },
        expenses: {
          total: expenses.totalExpenses || 0,
        },
        profit: {
          gross: (revenue.totalRevenue || 0) - (expenses.totalExpenses || 0),
        },
        // transactions: {
        //   total: txnCount,
        // },
        transactions: {
          total: revenueAgg[0]?.transactionCount || 0,
        },
        inventory: inventoryAgg[0] || {
          totalItems: 0,
          totalReserved: 0,
          lowStockCount: 0,
          outOfStockCount: 0,
        },
        counts: {
          products: productCount,
          stores: storeCount,
          staff: staffCount,
        },
      },
    });
  } catch (error) {
    console.error("[enterprise.getOverview]", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * GET /api/enterprise/revenue-chart
 * Time-series revenue data.
 * Query: { startDate, endDate, groupBy = 'day', storeId? }
 */
exports.getRevenueChart = async (req, res) => {
  try {
    const { startDate, endDate, storeId, groupBy = "day" } = req.query;
    const businessId = req.businessId;

    const match = {
      businessId: new mongoose.Types.ObjectId(businessId),
      status: "COMPLETED",
    };
    if (startDate || endDate) {
      match.createdAt = {};
      if (startDate) match.createdAt.$gte = new Date(startDate);
      if (endDate) match.createdAt.$lte = new Date(endDate);
    }
    if (storeId) match.storeId = new mongoose.Types.ObjectId(storeId);

    const dateFormat = {
      day: {
        year: { $year: "$createdAt" },
        month: { $month: "$createdAt" },
        day: { $dayOfMonth: "$createdAt" },
      },
      week: { year: { $year: "$createdAt" }, week: { $week: "$createdAt" } },
      month: { year: { $year: "$createdAt" }, month: { $month: "$createdAt" } },
    }[groupBy] || {
      year: { $year: "$createdAt" },
      month: { $month: "$createdAt" },
      day: { $dayOfMonth: "$createdAt" },
    };

    const data = await Transaction.aggregate([
      { $match: match },
      {
        $group: {
          _id: dateFormat,
          revenue: { $sum: "$totalAmount" },
          transactions: { $sum: 1 },
        },
      },
      { $sort: { "_id.year": 1, "_id.month": 1, "_id.day": 1, "_id.week": 1 } },
    ]);

    res.json({ success: true, data });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * GET /api/enterprise/stores-comparison
 * Per-store metrics for comparison.
 * Query: { startDate, endDate }
 */
exports.getStoresComparison = async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    const businessId = req.businessId;

    const stores = await Store.find({ businessId, isActive: true })
      .select("_id name code")
      .lean();

    const matchBase = {
      businessId: new mongoose.Types.ObjectId(businessId),
      status: "COMPLETED",
    };
    if (startDate || endDate) {
      matchBase.createdAt = {};
      if (startDate) matchBase.createdAt.$gte = new Date(startDate);
      if (endDate) matchBase.createdAt.$lte = new Date(endDate);
    }

    const metrics = await Transaction.aggregate([
      { $match: matchBase },
      {
        $group: {
          _id: "$storeId",
          revenue: { $sum: "$totalAmount" },
          transactions: { $sum: 1 },
          averageOrderValue: { $avg: "$totalAmount" },
        },
      },
    ]);

    const byStore = {};
    for (const m of metrics) byStore[String(m._id)] = m;

    const comparison = stores.map((s) => ({
      storeId: String(s._id),
      storeName: s.name,
      storeCode: s.code,
      revenue: byStore[String(s._id)]?.revenue || 0,
      transactions: byStore[String(s._id)]?.transactions || 0,
      averageOrderValue: byStore[String(s._id)]?.averageOrderValue || 0,
    }));

    // Sort by revenue descending
    comparison.sort((a, b) => b.revenue - a.revenue);

    res.json({ success: true, data: comparison });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * GET /api/enterprise/businesses
 * All businesses the user has access to.
 */
exports.getMyBusinesses = async (req, res) => {
  try {
    const memberships = await BusinessMembership.find({
      userId: req.user._id,
      status: "ACTIVE",
    })
      .populate("businessId", "name slug category currency isActive logoUrl")
      .lean();

    const businesses = memberships
      .filter((m) => m.businessId)
      .map((m) => ({
        ...m.businessId,
        role: m.role,
        storeAccess: m.storeAccess,
        isCurrent: String(m.businessId._id) === String(req.businessId),
      }));

    res.json({ success: true, data: businesses });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * GET /api/enterprise/top-products
 * Top products by revenue across all stores.
 * Query: { startDate, endDate, limit = 20 }
 */
exports.getTopProducts = async (req, res) => {
  try {
    const { startDate, endDate, limit = 20 } = req.query;
    const businessId = req.businessId;

    const txnMatch = {
      businessId: new mongoose.Types.ObjectId(businessId),
      status: "COMPLETED",
    };
    if (startDate || endDate) {
      txnMatch.createdAt = {};
      if (startDate) txnMatch.createdAt.$gte = new Date(startDate);
      if (endDate) txnMatch.createdAt.$lte = new Date(endDate);
    }

    const txnIds = await Transaction.find(txnMatch).distinct("_id");

    const data = await TransactionItem.aggregate([
      { $match: { transactionId: { $in: txnIds } } },
      {
        $group: {
          _id: "$productId",
          sku: { $first: "$sku" },
          name: { $first: "$name" },
          quantitySold: { $sum: "$quantity" },
          revenue: { $sum: "$totalPrice" },
        },
      },
      { $sort: { revenue: -1 } },
      { $limit: parseInt(limit) },
    ]);

    res.json({ success: true, data });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * GET /api/enterprise/consolidated-financials
 * Revenue, tax, discounts, payment breakdown, refunds across all stores.
 * Query: { startDate, endDate, storeId? }
 */
exports.getConsolidatedFinancials = async (req, res) => {
  try {
    const { startDate, endDate, storeId } = req.query;
    const businessId = req.businessId;

    const match = { businessId: new mongoose.Types.ObjectId(businessId) };
    if (startDate || endDate) {
      match.createdAt = {};
      if (startDate) match.createdAt.$gte = new Date(startDate);
      if (endDate) match.createdAt.$lte = new Date(endDate);
    }
    if (storeId) match.storeId = new mongoose.Types.ObjectId(storeId);

    const [
      revenueSummary,
      paymentBreakdown,
      refundsSummary,
      timeSeries,
      expenseSummary,
    ] = await Promise.all([
      Transaction.aggregate([
        { $match: { ...match, status: "COMPLETED" } },
        {
          $group: {
            _id: null,
            totalRevenue: { $sum: "$totalAmount" },
            totalTax: { $sum: "$taxTotal" },
            totalDiscount: { $sum: "$discountTotal" },
            totalSubtotal: { $sum: "$subtotal" },
            transactionCount: { $sum: 1 },
            averageOrderValue: { $avg: "$totalAmount" },
          },
        },
      ]),
      Payment.aggregate([
        { $match: { ...match, status: "COMPLETED" } },
        {
          $group: {
            _id: "$method",
            total: { $sum: "$amount" },
            count: { $sum: 1 },
          },
        },
      ]),
      Payment.aggregate([
        { $match: { ...match, status: "REFUNDED" } },
        {
          $group: {
            _id: null,
            totalRefunded: { $sum: "$amount" },
            refundCount: { $sum: 1 },
          },
        },
      ]),
      Transaction.aggregate([
        { $match: { ...match, status: "COMPLETED" } },
        {
          $group: {
            _id: {
              year: { $year: "$createdAt" },
              month: { $month: "$createdAt" },
              day: { $dayOfMonth: "$createdAt" },
            },
            revenue: { $sum: "$totalAmount" },
            tax: { $sum: "$taxTotal" },
            discount: { $sum: "$discountTotal" },
          },
        },
        { $sort: { "_id.year": 1, "_id.month": 1, "_id.day": 1 } },
      ]),
      (async () => {
        const expenseMatch = {
          businessId: new mongoose.Types.ObjectId(businessId),
          status: "APPROVED",
        };
        if (startDate || endDate) {
          expenseMatch.date = {};
          if (startDate) expenseMatch.date.$gte = new Date(startDate);
          if (endDate) expenseMatch.date.$lte = new Date(endDate);
        }
        if (storeId)
          expenseMatch.storeId = new mongoose.Types.ObjectId(storeId);
        return Expense.aggregate([
          { $match: expenseMatch },
          { $group: { _id: null, totalExpenses: { $sum: "$amount" } } },
        ]);
      })(),
    ]);

        const expenses = expenseSummary[0] || { totalExpenses: 0 };
    const revenue = revenueSummary[0] || {
      totalRevenue: 0,
      totalTax: 0,
      totalDiscount: 0,
      totalSubtotal: 0,
      transactionCount: 0,
      averageOrderValue: 0,
    };

    res.json({
      success: true,
      data: {
        summary: {
          ...revenue,
          totalExpenses: expenses.totalExpenses,
          grossProfit: revenue.totalRevenue - expenses.totalExpenses,
          netProfit: revenue.totalRevenue - expenses.totalExpenses - (revenue.totalTax || 0),
        },
        paymentBreakdown,
        refunds: refundsSummary[0] || { totalRefunded: 0, refundCount: 0 },
        timeSeries,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * POST /api/enterprise/switch-business
 * Change the user's active business — used by the web dashboard's
 * business switcher.
 */
exports.switchBusiness = async (req, res) => {
  try {
    const { businessId } = req.body;
    if (!businessId) {
      return res
        .status(400)
        .json({ success: false, message: "businessId is required" });
    }

    const membership = await BusinessMembership.findOne({
      userId: req.user._id,
      businessId,
      status: "ACTIVE",
    });
    if (!membership) {
      return res
        .status(403)
        .json({
          success: false,
          message: "You do not have access to this business",
        });
    }

    const business =
      await Business.findById(businessId).select("_id name slug");
    if (!business) {
      return res
        .status(404)
        .json({ success: false, message: "Business not found" });
    }

    res.json({
      success: true,
      data: { business, membership: { role: membership.role } },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * GET /api/enterprise/staff
 * All staff across all stores in the business.
 * Query: { storeId?, role?, search?, page = 1, limit = 20 }
 */
exports.getStaff = async (req, res) => {
  try {
    const { storeId, role, search, page = 1, limit = 20 } = req.query;
    const businessId = req.businessId;

    // Find all memberships in this business
    const memberships = await BusinessMembership.find({
      businessId,
      status: "ACTIVE",
    })
      .populate({
        path: "userId",
        select:
          "firstName lastName email phone role isActive lastLogin storeId",
      })
      .populate("storeAccess", "name code")
      .lean();

    // Filter and shape
    let staff = memberships
      .filter((m) => m.userId)
      .map((m) => ({
        _id: m.userId._id,
        membershipId: m._id,
        firstName: m.userId.firstName,
        lastName: m.userId.lastName,
        email: m.userId.email,
        phone: m.userId.phone,
        role: m.legacyRole || m.userId.role,
        membershipRole: m.role,
        isActive: m.userId.isActive,
        lastLogin: m.userId.lastLogin,
        storeAccess: m.storeAccess || [],
      }));

    // Apply filters
    if (storeId) {
      staff = staff.filter((s) =>
        s.storeAccess.some((sa) => String(sa._id) === String(storeId)),
      );
    }
    if (role) {
      staff = staff.filter((s) => s.role === role);
    }
    if (search) {
      const term = String(search).toLowerCase();
      staff = staff.filter(
        (s) =>
          s.firstName?.toLowerCase().includes(term) ||
          s.lastName?.toLowerCase().includes(term) ||
          s.email?.toLowerCase().includes(term),
      );
    }

    const total = staff.length;
    const skip = (parseInt(page) - 1) * parseInt(limit);
    const paginated = staff.slice(skip, skip + parseInt(limit));

    res.json({
      success: true,
      data: {
        staff: paginated,
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total,
          pages: Math.ceil(total / parseInt(limit)),
        },
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * GET /api/enterprise/inventory-overview
 * Consolidated inventory across all stores.
 * Query: { storeId?, lowStockOnly?, page = 1, limit = 50 }
 */
exports.getInventoryOverview = async (req, res) => {
  try {
    const { storeId, lowStockOnly, page = 1, limit = 50 } = req.query;
    const businessId = req.businessId;

    const match = { businessId: new mongoose.Types.ObjectId(businessId) };
    if (storeId && storeId !== "all" && mongoose.Types.ObjectId.isValid(storeId)) {
      match.storeId = new mongoose.Types.ObjectId(storeId);
    }

    const pipeline = [
      { $match: match },
      {
        $lookup: {
          from: "products",
          localField: "productId",
          foreignField: "_id",
          as: "product",
        },
      },
      { $unwind: { path: "$product", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: "stores",
          localField: "storeId",
          foreignField: "_id",
          as: "store",
        },
      },
      { $unwind: { path: "$store", preserveNullAndEmptyArrays: true } },
    ];

    if (lowStockOnly === "true") {
      pipeline.push({
        $match: { $expr: { $lte: ["$quantity", "$reorderPoint"] } },
      });
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [rows, totals] = await Promise.all([
      Inventory.aggregate([
        ...pipeline,
        { $sort: { quantity: 1 } },
        { $skip: skip },
        { $limit: parseInt(limit) },
        {
          $project: {
            _id: 1,
            productId: 1,
            storeId: 1,
            quantity: 1,
            reservedQuantity: 1,
            reorderPoint: 1,
            warehouseLocation: 1,
            lastCounted: 1,
            productName: "$product.name",
            sku: "$product.sku",
            category: "$product.category",
            unitPrice: "$product.unitPrice",
            costPrice: "$product.costPrice",
            storeName: "$store.name",
            storeCode: "$store.code",
          },
        },
      ]),
      Inventory.aggregate([
        ...pipeline,
        {
          $group: {
            _id: null,
            totalItems: { $sum: "$quantity" },
            totalReserved: { $sum: "$reservedQuantity" },
            lowStockCount: {
              $sum: { $cond: [{ $lte: ["$quantity", "$reorderPoint"] }, 1, 0] },
            },
            outOfStockCount: {
              $sum: { $cond: [{ $eq: ["$quantity", 0] }, 1, 0] },
            },
            totalValue: {
              $sum: {
                $multiply: [
                  "$quantity",
                  { $ifNull: ["$product.unitPrice", 0] },
                ],
              },
            },
            rowCount: { $sum: 1 },
          },
        },
      ]),
    ]);

    const totalRows = totals[0]?.rowCount || 0;
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.max(1, parseInt(limit, 10) || 50);

    res.json({
      success: true,
      data: {
        inventory: rows,
        summary: totals[0] || {
          totalItems: 0,
          totalReserved: 0,
          lowStockCount: 0,
          outOfStockCount: 0,
          totalValue: 0,
        },
        pagination: {
          page: safePage,
          limit: safeLimit,
          total: totalRows,
          pages: Math.max(1, Math.ceil(totalRows / safeLimit)),
        },
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * GET /api/enterprise/notifications
 * Notifications across all stores in the business, paginated.
 * Query: { unreadOnly?, page = 1, limit = 20 }
 */
exports.getNotifications = async (req, res) => {
  try {
    const { unreadOnly, storeId, page = 1, limit = 20 } = req.query;
    const businessId = req.businessId;
    const Notification = require("../models/Notification");

    const baseScope = { businessId };
    if (storeId && String(storeId).toLowerCase() !== "all" && mongoose.Types.ObjectId.isValid(storeId)) {
      baseScope.storeId = storeId;
    }

    const query = { ...baseScope };
    if (unreadOnly === "true") query.read = false;

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [notifications, total, unreadCount] = await Promise.all([
      Notification.find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit))
        .populate("storeId", "name code")
        .lean(),
      Notification.countDocuments(query),
      Notification.countDocuments({ ...baseScope, read: false }),
    ]);

    res.json({
      success: true,
      data: {
        notifications,
        unreadCount,
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total,
          pages: Math.ceil(total / parseInt(limit)),
        },
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.markNotificationRead = async (req, res) => {
  try {
    const Notification = require("../models/Notification");
    const updated = await Notification.findOneAndUpdate(
      { _id: req.params.id, businessId: req.businessId },
      { $set: { read: true, readAt: new Date() } },
      { new: true },
    );
    if (!updated) {
      return res.status(404).json({ success: false, message: "Notification not found" });
    }
    res.json({ success: true, data: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.markAllNotificationsRead = async (req, res) => {
  try {
    const Notification = require("../models/Notification");
    const { storeId } = req.query;
    const filter = { businessId: req.businessId, read: false };
    if (storeId && String(storeId).toLowerCase() !== "all" && mongoose.Types.ObjectId.isValid(storeId)) {
      filter.storeId = storeId;
    }
    const result = await Notification.updateMany(filter, {
      $set: { read: true, readAt: new Date() },
    });
    res.json({ success: true, data: { modifiedCount: result.modifiedCount } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.clearNotifications = async (req, res) => {
  try {
    const Notification = require("../models/Notification");
    const { storeId } = req.query;
    const filter = { businessId: req.businessId };
    if (storeId && String(storeId).toLowerCase() !== "all" && mongoose.Types.ObjectId.isValid(storeId)) {
      filter.storeId = storeId;
    }
    const result = await Notification.deleteMany(filter);
    res.json({ success: true, data: { deletedCount: result.deletedCount } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.deleteNotification = async (req, res) => {
  try {
    const Notification = require("../models/Notification");
    const deleted = await Notification.findOneAndDelete({
      _id: req.params.id,
      businessId: req.businessId,
    });
    if (!deleted) {
      return res.status(404).json({ success: false, message: "Notification not found" });
    }
    res.json({ success: true, message: "Notification deleted" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};


/**
 * DELETE /api/enterprise/staff/:id
 * Permanently deletes a staff member within the active enterprise business.
 */
exports.deleteStaff = async (req, res, next) => {
  const userController = require('./userController');
  return userController.permanentlyDeleteUser(req, res, next);
};
