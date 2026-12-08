const Transaction = require('../../models/Transaction');
const TransactionItem = require('../../models/TransactionItem');
const PurchaseOrder = require('../../models/PurchaseOrder');
const Expense = require('../../models/Expense');
const Return = require('../../models/Return');
const StockMovement = require('../../models/StockMovement');
const StockTransfer = require('../../models/StockTransfer');
const BusinessBudget = require('../../models/BusinessBudget');
const TaxRule = require('../../models/TaxRule');
const AuditLog = require('../../models/AuditLog');
const Inventory = require('../../models/Inventory');
const { computeCoreFinancialPeriodMetrics, buildTransactionMatch, COMPLETED_STATUSES } = require('../calculations/financialMetrics');
const { roundMoney, safePercentage, divSafe } = require('../utils/money');

async function getBudgetsReport(scope, range) {
  const currency = scope.currency;
  const budgets = await BusinessBudget.find({
    businessId: scope.businessId,
    status: 'ACTIVE',
    periodEnd: { $gte: range.startDate },
    periodStart: { $lte: range.endDate },
    ...(scope.singleStoreId ? { $or: [{ storeId: scope.singleStoreId }, { storeId: null }] } : {}),
  })
    .populate('storeId', 'name code')
    .lean();

  const core = await computeCoreFinancialPeriodMetrics(scope, range.startDate, range.endDate);
  const expenseMatch = {
    businessId: scope.businessId,
    status: 'APPROVED',
    date: { $gte: range.startDate, $lte: range.endDate },
    ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
  };
  const expByCatAgg = await Expense.aggregate([
    { $match: expenseMatch },
    { $group: { _id: { $toLower: '$category' }, total: { $sum: '$amount' } } },
  ]);
  const expCatMap = new Map(expByCatAgg.map((e) => [e._id, e.total]));

  const rows = budgets.map((b) => {
    let actualAmount = 0;
    if (b.budgetType === 'REVENUE') actualAmount = core.netSales;
    else if (b.budgetType === 'PROFIT') actualAmount = core.netProfit;
    else if (b.budgetType === 'EXPENSE' || b.budgetType === 'PAYROLL' || b.budgetType === 'MARKETING') {
      if (b.category && b.category !== 'ALL') {
        actualAmount = expCatMap.get(b.category.toLowerCase()) || 0;
      } else {
        actualAmount = core.totalExpenses;
      }
    }
    const variance = roundMoney(b.amount - actualAmount, currency);
    return {
      budgetId: b._id,
      budgetName: b.budgetName,
      budgetType: b.budgetType,
      category: b.category,
      storeName: b.storeId?.name || 'All Stores',
      periodStart: b.periodStart,
      periodEnd: b.periodEnd,
      budgetedAmount: roundMoney(b.amount, currency),
      actualAmount: roundMoney(actualAmount, currency),
      variance,
      percentageConsumed: safePercentage(actualAmount, b.amount, 1),
      remainingBudget: Math.max(0, variance),
      status: actualAmount > b.amount && b.budgetType === 'EXPENSE' ? 'OVER_BUDGET' : 'ON_TRACK',
    };
  });

  return {
    currency,
    budgets: rows,
    summary: {
      totalBudgets: rows.length,
      budgetedRevenue: roundMoney(rows.filter((r) => r.budgetType === 'REVENUE').reduce((s, r) => s + r.budgetedAmount, 0), currency),
      actualRevenue: core.netSales,
      budgetedExpenses: roundMoney(rows.filter((r) => r.budgetType === 'EXPENSE').reduce((s, r) => s + r.budgetedAmount, 0), currency),
      actualExpenses: core.totalExpenses,
      budgetedProfit: roundMoney(rows.filter((r) => r.budgetType === 'PROFIT').reduce((s, r) => s + r.budgetedAmount, 0), currency),
      actualProfit: core.netProfit,
    },
    generatedAt: new Date().toISOString(),
  };
}

