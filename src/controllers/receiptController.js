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
    const isOwner = req.businessMembership
      ? req.businessMembership.role === "OWNER"
      : ["BUSINESS_OWNER", "SUPER_ADMIN"].includes(req.user.effectiveBusinessRole || req.user.role);

    const targetStoreId = isOwner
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
 * Get effective receipt settings (Business defaults merged with active Store overrides)
 * GET /api/receipts/settings
 */
exports.getReceiptSettings = async (req, res) => {
  try {
    const Business = require('../models/Business');
    const Store = require('../models/Store');
    const { resolveEffectiveReceiptSettings } = require('../services/receiptFormatSpec');

    const targetStoreId = req.query.storeId || req.activeStoreId || null;
    const [business, store] = await Promise.all([
      Business.findById(req.businessId).select('name settings').lean(),
      targetStoreId
        ? Store.findOne({ _id: targetStoreId, businessId: req.businessId })
            .select('name code receiptFooter receiptSettings')
            .lean()
        : Promise.resolve(null),
    ]);

    const effective = resolveEffectiveReceiptSettings(business, store);
    res.json({
      success: true,
      data: {
        effective,
        business: {
          receiptFooter: business?.settings?.receiptFooter || 'Thank you for your business!',
          ...(business?.settings?.receiptSettings || {}),
        },
        store: store
          ? {
              storeId: store._id,
              storeName: store.name,
              receiptFooter: store.receiptFooter || '',
              ...(store.receiptSettings || {}),
            }
          : null,
      },
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Update receipt settings on Business (scope='business') or active Store (scope='store')
 * PUT /api/receipts/settings
 */
exports.updateReceiptSettings = async (req, res) => {
  try {
    const Business = require('../models/Business');
    const Store = require('../models/Store');
    const { normalizePaperSize, resolveEffectiveReceiptSettings } = require('../services/receiptFormatSpec');

    const {
      scope = 'store',
      storeId: bodyStoreId,
      paperSize,
      showLogo,
      showQrCode,
      showCustomerDetails,
      showTaxBreakdown,
      showDiscounts,
      receiptFooter,
      footerText,
    } = req.body || {};

    const cleanSettings = {};
    if (paperSize !== undefined) cleanSettings.paperSize = normalizePaperSize(paperSize, '80mm');
    if (typeof showLogo === 'boolean') cleanSettings.showLogo = showLogo;
    if (typeof showQrCode === 'boolean') cleanSettings.showQrCode = showQrCode;
    if (typeof showCustomerDetails === 'boolean') cleanSettings.showCustomerDetails = showCustomerDetails;
    if (typeof showTaxBreakdown === 'boolean') cleanSettings.showTaxBreakdown = showTaxBreakdown;
    if (typeof showDiscounts === 'boolean') cleanSettings.showDiscounts = showDiscounts;

    const footerVal = receiptFooter !== undefined ? receiptFooter : footerText;
    const targetStoreId = bodyStoreId || req.activeStoreId || null;

    let business = await Business.findById(req.businessId);
    let store = targetStoreId
      ? await Store.findOne({ _id: targetStoreId, businessId: req.businessId })
      : null;

    if (scope === 'business' || !store) {
      if (!business) {
        return res.status(404).json({ success: false, message: 'Business not found' });
      }
      business.settings = business.settings || {};
      business.settings.receiptSettings = {
        ...(business.settings.receiptSettings || {}),
        ...cleanSettings,
      };
      if (footerVal !== undefined) {
        business.settings.receiptFooter = String(footerVal || '').trim().slice(0, 300);
      }
      business.markModified('settings');
      await business.save();
    } else {
      store.receiptSettings = {
        ...(store.receiptSettings || {}),
        ...cleanSettings,
      };
      if (footerVal !== undefined) {
        store.receiptFooter = String(footerVal || '').trim().slice(0, 300);
      }
      store.markModified('receiptSettings');
      await store.save();
    }

    const effective = resolveEffectiveReceiptSettings(
      business?.toObject ? business.toObject() : business,
      store?.toObject ? store.toObject() : store,
    );

    res.json({
      success: true,
      data: { effective },
      message: 'Receipt settings updated',
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Download receipt as a real PDF in the selected paper format (58mm | 80mm | A4)
 * GET /api/receipts/:id/download?paperSize=58mm|80mm|A4
 */
exports.downloadReceipt = async (req, res) => {
  try {
    const ReceiptPdfService = require('../services/receiptPdfService');
    const receipt = await ReceiptService.getReceiptById(req.params.id, req.user);
    const requestedSize = req.query.paperSize || req.query.size || null;

    const { buffer, canonical, paperSize } = await ReceiptPdfService.generatePdfBuffer(receipt, {
      business: receipt.businessId,
      store: receipt.storeId,
      paperSize: requestedSize,
    });

    const safeName = String(canonical.receiptNumber || receipt.receiptNumber || 'receipt')
      .replace(/[^a-zA-Z0-9_-]/g, '_');

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${req.query.inline === 'true' ? 'inline' : 'attachment'}; filename="${safeName}-${paperSize}.pdf"`,
    );
    res.setHeader('Content-Length', String(buffer.length));
    res.send(buffer);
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