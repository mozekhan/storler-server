const Transaction = require('../../models/Transaction');
const Inventory = require('../../models/Inventory');
const StockMovement = require('../../models/StockMovement');
const Customer = require('../../models/Customer');
const CreditLedger = require('../../models/CreditLedger');
const {
  computeCoreFinancialPeriodMetrics,
  computeInventorySnapshot,
  COMPLETED_STATUSES,
  buildTransactionMatch,
} = require('../calculations/financialMetrics');
const { roundMoney, safePercentage, divSafe } = require('../utils/money');
const { getMongoDateBucket } = require('../utils/dateRange');

async function getAbcXyzAnalysis(scope, range) {
  const currency = scope.currency;
  const txMatch = buildTransactionMatch(scope, range.startDate, range.endDate, {
    status: { $in: COMPLETED_STATUSES },
  });
  const weekBucket = getMongoDateBucket('$createdAt', 'week', scope.timeZone);

  const weeklySales = await Transaction.aggregate([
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
        _id: { productId: '$itemDocs.productId', week: weekBucket },
        name: { $first: '$itemDocs.name' },
        sku: { $first: '$itemDocs.sku' },
        category: { $first: '$itemDocs.category' },
        units: { $sum: '$itemDocs.quantity' },
        revenue: { $sum: '$itemDocs.totalPrice' },
      },
    },
  ]);

  if (weeklySales.length === 0) {
    return {
      currency,
      insufficientData: true,
      message: 'No completed sales in the selected period to classify products.',
      items: [],
      matrixSummary: {},
    };
  }

  const allWeeks = Array.from(new Set(weeklySales.map((r) => r._id.week))).sort();
  const byProduct = new Map();
  for (const row of weeklySales) {
    const pid = String(row._id.productId);
    const p = byProduct.get(pid) || {
      productId: pid,
      sku: row.sku,
      name: row.name,
      category: row.category || 'Uncategorized',
      totalRevenue: 0,
      totalUnits: 0,
      weeklyUnits: new Map(),
    };
    p.totalRevenue += row.revenue || 0;
    p.totalUnits += row.units || 0;
    p.weeklyUnits.set(row._id.week, (p.weeklyUnits.get(row._id.week) || 0) + (row.units || 0));
    byProduct.set(pid, p);
  }

  const totalRev = Array.from(byProduct.values()).reduce((s, p) => s + p.totalRevenue, 0);
  const sorted = Array.from(byProduct.values()).sort((a, b) => b.totalRevenue - a.totalRevenue);

  let cumRev = 0;
  const matrixSummary = {};
  const classified = sorted.map((p) => {
    cumRev += p.totalRevenue;
    const cumPct = safePercentage(cumRev, totalRev, 2);
    const abc = cumPct <= 80 ? 'A' : cumPct <= 95 ? 'B' : 'C';

    const series = allWeeks.map((w) => p.weeklyUnits.get(w) || 0);
    const mean = series.length > 0 ? series.reduce((s, v) => s + v, 0) / series.length : 0;
    const variance =
      series.length > 0
        ? series.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / series.length
        : 0;
    const cv = mean > 0 ? Math.sqrt(variance) / mean : 99;
    const xyz = cv <= 0.5 ? 'X' : cv <= 1.0 ? 'Y' : 'Z';
    const cell = `${abc}${xyz}`;
    matrixSummary[cell] = (matrixSummary[cell] || 0) + 1;

    const recommendationMap = {
      AX: 'High value, steady demand — maintain tight safety stock & automated frequent replenishment.',
      AY: 'High value, variable demand — monitor closely with dynamic reorder buffers.',
      AZ: 'High value, erratic demand — buy to order or hold minimal buffer to avoid capital lockup.',
      BX: 'Medium value, steady demand — standard scheduled replenishment.',
      BY: 'Medium value, variable demand — review monthly.',
      BZ: 'Medium value, erratic demand — reduce safety stock.',
      CX: 'Low value, steady demand — bulk order infrequently to save procurement cost.',
      CY: 'Low value, variable demand — order conservatively.',
      CZ: 'Low value, erratic demand — candidate for clearance/discontinuation.',
    };

    return {
      productId: p.productId,
      sku: p.sku,
      name: p.name,
      category: p.category,
      revenue: roundMoney(p.totalRevenue, currency),
      unitsSold: p.totalUnits,
      revenueSharePercent: safePercentage(p.totalRevenue, totalRev, 2),
      cumulativeSharePercent: cumPct,
      coefficientOfVariation: roundMoney(cv, currency),
      abcClass: abc,
      xyzClass: xyz,
      combinedClass: cell,
      recommendation: recommendationMap[cell],
    };
  });

  return {
    currency,
    weeksAnalyzed: allWeeks.length,
    totalRevenue: roundMoney(totalRev, currency),
    matrixSummary,
    items: classified,
    generatedAt: new Date().toISOString(),
  };
}

