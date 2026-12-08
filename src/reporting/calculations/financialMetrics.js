const Transaction = require('../../models/Transaction');
const TransactionItem = require('../../models/TransactionItem');
const Payment = require('../../models/Payment');
const Expense = require('../../models/Expense');
const Inventory = require('../../models/Inventory');
const {
  roundMoney,
  addMoney,
  subMoney,
  safePercentage,
  divSafe,
  calculateGrowth,
} = require('../utils/money');
const { getMetricDefinition } = require('../metrics/definitions');

const COMPLETED_STATUSES = ['COMPLETED', 'INVOICE_QR'];

/**
 * Builds base tenant-isolated Transaction filter.
 */
function buildTransactionMatch(scope, startDate, endDate, extra = {}) {
  const match = {
    businessId: scope.businessId,
    ...extra,
  };
  if (scope.matchStore) match.storeId = scope.matchStore;
  if (scope.restrictToOwnSales && scope.actorId) {
    match.salesAttendantId = scope.actorId;
  }
  if (startDate || endDate) {
    match.createdAt = {};
    if (startDate) match.createdAt.$gte = startDate;
    if (endDate) match.createdAt.$lte = endDate;
  }
  return match;
}

/**
 * Computes authoritative Sales, COGS, Expense, Payment, and Profitability metrics
 * for a scoped date window. Never fabricates missing data.
 */
