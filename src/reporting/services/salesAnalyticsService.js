const mongoose = require('mongoose');
const Transaction = require('../../models/Transaction');
const TransactionItem = require('../../models/TransactionItem');
const {
  computeCoreFinancialPeriodMetrics,
  buildTransactionMatch,
  COMPLETED_STATUSES,
} = require('../calculations/financialMetrics');
const { getMongoDateBucket } = require('../utils/dateRange');
const { roundMoney, safePercentage, divSafe, calculateGrowth } = require('../utils/money');
const { CALCULATION_VERSION } = require('../metrics/definitions');

async function getSalesSummary(scope, range) {
  const currency = scope.currency;
  const [current, previous, statusCounts] = await Promise.all([
    computeCoreFinancialPeriodMetrics(scope, range.startDate, range.endDate),
    range.previousStartDate
      ? computeCoreFinancialPeriodMetrics(scope, range.previousStartDate, range.previousEndDate)
      : Promise.resolve(null),
    Transaction.aggregate([
      { $match: buildTransactionMatch(scope, range.startDate, range.endDate) },
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
          totalAmount: { $sum: { $ifNull: ['$totalAmount', 0] } },
        },
      },
    ]),
  ]);

  const statusMap = {};
  for (const s of statusCounts) {
    statusMap[s._id] = { count: s.count, totalAmount: roundMoney(s.totalAmount, currency) };
  }

  return {
    currency,
    period: {
      preset: range.period,
      startDate: range.startDate,
      endDate: range.endDate,
      previousStartDate: range.previousStartDate,
      previousEndDate: range.previousEndDate,
    },
    summary: {
      grossSales: current.grossSales,
      netSales: current.netSales,
      discounts: current.discounts,
      returns: current.returns,
      totalRevenue: current.totalRevenue,
      taxCollected: current.taxCollected,
      cogs: current.cogs,
      grossProfit: current.grossProfit,
      grossMargin: current.grossProfitMargin,
      completedSales: current.completedTransactions,
      cancelledSales: statusMap.CANCELLED?.count || 0,
      cancelledAmount: statusMap.CANCELLED?.totalAmount || 0,
      voidedSales: statusMap.REFUNDED?.count || 0,
      pendingSales:
        (statusMap.PENDING?.count || 0) +
        (statusMap.SALES_QR?.count || 0) +
        (statusMap.PAID?.count || 0) +
        (statusMap.PAYMENT_QR?.count || 0),
      transactionCount: current.completedTransactions,
      averageTransactionValue: current.averageTransactionValue,
      highestTransaction: current.highestTransaction,
      lowestTransaction: current.lowestTransaction,
      totalUnitsSold: current.unitsSold,
    },
    comparison: previous
      ? {
          netSalesGrowth: calculateGrowth(current.netSales, previous.netSales, currency),
          revenueGrowth: calculateGrowth(current.totalRevenue, previous.totalRevenue, currency),
          grossProfitGrowth: calculateGrowth(current.grossProfit, previous.grossProfit, currency),
          transactionsGrowth: calculateGrowth(current.completedTransactions, previous.completedTransactions, currency),
        }
      : null,
    statusBreakdown: statusMap,
    generatedAt: new Date().toISOString(),
    calculationVersion: CALCULATION_VERSION,
  };
}

