// ============================================================
// services/paymentService.js - Unified payment service
// ============================================================
const mongoose = require("mongoose");
const Payment = require("../models/Payment");
const Transaction = require("../models/Transaction");
const Customer = require("../models/Customer");
const CreditLedger = require("../models/CreditLedger");
const Store = require("../models/Store");
const Counter = require("../models/Counter");
const accountingService = require("./accountingService");
const BaseService = require("./baseService");
const { AppError } = require("../middleware/errorHandler");
const { assertSameBusiness } = require("../utils/tenantAssert");


class PaymentService extends BaseService {
  /**
   * Generate a globally unique, tenant- & store-scoped payment number:
   *   PAY-<STORECODE>-<BIZTAG>-<YYYY>-<000001>
   * Uses MongoDB atomic Counter.nextSequence so concurrent checkouts never collide.
   */
  async generatePaymentNumber(businessId, storeId) {
    const year = new Date().getFullYear();
    const bizIdStr = String(businessId || "0000");
    const storeIdStr = String(storeId || "0000");

    let rawCode = "";
    try {
      const storeDoc = await Store.findById(storeId).select("code").lean();
      rawCode = storeDoc?.code || "";
    } catch (_) {}

    const storeTag =
      String(rawCode || "")
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "")
        .slice(0, 8) || storeIdStr.slice(-4).toUpperCase();
    const bizTag = bizIdStr.slice(-4).toUpperCase();
    const prefix = `PAY-${storeTag}-${bizTag}-${year}`;
    const counterKey = `payment:${bizIdStr}:${storeIdStr}:${year}`;

    const seq = await Counter.nextSequence(counterKey, async () => {
      const latest = await Payment.findOne({
        businessId,
        storeId,
        paymentNumber: new RegExp(`^${prefix}-\\d+$`),
      })
        .sort({ paymentNumber: -1 })
        .select("paymentNumber")
        .lean();
      if (!latest?.paymentNumber) return 0;
      const num = parseInt(latest.paymentNumber.split("-").pop(), 10);
      return Number.isFinite(num) ? num : 0;
    });

