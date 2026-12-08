const Transaction = require('../../models/Transaction');
const PurchaseOrder = require('../../models/PurchaseOrder');
const Customer = require('../../models/Customer');
const CreditLedger = require('../../models/CreditLedger');
const Payment = require('../../models/Payment');
const Expense = require('../../models/Expense');
const Store = require('../../models/Store');
const {
  computeCoreFinancialPeriodMetrics,
  computeInventorySnapshot,
  buildKpiCard,
  COMPLETED_STATUSES,
  buildTransactionMatch,
} = require('../calculations/financialMetrics');
const { getMongoDateBucket } = require('../utils/dateRange');
const { roundMoney, safePercentage } = require('../utils/money');
const { CALCULATION_VERSION } = require('../metrics/definitions');
const reportCache = require('../cache/reportCache');

let FinancialAccount = null;
let JournalEntry = null;
try {
  FinancialAccount = require('../../models/FinancialAccount');
  JournalEntry = require('../../models/JournalEntry');
} catch {
  // Double-entry models are added in Phase 3
}

async function getLedgerBalancesIfAvailable(scope) {
  if (!FinancialAccount) return { available: false, cashBalance: null, bankBalance: null };
  const filter = {
    businessId: scope.businessId,
    isActive: true,
    subType: { $in: ['CASH', 'BANK'] },
  };
  if (scope.singleStoreId) filter.storeId = scope.singleStoreId;
  const accounts = await FinancialAccount.find(filter).select('subType currentBalance').lean();
  if (!accounts || accounts.length === 0) {
    return { available: false, cashBalance: null, bankBalance: null };
  }
  let cashBalance = 0;
  let bankBalance = 0;
  for (const a of accounts) {
    if (a.subType === 'CASH') cashBalance += Number(a.currentBalance || 0);
    if (a.subType === 'BANK') bankBalance += Number(a.currentBalance || 0);
  }
  return {
    available: true,
    cashBalance: roundMoney(cashBalance, scope.currency),
    bankBalance: roundMoney(bankBalance, scope.currency),
  };
}