async function computeCoreFinancialPeriodMetrics(scope, startDate, endDate) {
  const currency = scope.currency || 'NGN';

  const completedMatch = buildTransactionMatch(scope, startDate, endDate, {
    status: { $in: COMPLETED_STATUSES },
  });
  const refundedMatch = buildTransactionMatch(scope, startDate, endDate, {
    $or: [{ status: 'REFUNDED' }, { paymentStatus: 'REFUNDED' }],
  });
  const cancelledMatch = buildTransactionMatch(scope, startDate, endDate, {
    status: 'CANCELLED',
  });

  const expenseMatch = {
    businessId: scope.businessId,
    status: 'APPROVED',
    date: { $gte: startDate, $lte: endDate },
  };
  if (scope.matchStore) expenseMatch.storeId = scope.matchStore;

  const paymentMatch = {
    businessId: scope.businessId,
    status: 'COMPLETED',
    processedAt: { $gte: startDate, $lte: endDate },
  };
  if (scope.matchStore) paymentMatch.storeId = scope.matchStore;
  if (scope.restrictToOwnSales && scope.actorId) {
    paymentMatch.processedBy = scope.actorId;
  }

  const [
    salesAgg,
    refundedAgg,
    cancelledCount,
    cogsAgg,
    expenseAgg,
    paymentAgg,
  ] = await Promise.all([
    Transaction.aggregate([
      { $match: completedMatch },
      {
        $group: {
          _id: null,
          transactionCount: { $sum: 1 },
          subtotalSum: { $sum: { $ifNull: ['$subtotal', 0] } },
          discountSum: { $sum: { $ifNull: ['$discountTotal', 0] } },
          taxSum: { $sum: { $ifNull: ['$taxTotal', 0] } },
          totalAmountSum: { $sum: { $ifNull: ['$totalAmount', 0] } },
          highestTransaction: { $max: '$totalAmount' },
          lowestTransaction: { $min: '$totalAmount' },
          creditSalesTotal: {
            $sum: {
              $cond: [
                {
                  $or: [
                    { $eq: ['$paymentMethod', 'CREDIT'] },
                    { $eq: ['$isCreditSale', true] },
                  ],
                },
                { $ifNull: ['$totalAmount', 0] },
                0,
              ],
            },
          },
          uniqueCustomers: { $addToSet: '$customerId' },
        },
      },
    ]),
    Transaction.aggregate([
      { $match: refundedMatch },
      {
        $group: {
          _id: null,
          refundCount: { $sum: 1 },
          refundedSubtotal: { $sum: { $ifNull: ['$subtotal', 0] } },
          refundedTax: { $sum: { $ifNull: ['$taxTotal', 0] } },
          refundedTotal: { $sum: { $ifNull: ['$totalAmount', 0] } },
        },
      },
    ]),
    Transaction.countDocuments(cancelledMatch),
    Transaction.aggregate([
      { $match: completedMatch },
      {
        $lookup: {
          from: 'transactionitems',
          localField: '_id',
          foreignField: 'transactionId',
          as: 'itemDocs',
        },
      },
      { $unwind: '$itemDocs' },
      {
        $project: {
          netQty: {
            $max: [
              0,
              {
                $subtract: [
                  { $ifNull: ['$itemDocs.quantity', 0] },
                  { $ifNull: ['$itemDocs.returnedQuantity', 0] },
                ],
              },
            ],
          },
          unitCost: { $ifNull: ['$itemDocs.costPrice', 0] },
          itemDiscount: { $ifNull: ['$itemDocs.discountAmount', 0] },
        },
      },
      {
        $group: {
          _id: null,
          unitsSold: { $sum: '$netQty' },
          cogs: { $sum: { $multiply: ['$netQty', '$unitCost'] } },
          itemDiscounts: { $sum: '$itemDiscount' },
          itemsWithoutCost: {
            $sum: { $cond: [{ $lte: ['$unitCost', 0] }, 1, 0] },
          },
          totalLineItems: { $sum: 1 },
        },
      },
    ]),
    Expense.aggregate([
      { $match: expenseMatch },
      {
        $group: {
          _id: null,
          totalExpenses: { $sum: '$amount' },
          expenseCount: { $sum: 1 },
        },
      },
    ]),
    Payment.aggregate([
      { $match: paymentMatch },
      {
        $group: {
          _id: null,
          totalCollected: {
            $sum: {
              $cond: [{ $ne: ['$method', 'CREDIT'] }, '$amount', 0],
            },
          },
          cashCollected: {
            $sum: {
              $cond: [{ $eq: ['$method', 'CASH'] }, '$amount', 0],
            },
          },
          nonCashCollected: {
            $sum: {
              $cond: [
                { $in: ['$method', ['CARD', 'TRANSFER', 'MOBILE_MONEY']] },
                '$amount',
                0,
              ],
            },
          },
          paymentCount: { $sum: 1 },
        },
      },
    ]),
  ]);

  const s = salesAgg[0] || {};
  const r = refundedAgg[0] || {};
  const c = cogsAgg[0] || {};
  const e = expenseAgg[0] || {};
  const p = paymentAgg[0] || {};

  const discounts = roundMoney(
    Math.max(Number(s.discountSum || 0), Number(c.itemDiscounts || 0)),
    currency,
  );
  const returns = roundMoney(r.refundedSubtotal || 0, currency);
  const refundsTotal = roundMoney(r.refundedTotal || 0, currency);
  const grossSales = addMoney(s.subtotalSum || 0, s.discountSum || 0, currency);
  const netSales = subMoney(subMoney(grossSales, discounts, currency), returns, currency);
  const taxCollected = subMoney(s.taxSum || 0, r.refundedTax || 0, currency);
  const totalRevenue = subMoney(s.totalAmountSum || 0, refundsTotal, currency);

  const cogs = roundMoney(c.cogs || 0, currency);
  const grossProfit = subMoney(netSales, cogs, currency);
  const grossProfitMargin = safePercentage(grossProfit, netSales, 2);

  const totalExpenses = roundMoney(e.totalExpenses || 0, currency);
  const netProfit = subMoney(grossProfit, totalExpenses, currency);
  const netProfitMargin = safePercentage(netProfit, netSales, 2);

  const completedTransactions = s.transactionCount || 0;
  const averageTransactionValue = completedTransactions > 0
    ? roundMoney(divSafe(netSales, completedTransactions, 2), currency)
    : 0;

  const customerIds = (s.uniqueCustomers || []).filter(Boolean);

  return {
    currency,
    grossSales,
    discounts,
    returns,
    refundsTotal,
    netSales,
    taxCollected,
    totalRevenue,
    cogs,
    grossProfit,
    grossProfitMargin,
    totalExpenses,
    expenseCount: e.expenseCount || 0,
    netProfit,
    netProfitMargin,
    completedTransactions,
    refundedTransactions: r.refundCount || 0,
    cancelledTransactions: cancelledCount || 0,
    averageTransactionValue,
    highestTransaction: roundMoney(s.highestTransaction || 0, currency),
    lowestTransaction: roundMoney(s.lowestTransaction || 0, currency),
    unitsSold: c.unitsSold || 0,
    creditSalesTotal: roundMoney(s.creditSalesTotal || 0, currency),
    collections: {
      totalCollected: roundMoney(p.totalCollected || 0, currency),
      cashCollected: roundMoney(p.cashCollected || 0, currency),
      nonCashCollected: roundMoney(p.nonCashCollected || 0, currency),
      paymentCount: p.paymentCount || 0,
    },
    transactingCustomerCount: customerIds.length,
    dataQuality: {
      totalLineItems: c.totalLineItems || 0,
      itemsMissingCostPrice: c.itemsWithoutCost || 0,
      costCoveragePercent: c.totalLineItems
        ? safePercentage((c.totalLineItems || 0) - (c.itemsWithoutCost || 0), c.totalLineItems, 1)
        : 100,
    },
  };
}

/**
 * Computes current point-in-time inventory snapshot for the business/store scope.
 */
