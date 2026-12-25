// ============================================================
// controllers/transactionController.js
// ============================================================

const TransactionService = require('../services/transactionService');

/**
 * Get transactions with filters
 * GET /api/transactions
 */
exports.getTransactions = async (req, res) => {
  try {
    const baseUser = req.user?.toObject ? req.user.toObject() : { ...req.user };
    const ctxUser = {
      ...baseUser,
      businessId: req.businessId || baseUser.businessId,
      activeStoreId: req.activeStoreId || null,
    };
    const result = await TransactionService.getTransactions(req.query, ctxUser);
    res.json({ success: true, data: result });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Get transaction by ID
 * GET /api/transactions/:id
 */
exports.getTransactionById = async (req, res) => {
  try {
    const baseUser = req.user?.toObject ? req.user.toObject() : { ...req.user };
    const ctxUser = {
      ...baseUser,
      businessId: req.businessId || baseUser.businessId,
      activeStoreId: req.activeStoreId || baseUser.activeStoreId,
    };
    const transaction = await TransactionService.getTransactionById(
      req.params.id,
      ctxUser
    );
    res.json({ success: true, data: { transaction } });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Get all QR codes for a transaction
 * GET /api/transactions/:id/qrs
 */
exports.getTransactionQRs = async (req, res) => {
  try {
    const baseUser = req.user?.toObject ? req.user.toObject() : { ...req.user };
    const ctxUser = {
      ...baseUser,
      businessId: req.businessId || baseUser.businessId,
      activeStoreId: req.activeStoreId || baseUser.activeStoreId,
    };
    const qrs = await TransactionService.getTransactionQRs(
      req.params.id,
      ctxUser
    );
    res.json({ success: true, data: qrs });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Create transaction with items (generates Sales QR)
 * POST /api/transactions/with-items
 * Body: { items: [{ productId, quantity }], storeId? }
 */
exports.createTransactionWithItems = async (req, res) => {
  try {
    const {
      items,
      storeId,
      customerId,
      priceListId,
      documentDiscount,
      deliveryFee,
      additionalCharges,
      approvalToken,
    } = req.body;

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Items array is required',
      });
    }

    // Resolve store context: BUSINESS_OWNER / SUPER_ADMIN may pass storeId (within their business);
    // Store ADMIN & Sales staff are locked strictly to their validated active/assigned store.
    const isVerifiedOwner = req.businessMembership
      ? req.businessMembership.role === 'OWNER'
      : req.user.role === 'BUSINESS_OWNER' || req.user.role === 'SUPER_ADMIN';
    const targetStoreId = isVerifiedOwner
      ? storeId || req.activeStoreId || req.headers['x-store-id'] || req.user.currentStoreId
      : req.activeStoreId?._id || req.activeStoreId || req.user.storeId?._id || req.user.storeId;

    if (!targetStoreId) {
      return res.status(400).json({
        success: false,
        message: 'Store ID is required',
      });
    }

    const transaction = await TransactionService.createTransactionWithItems(
      req.user._id,
      targetStoreId,
      items,
      req.ip,
      req.headers['user-agent'],
      {
        customerId: customerId || null,
        priceListId: priceListId || null,
        documentDiscount: documentDiscount || null,
        deliveryFee: deliveryFee || 0,
        additionalCharges: additionalCharges || 0,
        approvalToken: approvalToken || null,
        user: req.user,
      }
    );

    // Socket: notify the store
    const io = req.app.get('io');
    if (io) {
      io.to(`store-${targetStoreId}`).emit('transaction-created', {
        transactionId: transaction._id,
        transactionNumber: transaction.transactionNumber,
      });
    }

    res.status(201).json({
      success: true,
      data: transaction,
      message: 'Transaction created and Sales QR generated',
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Add single item to existing transaction
 * POST /api/transactions/:id/items
 * Body: { productId, quantity }
 *
 * NOTE: transactionService has no addItem method. The item-add workflow
 * is createTransactionWithItems at creation time. If you need to add
 * items to a DRAFT transaction, this handler would need a matching
 * service method — currently returns 501 Not Implemented with a clear
 * message so the frontend fails loudly, not silently.
 */
exports.addItem = async (req, res) => {
  try {
    const { productId, quantity } = req.body;

    if (!productId || !quantity || quantity <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Product ID and a positive quantity are required',
      });
    }

    // transactionService.js (Round 19) does NOT expose addItem().
    // The workflow is: create the transaction with items in a single call.
    return res.status(501).json({
      success: false,
      message:
        'Adding items to an existing transaction is not supported. ' +
        'Create the transaction with all items in one call.',
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Manually generate Sales QR
 * POST /api/transactions/:id/sales-qr
 */
exports.generateSalesQR = async (req, res) => {
  try {
    const transaction = await TransactionService.getTransactionById(
      req.params.id,
      req.user
    );

    const result = await TransactionService.generateSalesQR(
      transaction,
      req.user._id,
      req.ip,
      req.headers['user-agent']
    );

    res.json({
      success: true,
      data: result,
      message: 'Sales QR generated',
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Scan Sales QR — Show transaction details for payment
 * POST /api/transactions/scan/sales
 * Body: { qrData }
 */
exports.scanSalesQR = async (req, res) => {
  try {
    const { qrData } = req.body;

    if (!qrData) {
      return res.status(400).json({
        success: false,
        message: 'QR data is required',
      });
    }

    const result = await TransactionService.scanSalesQR(
      qrData,
      req.user._id,
      req.ip,
      req.headers['user-agent'],
      { businessId: req.businessId, user: req.user }
    );

    res.json({ success: true, data: result });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Scan Payment QR — Show transaction details for warehouse release
 * POST /api/transactions/scan/payment
 * Body: { qrData }
 */
exports.scanPaymentQR = async (req, res) => {
  try {
    const { qrData } = req.body;
    if (!qrData) {
      return res.status(400).json({
        success: false,
        message: 'QR data is required',
      });
    }

    const result = await TransactionService.scanPaymentQR(
      qrData,
      req.user._id,
      req.ip,
      req.headers['user-agent'],
      { businessId: req.businessId, user: req.user }
    );

    res.json({ success: true, data: result });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Scan Release QR — Show transaction details for invoice
 * POST /api/transactions/scan/release
 * Body: { qrData }
 */
exports.scanReleaseQR = async (req, res) => {
  try {
    const { qrData } = req.body;
    if (!qrData) {
      return res.status(400).json({
        success: false,
        message: 'QR data is required',
      });
    }

    const result = await TransactionService.scanReleaseQR(
      qrData,
      req.user._id,
      req.ip,
      req.headers['user-agent'],
      { businessId: req.businessId, user: req.user }
    );

    res.json({ success: true, data: result });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Scan Invoice QR — Complete transaction
 * POST /api/transactions/scan/invoice
 * Body: { qrData }
 *
 * NOTE: transactionService.js (Round 19) does NOT expose scanInvoiceQR —
 * it is commented out. The current releaseStock() call already sets
 * status to COMPLETED, so the invoice-scan endpoint is unreachable in
 * the current workflow. Returns 501 with a clear message.
 */
exports.scanInvoiceQR = async (req, res) => {
  return res.status(501).json({
    success: false,
    message:
      'Invoice QR scanning is not implemented. ' +
      'Transactions are completed during warehouse release.',
  });
};

/**
 * Validate any QR and determine next action (generic)
 * POST /api/transactions/validate-qr
 * Body: { qrData }
 */
exports.validateQR = async (req, res) => {
  try {
    const { qrData } = req.body;
    if (!qrData) {
      return res.status(400).json({
        success: false,
        message: 'QR data is required',
      });
    }

    const baseUser = req.user?.toObject ? req.user.toObject() : { ...req.user };
    const ctxUser = {
      ...baseUser,
      businessId: req.businessId || baseUser.businessId,
      activeStoreId: req.activeStoreId || baseUser.activeStoreId,
    };
    const result = await TransactionService.validateQRAndGetAction(
      qrData,
      ctxUser
    );

    // Preserve the service's isValid flag in the HTTP status
    if (!result.isValid) {
      return res.status(400).json({
        success: false,
        message: result.error || 'Invalid QR code',
        data: result,
      });
    }

    res.json({ success: true, data: result });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Process payment (generates Payment QR)
 * POST /api/transactions/:id/payment
 * Body: { paymentMethod, amountPaid, reference?, details? }
 */
exports.processPayment = async (req, res) => {
  try {
    const { paymentMethod, amountPaid, reference, details } = req.body;

    if (!paymentMethod || amountPaid === undefined) {
      return res.status(400).json({
        success: false,
        message: 'paymentMethod and amountPaid are required',
      });
    }

    if (Number(amountPaid) <= 0) {
      return res.status(400).json({
        success: false,
        message: 'amountPaid must be greater than 0',
      });
    }

    // Include reference so transactionService can pass it to PaymentService
    // (Round 19 #8 fix — the service accepts reference on the paymentData object)
    const result = await TransactionService.processPayment(
      req.params.id,
      req.user._id,
      paymentMethod,
      Number(amountPaid),
      { reference, ...(details || {}) },
      req.ip,
      req.headers['user-agent'],
      req.businessId
    );

    const io = req.app.get('io');
    if (io && result.transaction) {
      io.to(`store-${result.transaction.storeId}`).emit('transaction-paid', {
        transactionId: result.transaction._id,
        paymentId: result.payment?._id,
      });
    }

    res.json({
      success: true,
      data: result,
      message: 'Payment processed successfully',
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Release stock (generates Release + Invoice QR, completes transaction)
 * POST /api/transactions/:id/release
 * Body: { releasedItems: [{ productId, quantity }] }
 */
exports.releaseStock = async (req, res) => {
  try {
    const { releasedItems } = req.body;

    if (!Array.isArray(releasedItems) || releasedItems.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'releasedItems array is required',
      });
    }

    const result = await TransactionService.releaseStock(
      req.params.id,
      req.user._id,
      releasedItems,
      req.ip,
      req.headers['user-agent'],
      req.businessId
    );

    const io = req.app.get('io');
    if (io && result.transaction) {
      io.to(`store-${result.transaction.storeId}`).emit('transaction-released', {
        transactionId: result.transaction._id,
        invoiceNumber: result.invoiceNumber,
      });
    }

    res.json({
      success: true,
      data: result,
      message: 'Stock released successfully',
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};