// controllers/barcodeController.js
const BarcodeService = require('../services/barcodeService');
const BarcodeLabelService = require('../services/barcodeLabelService');
const BarcodeBackfillService = require('../services/barcodeBackfillService');
const BarcodePrintJob = require('../models/BarcodePrintJob');

exports.resolveBarcode = async (req, res) => {
  try {
    const code = req.query.code || req.params.code || req.body?.code;
    const context = String(req.query.context || req.body?.context || 'catalogue').toLowerCase();
    const storeId = req.query.storeId || req.activeStoreId || req.user?.currentStoreId || req.user?.storeId || null;

    const result = await BarcodeService.resolveBarcode({
      businessId: req.businessId,
      storeId,
      code,
      context,
      customerId: req.query.customerId || null,
      priceListId: req.query.priceListId || null,
      user: req.user,
    });

    return res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({
      success: false,
      code: error.code || 'BARCODE_RESOLUTION_FAILED',
      message: error.message || 'Could not resolve barcode',
    });
  }
};

exports.regenerateBarcode = async (req, res) => {
  try {
    const { id } = req.params;
    const { reason, keepOldActive } = req.body || {};

    const product = await BarcodeService.regenerateProductBarcode({
      businessId: req.businessId,
      productId: id,
      userId: req.user._id,
      userRole: req.user.role,
      reason: reason || 'Authorized barcode regeneration',
      keepOldActive: Boolean(keepOldActive),
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });

    return res.json({
      success: true,
      data: {
        productId: product._id,
        barcode: product.barcode,
        barcodeFormat: product.barcodeFormat,
        barcodeGeneratedAt: product.barcodeGeneratedAt,
        barcodeHistory: product.barcodeHistory,
      },
      message: 'Product barcode regenerated successfully.',
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.getProductBarcodeImage = async (req, res) => {
  try {
    const { id } = req.params;
    const format = req.query.format || 'svg';
    const barcodeType = req.query.type || 'CODE128';

    const { buffer, contentType, filename } = await BarcodeLabelService.generateProductBarcodeImage({
      businessId: req.businessId,
      productId: id,
      format,
      barcodeType,
    });

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    res.setHeader('Cache-Control', 'private, max-age=300');
    return res.send(buffer);
  } catch (error) {
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.generateLabelsPdf = async (req, res) => {
  try {
    const { items, labelSize = '50x30', barcodeType = 'CODE128', fields = {}, storeId } = req.body || {};
    const { buffer, filename, totalLabels } = await BarcodeLabelService.generateLabelsPdf({
      businessId: req.businessId,
      storeId: storeId || req.activeStoreId || null,
      userId: req.user._id,
      items,
      labelSize,
      barcodeType,
      fields,
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Total-Labels', String(totalLabels));
    return res.send(buffer);
  } catch (error) {
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.getLabelOptions = async (req, res) => {
  return res.json({
    success: true,
    data: {
      labelSizes: BarcodeLabelService.getSupportedLabelSizes(),
      barcodeTypes: ['CODE128', 'QR'],
      maxLabelsPerJob: 500,
    },
  });
};

exports.getPrintHistory = async (req, res) => {
  try {
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const jobs = await BarcodePrintJob.find({ businessId: req.businessId })
      .populate('printedBy', 'firstName lastName email')
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    return res.json({
      success: true,
      data: { jobs },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.runBusinessBackfill = async (req, res) => {
  try {
    const { normalizeSkuCopies = false, dryRun = false } = req.body || {};
    const summary = await BarcodeBackfillService.runBackfill({
      businessId: req.businessId,
      normalizeSkuCopies: Boolean(normalizeSkuCopies),
      dryRun: Boolean(dryRun),
    });

    return res.json({
      success: true,
      data: summary,
      message: dryRun
        ? `Dry run complete: ${summary.updated} products would receive barcodes.`
        : `Backfill complete: ${summary.updated} products updated.`,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
