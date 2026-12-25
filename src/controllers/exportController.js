// controllers/exportController.js
const BusinessExportService = require('../services/businessExportService');
const BusinessExportJob = require('../models/BusinessExportJob');
const SubscriptionService = require('../services/subscriptionService');

exports.getExportOptions = async (req, res) => {
  try {
    const ent = await SubscriptionService.resolveBusinessEntitlements(req.businessId);
    return res.json({
      success: true,
      data: {
        entitled: Boolean(ent.isActive && ent.hasFeature('dataExport')),
        currentPlan: ent.planCode || 'FREE',
        requiredPlan: 'PRO',
        formats: ['XLSX', 'PDF', 'CSV'],
        modules: BusinessExportService.getAvailableModules(),
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

exports.createExport = async (req, res) => {
  try {
    const { format = 'XLSX', scope = 'ENTIRE_BUSINESS', storeId = null, modules = [], dateFrom = null, dateTo = null } =
      req.body || {};

    const resolvedStoreId = scope === 'SINGLE_STORE' ? (storeId || req.activeStoreId || null) : null;

    const { buffer, contentType, filename, jobId } = await BusinessExportService.generateExport({
      businessId: req.businessId,
      storeId: resolvedStoreId,
      userId: req.user._id,
      userRole: req.user.role,
      format,
      modules,
      dateFrom,
      dateTo,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Export-Job-Id', String(jobId));
    return res.status(200).end(buffer);
  } catch (error) {
    console.error('[exportController.createExport] error:', error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || 'Export failed',
    });
  }
};

exports.getExportHistory = async (req, res) => {
  try {
    const jobs = await BusinessExportJob.find({ businessId: req.businessId })
      .populate('requestedBy', 'firstName lastName email')
      .populate('storeId', 'name code')
      .sort({ createdAt: -1 })
      .limit(25)
      .lean();
    return res.json({ success: true, data: { jobs } });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
