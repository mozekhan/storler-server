const Transaction = require('../../models/Transaction');
const Inventory = require('../../models/Inventory');
const Product = require('../../models/Product');
const Customer = require('../../models/Customer');
const CreditLedger = require('../../models/CreditLedger');
const Return = require('../../models/Return');
const StockMovement = require('../../models/StockMovement');
const AuditLog = require('../../models/AuditLog');
const BusinessMembership = require('../../models/BusinessMembership');
const { COMPLETED_STATUSES, buildTransactionMatch } = require('../calculations/financialMetrics');
const { roundMoney, safePercentage, divSafe } = require('../utils/money');

async function getProductPerformance(scope, range, { category, limit = 100, sortBy = 'revenue' } = {}) {
  const currency = scope.currency;
  const txMatch = buildTransactionMatch(scope, range.startDate, range.endDate, {
    status: { $in: COMPLETED_STATUSES },
  });

  const [salesAgg, inventories, returnsAgg, lossAgg] = await Promise.all([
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
      ...(category ? [{ $match: { 'itemDocs.category': category } }] : []),
      {
        $group: {
          _id: '$itemDocs.productId',
          name: { $first: '$itemDocs.name' },
          sku: { $first: '$itemDocs.sku' },
          category: { $first: '$itemDocs.category' },
          brand: { $first: '$itemDocs.brand' },
          quantitySold: { $sum: '$itemDocs.quantity' },
          revenue: { $sum: '$itemDocs.totalPrice' },
          discounts: { $sum: { $ifNull: ['$itemDocs.discountAmount', 0] } },
          cogs: { $sum: { $multiply: ['$itemDocs.quantity', { $ifNull: ['$itemDocs.costPrice', 0] }] } },
          avgSellingPrice: { $avg: '$itemDocs.unitPrice' },
          avgCostPrice: { $avg: { $ifNull: ['$itemDocs.costPrice', 0] } },
          transactions: { $addToSet: '$_id' },
        },
      },
    ]),
    Inventory.find({
      businessId: scope.businessId,
      ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
    })
      .populate('productId', 'name sku category brand unitPrice costPrice isActive')
      .lean(),
    Return.aggregate([
      {
        $match: {
          businessId: scope.businessId,
          returnType: { $in: ['CUSTOMER_RETURN', 'EXCHANGE', 'WARRANTY_CLAIM'] },
          processedAt: { $gte: range.startDate, $lte: range.endDate },
          ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
        },
      },
      { $unwind: '$items' },
      {
        $group: {
          _id: '$items.productId',
          returnedQty: { $sum: '$items.quantity' },
          refundAmount: { $sum: '$items.refundAmount' },
        },
      },
    ]),
    StockMovement.aggregate([
      {
        $match: {
          businessId: scope.businessId,
          type: { $in: ['DAMAGE', 'EXPIRED', 'MISSING'] },
          createdAt: { $gte: range.startDate, $lte: range.endDate },
          ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
        },
      },
      {
        $group: {
          _id: '$productId',
          lostUnits: { $sum: { $abs: '$quantityDelta' } },
          lossCost: { $sum: { $abs: '$totalCost' } },
        },
      },
    ]),
  ]);

  const invMap = new Map();
  for (const inv of inventories) {
    if (!inv.productId) continue;
    const pid = String(inv.productId._id);
    const cur = invMap.get(pid) || { product: inv.productId, currentStock: 0, valuation: 0 };
    cur.currentStock += inv.quantity || 0;
    cur.valuation += (inv.quantity || 0) * (inv.averageCost > 0 ? inv.averageCost : (inv.productId.costPrice || 0));
    invMap.set(pid, cur);
  }
  const retMap = new Map(returnsAgg.map((r) => [String(r._id), r]));
  const lossMap = new Map(lossAgg.map((l) => [String(l._id), l]));
  const seenIds = new Set();

  const products = [];
  const pushProduct = (pid, base) => {
    const inv = invMap.get(pid);
    const ret = retMap.get(pid);
    const loss = lossMap.get(pid);
    const revenue = roundMoney(base.revenue || 0, currency);
    const cogs = roundMoney(base.cogs || 0, currency);
    const grossProfit = roundMoney(revenue - cogs, currency);
    const currentStock = inv?.currentStock || 0;
    const invVal = roundMoney(inv?.valuation || 0, currency);
    products.push({
      productId: pid,
      sku: base.sku || inv?.product?.sku,
      name: base.name || inv?.product?.name,
      category: base.category || inv?.product?.category || 'Uncategorized',
      brand: base.brand || inv?.product?.brand || '',
      quantitySold: base.quantitySold || 0,
      revenue,
      cogs,
      discounts: roundMoney(base.discounts || 0, currency),
      returnsQty: ret?.returnedQty || 0,
      returnsAmount: roundMoney(ret?.refundAmount || 0, currency),
      stockLossUnits: loss?.lostUnits || 0,
      stockLossValue: roundMoney(loss?.lossCost || 0, currency),
      grossProfit,
      grossMargin: safePercentage(grossProfit, revenue, 2),
      currentStock,
      inventoryValuation: invVal,
      averageSellingPrice: roundMoney(base.avgSellingPrice || inv?.product?.unitPrice || 0, currency),
      averagePurchaseCost: roundMoney(base.avgCostPrice || inv?.product?.costPrice || 0, currency),
      turnover: invVal > 0 ? divSafe(cogs, invVal, 2) : 0,
      transactionCount: base.transactionCount || 0,
    });
  };

  for (const s of salesAgg) {
    const pid = String(s._id);
    seenIds.add(pid);
    pushProduct(pid, { ...s, transactionCount: s.transactions?.length || 0 });
  }
  // Include stocked non-selling items too
  for (const [pid, inv] of invMap.entries()) {
    if (seenIds.has(pid)) continue;
    if (category && inv.product?.category !== category) continue;
    pushProduct(pid, {
      sku: inv.product?.sku,
      name: inv.product?.name,
      category: inv.product?.category,
      brand: inv.product?.brand,
    });
  }

  // Category rollup
  const catMap = new Map();
  const totalBizRev = products.reduce((s, p) => s + p.revenue, 0);
  for (const p of products) {
    const c = catMap.get(p.category) || {
      category: p.category,
      revenue: 0,
      cogs: 0,
      grossProfit: 0,
      quantitySold: 0,
      inventoryValuation: 0,
      productCount: 0,
    };
    c.revenue = roundMoney(c.revenue + p.revenue, currency);
    c.cogs = roundMoney(c.cogs + p.cogs, currency);
    c.grossProfit = roundMoney(c.grossProfit + p.grossProfit, currency);
    c.quantitySold += p.quantitySold;
    c.inventoryValuation = roundMoney(c.inventoryValuation + p.inventoryValuation, currency);
    c.productCount += 1;
    catMap.set(p.category, c);
  }
  const categories = Array.from(catMap.values())
    .map((c) => ({
      ...c,
      margin: safePercentage(c.grossProfit, c.revenue, 2),
      turnover: c.inventoryValuation > 0 ? divSafe(c.cogs, c.inventoryValuation, 2) : 0,
      revenueContribution: safePercentage(c.revenue, totalBizRev, 2),
    }))
    .sort((a, b) => b.revenue - a.revenue);

  const sortMap = {
    revenue: (a, b) => b.revenue - a.revenue,
    profit: (a, b) => b.grossProfit - a.grossProfit,
    margin: (a, b) => b.grossMargin - a.grossMargin,
    quantity: (a, b) => b.quantitySold - a.quantitySold,
  };
  const sorted = [...products].sort(sortMap[sortBy] || sortMap.revenue);

  return {
    currency,
    products: sorted.slice(0, Number(limit)),
    highlights: {
      bestSelling: [...products].sort((a, b) => b.quantitySold - a.quantitySold).slice(0, 10),
      mostProfitable: [...products].sort((a, b) => b.grossProfit - a.grossProfit).slice(0, 10),
      negativeMargin: products.filter((p) => p.quantitySold > 0 && p.grossProfit < 0),
      mostReturned: [...products].filter((p) => p.returnsQty > 0).sort((a, b) => b.returnsQty - a.returnsQty).slice(0, 10),
      highestInventoryTieUp: [...products].sort((a, b) => b.inventoryValuation - a.inventoryValuation).slice(0, 10),
      nonMoving: products.filter((p) => p.quantitySold === 0 && p.currentStock > 0).slice(0, 20),
    },
    categories,
    generatedAt: new Date().toISOString(),
  };
}

