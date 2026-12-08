const mongoose = require('mongoose');
const Store = require('../../models/Store');
const Transaction = require('../../models/Transaction');
const Expense = require('../../models/Expense');
const Inventory = require('../../models/Inventory');
const PurchaseOrder = require('../../models/PurchaseOrder');
const Supplier = require('../../models/Supplier');
const Payment = require('../../models/Payment');
const CreditLedger = require('../../models/CreditLedger');
const Customer = require('../../models/Customer');
const StockMovement = require('../../models/StockMovement');
const { computeCoreFinancialPeriodMetrics, computeInventorySnapshot, COMPLETED_STATUSES } = require('../calculations/financialMetrics');
const { roundMoney, safePercentage, divSafe } = require('../utils/money');

async function getStoreComparison(scope, range) {
  const currency = scope.currency;
  const storeFilter = { businessId: scope.businessId, isActive: true };
  if (scope.storeIds.length > 0) {
    storeFilter._id = { $in: scope.storeIds };
  }
  const stores = await Store.find(storeFilter).select('_id name code isActive').lean();

  const branches = await Promise.all(
    stores.map(async (store) => {
      const storeScope = {
        ...scope,
        storeIds: [store._id],
        singleStoreId: store._id,
        matchStore: store._id,
        isConsolidated: false,
      };
      const [fin, inv, arAgg, apAgg, lossAgg] = await Promise.all([
        computeCoreFinancialPeriodMetrics(storeScope, range.startDate, range.endDate),
        computeInventorySnapshot(storeScope),
        CreditLedger.aggregate([
          { $match: { businessId: scope.businessId, storeId: store._id, status: { $in: ['OPEN', 'PARTIAL', 'OVERDUE'] } } },
          { $group: { _id: null, total: { $sum: '$balanceDue' } } },
        ]),
        PurchaseOrder.aggregate([
          { $match: { businessId: scope.businessId, storeId: store._id, balanceDue: { $gt: 0 } } },
          { $group: { _id: null, total: { $sum: '$balanceDue' } } },
        ]),
        StockMovement.aggregate([
          {
            $match: {
              businessId: scope.businessId,
              storeId: store._id,
              type: { $in: ['DAMAGE', 'EXPIRED', 'MISSING'] },
              createdAt: { $gte: range.startDate, $lte: range.endDate },
            },
          },
          { $group: { _id: null, lossValue: { $sum: { $abs: '$totalCost' } } } },
        ]),
      ]);

      return {
        storeId: store._id,
        storeName: store.name,
        storeCode: store.code,
        revenue: fin.totalRevenue,
        netSales: fin.netSales,
        cogs: fin.cogs,
        grossProfit: fin.grossProfit,
        grossMargin: fin.grossProfitMargin,
        expenses: fin.totalExpenses,
        netProfit: fin.netProfit,
        netMargin: fin.netProfitMargin,
        transactions: fin.completedTransactions,
        averageTransactionValue: fin.averageTransactionValue,
        unitsSold: fin.unitsSold,
        inventoryValuation: inv.valuationAtCost,
        inventoryTurnover: inv.valuationAtCost > 0 ? divSafe(fin.cogs, inv.valuationAtCost, 2) : 0,
        lowStockProducts: inv.lowStockProducts,
        outOfStockProducts: inv.outOfStockProducts,
        receivables: roundMoney(arAgg[0]?.total || 0, currency),
        payables: roundMoney(apAgg[0]?.total || 0, currency),
        stockLossValue: roundMoney(lossAgg[0]?.lossValue || 0, currency),
      };
    }),
  );

  branches.sort((a, b) => b.revenue - a.revenue);

  return {
    currency,
    note: 'Consolidated metrics exclude internal inter-store transfers.',
    storeCount: branches.length,
    stores: branches,
    topBranch: branches[0] || null,
    generatedAt: new Date().toISOString(),
  };
}

