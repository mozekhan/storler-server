const Transaction = require('../../models/Transaction');
const TransactionItem = require('../../models/TransactionItem');
const Payment = require('../../models/Payment');
const Inventory = require('../../models/Inventory');
const StockMovement = require('../../models/StockMovement');
const { roundMoney, subMoney } = require('../utils/money');

/**
 * Validates internal financial & operational consistency across source collections.
 * Never hides discrepancies: reports affected references and deltas.
 */
async function reconcileScope(scope, startDate, endDate) {
  const currency = scope.currency || 'NGN';
  const txFilter = {
    businessId: scope.businessId,
    status: { $in: ['COMPLETED', 'INVOICE_QR', 'PAID', 'PAYMENT_QR', 'RELEASE_QR'] },
  };
  if (scope.matchStore) txFilter.storeId = scope.matchStore;
  if (startDate || endDate) {
    txFilter.createdAt = {};
    if (startDate) txFilter.createdAt.$gte = startDate;
    if (endDate) txFilter.createdAt.$lte = endDate;
  }

  // 1. Reconcile Transaction totals vs TransactionItem sums
  const txLineMismatches = await Transaction.aggregate([
    { $match: txFilter },
    {
      $lookup: {
        from: 'transactionitems',
        localField: '_id',
        foreignField: 'transactionId',
        as: 'lineItems',
      },
    },
    {
      $project: {
        transactionNumber: 1,
        txSubtotal: { $ifNull: ['$subtotal', 0] },
        txTax: { $ifNull: ['$taxTotal', 0] },
        lineSubtotal: { $sum: '$lineItems.totalPrice' },
        lineTax: { $sum: '$lineItems.taxAmount' },
        missingCostItems: {
          $size: {
            $filter: {
              input: '$lineItems',
              as: 'li',
              cond: { $lte: [{ $ifNull: ['$$li.costPrice', 0] }, 0] },
            },
          },
        },
      },
    },
    {
      $project: {
        transactionNumber: 1,
        txSubtotal: 1,
        lineSubtotal: 1,
        subtotalDelta: { $abs: { $subtract: ['$txSubtotal', '$lineSubtotal'] } },
        taxDelta: { $abs: { $subtract: ['$txTax', '$lineTax'] } },
        missingCostItems: 1,
      },
    },
    {
      $match: {
        $or: [
          { subtotalDelta: { $gt: 0.05 } },
          { taxDelta: { $gt: 0.05 } },
        ],
      },
    },
    { $limit: 50 },
  ]);

  // 2. Reconcile PAID/COMPLETED Transactions vs Payment records
  const paidTxFilter = {
    ...txFilter,
    paymentStatus: 'PAID',
    paymentMethod: { $ne: 'CREDIT' },
  };
  const paidWithoutPayment = await Transaction.aggregate([
    { $match: paidTxFilter },
    {
      $lookup: {
        from: 'payments',
        let: { tid: '$_id' },
        pipeline: [
          { $match: { $expr: { $eq: ['$transactionId', '$$tid'] }, status: 'COMPLETED' } },
        ],
        as: 'completedPayments',
      },
    },
    {
      $project: {
        transactionNumber: 1,
        totalAmount: { $ifNull: ['$totalAmount', 0] },
        paidViaPayments: { $sum: '$completedPayments.amount' },
        paymentCount: { $size: '$completedPayments' },
      },
    },
    {
      $match: {
        $or: [
          { paymentCount: 0 },
          {
            $expr: {
              $gt: [{ $abs: { $subtract: ['$totalAmount', '$paidViaPayments'] } }, 0.05],
            },
          },
        ],
      },
    },
    { $limit: 50 },
  ]);

  // 3. Reconcile Orphaned Payments (completed payments pointing to cancelled/missing tx)
  const paymentMatch = {
    businessId: scope.businessId,
    status: 'COMPLETED',
  };
  if (scope.matchStore) paymentMatch.storeId = scope.matchStore;
  if (startDate || endDate) {
    paymentMatch.processedAt = {};
    if (startDate) paymentMatch.processedAt.$gte = startDate;
    if (endDate) paymentMatch.processedAt.$lte = endDate;
  }

  const paymentAnomalies = await Payment.aggregate([
    { $match: paymentMatch },
    {
      $lookup: {
        from: 'transactions',
        localField: 'transactionId',
        foreignField: '_id',
        as: 'tx',
      },
    },
    { $unwind: { path: '$tx', preserveNullAndEmptyArrays: true } },
    {
      $match: {
        $or: [
          { tx: null },
          { 'tx.status': { $in: ['CANCELLED', 'REFUNDED'] } },
        ],
      },
    },
    {
      $project: {
        paymentNumber: 1,
        amount: 1,
        method: 1,
        txStatus: '$tx.status',
        transactionId: 1,
      },
    },
    { $limit: 50 },
  ]);

  // 4. Inventory anomalies (negative qty, reserved > qty, missing cost)
  const invMatch = { businessId: scope.businessId };
  if (scope.matchStore) invMatch.storeId = scope.matchStore;
  const inventoryAnomalies = await Inventory.find({
    ...invMatch,
    $or: [
      { quantity: { $lt: 0 } },
      { $expr: { $gt: ['$reservedQuantity', '$quantity'] } },
    ],
  })
    .populate('productId', 'name sku costPrice')
    .limit(50)
    .lean();

  // 5. Duplicate payment references
  const duplicateRefs = await Payment.aggregate([
    {
      $match: {
        ...paymentMatch,
        reference: { $exists: true, $nin: [null, ''] },
      },
    },
    {
      $group: {
        _id: '$reference',
        count: { $sum: 1 },
        paymentNumbers: { $push: '$paymentNumber' },
        totalAmount: { $sum: '$amount' },
      },
    },
    { $match: { count: { $gt: 1 } } },
    { $limit: 25 },
  ]);

  // 6. StockMovement coverage check
  const movementCount = await StockMovement.countDocuments({
    businessId: scope.businessId,
    ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
  });

  const issues = [];
  if (txLineMismatches.length > 0) {
    issues.push({
      category: 'SALES_LINE_MISMATCH',
      severity: 'HIGH',
      count: txLineMismatches.length,
      description: 'Transactions where header subtotal/tax differs from sum of TransactionItem lines.',
      references: txLineMismatches.map((t) => ({
        transactionNumber: t.transactionNumber,
        difference: roundMoney(subMoney(t.txSubtotal, t.lineSubtotal, currency), currency),
      })),
    });
  }
  if (paidWithoutPayment.length > 0) {
    issues.push({
      category: 'UNMATCHED_PAID_TRANSACTIONS',
      severity: 'HIGH',
      count: paidWithoutPayment.length,
      description: 'Paid non-credit transactions missing matching COMPLETED Payment records or with amount mismatch.',
      references: paidWithoutPayment,
    });
  }
  if (paymentAnomalies.length > 0) {
    issues.push({
      category: 'ORPHAN_OR_CANCELLED_PAYMENTS',
      severity: 'CRITICAL',
      count: paymentAnomalies.length,
      description: 'Completed payments linked to missing, cancelled, or refunded transactions.',
      references: paymentAnomalies,
    });
  }
  if (inventoryAnomalies.length > 0) {
    issues.push({
      category: 'INVENTORY_INTEGRITY',
      severity: 'HIGH',
      count: inventoryAnomalies.length,
      description: 'Inventory records with negative quantity or reservedQuantity > quantity.',
      references: inventoryAnomalies.map((i) => ({
        inventoryId: i._id,
        sku: i.productId?.sku,
        name: i.productId?.name,
        quantity: i.quantity,
        reservedQuantity: i.reservedQuantity,
      })),
    });
  }
  if (duplicateRefs.length > 0) {
    issues.push({
      category: 'DUPLICATE_PAYMENT_REFERENCES',
      severity: 'MEDIUM',
      count: duplicateRefs.length,
      description: 'Multiple completed payments sharing identical reference values.',
      references: duplicateRefs,
    });
  }

  return {
    status: issues.length === 0 ? 'RECONCILED' : 'REQUIRES_REVIEW',
    requiresReview: issues.length > 0,
    lastReconciledAt: new Date().toISOString(),
    currency,
    stockMovementLedgerEntries: movementCount,
    issueCount: issues.length,
    issues,
  };
}

module.exports = {
  reconcileScope,
};
