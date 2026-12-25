const QuotationService = require('../services/quotationService');
const QuotationPdfService = require('../services/quotationPdfService');

exports.getDashboard = async (req, res) => {
  try {
    const data = await QuotationService.getDashboardAnalytics(req.businessId);
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.listQuotations = async (req, res) => {
  try {
    const { items, pagination } = await QuotationService.listQuotations({
      businessId: req.businessId,
      status: req.query.status || null,
      search: req.query.search || '',
      storeId: req.query.storeId || null,
      page: req.query.page || 1,
      limit: req.query.limit || 20,
    });
    res.json({ success: true, data: items, pagination });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.getQuotation = async (req, res) => {
  try {
    const doc = await QuotationService.getQuotation({
      businessId: req.businessId,
      quotationId: req.params.id,
    });
    res.json({ success: true, data: doc });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.createQuotation = async (req, res) => {
  try {
    const doc = await QuotationService.createQuotation({
      businessId: req.businessId,
      storeId: req.activeStoreId || req.user?.storeId,
      userId: req.user._id,
      payload: req.body || {},
    });
    res.status(201).json({ success: true, data: doc });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.updateQuotation = async (req, res) => {
  try {
    const doc = await QuotationService.updateQuotation({
      businessId: req.businessId,
      quotationId: req.params.id,
      userId: req.user._id,
      payload: req.body || {},
    });
    res.json({ success: true, data: doc });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.reviseQuotation = async (req, res) => {
  try {
    const doc = await QuotationService.reviseQuotation({
      businessId: req.businessId,
      quotationId: req.params.id,
      userId: req.user._id,
      reason: req.body?.reason || 'Revised quotation',
    });
    res.json({ success: true, data: doc });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.transitionStatus = async (req, res) => {
  try {
    const targetStatus = req.params.status?.toUpperCase() || req.body?.status;
    const doc = await QuotationService.transitionStatus({
      businessId: req.businessId,
      quotationId: req.params.id,
      targetStatus,
      userId: req.user._id,
      reason: req.body?.reason || '',
      actorLabel: req.user?.name || req.user?.email || 'Staff',
    });
    res.json({ success: true, data: doc });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.convertToTransaction = async (req, res) => {
  try {
    const result = await QuotationService.convertToTransaction({
      businessId: req.businessId,
      quotationId: req.params.id,
      userId: req.user._id,
      explicitStoreId: req.body?.storeId || null,
      storeId: req.activeStoreId || req.user?.storeId || null,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.shareQuotation = async (req, res) => {
  try {
    const doc = await QuotationService.enablePublicShare({
      businessId: req.businessId,
      quotationId: req.params.id,
      userId: req.user._id,
    });

    const recipientEmail = req.body?.email || doc?.customerSnapshot?.email || doc?.customer?.email;
    if (recipientEmail) {
      const emailService = require('../services/emailService');
      const frontendBase = process.env.ENTERPRISE_WEB_URL || process.env.PUBLIC_WEB_URL || '';
      const token = doc?.shareToken || doc?.publicShareToken;
      const shareUrl = token && frontendBase
        ? `${frontendBase.replace(/\/$/, '')}/q/${token}`
        : '';
      emailService
        .sendQuotationNotificationEmail({
          to: recipientEmail,
          customerName: doc?.customerSnapshot?.name || doc?.customer?.name || 'Customer',
          businessName: req.business?.name || 'Storler',
          quotationNumber: doc?.quotationNumber || String(doc?._id),
          totalAmount: doc?.grandTotal ?? doc?.totalAmount ?? 0,
          currency: doc?.currency || req.business?.currency || 'NGN',
          shareUrl,
          status: doc?.status || 'SENT',
        })
        .catch(() => {});
    }

    res.json({ success: true, data: doc });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.exportPdf = async (req, res) => {
  try {
    const { buffer, filename } = await QuotationPdfService.generatePdfBuffer({
      businessId: req.businessId,
      quotationId: req.params.id,
      userId: req.user._id,
      templateOverrideId: req.query.templateId || req.body?.templateId || null,
      designOverride: req.body?.designConfiguration || null,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${req.query.inline === 'true' ? 'inline' : 'attachment'}; filename="${filename}"`);
    res.setHeader('Content-Length', String(buffer.length));
    res.send(buffer);
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.acceptQuotation = async (req, res) => {
  req.params.status = 'ACCEPTED';
  return exports.transitionStatus(req, res);
};

exports.rejectQuotation = async (req, res) => {
  req.params.status = 'REJECTED';
  return exports.transitionStatus(req, res);
};

exports.deleteQuotation = async (req, res) => {
  try {
    const result = await QuotationService.deleteQuotation({
      businessId: req.businessId,
      quotationId: req.params.id,
    });
    res.json({ success: true, data: result });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};