async function getTaxSummary(scope, range) {
  const currency = scope.currency;
  const txMatch = buildTransactionMatch(scope, range.startDate, range.endDate, {
    status: { $in: COMPLETED_STATUSES },
  });

  const [taxRules, itemTaxAgg, storeTaxAgg, purchaseTaxAgg, returnsTaxAgg] = await Promise.all([
    TaxRule.find({ businessId: scope.businessId, isActive: true }).lean(),
    Transaction.aggregate([
      { $match: txMatch },
      {
        $lookup: {
          from: 'transactionitems',
          localField: 'items',
          foreignField: '_id',
          as: 'itemDocs',
        },
      },
      { $unwind: '$itemDocs' },
      {
        $group: {
          _id: {
            $cond: [
              { $gt: [{ $ifNull: ['$itemDocs.taxAmount', 0] }, 0] },
              'TAXABLE',
              { $ifNull: ['$itemDocs.taxType', 'EXEMPT'] },
            ],
          },
          salesSubtotal: { $sum: '$itemDocs.totalPrice' },
          taxCollected: { $sum: { $ifNull: ['$itemDocs.taxAmount', 0] } },
          itemCount: { $sum: 1 },
        },
      },
    ]),
    Transaction.aggregate([
      { $match: txMatch },
      {
        $group: {
          _id: '$storeId',
          taxableSales: { $sum: '$subtotal' },
          vatCollected: { $sum: '$taxTotal' },
          transactions: { $sum: 1 },
        },
      },
      { $lookup: { from: 'stores', localField: '_id', foreignField: '_id', as: 'store' } },
      { $unwind: { path: '$store', preserveNullAndEmptyArrays: true } },
      {
        $project: {
          storeId: '$_id',
          storeName: { $ifNull: ['$store.name', 'Unknown'] },
          taxableSales: 1,
          vatCollected: 1,
          transactions: 1,
        },
      },
    ]),
    PurchaseOrder.aggregate([
      {
        $match: {
          businessId: scope.businessId,
          status: { $ne: 'CANCELLED' },
          orderedAt: { $gte: range.startDate, $lte: range.endDate },
          ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
        },
      },
      { $group: { _id: null, inputVat: { $sum: '$taxTotal' }, purchaseBase: { $sum: '$subtotal' } } },
    ]),
    Return.aggregate([
      {
        $match: {
          businessId: scope.businessId,
          status: 'COMPLETED',
          processedAt: { $gte: range.startDate, $lte: range.endDate },
          ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
        },
      },
      { $group: { _id: null, vatReversed: { $sum: '$totalTaxReversed' } } },
    ]),
  ]);

  const bucketMap = new Map(itemTaxAgg.map((b) => [b._id, b]));
  const vatCollectedGross = roundMoney(
    itemTaxAgg.reduce((s, b) => s + (b.taxCollected || 0), 0),
    currency,
  );
  const vatReversed = roundMoney(returnsTaxAgg[0]?.vatReversed || 0, currency);
  const netVatCollected = roundMoney(vatCollectedGross - vatReversed, currency);
  const eligibleInputVat = roundMoney(purchaseTaxAgg[0]?.inputVat || 0, currency);
  const vatPayable = roundMoney(netVatCollected - eligibleInputVat, currency);

  return {
    currency,
    configuredTaxRules: taxRules,
    businessDefaultTaxRate: scope.taxRate,
    summary: {
      vatCollectedGross,
      vatReversedOnReturns: vatReversed,
      netOutputVat: netVatCollected,
      eligibleInputVat,
      netVatPayable: vatPayable,
      taxableSales: roundMoney(bucketMap.get('TAXABLE')?.salesSubtotal || 0, currency),
      exemptSales: roundMoney(bucketMap.get('EXEMPT')?.salesSubtotal || 0, currency),
      zeroRatedSales: roundMoney(bucketMap.get('ZERO_RATED')?.salesSubtotal || 0, currency),
      purchaseTaxBase: roundMoney(purchaseTaxAgg[0]?.purchaseBase || 0, currency),
    },
    byStore: storeTaxAgg.map((s) => ({
      ...s,
      taxableSales: roundMoney(s.taxableSales, currency),
      vatCollected: roundMoney(s.vatCollected, currency),
    })),
    generatedAt: new Date().toISOString(),
  };
}

