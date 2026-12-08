const Inventory = require('../../models/Inventory');
const StockMovement = require('../../models/StockMovement');
const Transaction = require('../../models/Transaction');
const TransactionItem = require('../../models/TransactionItem');
const PurchaseOrder = require('../../models/PurchaseOrder');
const { computeInventorySnapshot, COMPLETED_STATUSES } = require('../calculations/financialMetrics');
const { roundMoney, divSafe, safePercentage } = require('../utils/money');
const { CALCULATION_VERSION } = require('../metrics/definitions');

async function getInventorySummary(scope) {
  const snapshot = await computeInventorySnapshot(scope);
  return {
    ...snapshot,
    generatedAt: new Date().toISOString(),
    calculationVersion: CALCULATION_VERSION,
  };
}

async function getInventoryValuation(scope, { page = 1, limit = 50, category, status } = {}) {
  const currency = scope.currency;
  const invFilter = { businessId: scope.businessId };
  if (scope.matchStore) invFilter.storeId = scope.matchStore;

  const items = await Inventory.find(invFilter)
    .populate('productId', 'name sku category brand unitPrice costPrice maxStockLevel isActive')
    .populate('storeId', 'name code')
    .lean();

  let rows = items
    .filter((i) => i.productId)
    .map((i) => {
      const p = i.productId;
      const qty = i.quantity || 0;
      const unitCost = i.averageCost > 0 ? i.averageCost : (p.costPrice || 0);
      const unitPrice = p.unitPrice || 0;
      const costValue = roundMoney(qty * unitCost, currency);
      const retailValue = roundMoney(qty * unitPrice, currency);
      const stockStatus =
        qty <= 0 ? 'OUT_OF_STOCK' : qty <= (i.reorderPoint || 5) ? 'LOW_STOCK' : 'IN_STOCK';
      return {
        inventoryId: i._id,
        productId: p._id,
        sku: p.sku,
        name: p.name,
        category: p.category || 'Uncategorized',
        brand: p.brand || '',
        storeId: i.storeId?._id,
        storeName: i.storeId?.name || 'Unknown',
        quantity: qty,
        reservedQuantity: i.reservedQuantity || 0,
        availableQuantity: Math.max(0, qty - (i.reservedQuantity || 0)),
        unitCost: roundMoney(unitCost, currency),
        unitPrice: roundMoney(unitPrice, currency),
        valuationMethod: i.averageCost > 0 ? 'WEIGHTED_AVERAGE' : 'PRODUCT_COST',
        costValue,
        retailValue,
        potentialProfit: roundMoney(retailValue - costValue, currency),
        status: stockStatus,
      };
    });

  if (category) {
    rows = rows.filter((r) => r.category.toLowerCase() === category.toLowerCase());
  }
  if (status) {
    rows = rows.filter((r) => r.status === status);
  }

  // Category & Store rollups
  const byCategoryMap = new Map();
  const byStoreMap = new Map();
  for (const r of rows) {
    const c = byCategoryMap.get(r.category) || { category: r.category, units: 0, costValue: 0, retailValue: 0, products: 0 };
    c.units += r.quantity;
    c.costValue = roundMoney(c.costValue + r.costValue, currency);
    c.retailValue = roundMoney(c.retailValue + r.retailValue, currency);
    c.products += 1;
    byCategoryMap.set(r.category, c);

    const sKey = String(r.storeId || 'unknown');
    const s = byStoreMap.get(sKey) || { storeId: r.storeId, storeName: r.storeName, units: 0, costValue: 0, retailValue: 0, products: 0 };
    s.units += r.quantity;
    s.costValue = roundMoney(s.costValue + r.costValue, currency);
    s.retailValue = roundMoney(s.retailValue + r.retailValue, currency);
    s.products += 1;
    byStoreMap.set(sKey, s);
  }

  rows.sort((a, b) => b.costValue - a.costValue);
  const start = (Number(page) - 1) * Number(limit);
  const paged = rows.slice(start, start + Number(limit));

  return {
    currency,
    valuationPolicy: 'Weighted Average Cost (fallback to Product.costPrice where no PO receipt cost history exists)',
    totals: {
      totalProducts: rows.length,
      totalUnits: rows.reduce((s, r) => s + r.quantity, 0),
      totalCostValue: roundMoney(rows.reduce((s, r) => s + r.costValue, 0), currency),
      totalRetailValue: roundMoney(rows.reduce((s, r) => s + r.retailValue, 0), currency),
    },
    byCategory: Array.from(byCategoryMap.values()).sort((a, b) => b.costValue - a.costValue),
    byStore: Array.from(byStoreMap.values()).sort((a, b) => b.costValue - a.costValue),
    items: paged,
    pagination: {
      page: Number(page),
      limit: Number(limit),
      total: rows.length,
      pages: Math.ceil(rows.length / Number(limit)),
    },
    generatedAt: new Date().toISOString(),
  };
}

