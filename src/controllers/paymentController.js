const mongoose = require('mongoose');
const PaymentService = require("../services/paymentService");

/**
 * Get payment list
 */
exports.getPayments = async (req, res) => {
  try {
    const {
      page,
      limit,
      status,
      method,
      paymentMethod,
      search,
      startDate,
      endDate,
      sortBy,
      sortOrder,
      storeId: queryStoreId,
    } = req.query;

    const isAllStores = String(queryStoreId || '').toLowerCase() === 'all';
    const isOwner = req.businessMembership
      ? req.businessMembership.role === 'OWNER'
      : ['BUSINESS_OWNER', 'SUPER_ADMIN'].includes(req.user?.effectiveBusinessRole || req.user?.role);

    const storeId = isAllStores && isOwner ? null : req.activeStoreId;
    if (!storeId && !(isAllStores && isOwner)) {
      return res.status(400).json({
        success: false,
        message: 'Store context required. Select a store first.',
      });
    }

    const result = await PaymentService.getPayments({
      page,
      limit,
      status,
      method: method || paymentMethod,
      search,
      startDate,
      endDate,
      sortBy,
      sortOrder,
      storeId,
      businessId: req.businessId,
    });

    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.getPaymentById = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ success: false, message: 'Payment not found' });
    }
    const Payment = require('../models/Payment');
    const Receipt = require('../models/Receipt');
    const payment = await Payment.findOne({
      _id: req.params.id,
      businessId: req.businessId,
    })
      .populate('storeId', 'name code address phone email')
      .populate('processedBy', 'firstName lastName email')
      .populate('refundedBy', 'firstName lastName email')
      .populate('transactionId', 'transactionNumber totalAmount subtotal taxTotal status items createdAt')
      .lean();

    if (!payment) {
      return res.status(404).json({ success: false, message: 'Payment not found' });
    }

    const txId = payment.transactionId?._id || payment.transactionId;
    const receipts = txId
      ? await Receipt.find({ transactionId: txId, businessId: req.businessId })
          .select('receiptNumber type createdAt printed printCount receiptData')
          .sort({ createdAt: -1 })
          .lean()
      : [];

    res.json({
      success: true,
      data: { payment, receipts },
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Process payment
 */
exports.processPayment = async (req, res) => {
  try {
    const { id } = req.params;
    const { paymentMethod, amountPaid, reference, details } = req.body;

    if (!paymentMethod || !amountPaid) {
      return res.status(400).json({
        success: false,
        message: "Payment method and amount paid are required",
      });
    }

    if (amountPaid <= 0) {
      return res.status(400).json({
        success: false,
        message: "Amount paid must be greater than 0",
      });
    }

    const result = await PaymentService.processPayment(
      id,
      req.user._id,
      {
        method: paymentMethod,
        amountPaid,
        reference,
        details,
      },
      req.ip,
      req.headers["user-agent"],
      req.businessId,
    );

    // Emit socket event
    const io = req.app.get("io");
    if (io) {
      io.to(`store-${result.transaction.storeId}`).emit("transaction-paid", {
        transactionId: result.transaction._id,
        paymentId: result.payment._id,
      });
    }

    res.json({
      success: true,
      data: result,
      message: "Payment processed successfully",
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Refund payment
 */
exports.refundPayment = async (req, res) => {
  try {
    const { paymentId } = req.params;
    const { reason } = req.body;

    if (!reason) {
      return res.status(400).json({
        success: false,
        message: "Refund reason is required",
      });
    }

    const payment = await PaymentService.refundPayment(
      paymentId,
      req.user._id,
      reason,
      req.ip,
      req.headers["user-agent"],
      req.businessId,
    );

    res.json({
      success: true,
      data: payment,
      message: "Payment refunded successfully",
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Get payments by transaction
 */
exports.getPaymentsByTransaction = async (req, res) => {
  try {
    const { transactionId } = req.params;
    const payments = await PaymentService.getPaymentsByTransaction(
      transactionId,
      req.businessId,
    );

    res.json({
      success: true,
      data: payments,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Get payment statistics - UPDATED
 */
exports.getPaymentStats = async (req, res) => {
  try {
    const { startDate, endDate, storeId: queryStoreId } = req.query;
    const isAllStores = String(queryStoreId || '').toLowerCase() === 'all';
    const isOwner = req.businessMembership
      ? req.businessMembership.role === 'OWNER'
      : ['BUSINESS_OWNER', 'SUPER_ADMIN'].includes(req.user?.effectiveBusinessRole || req.user?.role);

    const storeId = isAllStores && isOwner ? null : req.activeStoreId;
    if (!storeId && !(isAllStores && isOwner)) {
      return res.status(400).json({
        success: false,
        message: 'Store context required. Select a store first.',
      });
    }

    const stats = await PaymentService.getPaymentStats(
      storeId,
      startDate,
      endDate,
      req.businessId,
    );

    res.json({
      success: true,
      data: stats,
    });
  } catch (error) {
    console.error("Get payment stats error:", error);
    res.status(500).json({
      success: false,
      message: error.message || "Failed to get payment statistics",
    });
  }
};