async function getReturnsSummary(scope, range) {
  const currency = scope.currency;
  const match = {
    businessId: scope.businessId,
    processedAt: { $gte: range.startDate, $lte: range.endDate },
    ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
  };

  const [returns, core] = await Promise.all([
    Return.find(match)
      .populate('customerId', 'name')
      .populate('supplierId', 'name')
      .populate('storeId', 'name')
      .populate('processedBy', 'firstName lastName')
      .sort({ processedAt: -1 })
      .lean(),
    computeCoreFinancialPeriodMetrics(scope, range.startDate, range.endDate),
  ]);

  const byReason = new Map();
  const byCategory = new Map();
  const byProduct = new Map();
  let customerReturnTotal = 0;
  let supplierReturnTotal = 0;
  let damagedQty = 0;
  let defectiveQty = 0;

  for (const r of returns) {
    if (r.returnType === 'SUPPLIER_RETURN') supplierReturnTotal += r.totalRefundAmount || 0;
    else customerReturnTotal += r.totalRefundAmount || 0;

    byReason.set(r.reason, (byReason.get(r.reason) || 0) + 1);
    for (const item of r.items || []) {
      if (item.condition === 'DAMAGED') damagedQty += item.quantity;
      if (item.condition === 'DEFECTIVE') defectiveQty += item.quantity;

      const cat = item.category || 'Uncategorized';
      byCategory.set(cat, roundMoney((byCategory.get(cat) || 0) + (item.refundAmount || 0), currency));

      const pid = String(item.productId);
      const pe = byProduct.get(pid) || { productId: pid, sku: item.sku, name: item.name, quantity: 0, refundAmount: 0 };
      pe.quantity += item.quantity;
      pe.refundAmount = roundMoney(pe.refundAmount + (item.refundAmount || 0), currency);
      byProduct.set(pid, pe);
    }
  }

  return {
    currency,
    summary: {
      totalReturnRecords: returns.length,
      customerReturnsTotal: roundMoney(customerReturnTotal, currency),
      supplierReturnsTotal: roundMoney(supplierReturnTotal, currency),
      refundToSalesRatio: safePercentage(customerReturnTotal, core.totalRevenue || 0, 2),
      damagedUnits: damagedQty,
      defectiveUnits: defectiveQty,
    },
    byReason: Array.from(byReason.entries()).map(([reason, count]) => ({ reason, count })),
    byCategory: Array.from(byCategory.entries()).map(([category, amount]) => ({ category, amount })),
    topReturnedProducts: Array.from(byProduct.values()).sort((a, b) => b.quantity - a.quantity).slice(0, 15),
    recentReturns: returns.slice(0, 30),
    generatedAt: new Date().toISOString(),
  };
}

async function getOperationsSummary(scope, range) {
  const currency = scope.currency;
  const txMatch = buildTransactionMatch(scope, range.startDate, range.endDate);

  const [fulfilmentAgg, pendingReleases, stockLosses, transfers, invCounts] = await Promise.all([
    Transaction.aggregate([
      {
        $match: {
          ...txMatch,
          salesTimestamp: { $ne: null },
          releaseTimestamp: { $ne: null },
        },
      },
      {
        $project: {
          totalFulfilmentMinutes: {
            $divide: [{ $subtract: ['$releaseTimestamp', '$salesTimestamp'] }, 60000],
          },
          paymentToReleaseMinutes: {
            $cond: [
              { $ne: ['$paymentTimestamp', null] },
              { $divide: [{ $subtract: ['$releaseTimestamp', '$paymentTimestamp'] }, 60000] },
              null,
            ],
          },
        },
      },
      {
        $group: {
          _id: null,
          avgTotalFulfilmentMin: { $avg: '$totalFulfilmentMinutes' },
          avgWarehouseReleaseMin: { $avg: '$paymentToReleaseMinutes' },
          fulfilledOrders: { $sum: 1 },
        },
      },
    ]),
    Transaction.countDocuments({
      businessId: scope.businessId,
      ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
      status: { $in: ['PAID', 'PAYMENT_QR'] },
      warehouseStatus: { $ne: 'RELEASED' },
    }),
    StockMovement.aggregate([
      {
        $match: {
          businessId: scope.businessId,
          ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
          type: { $in: ['DAMAGE', 'EXPIRED', 'MISSING'] },
          createdAt: { $gte: range.startDate, $lte: range.endDate },
        },
      },
      {
        $group: {
          _id: '$type',
          units: { $sum: { $abs: '$quantityDelta' } },
          costValue: { $sum: { $abs: '$totalCost' } },
        },
      },
    ]),
    StockTransfer.find({
      businessId: scope.businessId,
      dispatchedAt: { $gte: range.startDate, $lte: range.endDate },
    })
      .populate('fromStoreId', 'name')
      .populate('toStoreId', 'name')
      .lean(),
    Inventory.aggregate([
      { $match: { businessId: scope.businessId, ...(scope.matchStore ? { storeId: scope.matchStore } : {}) } },
      {
        $group: {
          _id: null,
          totalSkus: { $sum: 1 },
          inStockSkus: { $sum: { $cond: [{ $gt: ['$quantity', 0] }, 1, 0] } },
          outOfStockSkus: { $sum: { $cond: [{ $lte: ['$quantity', 0] }, 1, 0] } },
        },
      },
    ]),
  ]);

  const f = fulfilmentAgg[0] || {};
  const ic = invCounts[0] || {};
  return {
    currency,
    kpis: {
      fulfilledOrders: f.fulfilledOrders || 0,
      pendingWarehouseReleases: pendingReleases,
      avgOrderFulfilmentMinutes: roundMoney(f.avgTotalFulfilmentMin || 0, currency),
      avgWarehouseReleaseMinutes: roundMoney(f.avgWarehouseReleaseMin || 0, currency),
      inventoryAvailabilityRate: safePercentage(ic.inStockSkus || 0, ic.totalSkus || 0, 1),
      stockoutRate: safePercentage(ic.outOfStockSkus || 0, ic.totalSkus || 0, 1),
      transfersCount: transfers.length,
      inTransitTransfers: transfers.filter((t) => t.status === 'IN_TRANSIT').length,
    },
    stockLosses: stockLosses.map((l) => ({
      type: l._id,
      units: l.units,
      costValue: roundMoney(l.costValue, currency),
    })),
    recentTransfers: transfers.slice(0, 20),
    generatedAt: new Date().toISOString(),
  };
}