async function getInventoryMovements(scope, range, { page = 1, limit = 50, type, productId } = {}) {
  const filter = {
    businessId: scope.businessId,
    createdAt: { $gte: range.startDate, $lte: range.endDate },
  };
  if (scope.matchStore) filter.storeId = scope.matchStore;
  if (type) filter.type = type;
  if (productId) filter.productId = productId;

  const skip = (Number(page) - 1) * Number(limit);

  const [movements, total, summaryByType] = await Promise.all([
    StockMovement.find(filter)
      .populate('productId', 'name sku category')
      .populate('storeId', 'name code')
      .populate('performedBy', 'firstName lastName')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(Number(limit))
      .lean(),
    StockMovement.countDocuments(filter),
    StockMovement.aggregate([
      { $match: filter },
      {
        $group: {
          _id: '$type',
          count: { $sum: 1 },
          netUnits: { $sum: '$quantityDelta' },
          totalCostImpact: { $sum: '$totalCost' },
        },
      },
      { $sort: { count: -1 } },
    ]),
  ]);

  return {
    currency: scope.currency,
    summaryByType: summaryByType.map((s) => ({
      type: s._id,
      count: s.count,
      netUnits: s.netUnits,
      totalCostImpact: roundMoney(s.totalCostImpact, scope.currency),
    })),
    movements,
    pagination: {
      page: Number(page),
      limit: Number(limit),
      total,
      pages: Math.ceil(total / Number(limit)),
    },
    generatedAt: new Date().toISOString(),
  };
}

async function getInventoryTurnover(scope, range) {
  const currency = scope.currency;
  const daysInPeriod = Math.max(1, range.dayCount || 30);

  const [snapshot, salesByProduct] = await Promise.all([
    computeInventorySnapshot(scope),
    Transaction.aggregate([
      {
        $match: {
          businessId: scope.businessId,
          ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
          status: { $in: COMPLETED_STATUSES },
          createdAt: { $gte: range.startDate, $lte: range.endDate },
        },
      },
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
          unitsSold: { $sum: '$itemDocs.quantity' },
          cogs: { $sum: { $multiply: ['$itemDocs.quantity', { $ifNull: ['$itemDocs.costPrice', 0] }] } },
          revenue: { $sum: '$itemDocs.totalPrice' },
        },
      },
    ]),
  ]);

  const inventories = await Inventory.find({
    businessId: scope.businessId,
    ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
  })
    .populate('productId', 'name sku category costPrice unitPrice')
    .lean();

  const salesMap = new Map();
  for (const s of salesByProduct) {
    salesMap.set(String(s._id), s);
  }

  let totalCogs = 0;
  const products = [];
  for (const inv of inventories) {
    if (!inv.productId) continue;
    const p = inv.productId;
    const s = salesMap.get(String(p._id));
    const unitsSold = s?.unitsSold || 0;
    const cogs = roundMoney(s?.cogs || 0, currency);
    totalCogs += cogs;
    const unitCost = inv.averageCost > 0 ? inv.averageCost : (p.costPrice || 0);
    const currentVal = roundMoney((inv.quantity || 0) * unitCost, currency);
    const turnoverRatio = currentVal > 0 ? divSafe(cogs, currentVal, 2) : 0;
    const dio = turnoverRatio > 0 ? Math.round(daysInPeriod / turnoverRatio) : null;
    const dailyVelocity = divSafe(unitsSold, daysInPeriod, 2);
    const movementClass =
      unitsSold === 0 ? 'NON_MOVING' : dailyVelocity >= 1 ? 'FAST_MOVING' : 'SLOW_MOVING';

    products.push({
      productId: p._id,
      sku: p.sku,
      name: p.name,
      category: p.category,
      currentStock: inv.quantity || 0,
      currentCostValue: currentVal,
      unitsSold,
      cogs,
      dailyVelocity,
      turnoverRatio,
      daysInventoryOutstanding: dio,
      movementClass,
      lastSoldAt: inv.lastSoldAt || null,
    });
  }

  const totalCurrentVal = snapshot.valuationAtCost;
  const overallTurnover = totalCurrentVal > 0 ? divSafe(totalCogs, totalCurrentVal, 2) : 0;
  const overallDio = overallTurnover > 0 ? Math.round(daysInPeriod / overallTurnover) : null;

  return {
    currency,
    periodDays: daysInPeriod,
    summary: {
      totalCogs: roundMoney(totalCogs, currency),
      currentInventoryValuationAtCost: totalCurrentVal,
      inventoryTurnoverRatio: overallTurnover,
      daysInventoryOutstanding: overallDio,
      fastMovingCount: products.filter((p) => p.movementClass === 'FAST_MOVING').length,
      slowMovingCount: products.filter((p) => p.movementClass === 'SLOW_MOVING').length,
      nonMovingCount: products.filter((p) => p.movementClass === 'NON_MOVING').length,
    },
    fastMoving: [...products].filter((p) => p.unitsSold > 0).sort((a, b) => b.unitsSold - a.unitsSold).slice(0, 20),
    slowMoving: [...products].filter((p) => p.movementClass === 'SLOW_MOVING').sort((a, b) => a.unitsSold - b.unitsSold).slice(0, 20),
    nonMoving: [...products].filter((p) => p.movementClass === 'NON_MOVING' && p.currentStock > 0).sort((a, b) => b.currentCostValue - a.currentCostValue).slice(0, 30),
    generatedAt: new Date().toISOString(),
  };
}