async function getInventoryAgeing(scope) {
  const currency = scope.currency;
  const invFilter = { businessId: scope.businessId, quantity: { $gt: 0 } };
  if (scope.matchStore) invFilter.storeId = scope.matchStore;

  const inventories = await Inventory.find(invFilter)
    .populate('productId', 'name sku category costPrice unitPrice')
    .populate('storeId', 'name code')
    .lean();

  // Look up latest positive stock receipt for more accurate batch age where present
  const receipts = await StockMovement.aggregate([
    {
      $match: {
        businessId: scope.businessId,
        type: { $in: ['OPENING', 'PURCHASE_RECEIPT', 'TRANSFER_IN'] },
        ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
      },
    },
    { $group: { _id: '$inventoryId', lastReceiptAt: { $max: '$createdAt' } } },
  ]);
  const receiptMap = new Map(receipts.map((r) => [String(r._id), r.lastReceiptAt]));

  const buckets = {
    '0-30': { units: 0, costValue: 0, skuCount: 0 },
    '31-60': { units: 0, costValue: 0, skuCount: 0 },
    '61-90': { units: 0, costValue: 0, skuCount: 0 },
    '91-180': { units: 0, costValue: 0, skuCount: 0 },
    '181-365': { units: 0, costValue: 0, skuCount: 0 },
    '365+': { units: 0, costValue: 0, skuCount: 0 },
  };

  const now = Date.now();
  const items = [];
  for (const inv of inventories) {
    if (!inv.productId) continue;
    const refDate = inv.lastRestockedAt || receiptMap.get(String(inv._id)) || inv.createdAt;
    const ageDays = Math.max(0, Math.floor((now - new Date(refDate).getTime()) / 86400000));
    const unitCost = inv.averageCost > 0 ? inv.averageCost : (inv.productId.costPrice || 0);
    const val = roundMoney(inv.quantity * unitCost, currency);

    const bucket =
      ageDays <= 30
        ? '0-30'
        : ageDays <= 60
          ? '31-60'
          : ageDays <= 90
            ? '61-90'
            : ageDays <= 180
              ? '91-180'
              : ageDays <= 365
                ? '181-365'
                : '365+';

    buckets[bucket].units += inv.quantity;
    buckets[bucket].costValue = roundMoney(buckets[bucket].costValue + val, currency);
    buckets[bucket].skuCount += 1;

    items.push({
      productId: inv.productId._id,
      sku: inv.productId.sku,
      name: inv.productId.name,
      storeName: inv.storeId?.name,
      quantity: inv.quantity,
      costValue: val,
      ageDays,
      ageBucket: bucket,
      lastSoldAt: inv.lastSoldAt || null,
      isDeadStock: ageDays > 180 && (!inv.lastSoldAt || (now - new Date(inv.lastSoldAt).getTime()) > 180 * 86400000),
    });
  }

  items.sort((a, b) => b.ageDays - a.ageDays);

  return {
    currency,
    buckets,
    deadStock: items.filter((i) => i.isDeadStock).slice(0, 50),
    items: items.slice(0, 100),
    generatedAt: new Date().toISOString(),
  };
}

