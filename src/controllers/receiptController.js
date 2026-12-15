// controllers/receiptController.js
const ReceiptService = require('../services/receiptService');
const TransactionService = require('../services/transactionService');
const { AppError } = require('../middleware/errorHandler');

/**
 * Get receipts with pagination and filters
 */
exports.getReceipts = async (req, res) => {
  try {
    const { 
      page, 
      limit, 
      type, 
      startDate, 
      endDate, 
      search,
      storeId 
    } = req.query;

    const isAllStores = String(storeId || '').toLowerCase() === 'all';
    const isOwnerOrAdmin =
      req.user.role === "BUSINESS_OWNER" ||
      req.user.role === "SUPER_ADMIN" ||
      req.user.role === "ADMIN" ||
      req.user.effectiveBusinessRole === "BUSINESS_OWNER";

    const targetStoreId = isOwnerOrAdmin
      ? (isAllStores ? undefined : (storeId || req.activeStoreId))
      : req.activeStoreId;
    // req.user.storeId;

    const result = await ReceiptService.getReceipts({
      page,
      limit,
      type,
      startDate,
      endDate,
      search,
      storeId: targetStoreId,
      businessId: req.businessId,                   // ✅ Phase 3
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

/**
 * Get receipt by ID
 */
exports.getReceiptById = async (req, res) => {
  try {
    const receipt = await ReceiptService.getReceiptById(req.params.id, req.user);

    res.json({
      success: true,
      data: receipt,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Get receipts by transaction
 */
exports.getReceiptsByTransaction = async (req, res) => {
  try {
    const { transactionId } = req.params;
    const { type } = req.query;

    const receipts = await ReceiptService.getReceiptsByTransaction(transactionId, type);

    if (receipts.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No receipts found for this transaction',
      });
    }

    res.json({
      success: true,
      data: receipts,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Generate and save receipt
 */
exports.generateReceipt = async (req, res) => {
  try {
    const { transactionId, type } = req.body;
    
    if (!transactionId || !type) {
      return res.status(400).json({
        success: false,
        message: 'Transaction ID and type are required',
      });
    }

    // Get transaction
    const transaction = await TransactionService.getTransactionById(transactionId, req.user);
    
    // Get store
    const store = transaction.storeId;

    // Generate receipt data. This already looks up the transaction's own
    // canonical, signed QR for `type` and creates the Receipt record - do
    // NOT generate or create either of those separately here, or the
    // record ends up with a QR that doesn't match what's shown/printed
    // elsewhere for this transaction, and a second, orphaned Receipt
    // document gets created alongside this one.
    const { receipt, receiptData } = await ReceiptService.generateReceiptData(transaction, type);

    // Generate PDF
    const buffer = await ReceiptService.generateReceiptPDF(transaction, store, type);
    
    // Save PDF
    const filename = `${type.toLowerCase()}_${transaction.transactionNumber}_${Date.now()}.pdf`;
    const filepath = await ReceiptService.saveReceipt(buffer, filename);
    
    receipt.filePath = filepath;
    receipt.fileSize = buffer.length;
    receipt.fileType = 'PDF';
    await receipt.save();

    res.json({
      success: true,
      data: {
        receipt,
        downloadUrl: `/api/receipts/${receipt._id}/download`,
        formattedText: receiptData.formattedText || ReceiptService.formatReceiptForPrinting(receiptData),
      },
    });
  } catch (error) {
    console.error('Generate receipt error:', error);
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Mark receipt as printed
 */
exports.markReceiptPrinted = async (req, res) => {
  try {
    const receipt = await ReceiptService.markAsPrinted(
      req.params.id,
      req.user._id,
      req.businessId,
    );

    res.json({
      success: true,
      data: receipt,
      message: 'Receipt marked as printed',
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Download receipt
 */
exports.downloadReceipt = async (req, res) => {
  try {
    const receipt = await ReceiptService.getReceiptById(req.params.id, req.user);

    if (!receipt.filePath) {
      return res.status(404).json({
        success: false,
        message: 'Receipt file not found',
      });
    }

    res.download(receipt.filePath);
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Get receipt preview (formatted for display)
 */
exports.getReceiptPreview = async (req, res) => {
  try {
    const receipt = await ReceiptService.getReceiptById(req.params.id, req.user);

    let formattedText = null;
    let receiptData = null;

    if (receipt.receiptData) {
      receiptData = receipt.receiptData;
      formattedText = ReceiptService.formatReceiptForPrinting(receiptData);
    } else {
      // Generate receipt data if not cached
      const transaction = await TransactionService.getTransactionById(receipt.transactionId._id, req.user);
      const generated = await ReceiptService.generateReceiptData(transaction, receipt.type);
      receiptData = generated?.receiptData || generated;
      receipt.receiptData = receiptData;
      await receipt.save();
      formattedText = ReceiptService.formatReceiptForPrinting(receiptData);
    }

    res.json({
      success: true,
      data: {
        receipt,
        receiptData,
        formattedText,
      },
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};