async function getInventoryReorder(scope) {
  const currency = scope.currency;
  const lookbackDays = 30;
  const since = new Date(Date.now() - lookbackDays * 86400000);

  const [inventories, velocityAgg, pendingPOs] = await Promise.all([
    Inventory.find({
      businessId: scope.businessId,
      ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
    })
      .populate('productId', 'name sku category costPrice minStockLevel maxStockLevel')
      .populate('storeId', 'name code')
      .lean(),
    Transaction.aggregate([
      {
        $match: {
          businessId: scope.businessId,
          ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
          status: { $in: COMPLETED_STATUSES },
          createdAt: { $gte: since },
        },
      },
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
          unitsSold30d: { $sum: '$itemDocs.quantity' },
        },
      },
    ]),
    PurchaseOrder.find({
      businessId: scope.businessId,
      status: { $in: ['ORDERED', 'PARTIAL'] },
      ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
    })
      .select('items poNumber expectedAt')
      .lean(),
  ]);

  const velMap = new Map(velocityAgg.map((v) => [String(v._id), v.unitsSold30d]));
  const incomingMap = new Map();
  for (const po of pendingPOs) {
    for (const item of po.items || []) {
      const key = String(item.productId);
      const rem = Math.max(0, (item.quantityOrdered || 0) - (item.quantityReceived || 0));
      incomingMap.set(key, (incomingMap.get(key) || 0) + rem);
    }
  }

  const recommendations = [];
  for (const inv of inventories) {
    if (!inv.productId) continue;
    const p = inv.productId;
    const available = Math.max(0, (inv.quantity || 0) - (inv.reservedQuantity || 0));
    const reorderPoint = inv.reorderPoint ?? p.minStockLevel ?? 5;
    const sold30d = velMap.get(String(p._id)) || 0;
    const avgDailySales = divSafe(sold30d, lookbackDays, 2);
    const pendingIncoming = incomingMap.get(String(p._id)) || 0;
    const effectiveStock = available + pendingIncoming;
    const daysUntilStockout = avgDailySales > 0 ? Math.floor(available / avgDailySales) : null;

    if (available <= reorderPoint || (daysUntilStockout !== null && daysUntilStockout <= 14)) {
      const targetLevel = p.maxStockLevel || Math.max(reorderPoint * 3, Math.ceil(avgDailySales * 30));
      const suggestedReorderQty = Math.max(1, Math.ceil(targetLevel - effectiveStock));
      const unitCost = inv.averageCost > 0 ? inv.averageCost : (p.costPrice || 0);
      recommendations.push({
        productId: p._id,
        sku: p.sku,
        name: p.name,
        category: p.category,
        storeName: inv.storeId?.name,
        currentStock: inv.quantity || 0,
        availableStock: available,
        pendingIncoming,
        reorderPoint,
        avgDailySales,
        daysUntilStockout,
        expectedStockoutDate:
          daysUntilStockout !== null
            ? new Date(Date.now() + daysUntilStockout * 86400000).toISOString()
            : null,
        suggestedReorderQty,
        estimatedUnitCost: roundMoney(unitCost, currency),
        estimatedProcurementCost: roundMoney(suggestedReorderQty * unitCost, currency),
        urgency: available <= 0 ? 'CRITICAL' : available <= reorderPoint ? 'HIGH' : 'MEDIUM',
      });
    }
  }

  recommendations.sort((a, b) => a.availableStock - b.availableStock);

  return {
    currency,
    lookbackDays,
    totalItemsRequiringReorder: recommendations.length,
    totalEstimatedProcurementCost: roundMoney(
      recommendations.reduce((s, r) => s + r.estimatedProcurementCost, 0),
      currency,
    ),
    items: recommendations,
    generatedAt: new Date().toISOString(),
  };
}

module.exports = {
  getInventorySummary,
  getInventoryValuation,
  getInventoryMovements,
  getInventoryTurnover,
  getInventoryReorder,
};