async function getCustomerSummary(scope, range, { limit = 50 } = {}) {
  const currency = scope.currency;
  const customerFilter = {
    businessId: scope.businessId,
    isActive: true,
    ...(scope.matchStore ? { $or: [{ storeId: scope.matchStore }, { storeId: null }] } : {}),
  };

  const [customers, txByCustomer, overdueAgg] = await Promise.all([
    Customer.find(customerFilter).lean(),
    Transaction.aggregate([
      {
        $match: {
          businessId: scope.businessId,
          ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
          status: { $in: COMPLETED_STATUSES },
          customerId: { $ne: null },
          createdAt: { $gte: range.startDate, $lte: range.endDate },
        },
      },
      {
        $group: {
          _id: '$customerId',
          periodSpend: { $sum: '$totalAmount' },
          periodOrders: { $sum: 1 },
          lastOrderAt: { $max: '$createdAt' },
        },
      },
    ]),
    CreditLedger.aggregate([
      {
        $match: {
          businessId: scope.businessId,
          ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
          status: { $in: ['OPEN', 'PARTIAL', 'OVERDUE'] },
          dueDate: { $lt: new Date() },
        },
      },
      { $group: { _id: '$customerId', overdueAmount: { $sum: '$balanceDue' } } },
    ]),
  ]);

  const txMap = new Map(txByCustomer.map((t) => [String(t._id), t]));
  const overdueMap = new Map(overdueAgg.map((o) => [String(o._id), o.overdueAmount]));

  const activeThreshold = new Date(Date.now() - 60 * 86400000);
  let newCount = 0;
  let activeCount = 0;
  let inactiveCount = 0;
  let returningCount = 0;
  let creditCount = 0;
  let overdueCount = 0;

  const byGroup = new Map();
  const byLocation = new Map();

  const enriched = customers.map((c) => {
    const cid = String(c._id);
    const periodStats = txMap.get(cid);
    const overdue = roundMoney(overdueMap.get(cid) || 0, currency);
    if (c.createdAt >= range.startDate && c.createdAt <= range.endDate) newCount++;
    if (c.lastPurchaseAt && c.lastPurchaseAt >= activeThreshold) activeCount++;
    else inactiveCount++;
    if ((c.orderCount || 0) > 1) returningCount++;
    if ((c.currentBalance || 0) > 0) creditCount++;
    if (overdue > 0) overdueCount++;

    const grp = c.customerGroup || 'RETAIL';
    byGroup.set(grp, (byGroup.get(grp) || 0) + 1);
    const loc = c.location?.city || c.location?.state || 'Unspecified';
    byLocation.set(loc, (byLocation.get(loc) || 0) + 1);

    return {
      customerId: c._id,
      name: c.name,
      phone: c.phone,
      email: c.email,
      group: grp,
      location: loc,
      creditLimit: roundMoney(c.creditLimit, currency),
      currentBalance: roundMoney(c.currentBalance, currency),
      overdueBalance: overdue,
      lifetimeSpent: roundMoney(c.totalSpent, currency),
      orderCount: c.orderCount || 0,
      avgOrderValue: c.orderCount > 0 ? roundMoney(divSafe(c.totalSpent, c.orderCount, 2), currency) : 0,
      periodSpend: roundMoney(periodStats?.periodSpend || 0, currency),
      periodOrders: periodStats?.periodOrders || 0,
      lastPurchaseAt: c.lastPurchaseAt || periodStats?.lastOrderAt || null,
    };
  });

  return {
    currency,
    summary: {
      totalCustomers: customers.length,
      newCustomers: newCount,
      activeCustomers: activeCount,
      inactiveCustomers: inactiveCount,
      returningCustomers: returningCount,
      firstTimeCustomers: customers.filter((c) => (c.orderCount || 0) === 1).length,
      creditCustomers: creditCount,
      customersWithOverdueBalances: overdueCount,
    },
    byGroup: Array.from(byGroup.entries()).map(([group, count]) => ({ group, count })),
    byLocation: Array.from(byLocation.entries()).map(([location, count]) => ({ location, count })),
    topCustomers: [...enriched].sort((a, b) => b.periodSpend - a.periodSpend || b.lifetimeSpent - a.lifetimeSpent).slice(0, Number(limit)),
    overdueCustomers: enriched.filter((c) => c.overdueBalance > 0).sort((a, b) => b.overdueBalance - a.overdueBalance),
    generatedAt: new Date().toISOString(),
  };
}