async function getSalesTrends(scope, range, groupBy = 'day') {
  const currency = scope.currency;
  const match = buildTransactionMatch(scope, range.startDate, range.endDate, {
    status: { $in: COMPLETED_STATUSES },
  });
  const bucket = getMongoDateBucket('$createdAt', groupBy, scope.timeZone);

  const rows = await Transaction.aggregate([
    { $match: match },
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
        txUnits: { $sum: '$itemDocs.quantity' },
      },
    },
    {
      $group: {
        _id: bucket,
        grossSales: { $sum: { $add: [{ $ifNull: ['$subtotal', 0] }, { $ifNull: ['$discountTotal', 0] }] } },
        discounts: { $sum: { $ifNull: ['$discountTotal', 0] } },
        netSales: { $sum: { $ifNull: ['$subtotal', 0] } },
        tax: { $sum: { $ifNull: ['$taxTotal', 0] } },
        totalRevenue: { $sum: { $ifNull: ['$totalAmount', 0] } },
        cogs: { $sum: '$txCost' },
        unitsSold: { $sum: '$txUnits' },
        transactions: { $sum: 1 },
      },
    },
    { $sort: { _id: 1 } },
  ]);

  const series = rows.map((r) => {
    const netSales = roundMoney(r.netSales, currency);
    const cogs = roundMoney(r.cogs, currency);
    const grossProfit = roundMoney(netSales - cogs, currency);
    return {
      period: r._id,
      grossSales: roundMoney(r.grossSales, currency),
      discounts: roundMoney(r.discounts, currency),
      netSales,
      tax: roundMoney(r.tax, currency),
      totalRevenue: roundMoney(r.totalRevenue, currency),
      cogs,
      grossProfit,
      grossMargin: safePercentage(grossProfit, netSales, 2),
      unitsSold: r.unitsSold,
      transactions: r.transactions,
      averageTransactionValue: roundMoney(divSafe(netSales, r.transactions, 2), currency),
    };
  });

  return {
    currency,
    groupBy,
    series,
    generatedAt: new Date().toISOString(),
    calculationVersion: CALCULATION_VERSION,
  };
}