async function getPurchasesAndSuppliers(scope, range) {
  const currency = scope.currency;
  const poMatch = {
    businessId: scope.businessId,
    orderedAt: { $gte: range.startDate, $lte: range.endDate },
  };
  if (scope.matchStore) poMatch.storeId = scope.matchStore;

  const [pos, suppliers, allOpenPayables] = await Promise.all([
    PurchaseOrder.find(poMatch).populate('supplierId', 'name averageLeadTimeDays').lean(),
    Supplier.find({ businessId: scope.businessId, isActive: true }).lean(),
    PurchaseOrder.find({
      businessId: scope.businessId,
      balanceDue: { $gt: 0 },
      status: { $ne: 'CANCELLED' },
      ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
    })
      .populate('supplierId', 'name phone')
      .lean(),
  ]);

  let totalSpend = 0;
  let completedCount = 0;
  let pendingCount = 0;
  let partialCount = 0;
  let cancelledCount = 0;
  const bySupplier = new Map();
  const byProduct = new Map();

  for (const po of pos) {
    if (po.status === 'CANCELLED') {
      cancelledCount++;
      continue;
    }
    totalSpend += po.totalAmount || 0;
    if (po.status === 'RECEIVED') completedCount++;
    else if (po.status === 'PARTIAL') partialCount++;
    else pendingCount++;

    const sid = String(po.supplierId?._id || po.supplierId);
    const supEntry = bySupplier.get(sid) || {
      supplierId: sid,
      name: po.supplierId?.name || 'Unknown Supplier',
      orderCount: 0,
      totalSpent: 0,
      totalPaid: 0,
      balanceDue: 0,
      onTimeDeliveries: 0,
      delayedDeliveries: 0,
    };
    supEntry.orderCount++;
    supEntry.totalSpent = roundMoney(supEntry.totalSpent + (po.totalAmount || 0), currency);
    supEntry.totalPaid = roundMoney(supEntry.totalPaid + (po.amountPaid || 0), currency);
    supEntry.balanceDue = roundMoney(supEntry.balanceDue + (po.balanceDue || 0), currency);
    if (po.receivedAt && po.expectedAt) {
      if (po.receivedAt <= po.expectedAt) supEntry.onTimeDeliveries++;
      else supEntry.delayedDeliveries++;
    }
    bySupplier.set(sid, supEntry);

    for (const item of po.items || []) {
      const pid = String(item.productId);
      const pEntry = byProduct.get(pid) || { productId: pid, sku: item.sku, name: item.name, quantity: 0, totalCost: 0 };
      pEntry.quantity += item.quantityOrdered || 0;
      pEntry.totalCost = roundMoney(pEntry.totalCost + (item.lineTotal || 0), currency);
      byProduct.set(pid, pEntry);
    }
  }

  // Payables ageing
  const now = Date.now();
  const ageing = { current: 0, days1to30: 0, days31to60: 0, days61to90: 0, over90: 0 };
  for (const po of allOpenPayables) {
    const due = po.dueDate ? po.dueDate.getTime() : po.orderedAt.getTime();
    const overdueDays = Math.floor((now - due) / 86400000);
    const bal = po.balanceDue || 0;
    if (overdueDays <= 0) ageing.current += bal;
    else if (overdueDays <= 30) ageing.days1to30 += bal;
    else if (overdueDays <= 60) ageing.days31to60 += bal;
    else if (overdueDays <= 90) ageing.days61to90 += bal;
    else ageing.over90 += bal;
  }

  const activePoCount = pos.length - cancelledCount;

  return {
    currency,
    summary: {
      totalPurchaseOrders: pos.length,
      completedPurchases: completedCount,
      pendingPurchases: pendingCount,
      partiallyReceivedPurchases: partialCount,
      cancelledPurchases: cancelledCount,
      totalPurchases: roundMoney(totalSpend, currency),
      averagePurchaseValue: activePoCount > 0 ? roundMoney(divSafe(totalSpend, activePoCount, 2), currency) : 0,
      totalAccountsPayable: roundMoney(allOpenPayables.reduce((s, p) => s + (p.balanceDue || 0), 0), currency),
      activeSuppliers: suppliers.length,
    },
    payablesAgeing: {
      current: roundMoney(ageing.current, currency),
      '1-30': roundMoney(ageing.days1to30, currency),
      '31-60': roundMoney(ageing.days31to60, currency),
      '61-90': roundMoney(ageing.days61to90, currency),
      '90+': roundMoney(ageing.over90, currency),
    },
    suppliers: Array.from(bySupplier.values()).sort((a, b) => b.totalSpent - a.totalSpent),
    topPurchasedProducts: Array.from(byProduct.values()).sort((a, b) => b.totalCost - a.totalCost).slice(0, 20),
    openInvoices: allOpenPayables.slice(0, 50),
    generatedAt: new Date().toISOString(),
  };
}