async function getAuditAndRiskReport(scope, range, { page = 1, limit = 50 } = {}) {
  const skip = (Number(page) - 1) * Number(limit);
  const logFilter = {
    businessId: scope.businessId,
    timestamp: { $gte: range.startDate, $lte: range.endDate },
    ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
  };

  const [logs, totalLogs, negativeMargins, repeatedCancels, largeAdjustments, afterHoursTx] = await Promise.all([
    AuditLog.find(logFilter)
      .populate('actorId', 'firstName lastName email role')
      .sort({ timestamp: -1 })
      .skip(skip)
      .limit(Number(limit))
      .lean(),
    AuditLog.countDocuments(logFilter),
    TransactionItem.find({
      businessId: scope.businessId,
      ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
      createdAt: { $gte: range.startDate, $lte: range.endDate },
      costPrice: { $gt: 0 },
      $expr: { $lt: ['$unitPrice', '$costPrice'] },
    })
      .select('transactionId name sku quantity unitPrice costPrice createdAt')
      .limit(20)
      .lean(),
    Transaction.aggregate([
      {
        $match: {
          businessId: scope.businessId,
          ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
          status: { $in: ['CANCELLED', 'REFUNDED'] },
          createdAt: { $gte: range.startDate, $lte: range.endDate },
        },
      },
      { $group: { _id: '$salesAttendantId', count: { $sum: 1 }, totalValue: { $sum: '$totalAmount' } } },
      { $match: { count: { $gte: 3 } } },
      { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'user' } },
      { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
    ]),
    StockMovement.find({
      businessId: scope.businessId,
      ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
      type: { $in: ['ADJUSTMENT_OUT', 'DAMAGE', 'EXPIRED', 'MISSING'] },
      createdAt: { $gte: range.startDate, $lte: range.endDate },
      $expr: { $gte: [{ $abs: '$quantityDelta' }, 10] },
    })
      .populate('productId', 'name sku')
      .populate('performedBy', 'firstName lastName')
      .limit(20)
      .lean(),
    Transaction.aggregate([
      {
        $match: {
          businessId: scope.businessId,
          ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
          createdAt: { $gte: range.startDate, $lte: range.endDate },
        },
      },
      {
        $addFields: {
          localHour: { $hour: { date: '$createdAt', timezone: scope.timeZone } },
        },
      },
      { $match: { $or: [{ localHour: { $lt: 6 } }, { localHour: { $gte: 22 } }] } },
      { $project: { transactionNumber: 1, totalAmount: 1, localHour: 1, createdAt: 1 } },
      { $limit: 20 },
    ]),
  ]);

  const anomalies = [];
  if (negativeMargins.length > 0) {
    anomalies.push({
      type: 'SELLING_BELOW_COST',
      severity: 'HIGH',
      count: negativeMargins.length,
      message: `${negativeMargins.length} line item(s) sold below recorded cost price. Review pricing or cost entry.`,
      records: negativeMargins,
    });
  }
  if (repeatedCancels.length > 0) {
    anomalies.push({
      type: 'REPEATED_CANCELLATIONS_OR_REFUNDS',
      severity: 'MEDIUM',
      count: repeatedCancels.length,
      message: 'Employees with 3+ cancelled or refunded transactions in the period (flagged for operational review).',
      records: repeatedCancels.map((r) => ({
        userId: r._id,
        name: r.user ? `${r.user.firstName} ${r.user.lastName}` : 'Unknown',
        count: r.count,
        totalValue: roundMoney(r.totalValue, scope.currency),
      })),
    });
  }
  if (largeAdjustments.length > 0) {
    anomalies.push({
      type: 'LARGE_STOCK_REDUCTIONS',
      severity: 'MEDIUM',
      count: largeAdjustments.length,
      message: 'Inventory reductions or write-offs of 10+ units.',
      records: largeAdjustments,
    });
  }
  if (afterHoursTx.length > 0) {
    anomalies.push({
      type: 'OUT_OF_HOURS_ACTIVITY',
      severity: 'LOW',
      count: afterHoursTx.length,
      message: 'Transactions recorded between 22:00 and 06:00 business local time.',
      records: afterHoursTx,
    });
  }

  return {
    currency: scope.currency,
    anomalies,
    logs,
    pagination: {
      page: Number(page),
      limit: Number(limit),
      total: totalLogs,
      pages: Math.ceil(totalLogs / Number(limit)),
    },
    generatedAt: new Date().toISOString(),
  };
}