async function getEmployeePerformance(scope, range, { limit = 50 } = {}) {
  const currency = scope.currency;
  const baseMatch = {
    businessId: scope.businessId,
    ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
    createdAt: { $gte: range.startDate, $lte: range.endDate },
  };
  if (scope.restrictToOwnSales && scope.actorId) {
    baseMatch.salesAttendantId = scope.actorId;
  }

  const [salesPerf, auditAgg, memberships] = await Promise.all([
    Transaction.aggregate([
      { $match: baseMatch },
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
          _id: '$salesAttendantId',
          completedCount: {
            $sum: { $cond: [{ $in: ['$status', COMPLETED_STATUSES] }, 1, 0] },
          },
          cancelledCount: {
            $sum: { $cond: [{ $eq: ['$status', 'CANCELLED'] }, 1, 0] },
          },
          refundedCount: {
            $sum: { $cond: [{ $in: ['REFUNDED', ['$status', '$paymentStatus']] }, 1, 0] },
          },
          netSales: {
            $sum: { $cond: [{ $in: ['$status', COMPLETED_STATUSES] }, '$subtotal', 0] },
          },
          totalRevenue: {
            $sum: { $cond: [{ $in: ['$status', COMPLETED_STATUSES] }, '$totalAmount', 0] },
          },
          cogs: {
            $sum: { $cond: [{ $in: ['$status', COMPLETED_STATUSES] }, '$txCost', 0] },
          },
          discountsGranted: {
            $sum: { $cond: [{ $in: ['$status', COMPLETED_STATUSES] }, { $ifNull: ['$discountTotal', 0] }, 0] },
          },
          unitsSold: {
            $sum: { $cond: [{ $in: ['$status', COMPLETED_STATUSES] }, '$txUnits', 0] },
          },
          creditSalesCount: {
            $sum: { $cond: [{ $eq: ['$isCreditSale', true] }, 1, 0] },
          },
          customersServed: { $addToSet: '$customerId' },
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
    ]),
    AuditLog.aggregate([
      {
        $match: {
          businessId: scope.businessId,
          timestamp: { $gte: range.startDate, $lte: range.endDate },
        },
      },
      {
        $group: {
          _id: '$actorId',
          totalActions: { $sum: 1 },
          loginCount: { $sum: { $cond: [{ $eq: ['$action', 'LOGIN'] }, 1, 0] } },
          stockAdjustments: {
            $sum: {
              $cond: [
                { $and: [{ $eq: ['$resourceType', 'Inventory'] }, { $eq: ['$action', 'UPDATE'] }] },
                1,
                0,
              ],
            },
          },
        },
      },
    ]),
    BusinessMembership.find({ businessId: scope.businessId, status: 'ACTIVE' })
      .populate('userId', 'firstName lastName email role')
      .lean(),
  ]);

  const auditMap = new Map(auditAgg.map((a) => [String(a._id), a]));
  const roleMap = new Map(
    memberships
      .filter((m) => m.userId)
      .map((m) => [String(m.userId._id), m.legacyRole || m.role]),
  );

  const employees = salesPerf
    .filter((e) => e._id)
    .map((e) => {
      const uid = String(e._id);
      const netSales = roundMoney(e.netSales, currency);
      const cogs = roundMoney(e.cogs, currency);
      const grossProfit = roundMoney(netSales - cogs, currency);
      const audit = auditMap.get(uid) || {};
      return {
        employeeId: e._id,
        name: e.user ? `${e.user.firstName} ${e.user.lastName}` : 'Unknown User',
        email: e.user?.email,
        role: roleMap.get(uid) || e.user?.role || 'STAFF',
        completedTransactions: e.completedCount,
        cancelledTransactions: e.cancelledCount,
        refundedTransactions: e.refundedCount,
        netSales,
        totalRevenue: roundMoney(e.totalRevenue, currency),
        grossProfit,
        grossMargin: safePercentage(grossProfit, netSales, 2),
        averageTransactionValue: e.completedCount > 0 ? roundMoney(divSafe(netSales, e.completedCount, 2), currency) : 0,
        unitsSold: e.unitsSold,
        discountsGranted: roundMoney(e.discountsGranted, currency),
        creditSalesCount: e.creditSalesCount,
        customersServed: (e.customersServed || []).filter(Boolean).length,
        auditActions: audit.totalActions || 0,
        loginCount: audit.loginCount || 0,
        stockAdjustments: audit.stockAdjustments || 0,
      };
    })
    .sort((a, b) => b.totalRevenue - a.totalRevenue)
    .slice(0, Number(limit));

  return {
    currency,
    employees,
    generatedAt: new Date().toISOString(),
  };
}

module.exports = {
  getProductPerformance,
  getCustomerSummary,
  getEmployeePerformance,
};