    return `${prefix}-${String(seq).padStart(6, "0")}`;
  }

  /**
   * Get paginated payments
   */
  async getPayments(filters = {}) {
    const {
      page = 1,
      limit = 20,
      storeId,
      status,
      method,
      search,
      startDate,
      endDate,
      sortBy = "processedAt",
      sortOrder = "desc",
      businessId,
    } = filters;

    const query = { businessId };

    if (storeId) {
      query.storeId = storeId;
    }

    if (status && String(status).toUpperCase() !== "ALL") {
      query.status = String(status).trim().toUpperCase();
    }

    if (method && String(method).toUpperCase() !== "ALL") {
      query.method = String(method).trim().toUpperCase();
    }

    if (startDate || endDate) {
      query.processedAt = {};

      if (startDate) {
        const start = new Date(startDate);
        if (!Number.isNaN(start.getTime())) {
          query.processedAt.$gte = start;
        }
      }

      if (endDate) {
        const endStr = String(endDate).trim();
        const end = /^\d{4}-\d{2}-\d{2}$/.test(endStr)
          ? new Date(`${endStr}T23:59:59.999Z`)
          : new Date(endStr);
        if (!Number.isNaN(end.getTime())) {
          query.processedAt.$lte = end;
        }
      }

      if (Object.keys(query.processedAt).length === 0) {
        delete query.processedAt;
      }
    }

    if (search && String(search).trim()) {
      const escaped = String(search)
        .trim()
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      query.$or = [
        { paymentNumber: { $regex: escaped, $options: "i" } },
        { reference: { $regex: escaped, $options: "i" } },
        { method: { $regex: escaped, $options: "i" } },
        { status: { $regex: escaped, $options: "i" } },
      ];
    }

    const allowedSortFields = new Set(["processedAt", "amount", "createdAt", "paymentNumber"]);
    const safeSortField = allowedSortFields.has(sortBy) ? sortBy : "processedAt";
    const safeSortDir = String(sortOrder).toLowerCase() === "asc" ? 1 : -1;

    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
    const skip = (safePage - 1) * safeLimit;

    const [payments, total] = await Promise.all([
      Payment.find(query)
        .populate("storeId", "name code")
        .populate("processedBy", "firstName lastName")
        .populate("transactionId", "transactionNumber totalAmount status")
        .sort({ [safeSortField]: safeSortDir })
        .skip(skip)
        .limit(safeLimit)
        .lean(),

      Payment.countDocuments(query),
    ]);

    return {
      payments,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        pages: Math.max(1, Math.ceil(total / safeLimit)),
      },
    };
  }

  /**
   * Process payment for a transaction
   */
  async processPayment(transactionId, userId, paymentData, ip, userAgent, expectedBusinessId = null) {
    const { method, amountPaid, reference, details } = paymentData;

    const transaction = await Transaction.findById(transactionId);
    if (!transaction) {
      throw new AppError("Transaction not found", 404);
    }

    assertSameBusiness(
      transaction,
      expectedBusinessId,
      "Access denied across business boundaries",
    );

    if (transaction.status !== "SALES_QR") {
      throw new AppError("Transaction not ready for payment", 400);
    }

    const totalAmount = transaction.totalAmount;
    const isCredit = method === "CREDIT";
    const paidVal = Number(amountPaid ?? (isCredit ? 0 : totalAmount));
    const change = isCredit ? 0 : paidVal - totalAmount;

    if (!isCredit && change < 0) {
      throw new AppError("Insufficient payment amount", 400);
    }

    const customerId = paymentData.customerId || transaction.customerId || null;

    // Option 2A: Store + Business prefixed atomic yearly counter.
    // Guarantees contiguous 000001..N numbering per store with zero cross-tenant leakage
    // and zero collisions under the global paymentNumber_1 unique index.
    const paymentNumber = await this.generatePaymentNumber(
      transaction.businessId,
      transaction.storeId,
    );

    const payment = new Payment({
      businessId: transaction.businessId,          // ✅ Phase 3
      transactionId: transaction._id,
      storeId: transaction.storeId,
      paymentNumber,
      amount: totalAmount,
      amountPaid: paidVal,
      change,
      method,
      status: isCredit && paidVal < totalAmount ? "PENDING" : "COMPLETED",
      reference: reference || `PAY-${Date.now()}`,
      processedBy: userId,
      processedAt: new Date(),
    });

    // Add payment-specific details
    if (method === "CARD") {
      payment.cardDetails = details?.cardDetails || {};
    } else if (method === "TRANSFER") {
      payment.transferDetails = details?.transferDetails || {};
    } else if (method === "MOBILE_MONEY") {
      payment.mobileMoneyDetails = details?.mobileMoneyDetails || {};
    }

    await payment.save();

    // Update transaction
    transaction.paymentMethod = method;
    transaction.paymentAmount = totalAmount;
    transaction.amountPaid = paidVal;
    transaction.changeAmount = change;
    transaction.paidAmount = isCredit ? paidVal : totalAmount;
    transaction.balanceDue = isCredit ? Math.max(0, totalAmount - paidVal) : 0;
    transaction.isCreditSale = isCredit;
    if (customerId) transaction.customerId = customerId;
    transaction.paymentTimestamp = new Date();
    transaction.financeAttendantId = userId;
    transaction.paymentStatus = isCredit && paidVal < totalAmount ? "PENDING" : "PAID";
    transaction.status = "PAID";
    await transaction.save();

    if (customerId) {
      const custUpdate = {
        $inc: { totalSpent: totalAmount, orderCount: 1 },
        $set: { lastPurchaseAt: new Date() },
      };
      if (isCredit && transaction.balanceDue > 0) {
        custUpdate.$inc.currentBalance = transaction.balanceDue;
        await CreditLedger.create({
          businessId: transaction.businessId,
          storeId: transaction.storeId,
          customerId,
          transactionId: transaction._id,
          invoiceNumber: transaction.transactionNumber,
          currency: transaction.currency || "NGN",
          originalAmount: totalAmount,
          amountPaid: paidVal,
          balanceDue: transaction.balanceDue,
          dueDate: paymentData.dueDate ? new Date(paymentData.dueDate) : new Date(Date.now() + 30 * 86400000),
          status: paidVal > 0 ? "PARTIAL" : "OPEN",
          issuedBy: userId,
        }).catch(() => {});
      }
      await Customer.updateOne({ _id: customerId, businessId: transaction.businessId }, custUpdate).catch(() => {});
    }

    await this.auditLog(
      userId,
      "FINANCE_CASHIER",
      "UPDATE",
      "Transaction",
      transaction._id,
      transaction.storeId,
      {
        after: {
          paymentStatus: "PAID",
          paymentMethod: method,
          paymentAmount: totalAmount,
        },
        metadata: { ipAddress: ip, userAgent },
      },
    );

    await accountingService.autoPostSalePayment({
      businessId: transaction.businessId,
      storeId: transaction.storeId,
      transaction,
      payment,
      method,
      userId,
    }).catch(() => {});

    return { payment, transaction, change };
  }

  /**
   * Refund a payment
   */
  async refundPayment(paymentId, userId, reason, ip, userAgent, expectedBusinessId = null) {
    const payment = await Payment.findById(paymentId);
    if (!payment) {
      throw new AppError("Payment not found", 404);
    }

    assertSameBusiness(
      payment,
      expectedBusinessId,
      "Access denied across business boundaries",
    );

    if (payment.status !== "COMPLETED") {
      throw new AppError("Only completed payments can be refunded", 400);
    }

    payment.status = "REFUNDED";
    payment.refundedBy = userId;
    payment.refundedAt = new Date();
    payment.refundReason = reason;
    await payment.save();

    const transaction = await Transaction.findById(payment.transactionId);
    if (transaction) {
      transaction.paymentStatus = "REFUNDED";
      transaction.status = "REFUNDED";
      await transaction.save();
    }

    await this.auditLog(
      userId,
      null,
      "UPDATE",
      "Payment",
      payment._id,
      payment.storeId,
      {
        after: { status: "REFUNDED" },
        metadata: { ipAddress: ip, userAgent, reason, refundedBy: userId },
      },
      "WARNING",
    );

    // Emit REFUND_PROCESSED notification (In-App + Push + Email per business policy)
    try {
      const NotificationEngineService = require('./notificationEngineService');
      NotificationEngineService.emitEvent({
        eventType: 'REFUND_PROCESSED',
        businessId: payment.businessId || expectedBusinessId || null,
        storeId: payment.storeId || null,
        actorId: userId,
        title: 'Payment Refunded',
        message: `Payment ${payment.paymentNumber || payment._id} (${payment.amount || payment.amountPaid || 0}) was refunded. Reason: ${reason || 'N/A'}`,
        entityType: 'Transaction',
        entityId: payment.transactionId || payment._id,
        data: { paymentId: String(payment._id), transactionId: payment.transactionId ? String(payment.transactionId) : undefined },
      }).catch(() => {});
    } catch (_) {}

    return payment;
  }

  /**
   * Get payments by transaction
   */
  async getPaymentsByTransaction(transactionId, expectedBusinessId = null) {
    const transaction = await Transaction.findById(transactionId).select("businessId").lean();
    if (!transaction) {
      throw new AppError("Transaction not found", 404);
    }

    assertSameBusiness(
      transaction,
      expectedBusinessId,
      "Access denied across business boundaries",
    );

    return await Payment.find({ transactionId, businessId: transaction.businessId })
      .populate("processedBy", "firstName lastName")
      .sort({ processedAt: -1 });
  }