async function getPaymentsAnalytics(scope, range) {
  const currency = scope.currency;
  const match = {
    businessId: scope.businessId,
    processedAt: { $gte: range.startDate, $lte: range.endDate },
  };
  if (scope.matchStore) match.storeId = scope.matchStore;
  if (scope.restrictToOwnSales && scope.actorId) match.processedBy = scope.actorId;

  const [byMethod, byStatus, duplicateRefs] = await Promise.all([
    Payment.aggregate([
      { $match: { ...match, status: 'COMPLETED' } },
      {
        $group: {
          _id: '$method',
          totalAmount: { $sum: '$amount' },
          count: { $sum: 1 },
          avgAmount: { $avg: '$amount' },
        },
      },
      { $sort: { totalAmount: -1 } },
    ]),
    Payment.aggregate([
      { $match: match },
      {
        $group: {
          _id: '$status',
          totalAmount: { $sum: '$amount' },
          count: { $sum: 1 },
        },
      },
    ]),
    Payment.aggregate([
      { $match: { ...match, reference: { $exists: true, $nin: [null, ''] } } },
      { $group: { _id: '$reference', count: { $sum: 1 }, paymentNumbers: { $push: '$paymentNumber' } } },
      { $match: { count: { $gt: 1 } } },
      { $limit: 20 },
    ]),
  ]);

  const statusMap = new Map(byStatus.map((s) => [s._id, s]));
  const totalCount = byStatus.reduce((s, x) => s + x.count, 0);
  const completedAmt = roundMoney(statusMap.get('COMPLETED')?.totalAmount || 0, currency);
  const cashAmt = roundMoney(byMethod.find((m) => m._id === 'CASH')?.totalAmount || 0, currency);
  const cashlessAmt = roundMoney(
    byMethod
      .filter((m) => ['CARD', 'TRANSFER', 'MOBILE_MONEY'].includes(m._id))
      .reduce((s, m) => s + m.totalAmount, 0),
    currency,
  );

  return {
    currency,
    summary: {
      totalPayments: totalCount,
      successfulCount: statusMap.get('COMPLETED')?.count || 0,
      pendingCount: statusMap.get('PENDING')?.count || 0,
      failedCount: statusMap.get('FAILED')?.count || 0,
      refundedCount: statusMap.get('REFUNDED')?.count || 0,
      totalCollected: completedAmt,
      totalRefunded: roundMoney(statusMap.get('REFUNDED')?.totalAmount || 0, currency),
      successRate: safePercentage(statusMap.get('COMPLETED')?.count || 0, totalCount, 2),
      cashAmount: cashAmt,
      cashlessAmount: cashlessAmt,
      cashVsCashlessRatio: cashlessAmt > 0 ? divSafe(cashAmt, cashlessAmt, 2) : null,
    },
    byMethod: byMethod.map((m) => ({
      method: m._id,
      amount: roundMoney(m.totalAmount, currency),
      count: m.count,
      avgAmount: roundMoney(m.avgAmount, currency),
      sharePercent: safePercentage(m.totalAmount, completedAmt, 2),
    })),
    integrityAlerts: {
      duplicatePaymentReferences: duplicateRefs,
    },
    generatedAt: new Date().toISOString(),
  };
}