async function getExecutiveOverview(scope, range, groupBy = 'day') {
  const cacheKey = reportCache.buildKey(scope, 'executive_overview', {
    start: range.startDate.toISOString(),
    end: range.endDate.toISOString(),
    prevStart: range.previousStartDate?.toISOString(),
    prevEnd: range.previousEndDate?.toISOString(),
    groupBy,
  });
  const cached = reportCache.get(cacheKey);
  if (cached) return cached;

  const currency = scope.currency;
  const tz = scope.timeZone;

  // Core period + comparison metrics
  const [current, previous, inventorySnapshot, ledgerBalances] = await Promise.all([
    computeCoreFinancialPeriodMetrics(scope, range.startDate, range.endDate),
    range.previousStartDate
      ? computeCoreFinancialPeriodMetrics(scope, range.previousStartDate, range.previousEndDate)
      : Promise.resolve(null),
    computeInventorySnapshot(scope),
    getLedgerBalancesIfAvailable(scope),
  ]);

  const prev = previous || {
    grossSales: 0,
    netSales: 0,
    totalRevenue: 0,
    cogs: 0,
    grossProfit: 0,
    grossProfitMargin: 0,
    totalExpenses: 0,
    netProfit: 0,
    netProfitMargin: 0,
    completedTransactions: 0,
    averageTransactionValue: 0,
    unitsSold: 0,
  };

  // Purchases, Receivables, Payables, Customers, Charts
  const purchaseMatchCur = {
    businessId: scope.businessId,
    status: { $ne: 'CANCELLED' },
    orderedAt: { $gte: range.startDate, $lte: range.endDate },
  };
  const purchaseMatchPrev = range.previousStartDate
    ? {
        businessId: scope.businessId,
        status: { $ne: 'CANCELLED' },
        orderedAt: { $gte: range.previousStartDate, $lte: range.previousEndDate },
      }
    : null;
  if (scope.matchStore) {
    purchaseMatchCur.storeId = scope.matchStore;
    if (purchaseMatchPrev) purchaseMatchPrev.storeId = scope.matchStore;
  }

  const arMatch = {
    businessId: scope.businessId,
    status: { $in: ['OPEN', 'PARTIAL', 'OVERDUE'] },
    ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
  };
  const apMatch = {
    businessId: scope.businessId,
    status: { $in: ['ORDERED', 'PARTIAL', 'RECEIVED'] },
    balanceDue: { $gt: 0 },
    ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
  };

  const txMatch = buildTransactionMatch(scope, range.startDate, range.endDate, {
    status: { $in: COMPLETED_STATUSES },
  });
  const dateBucket = getMongoDateBucket('$createdAt', groupBy, tz);
  const expenseBucket = getMongoDateBucket('$date', groupBy, tz);
  const paymentBucket = getMongoDateBucket('$processedAt', groupBy, tz);

  const [
    curPurchasesAgg,
    prevPurchasesAgg,
    arAgg,
    apAgg,
    totalCustomersCount,
    newCustomersCur,
    newCustomersPrev,
    returningCustomersAgg,
    salesTrendAgg,
    expenseTrendAgg,
    cashInTrendAgg,
    paymentMethodAgg,
    branchAgg,
    topProductsAgg,
    topCategoriesAgg,
    employeeAgg,
  ] = await Promise.all([
    PurchaseOrder.aggregate([
      { $match: purchaseMatchCur },
      { $group: { _id: null, total: { $sum: '$totalAmount' } } },
    ]),
    purchaseMatchPrev
      ? PurchaseOrder.aggregate([
          { $match: purchaseMatchPrev },
          { $group: { _id: null, total: { $sum: '$totalAmount' } } },
        ])
      : Promise.resolve([]),
    CreditLedger.aggregate([
      { $match: arMatch },
      { $group: { _id: null, total: { $sum: '$balanceDue' } } },
    ]),
    PurchaseOrder.aggregate([
      { $match: apMatch },
      { $group: { _id: null, total: { $sum: '$balanceDue' } } },
    ]),
    Customer.countDocuments({
      businessId: scope.businessId,
      isActive: true,
      ...(scope.matchStore ? { $or: [{ storeId: scope.matchStore }, { storeId: null }] } : {}),
    }),
    Customer.countDocuments({
      businessId: scope.businessId,
      createdAt: { $gte: range.startDate, $lte: range.endDate },
    }),
    range.previousStartDate
      ? Customer.countDocuments({
          businessId: scope.businessId,
          createdAt: { $gte: range.previousStartDate, $lte: range.previousEndDate },
        })
      : Promise.resolve(0),
    Transaction.aggregate([
      { $match: { ...txMatch, customerId: { $ne: null } } },
      { $group: { _id: '$customerId', count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
      { $count: 'returning' },
    ]),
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
      {
        $addFields: {
          txCost: {
            $reduce: {
              input: '$itemDocs',
              initialValue: 0,
              in: {
                $add: [
                  '$$value',
                  { $multiply: [{ $ifNull: ['$$this.quantity', 0] }, { $ifNull: ['$$this.costPrice', 0] }] },
                ],
              },
            },
          },
        },
      },
      {
        $group: {
          _id: dateBucket,
          revenue: { $sum: '$totalAmount' },
          netSales: { $sum: '$subtotal' },
          cogs: { $sum: '$txCost' },
          transactions: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    Expense.aggregate([
      {
        $match: {
          businessId: scope.businessId,
          status: 'APPROVED',
          date: { $gte: range.startDate, $lte: range.endDate },
          ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
        },
      },
      { $group: { _id: expenseBucket, expenses: { $sum: '$amount' } } },
      { $sort: { _id: 1 } },
    ]),
    Payment.aggregate([
      {
        $match: {
          businessId: scope.businessId,
          status: 'COMPLETED',
          method: { $ne: 'CREDIT' },
          processedAt: { $gte: range.startDate, $lte: range.endDate },
          ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
        },
      },
      { $group: { _id: paymentBucket, inflow: { $sum: '$amount' } } },
      { $sort: { _id: 1 } },
    ]),
    Transaction.aggregate([
      { $match: txMatch },
      {
        $group: {
          _id: { $ifNull: ['$paymentMethod', 'UNKNOWN'] },
          total: { $sum: '$totalAmount' },
          count: { $sum: 1 },
        },
      },
      { $sort: { total: -1 } },
    ]),
    Transaction.aggregate([
      { $match: txMatch },
      {
        $group: {
          _id: '$storeId',
          revenue: { $sum: '$totalAmount' },
          netSales: { $sum: '$subtotal' },
          transactions: { $sum: 1 },
        },
      },
      {
        $lookup: {
          from: 'stores',
          localField: '_id',
          foreignField: '_id',
          as: 'store',
        },
      },
      { $unwind: { path: '$store', preserveNullAndEmptyArrays: true } },
      {
        $project: {
          storeId: '$_id',
          storeName: { $ifNull: ['$store.name', 'Unknown Store'] },
          storeCode: '$store.code',
          revenue: 1,
          netSales: 1,
          transactions: 1,
        },
      },
      { $sort: { revenue: -1 } },
    ]),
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
          _id: '$itemDocs.productId',
          name: { $first: '$itemDocs.name' },
          sku: { $first: '$itemDocs.sku' },
          category: { $first: '$itemDocs.category' },
          revenue: { $sum: '$itemDocs.totalPrice' },
          cogs: { $sum: { $multiply: ['$itemDocs.quantity', { $ifNull: ['$itemDocs.costPrice', 0] }] } },
          unitsSold: { $sum: '$itemDocs.quantity' },
        },
      },
      {
        $addFields: {
          grossProfit: { $subtract: ['$revenue', '$cogs'] },
        },
      },
      { $sort: { revenue: -1 } },
      { $limit: 10 },
    ]),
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
          _id: { $ifNull: ['$itemDocs.category', 'Uncategorized'] },
          revenue: { $sum: '$itemDocs.totalPrice' },
          cogs: { $sum: { $multiply: ['$itemDocs.quantity', { $ifNull: ['$itemDocs.costPrice', 0] }] } },
          unitsSold: { $sum: '$itemDocs.quantity' },
        },
      },
      {
        $addFields: {
          grossProfit: { $subtract: ['$revenue', '$cogs'] },
        },
      },
      { $sort: { revenue: -1 } },
      { $limit: 10 },
    ]),
    Transaction.aggregate([
      { $match: txMatch },
      {
        $group: {
          _id: '$salesAttendantId',
          revenue: { $sum: '$totalAmount' },
          transactions: { $sum: 1 },
        },
      },
      {
        $lookup: {
          from: 'users',
          localField: '_id',
          foreignField: '_id',
          as: 'user',
        },
      },
      { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
      {
        $project: {
          employeeId: '$_id',
          name: {
            $trim: {
              input: {
                $concat: [
                  { $ifNull: ['$user.firstName', ''] },
                  ' ',
                  { $ifNull: ['$user.lastName', ''] },
                ],
              },
            },
          },
          role: '$user.role',
          revenue: 1,
          transactions: 1,
        },
      },
      { $sort: { revenue: -1 } },
      { $limit: 10 },
    ]),
  ]);

  const totalPurchasesCur = roundMoney(curPurchasesAgg[0]?.total || 0, currency);
  const totalPurchasesPrev = roundMoney(prevPurchasesAgg[0]?.total || 0, currency);
  const receivablesTotal = roundMoney(arAgg[0]?.total || 0, currency);
  const payablesTotal = roundMoney(apAgg[0]?.total || 0, currency);
  const returningCustomersCount = returningCustomersAgg[0]?.returning || 0;

  // Merge time-series cleanly by date label
  const bucketMap = new Map();
  const ensureBucket = (periodLabel) => {
    if (!bucketMap.has(periodLabel)) {
      bucketMap.set(periodLabel, {
        period: periodLabel,
        revenue: 0,
        netSales: 0,
        cogs: 0,
        grossProfit: 0,
        expenses: 0,
        netProfit: 0,
        cashInflow: 0,
        cashOutflow: 0,
        transactions: 0,
      });
    }
    return bucketMap.get(periodLabel);
  };

  for (const row of salesTrendAgg) {
    const b = ensureBucket(row._id);
    b.revenue = roundMoney(row.revenue, currency);
    b.netSales = roundMoney(row.netSales, currency);
    b.cogs = roundMoney(row.cogs, currency);
    b.grossProfit = roundMoney(row.netSales - row.cogs, currency);
    b.transactions = row.transactions;
  }
  for (const row of expenseTrendAgg) {
    const b = ensureBucket(row._id);
    b.expenses = roundMoney(row.expenses, currency);
    b.cashOutflow = roundMoney(row.expenses, currency);
  }
  for (const row of cashInTrendAgg) {
    const b = ensureBucket(row._id);
    b.cashInflow = roundMoney(row.inflow, currency);
  }

  const timeSeries = Array.from(bucketMap.values())
    .sort((a, b) => a.period.localeCompare(b.period))
    .map((b) => ({
      ...b,
      netProfit: roundMoney(b.grossProfit - b.expenses, currency),
    }));

  const totalPayVol = paymentMethodAgg.reduce((s, p) => s + (p.total || 0), 0);
  const paymentDistribution = paymentMethodAgg.map((p) => ({
    method: p._id,
    amount: roundMoney(p.total, currency),
    count: p.count,
    percentage: safePercentage(p.total, totalPayVol, 2),
  }));

  const kpis = [
    buildKpiCard('grossSales', current.grossSales, prev.grossSales, currency, { drillDown: '/reports/sales' }),
    buildKpiCard('netSales', current.netSales, prev.netSales, currency, { drillDown: '/reports/sales' }),
    buildKpiCard('totalRevenue', current.totalRevenue, prev.totalRevenue, currency, { drillDown: '/reports/sales' }),
    buildKpiCard('cogs', current.cogs, prev.cogs, currency, { drillDown: '/reports/financial' }),
    buildKpiCard('grossProfit', current.grossProfit, prev.grossProfit, currency, { drillDown: '/reports/financial' }),
    buildKpiCard('grossProfitMargin', current.grossProfitMargin, prev.grossProfitMargin, currency, {
      isCurrency: false,
      unit: '%',
      drillDown: '/reports/financial',
    }),
    buildKpiCard('totalExpenses', current.totalExpenses, prev.totalExpenses, currency, { drillDown: '/reports/financial' }),
    buildKpiCard('netProfit', current.netProfit, prev.netProfit, currency, { drillDown: '/reports/financial' }),
    buildKpiCard('netProfitMargin', current.netProfitMargin, prev.netProfitMargin, currency, {
      isCurrency: false,
      unit: '%',
      drillDown: '/reports/financial',
    }),
    buildKpiCard('totalPurchases', totalPurchasesCur, totalPurchasesPrev, currency, {
      name: 'Total Purchases',
      explanation: 'Purchase orders placed (non-cancelled) in period.',
      drillDown: '/reports/purchases',
    }),
    buildKpiCard('inventoryValuation', inventorySnapshot.valuationAtCost, inventorySnapshot.valuationAtCost, currency, {
      drillDown: '/reports/inventory',
    }),
    buildKpiCard('accountsReceivable', receivablesTotal, receivablesTotal, currency, {
      drillDown: '/reports/credit',
    }),
    buildKpiCard('accountsPayable', payablesTotal, payablesTotal, currency, {
      drillDown: '/reports/purchases',
    }),
    buildKpiCard('completedTransactions', current.completedTransactions, prev.completedTransactions, currency, {
      name: 'Completed Transactions',
      isCurrency: false,
      unit: 'count',
      drillDown: '/reports/sales',
    }),
    buildKpiCard('averageTransactionValue', current.averageTransactionValue, prev.averageTransactionValue, currency, {
      drillDown: '/reports/sales',
    }),
    buildKpiCard('unitsSold', current.unitsSold, prev.unitsSold, currency, {
      name: 'Units Sold',
      isCurrency: false,
      unit: 'units',
      drillDown: '/reports/products',
    }),
    buildKpiCard('totalCustomers', totalCustomersCount, totalCustomersCount, currency, {
      name: 'Total Customers',
      isCurrency: false,
      unit: 'customers',
      drillDown: '/reports/customers',
    }),
    buildKpiCard('newCustomers', newCustomersCur, newCustomersPrev, currency, {
      name: 'New Customers',
      isCurrency: false,
      unit: 'customers',
      drillDown: '/reports/customers',
    }),
    buildKpiCard('returningCustomers', returningCustomersCount, returningCustomersCount, currency, {
      name: 'Returning Customers',
      isCurrency: false,
      unit: 'customers',
      drillDown: '/reports/customers',
    }),
    buildKpiCard('lowStockProducts', inventorySnapshot.lowStockProducts, inventorySnapshot.lowStockProducts, currency, {
      name: 'Low Stock Products',
      isCurrency: false,
      unit: 'products',
      drillDown: '/reports/inventory',
    }),
    buildKpiCard('outOfStockProducts', inventorySnapshot.outOfStockProducts, inventorySnapshot.outOfStockProducts, currency, {
      name: 'Out-of-Stock Products',
      isCurrency: false,
      unit: 'products',
      drillDown: '/reports/inventory',
    }),
  ];

  // Cash & Bank balances strictly when Chart of Accounts / GL exists (never fabricated)
  const unsupportedMetrics = [];
  if (ledgerBalances.available) {
    kpis.push(
      buildKpiCard('cashBalance', ledgerBalances.cashBalance, ledgerBalances.cashBalance, currency, {
        name: 'Cash Balance',
        explanation: 'Current ledger Cash account balance.',
        drillDown: '/reports/financial',
      }),
      buildKpiCard('bankBalance', ledgerBalances.bankBalance, ledgerBalances.bankBalance, currency, {
        name: 'Bank Balance',
        explanation: 'Current ledger Bank account balance.',
        drillDown: '/reports/financial',
      }),
    );
  } else {
    unsupportedMetrics.push({
      key: 'cashAndBankBalances',
      reason: 'Double-entry ledger accounts not yet initialized for this business.',
    });
  }

  const response = {
    scope: {
      businessId: scope.businessId,
      businessName: scope.businessName,
      currency,
      timeZone: tz,
      storeIds: scope.storeIds,
      isConsolidated: scope.isConsolidated,
    },
    period: {
      preset: range.period,
      startDate: range.startDate,
      endDate: range.endDate,
      previousStartDate: range.previousStartDate,
      previousEndDate: range.previousEndDate,
      groupBy,
    },
    kpis,
    summary: current,
    inventory: inventorySnapshot,
    charts: {
      revenueVsExpenses: timeSeries.map((d) => ({ period: d.period, revenue: d.revenue, expenses: d.expenses })),
      revenueVsGrossProfit: timeSeries.map((d) => ({ period: d.period, revenue: d.netSales, grossProfit: d.grossProfit })),
      netProfitTrend: timeSeries.map((d) => ({ period: d.period, netProfit: d.netProfit })),
      cashInflowVsOutflow: timeSeries.map((d) => ({ period: d.period, inflow: d.cashInflow, outflow: d.cashOutflow })),
      paymentMethodDistribution: paymentDistribution,
      salesByBranch: branchAgg.map((b) => ({
        ...b,
        revenue: roundMoney(b.revenue, currency),
        netSales: roundMoney(b.netSales, currency),
      })),
      topProducts: topProductsAgg.map((p) => ({
        ...p,
        revenue: roundMoney(p.revenue, currency),
        cogs: roundMoney(p.cogs, currency),
        grossProfit: roundMoney(p.grossProfit, currency),
      })),
      topCategories: topCategoriesAgg.map((c) => ({
        ...c,
        revenue: roundMoney(c.revenue, currency),
        cogs: roundMoney(c.cogs, currency),
        grossProfit: roundMoney(c.grossProfit, currency),
      })),
      employeePerformance: employeeAgg.map((e) => ({
        ...e,
        revenue: roundMoney(e.revenue, currency),
      })),
    },
    dataQuality: {
      ...current.dataQuality,
      unsupportedMetrics,
    },
    generatedAt: new Date().toISOString(),
    calculationVersion: CALCULATION_VERSION,
  };

  reportCache.set(cacheKey, response, 60 * 1000);
  return response;
}

module.exports = {
  getExecutiveOverview,
};