async function getCustomerRetentionAndSegments(scope, range) {
  const currency = scope.currency;
  const customers = await Customer.find({
    businessId: scope.businessId,
    isActive: true,
    ...(scope.matchStore ? { $or: [{ storeId: scope.matchStore }, { storeId: null }] } : {}),
  }).lean();

  if (customers.length === 0) {
    return {
      currency,
      insufficientData: true,
      message: 'No customer records found yet. Link customers during sales to compute retention and CLV.',
      retention: null,
      segments: {},
    };
  }

  const periodTxCustomers = new Set(
    (
      await Transaction.distinct('customerId', {
        businessId: scope.businessId,
        ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
        status: { $in: COMPLETED_STATUSES },
        customerId: { $ne: null },
        createdAt: { $gte: range.startDate, $lte: range.endDate },
      })
    ).map(String),
  );

  // Eligible cohort = customers created before the current reporting period started
  const eligibleCohort = customers.filter((c) => new Date(c.createdAt) < range.startDate);
  const retainedFromCohort = eligibleCohort.filter((c) => periodTxCustomers.has(String(c._id)));
  const retentionRate =
    eligibleCohort.length > 0 ? safePercentage(retainedFromCohort.length, eligibleCohort.length, 2) : null;
  const churnRate = retentionRate !== null ? roundMoney(100 - retentionRate, currency) : null;

  const repeatBuyers = customers.filter((c) => (c.orderCount || 0) > 1);
  const repeatPurchaseRate = safePercentage(repeatBuyers.length, customers.length, 2);
  const avgClv = divSafe(
    customers.reduce((s, c) => s + (c.totalSpent || 0), 0),
    customers.length,
    2,
  );

  const now = Date.now();
  const segments = {
    NEW: [],
    REGULAR: [],
    LOYAL: [],
    VIP: [],
    HIGH_VALUE: [],
    WHOLESALE: [],
    RETAIL: [],
    CREDIT: [],
    INACTIVE: [],
    AT_RISK: [],
  };

  for (const c of customers) {
    const daysSinceLast = c.lastPurchaseAt
      ? Math.floor((now - new Date(c.lastPurchaseAt).getTime()) / 86400000)
      : null;

    if (c.customerGroup === 'WHOLESALE') segments.WHOLESALE.push(c);
    else segments.RETAIL.push(c);
    if ((c.currentBalance || 0) > 0) segments.CREDIT.push(c);

    if ((c.orderCount || 0) <= 1 && new Date(c.createdAt) >= new Date(now - 30 * 86400000)) {
      segments.NEW.push(c);
    } else if (daysSinceLast !== null && daysSinceLast > 90) {
      segments.INACTIVE.push(c);
    } else if (daysSinceLast !== null && daysSinceLast > 45) {
      segments.AT_RISK.push(c);
    } else if ((c.orderCount || 0) >= 10 || (c.totalSpent || 0) >= avgClv * 3) {
      segments.VIP.push(c);
    } else if ((c.orderCount || 0) >= 5) {
      segments.LOYAL.push(c);
    } else {
      segments.REGULAR.push(c);
    }
    if ((c.totalSpent || 0) >= avgClv * 2) segments.HIGH_VALUE.push(c);
  }

  return {
    currency,
    retention: {
      totalCustomers: customers.length,
      eligibleCohortSize: eligibleCohort.length,
      retainedCohortCount: retainedFromCohort.length,
      retentionRate,
      churnRate,
      repeatPurchaseRate,
      averageCustomerLifetimeValue: roundMoney(avgClv, currency),
    },
    segmentsSummary: Object.entries(segments).map(([segment, list]) => ({
      segment,
      count: list.length,
      totalSpent: roundMoney(list.reduce((s, c) => s + (c.totalSpent || 0), 0), currency),
    })),
    atRiskCustomers: segments.AT_RISK.slice(0, 20),
    vipCustomers: segments.VIP.slice(0, 20),
    generatedAt: new Date().toISOString(),
  };
}

function classifyScore(score) {
  if (score >= 80) return 'HEALTHY';
  if (score >= 55) return 'ATTENTION_NEEDED';
  return 'AT_RISK';
}