async function getIndustryAnalytics(scope, range) {
  const category = (scope.businessCategory || 'general').toLowerCase();
  const txMatch = buildTransactionMatch(scope, range.startDate, range.endDate, {
    status: { $in: COMPLETED_STATUSES },
  });

  // Dynamically expose relevant real analytics based on Business.category
  const categoryBreakdown = await Transaction.aggregate([
    { $match: txMatch },
    { $lookup: { from: 'transactionitems', localField: 'items', foreignField: '_id', as: 'items' } },
    { $unwind: '$items' },
    {
      $group: {
        _id: { $ifNull: ['$items.category', 'Uncategorized'] },
        revenue: { $sum: '$items.totalPrice' },
        units: { $sum: '$items.quantity' },
        cogs: { $sum: { $multiply: ['$items.quantity', { $ifNull: ['$items.costPrice', 0] }] } },
      },
    },
    { $sort: { revenue: -1 } },
  ]);

  const expiredLosses = await StockMovement.find({
    businessId: scope.businessId,
    type: 'EXPIRED',
    createdAt: { $gte: range.startDate, $lte: range.endDate },
  }).lean();

  const returns = await Return.find({
    businessId: scope.businessId,
    processedAt: { $gte: range.startDate, $lte: range.endDate },
  }).lean();

  return {
    currency: scope.currency,
    configuredIndustry: category,
    modulesAvailable: ['category_performance', 'expiry_tracking', 'returns_tracking', 'bulk_volume_analysis'],
    categoryPerformance: categoryBreakdown.map((c) => ({
      category: c._id,
      revenue: roundMoney(c.revenue, scope.currency),
      units: c.units,
      grossProfit: roundMoney(c.revenue - c.cogs, scope.currency),
    })),
    expirySummary: {
      expiredMovements: expiredLosses.length,
      totalExpiredUnits: expiredLosses.reduce((s, m) => s + Math.abs(m.quantityDelta || 0), 0),
    },
    warrantyAndReturnClaims: returns.filter((r) => r.returnType === 'WARRANTY_CLAIM').length,
    note: 'Optional industry tracking such as batch lot numbers, serial numbers, or restaurant recipe BOMs is shown only where data records exist.',
    generatedAt: new Date().toISOString(),
  };
}

module.exports = {
  getBudgetsReport,
  getTaxSummary,
  getReturnsSummary,
  getOperationsSummary,
  getAuditAndRiskReport,
  getIndustryAnalytics,
};