async function getCreditAndReceivables(scope, range) {
  const currency = scope.currency;
  const openFilter = {
    businessId: scope.businessId,
    status: { $in: ['OPEN', 'PARTIAL', 'OVERDUE'] },
    ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
  };

  const [openEntries, periodIssued, customersNearLimit] = await Promise.all([
    CreditLedger.find(openFilter)
      .populate('customerId', 'name phone creditLimit customerGroup')
      .populate('storeId', 'name code')
      .lean(),
    CreditLedger.find({
      businessId: scope.businessId,
      issuedAt: { $gte: range.startDate, $lte: range.endDate },
      ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
    }).lean(),
    Customer.find({
      businessId: scope.businessId,
      creditLimit: { $gt: 0 },
      $expr: { $gte: ['$currentBalance', { $multiply: ['$creditLimit', 0.8] }] },
    })
      .select('name phone creditLimit currentBalance')
      .lean(),
  ]);

  const now = Date.now();
  const ageing = { current: 0, days1to30: 0, days31to60: 0, days61to90: 0, over90: 0 };
  let totalOutstanding = 0;
  let overdueTotal = 0;

  for (const e of openEntries) {
    const bal = e.balanceDue || 0;
    totalOutstanding += bal;
    const overdueDays = Math.floor((now - e.dueDate.getTime()) / 86400000);
    if (overdueDays > 0) overdueTotal += bal;
    if (overdueDays <= 0) ageing.current += bal;
    else if (overdueDays <= 30) ageing.days1to30 += bal;
    else if (overdueDays <= 60) ageing.days31to60 += bal;
    else if (overdueDays <= 90) ageing.days61to90 += bal;
    else ageing.over90 += bal;
  }

  const periodIssuedAmt = periodIssued.reduce((s, e) => s + (e.originalAmount || 0), 0);
  const periodCollectedAmt = periodIssued.reduce((s, e) => s + (e.amountPaid || 0), 0);

  return {
    currency,
    summary: {
      totalAccountsReceivable: roundMoney(totalOutstanding, currency),
      overdueAmount: roundMoney(overdueTotal, currency),
      overdueRatio: safePercentage(overdueTotal, totalOutstanding, 2),
      openAccountCount: new Set(openEntries.map((e) => String(e.customerId?._id || e.customerId))).size,
      newCreditIssuedInPeriod: roundMoney(periodIssuedAmt, currency),
      collectedInPeriod: roundMoney(periodCollectedAmt, currency),
      collectionRate: safePercentage(periodCollectedAmt, periodIssuedAmt, 2),
    },
    ageing: {
      current: roundMoney(ageing.current, currency),
      '1-30': roundMoney(ageing.days1to30, currency),
      '31-60': roundMoney(ageing.days31to60, currency),
      '61-90': roundMoney(ageing.days61to90, currency),
      '90+': roundMoney(ageing.over90, currency),
    },
    creditAlerts: customersNearLimit.map((c) => ({
      customerId: c._id,
      name: c.name,
      phone: c.phone,
      creditLimit: roundMoney(c.creditLimit, currency),
      currentBalance: roundMoney(c.currentBalance, currency),
      utilisationPercent: safePercentage(c.currentBalance, c.creditLimit, 1),
      alertType: c.currentBalance > c.creditLimit ? 'EXCEEDED_LIMIT' : 'APPROACHING_LIMIT',
    })),
    openLedgers: openEntries.slice(0, 50),
    generatedAt: new Date().toISOString(),
  };
}

module.exports = {
  getStoreComparison,
  getPurchasesAndSuppliers,
  getPaymentsAnalytics,
  getCreditAndReceivables,
};