async function getSalesBreakdown(scope, range, dimension = 'product', { limit = 50 } = {}) {
  const currency = scope.currency;
  const txMatch = buildTransactionMatch(scope, range.startDate, range.endDate, {
    status: { $in: COMPLETED_STATUSES },
  });

  let rows = [];

  if (['product', 'category', 'brand', 'variant'].includes(dimension)) {
    const groupId =
      dimension === 'product'
        ? '$itemDocs.productId'
        : dimension === 'variant'
          ? { productId: '$itemDocs.productId', variantSku: { $ifNull: ['$itemDocs.variantSku', '$itemDocs.sku'] } }
          : dimension === 'brand'
            ? { $ifNull: ['$itemDocs.brand', 'Unbranded'] }
            : { $ifNull: ['$itemDocs.category', 'Uncategorized'] };

    rows = await Transaction.aggregate([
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
          _id: groupId,
          label: {
            $first:
              dimension === 'product'
                ? '$itemDocs.name'
                : dimension === 'variant'
                  ? '$itemDocs.name'
                  : dimension === 'brand'
                    ? { $ifNull: ['$itemDocs.brand', 'Unbranded'] }
                    : { $ifNull: ['$itemDocs.category', 'Uncategorized'] },
          },
          sku: { $first: '$itemDocs.sku' },
          unitsSold: { $sum: '$itemDocs.quantity' },
          netSales: { $sum: '$itemDocs.totalPrice' },
          discounts: { $sum: { $ifNull: ['$itemDocs.discountAmount', 0] } },
          tax: { $sum: { $ifNull: ['$itemDocs.taxAmount', 0] } },
          cogs: { $sum: { $multiply: ['$itemDocs.quantity', { $ifNull: ['$itemDocs.costPrice', 0] }] } },
          transactions: { $addToSet: '$_id' },
        },
      },
      {
        $project: {
          key: '$_id',
          label: 1,
          sku: 1,
          unitsSold: 1,
          netSales: 1,
          discounts: 1,
          tax: 1,
          cogs: 1,
          transactionCount: { $size: '$transactions' },
        },
      },
      { $sort: { netSales: -1 } },
      { $limit: Number(limit) },
    ]);
  } else if (['customer', 'customerGroup'].includes(dimension)) {
    rows = await Transaction.aggregate([
      { $match: txMatch },
      {
        $lookup: {
          from: 'customers',
          localField: 'customerId',
          foreignField: '_id',
          as: 'customer',
        },
      },
      { $unwind: { path: '$customer', preserveNullAndEmptyArrays: true } },
      {
        $group: {
          _id:
            dimension === 'customerGroup'
              ? { $ifNull: ['$customer.customerGroup', 'WALK_IN'] }
              : '$customerId',
          label: {
            $first:
              dimension === 'customerGroup'
                ? { $ifNull: ['$customer.customerGroup', 'WALK_IN'] }
                : { $ifNull: ['$customer.name', 'Walk-in Customer'] },
          },
          netSales: { $sum: '$subtotal' },
          totalRevenue: { $sum: '$totalAmount' },
          transactionCount: { $sum: 1 },
        },
      },
      { $sort: { netSales: -1 } },
      { $limit: Number(limit) },
    ]);
  } else if (['employee', 'cashier', 'salesperson'].includes(dimension)) {
    const field = dimension === 'cashier' ? '$financeAttendantId' : '$salesAttendantId';
    rows = await Transaction.aggregate([
      { $match: txMatch },
      {
        $group: {
          _id: field,
          netSales: { $sum: '$subtotal' },
          totalRevenue: { $sum: '$totalAmount' },
          discounts: { $sum: { $ifNull: ['$discountTotal', 0] } },
          transactionCount: { $sum: 1 },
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
          key: '$_id',
          label: {
            $cond: [
              { $ifNull: ['$user._id', false] },
              { $concat: ['$user.firstName', ' ', '$user.lastName'] },
              'Unassigned',
            ],
          },
          role: '$user.role',
          netSales: 1,
          totalRevenue: 1,
          discounts: 1,
          transactionCount: 1,
        },
      },
      { $sort: { netSales: -1 } },
      { $limit: Number(limit) },
    ]);
  } else if (dimension === 'store') {
    rows = await Transaction.aggregate([
      { $match: txMatch },
      {
        $group: {
          _id: '$storeId',
          netSales: { $sum: '$subtotal' },
          totalRevenue: { $sum: '$totalAmount' },
          tax: { $sum: { $ifNull: ['$taxTotal', 0] } },
          transactionCount: { $sum: 1 },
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
          key: '$_id',
          label: { $ifNull: ['$store.name', 'Unknown Store'] },
          code: '$store.code',
          netSales: 1,
          totalRevenue: 1,
          tax: 1,
          transactionCount: 1,
        },
      },
      { $sort: { netSales: -1 } },
    ]);
  } else if (dimension === 'hour' || dimension === 'weekday') {
    const expr =
      dimension === 'hour'
        ? { $hour: { date: '$createdAt', timezone: scope.timeZone } }
        : { $dayOfWeek: { date: '$createdAt', timezone: scope.timeZone } };
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const raw = await Transaction.aggregate([
      { $match: txMatch },
      {
        $group: {
          _id: expr,
          netSales: { $sum: '$subtotal' },
          totalRevenue: { $sum: '$totalAmount' },
          transactionCount: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]);
    rows = raw.map((r) => ({
      key: r._id,
      label:
        dimension === 'hour'
          ? `${String(r._id).padStart(2, '0')}:00`
          : dayNames[(r._id - 1) % 7] || String(r._id),
      netSales: r.netSales,
      totalRevenue: r.totalRevenue,
      transactionCount: r.transactionCount,
    }));
  } else {
    // paymentMethod, channel, transactionType
    const field =
      dimension === 'channel'
        ? { $ifNull: ['$channel', 'MOBILE'] }
        : dimension === 'transactionType'
          ? { $cond: [{ $eq: ['$isCreditSale', true] }, 'CREDIT_SALE', 'STANDARD_SALE'] }
          : { $ifNull: ['$paymentMethod', 'UNKNOWN'] };
    rows = await Transaction.aggregate([
      { $match: txMatch },
      {
        $group: {
          _id: field,
          netSales: { $sum: '$subtotal' },
          totalRevenue: { $sum: '$totalAmount' },
          transactionCount: { $sum: 1 },
        },
      },
      {
        $project: {
          key: '$_id',
          label: '$_id',
          netSales: 1,
          totalRevenue: 1,
          transactionCount: 1,
        },
      },
      { $sort: { netSales: -1 } },
    ]);
  }

  const grandTotal = rows.reduce((s, r) => s + Number(r.netSales || 0), 0);
  const items = rows.map((r) => {
    const netSales = roundMoney(r.netSales || 0, currency);
    const cogs = roundMoney(r.cogs || 0, currency);
    const grossProfit = r.cogs !== undefined ? roundMoney(netSales - cogs, currency) : null;
    return {
      key: r.key ?? r._id,
      label: r.label || String(r.key ?? r._id ?? 'N/A'),
      sku: r.sku,
      role: r.role,
      code: r.code,
      unitsSold: r.unitsSold ?? null,
      transactionCount: r.transactionCount || 0,
      netSales,
      totalRevenue: roundMoney(r.totalRevenue ?? netSales, currency),
      discounts: roundMoney(r.discounts || 0, currency),
      cogs: r.cogs !== undefined ? cogs : null,
      grossProfit,
      grossMargin: grossProfit !== null ? safePercentage(grossProfit, netSales, 2) : null,
      sharePercent: safePercentage(netSales, grandTotal, 2),
    };
  });

  return {
    currency,
    dimension,
    items,
    totalNetSales: roundMoney(grandTotal, currency),
    generatedAt: new Date().toISOString(),
    calculationVersion: CALCULATION_VERSION,
  };
}

async function getSalesTransactions(scope, range, query = {}) {
  const {
    page = 1,
    limit = 50,
    sortBy = 'createdAt',
    sortOrder = 'desc',
    paymentMethod,
    status,
    employeeId,
    customerId,
    search,
  } = query;

  const match = buildTransactionMatch(scope, range.startDate, range.endDate);
  if (paymentMethod) match.paymentMethod = paymentMethod;
  if (status) match.status = status;
  if (employeeId && mongoose.Types.ObjectId.isValid(employeeId)) {
    match.salesAttendantId = new mongoose.Types.ObjectId(employeeId);
  }
  if (customerId && mongoose.Types.ObjectId.isValid(customerId)) {
    match.customerId = new mongoose.Types.ObjectId(customerId);
  }
  if (search) {
    match.transactionNumber = { $regex: search, $options: 'i' };
  }

  const allowedSorts = {
    createdAt: 'createdAt',
    totalAmount: 'totalAmount',
    subtotal: 'subtotal',
    status: 'status',
  };
  const sortField = allowedSorts[sortBy] || 'createdAt';
  const sortDir = sortOrder === 'asc' ? 1 : -1;
  const skip = (Number(page) - 1) * Number(limit);

  const [transactions, total] = await Promise.all([
    Transaction.find(match)
      .populate('storeId', 'name code')
      .populate('salesAttendantId', 'firstName lastName role')
      .populate('customerId', 'name phone')
      .populate('items')
      .sort({ [sortField]: sortDir })
      .skip(skip)
      .limit(Number(limit))
      .lean(),
    Transaction.countDocuments(match),
  ]);

  const rows = transactions.map((t) => {
    const items = (t.items || []).map((li) => ({
      productId: li.productId,
      sku: li.sku,
      name: li.name,
      quantity: li.quantity,
      unitPrice: li.unitPrice,
      costPrice: li.costPrice || 0,
      discountAmount: li.discountAmount || 0,
      taxAmount: li.taxAmount || 0,
      totalPrice: li.totalPrice,
      grossProfit: roundMoney((li.totalPrice || 0) - (li.costPrice || 0) * (li.quantity || 0), scope.currency),
    }));
    const cogs = items.reduce((s, li) => s + (li.costPrice || 0) * (li.quantity || 0), 0);
    const grossProfit = roundMoney((t.subtotal || 0) - cogs, scope.currency);

    return {
      _id: t._id,
      transactionNumber: t.transactionNumber,
      createdAt: t.createdAt,
      store: t.storeId ? { _id: t.storeId._id, name: t.storeId.name, code: t.storeId.code } : null,
      employee: t.salesAttendantId
        ? { _id: t.salesAttendantId._id, name: `${t.salesAttendantId.firstName} ${t.salesAttendantId.lastName}`, role: t.salesAttendantId.role }
        : null,
      customer: t.customerId ? { _id: t.customerId._id, name: t.customerId.name, phone: t.customerId.phone } : null,
      items,
      itemCount: items.reduce((s, i) => s + (i.quantity || 0), 0),
      subtotal: roundMoney(t.subtotal, scope.currency),
      discountTotal: roundMoney(t.discountTotal, scope.currency),
      taxTotal: roundMoney(t.taxTotal, scope.currency),
      totalAmount: roundMoney(t.totalAmount, scope.currency),
      cogs: roundMoney(cogs, scope.currency),
      grossProfit,
      grossMargin: safePercentage(grossProfit, t.subtotal || 0, 2),
      paymentMethod: t.paymentMethod,
      paymentStatus: t.paymentStatus,
      amountPaid: roundMoney(t.paidAmount ?? t.amountPaid ?? 0, scope.currency),
      balanceDue: roundMoney(t.balanceDue ?? 0, scope.currency),
      status: t.status,
      receiptReference: t.finalInvoiceNumber || t.transactionNumber,
    };
  });

  return {
    currency: scope.currency,
    transactions: rows,
    pagination: {
      page: Number(page),
      limit: Number(limit),
      total,
      pages: Math.ceil(total / Number(limit)),
    },
    generatedAt: new Date().toISOString(),
  };
}

async function getSalesIntelligence(scope, range) {
  const currency = scope.currency;
  const txMatch = buildTransactionMatch(scope, range.startDate, range.endDate, {
    status: { $in: COMPLETED_STATUSES },
  });

  const [hourly, weekday, basketAgg, negativeMarginTx, productPairs] = await Promise.all([
    Transaction.aggregate([
      { $match: txMatch },
      {
        $group: {
          _id: { $hour: { date: '$createdAt', timezone: scope.timeZone } },
          revenue: { $sum: '$totalAmount' },
          count: { $sum: 1 },
        },
      },
      { $sort: { revenue: -1 } },
    ]),
    Transaction.aggregate([
      { $match: txMatch },
      {
        $group: {
          _id: { $dayOfWeek: { date: '$createdAt', timezone: scope.timeZone } },
          revenue: { $sum: '$totalAmount' },
          count: { $sum: 1 },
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
      {
        $group: {
          _id: null,
          avgBasketValue: { $avg: '$totalAmount' },
          avgItemsPerTx: { $avg: { $sum: '$itemDocs.quantity' } },
          totalRevenue: { $sum: '$totalAmount' },
          txCount: { $sum: 1 },
        },
      },
    ]),
    TransactionItem.aggregate([
      {
        $match: {
          businessId: scope.businessId,
          ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
          createdAt: { $gte: range.startDate, $lte: range.endDate },
          costPrice: { $gt: 0 },
          $expr: { $lt: ['$unitPrice', '$costPrice'] },
        },
      },
      {
        $project: {
          transactionId: 1,
          productId: 1,
          name: 1,
          sku: 1,
          quantity: 1,
          unitPrice: 1,
          costPrice: 1,
          lossAmount: { $multiply: [{ $subtract: ['$costPrice', '$unitPrice'] }, '$quantity'] },
        },
      },
      { $sort: { lossAmount: -1 } },
      { $limit: 25 },
    ]),
    // Co-occurring product pairs within the same multi-item transaction
    Transaction.aggregate([
      { $match: txMatch },
      { $match: { 'items.1': { $exists: true } } },
      { $limit: 1000 },
      {
        $lookup: {
          from: 'transactionitems',
          localField: 'items',
          foreignField: '_id',
          as: 'itemDocs',
        },
      },
      { $project: { products: '$itemDocs.name' } },
    ]),
  ]);

  // Compute pair frequencies in JS safely on capped 1000 multi-item baskets
  const pairCounts = new Map();
  for (const row of productPairs) {
    const names = Array.from(new Set((row.products || []).filter(Boolean))).sort();
    for (let i = 0; i < names.length; i++) {
      for (let j = i + 1; j < names.length; j++) {
        const key = `${names[i]} + ${names[j]}`;
        pairCounts.set(key, (pairCounts.get(key) || 0) + 1);
      }
    }
  }
  const topCombinations = Array.from(pairCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([pair, count]) => ({ combination: pair, coOccurrences: count }));

  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const b = basketAgg[0] || {};

  return {
    currency,
    peakHours: hourly.slice(0, 5).map((h) => ({
      hour: `${String(h._id).padStart(2, '0')}:00`,
      revenue: roundMoney(h.revenue, currency),
      transactions: h.count,
    })),
    peakDays: weekday.map((d) => ({
      day: dayNames[(d._id - 1) % 7],
      revenue: roundMoney(d.revenue, currency),
      transactions: d.count,
    })),
    basketMetrics: {
      averageBasketValue: roundMoney(b.avgBasketValue || 0, currency),
      averageItemsPerTransaction: roundMoney(b.avgItemsPerTx || 0, currency),
    },
    topProductCombinations: topCombinations,
    negativeMarginSales: negativeMarginTx,
    generatedAt: new Date().toISOString(),
  };
}

module.exports = {
  getSalesSummary,
  getSalesTrends,
  getSalesBreakdown,
  getSalesTransactions,
  getSalesIntelligence,
};