async function computeInventorySnapshot(scope) {
  const currency = scope.currency || 'NGN';
  const match = { businessId: scope.businessId };
  if (scope.matchStore) match.storeId = scope.matchStore;

  const [agg] = await Inventory.aggregate([
    { $match: match },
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
      $project: {
        quantity: { $ifNull: ['$quantity', 0] },
        reservedQuantity: { $ifNull: ['$reservedQuantity', 0] },
        damagedQuantity: { $ifNull: ['$damagedQuantity', 0] },
        expiredQuantity: { $ifNull: ['$expiredQuantity', 0] },
        inTransitQuantity: { $ifNull: ['$inTransitQuantity', 0] },
        reorderPoint: { $ifNull: ['$reorderPoint', 5] },
        maxStockLevel: { $ifNull: ['$product.maxStockLevel', 0] },
        unitPrice: { $ifNull: ['$product.unitPrice', 0] },
        unitCost: {
          $cond: [
            { $gt: [{ $ifNull: ['$averageCost', 0] }, 0] },
            '$averageCost',
            { $ifNull: ['$product.costPrice', 0] },
          ],
        },
        isActive: { $ifNull: ['$product.isActive', true] },
      },
    },
    {
      $group: {
        _id: null,
        totalProducts: { $sum: 1 },
        totalStock: { $sum: '$quantity' },
        reservedStock: { $sum: '$reservedQuantity' },
        damagedStock: { $sum: '$damagedQuantity' },
        expiredStock: { $sum: '$expiredQuantity' },
        inTransitStock: { $sum: '$inTransitQuantity' },
        valuationAtCost: { $sum: { $multiply: ['$quantity', '$unitCost'] } },
        potentialSellingValue: { $sum: { $multiply: ['$quantity', '$unitPrice'] } },
        lowStockProducts: {
          $sum: {
            $cond: [
              { $and: [{ $gt: ['$quantity', 0] }, { $lte: ['$quantity', '$reorderPoint'] }] },
              1,
              0,
            ],
          },
        },
        outOfStockProducts: {
          $sum: { $cond: [{ $lte: ['$quantity', 0] }, 1, 0] },
        },
        overstockProducts: {
          $sum: {
            $cond: [
              {
                $or: [
                  { $and: [{ $gt: ['$maxStockLevel', 0] }, { $gt: ['$quantity', '$maxStockLevel'] }] },
                  { $gt: ['$quantity', { $multiply: ['$reorderPoint', 4] }] },
                ],
              },
              1,
              0,
            ],
          },
        },
        discontinuedProducts: {
          $sum: { $cond: [{ $eq: ['$isActive', false] }, 1, 0] },
        },
        missingCostCount: {
          $sum: { $cond: [{ $and: [{ $gt: ['$quantity', 0] }, { $lte: ['$unitCost', 0] }] }, 1, 0] },
        },
      },
    },
  ]);

  const row = agg || {};
  const valuationAtCost = roundMoney(row.valuationAtCost || 0, currency);
  const potentialSellingValue = roundMoney(row.potentialSellingValue || 0, currency);

  return {
    currency,
    totalProducts: row.totalProducts || 0,
    totalStock: row.totalStock || 0,
    availableStock: Math.max(0, (row.totalStock || 0) - (row.reservedStock || 0)),
    reservedStock: row.reservedStock || 0,
    damagedStock: row.damagedStock || 0,
    expiredStock: row.expiredStock || 0,
    inTransitStock: row.inTransitStock || 0,
    valuationAtCost,
    potentialSellingValue,
    potentialGrossProfit: subMoney(potentialSellingValue, valuationAtCost, currency),
    lowStockProducts: row.lowStockProducts || 0,
    outOfStockProducts: row.outOfStockProducts || 0,
    overstockProducts: row.overstockProducts || 0,
    discontinuedProducts: row.discontinuedProducts || 0,
    missingCostCount: row.missingCostCount || 0,
  };
}

function buildKpiCard(key, currentValue, previousValue, currency, extra = {}) {
  const def = getMetricDefinition(key);
  const growth = calculateGrowth(currentValue, previousValue, currency);
  return {
    key,
    name: extra.name || def?.name || key,
    actual: growth.actual,
    previous: growth.previous,
    absoluteDifference: growth.absoluteDifference,
    percentageChange: growth.percentageChange,
    trend: growth.trend,
    currency: extra.isCurrency === false ? null : currency,
    unit: extra.unit || (extra.isCurrency === false ? 'count' : currency),
    explanation: extra.explanation || def?.definition || '',
    formula: def?.formula || '',
    drillDown: extra.drillDown || null,
  };
}

module.exports = {
  COMPLETED_STATUSES,
  buildTransactionMatch,
  computeCoreFinancialPeriodMetrics,
  computeInventorySnapshot,
  buildKpiCard,
};