// async function getPaymentStats(storeId, startDate, endDate) {
  async getPaymentStats(storeId, startDate, endDate, businessId = null) {
  try {
    if (!storeId && !businessId) {
      throw new Error("storeId or businessId is required");
    }

    // Ensure ObjectId
    const baseScope = {};
    if (businessId) {
      baseScope.businessId =
        businessId instanceof mongoose.Types.ObjectId
          ? businessId
          : new mongoose.Types.ObjectId(businessId);
    }
    if (storeId && String(storeId).toLowerCase() !== "all") {
      baseScope.storeId =
        storeId instanceof mongoose.Types.ObjectId
          ? storeId
          : new mongoose.Types.ObjectId(storeId);
    }

    // Build completed payments query
    const matchQuery = {
      ...baseScope,
      status: "COMPLETED",
    };

    if (startDate || endDate) {
      matchQuery.processedAt = {};

      if (startDate) {
        matchQuery.processedAt.$gte = new Date(startDate);
      }

      if (endDate) {
        matchQuery.processedAt.$lte = new Date(endDate);
      }
    }


    // Debug
    const payments = await Payment.find(matchQuery).lean();

    const [byMethod, totals, refunds] = await Promise.all([
      Payment.aggregate([
        {
          $match: matchQuery,
        },
        {
          $group: {
            _id: "$method",
            totalAmount: {
              $sum: "$amount",
            },
            totalCount: {
              $sum: 1,
            },
            averageAmount: {
              $avg: "$amount",
            },
            minAmount: {
              $min: "$amount",
            },
            maxAmount: {
              $max: "$amount",
            },
          },
        },
        {
          $sort: {
            totalAmount: -1,
          },
        },
      ]),

      Payment.aggregate([
        {
          $match: matchQuery,
        },
        {
          $group: {
            _id: null,
            totalAmount: {
              $sum: "$amount",
            },
            totalCount: {
              $sum: 1,
            },
            averageAmount: {
              $avg: "$amount",
            },
          },
        },
      ]),

      Payment.aggregate([
        {
          $match: {
            ...baseScope,
            ...(matchQuery.processedAt ? { processedAt: matchQuery.processedAt } : {}),
            status: "REFUNDED",
          },
        },
        {
          $group: {
            _id: null,
            totalRefunded: {
              $sum: "$amount",
            },
            refundCount: {
              $sum: 1,
            },
          },
        },
      ]),
    ]);


    const totalsData = totals[0] || {
      totalAmount: 0,
      totalCount: 0,
      averageAmount: 0,
    };

    const refundData = refunds[0] || {
      totalRefunded: 0,
      refundCount: 0,
    };

    const totalAllCount = totalsData.totalCount + refundData.refundCount;

    return {
      byMethod,
      totalRevenue: totalsData.totalAmount,
      totalPayments: totalAllCount,
      successfulPayments: totalsData.totalCount,
      totalRefunded: refundData.totalRefunded,
      refundCount: refundData.refundCount,

      totals: {
        totalAmount: totalsData.totalAmount,
        totalCount: totalsData.totalCount,
        averageAmount: totalsData.averageAmount,
      },

      refunds: {
        totalRefunded: refundData.totalRefunded,
        refundCount: refundData.refundCount,
      },

      summary: {
        totalRevenue: totalsData.totalAmount,
        totalTransactions: totalsData.totalCount,
        averageTransactionValue: totalsData.averageAmount,
        totalRefunded: refundData.totalRefunded,
        refundCount: refundData.refundCount,
      },
    };
  } catch (error) {
    console.error("Error getting payment stats:", error);

    return {
      byMethod: [],
      totals: {
        totalAmount: 0,
        totalCount: 0,
        averageAmount: 0,
      },
      refunds: {
        totalRefunded: 0,
        refundCount: 0,
      },
      summary: {
        totalRevenue: 0,
        totalTransactions: 0,
        averageTransactionValue: 0,
        totalRefunded: 0,
        refundCount: 0,
      },
    };
  }
}

}

module.exports = new PaymentService();