async function getBusinessHealthReport(scope, range) {
  const currency = scope.currency;
  const [cur, prev, inv, overdueCount, totalActiveCredit, pendingRel] = await Promise.all([
    computeCoreFinancialPeriodMetrics(scope, range.startDate, range.endDate),
    range.previousStartDate
      ? computeCoreFinancialPeriodMetrics(scope, range.previousStartDate, range.previousEndDate)
      : Promise.resolve(null),
    computeInventorySnapshot(scope),
    CreditLedger.countDocuments({
      businessId: scope.businessId,
      status: { $in: ['OPEN', 'PARTIAL', 'OVERDUE'] },
      dueDate: { $lt: new Date() },
    }),
    CreditLedger.aggregate([
      { $match: { businessId: scope.businessId, status: { $in: ['OPEN', 'PARTIAL', 'OVERDUE'] } } },
      { $group: { _id: null, total: { $sum: '$balanceDue' } } },
    ]),
    Transaction.countDocuments({
      businessId: scope.businessId,
      status: { $in: ['PAID', 'PAYMENT_QR'] },
      warehouseStatus: { $ne: 'RELEASED' },
    }),
  ]);

  const receivables = roundMoney(totalActiveCredit[0]?.total || 0, currency);
  const indicators = [];

  // 1. Financial Health
  const finScore = cur.netProfit > 0 ? Math.min(100, 60 + Math.round(cur.netProfitMargin)) : 35;
  indicators.push({
    key: 'financialHealth',
    name: 'Financial Health',
    score: Math.max(0, Math.min(100, finScore)),
    status: classifyScore(finScore),
    supportingMetrics: {
      netProfit: cur.netProfit,
      netProfitMargin: cur.netProfitMargin,
      expenseToRevenueRatio: safePercentage(cur.totalExpenses, cur.netSales, 1),
    },
    identifiedProblems: cur.netProfit <= 0 ? ['Net profit is zero or negative in this period.'] : [],
    historicalTrend: prev ? (cur.netProfit >= prev.netProfit ? 'IMPROVING' : 'DECLINING') : 'BASELINE',
    recommendedAction:
      cur.netProfit <= 0
        ? 'Audit operating expenses and low-margin products immediately.'
        : 'Maintain positive operating leverage and build cash reserves.',
  });

  // 2. Sales Health
  const salesDelta = prev && prev.netSales > 0 ? ((cur.netSales - prev.netSales) / prev.netSales) * 100 : 0;
  const salesScore = cur.completedTransactions === 0 ? 30 : Math.max(30, Math.min(100, Math.round(70 + salesDelta * 0.5)));
  indicators.push({
    key: 'salesHealth',
    name: 'Sales Health',
    score: salesScore,
    status: classifyScore(salesScore),
    supportingMetrics: {
      netSales: cur.netSales,
      completedTransactions: cur.completedTransactions,
      periodGrowthPercent: roundMoney(salesDelta, currency),
    },
    identifiedProblems:
      cur.completedTransactions === 0
        ? ['No completed transactions recorded in period.']
        : salesDelta < -10
          ? ['Net sales declined by more than 10% vs previous period.']
          : [],
    historicalTrend: prev ? (salesDelta >= 0 ? 'IMPROVING' : 'DECLINING') : 'BASELINE',
    recommendedAction:
      salesDelta < 0
        ? 'Review top-declining categories and slow hours to run targeted promotions.'
        : 'Replicate top-performing branch and product strategies.',
  });

  // 3. Profitability
  const profScore = cur.grossProfitMargin >= 25 ? Math.min(100, Math.round(50 + cur.grossProfitMargin)) : Math.max(25, Math.round(cur.grossProfitMargin * 2));
  indicators.push({
    key: 'profitability',
    name: 'Profitability',
    score: profScore,
    status: classifyScore(profScore),
    supportingMetrics: {
      grossProfit: cur.grossProfit,
      grossMargin: cur.grossProfitMargin,
      netMargin: cur.netProfitMargin,
      costCoveragePercent: cur.dataQuality.costCoveragePercent,
    },
    identifiedProblems: [
      ...(cur.grossProfitMargin < 15 ? ['Gross margin is below 15%.'] : []),
      ...(cur.dataQuality.costCoveragePercent < 80 ? ['Some sold items are missing costPrice entries.'] : []),
    ],
    historicalTrend: prev ? (cur.grossProfitMargin >= prev.grossProfitMargin ? 'IMPROVING' : 'DECLINING') : 'BASELINE',
    recommendedAction: 'Ensure every product has accurate costPrice and re-price items with shrinking margins.',
  });

  // 4. Cash Flow
  const collectionRatio = safePercentage(cur.collections.totalCollected, cur.totalRevenue, 1);
  const cashScore = cur.totalRevenue === 0 ? 50 : Math.min(100, Math.round(collectionRatio * 0.8 + (overdueCount === 0 ? 20 : 0)));
  indicators.push({
    key: 'cashFlow',
    name: 'Cash Flow & Liquidity',
    score: cashScore,
    status: classifyScore(cashScore),
    supportingMetrics: {
      cashCollected: cur.collections.totalCollected,
      collectionToRevenuePercent: collectionRatio,
      accountsReceivable: receivables,
      overdueCreditAccounts: overdueCount,
    },
    identifiedProblems: overdueCount > 0 ? [`${overdueCount} overdue customer credit account(s) require collection.`] : [],
    historicalTrend: prev ? (cur.collections.totalCollected >= prev.collections.totalCollected ? 'IMPROVING' : 'DECLINING') : 'BASELINE',
    recommendedAction: overdueCount > 0 ? 'Follow up on overdue credit balances before extending further credit.' : 'Collection velocity is healthy.',
  });

  // 5. Inventory Health
  const stockoutShare = safePercentage(inv.outOfStockProducts, inv.totalProducts, 1);
  const lowShare = safePercentage(inv.lowStockProducts, inv.totalProducts, 1);
  const invScore = Math.max(20, Math.min(100, Math.round(100 - stockoutShare * 1.5 - lowShare * 0.5)));
  indicators.push({
    key: 'inventory',
    name: 'Inventory Health',
    score: invScore,
    status: classifyScore(invScore),
    supportingMetrics: {
      valuationAtCost: inv.valuationAtCost,
      outOfStockProducts: inv.outOfStockProducts,
      lowStockProducts: inv.lowStockProducts,
      overstockProducts: inv.overstockProducts,
    },
    identifiedProblems: [
      ...(inv.outOfStockProducts > 0 ? [`${inv.outOfStockProducts} SKU(s) are out of stock.`] : []),
      ...(inv.lowStockProducts > 0 ? [`${inv.lowStockProducts} SKU(s) are at or below reorder point.`] : []),
    ],
    historicalTrend: 'SNAPSHOT',
    recommendedAction: inv.outOfStockProducts > 0 ? 'Prioritize reorder list for zero-stock fast movers.' : 'Stock levels are well balanced.',
  });

  // 6. Operational Efficiency
  const opsScore = Math.max(30, 95 - pendingRel * 5);
  indicators.push({
    key: 'operationalEfficiency',
    name: 'Operational Efficiency',
    score: opsScore,
    status: classifyScore(opsScore),
    supportingMetrics: {
      pendingWarehouseReleases: pendingRel,
      cancelledTransactions: cur.cancelledTransactions,
    },
    identifiedProblems: pendingRel > 5 ? [`${pendingRel} paid order(s) are awaiting warehouse stock release.`] : [],
    historicalTrend: 'SNAPSHOT',
    recommendedAction: pendingRel > 0 ? 'Clear pending warehouse release queue to keep QR workflow moving.' : 'Fulfilment queue is clear.',
  });

  return {
    currency,
    overallScore: Math.round(indicators.reduce((s, i) => s + i.score, 0) / indicators.length),
    indicators,
    generatedAt: new Date().toISOString(),
  };
}

module.exports = {
  getAbcXyzAnalysis,
  getInventoryAgeing,
  getCustomerRetentionAndSegments,
  getBusinessHealthReport,
};
