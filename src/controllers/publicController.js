// controllers/publicController.js
const Plan = require('../models/Plan');
const logger = require('../utils/logger');
const CatalogueService = require('../services/catalogueService');
const CataloguePdfService = require('../services/cataloguePdfService');
const Catalogue = require('../models/Catalogue');
const QuotationService = require('../services/quotationService');
const QuotationPdfService = require('../services/quotationPdfService');
const Quotation = require('../models/Quotation');

const {
  FEATURE_METADATA,
  LIMIT_METADATA,
  getNormalizedPublicPlans,
} = require('../utils/featureCatalog');

/**
 * GET /api/public/plans
 * Publicly list active & public subscription plans for the marketing website.
 */
exports.getPublicPlans = async (req, res, next) => {
  try {
    const plans = await getNormalizedPublicPlans();

    res.json({
      success: true,
      data: plans,
      catalog: {
        features: FEATURE_METADATA,
        limits: LIMIT_METADATA,
      },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * POST /api/public/contact
 * Accept public website contact / sales / demo inquiries.
 */
exports.submitContact = async (req, res) => {
  try {
    const { name, email, subject, message, plan, company } = req.body || {};

    if (!name || !String(name).trim()) {
      return res.status(400).json({ success: false, message: 'Name is required' });
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) {
      return res.status(400).json({ success: false, message: 'Valid email is required' });
    }
    if (!message || !String(message).trim()) {
      return res.status(400).json({ success: false, message: 'Message is required' });
    }

    logger.info('Public contact inquiry received', {
      name: String(name).trim(),
      email: String(email).trim(),
      company: company ? String(company).trim() : undefined,
      plan: plan ? String(plan).trim() : undefined,
      subject: subject ? String(subject).trim() : 'General Inquiry',
      ip: req.ip,
    });

    // Non-blocking support email notification via Resend adapter
    try {
      const ResendEmailAdapter = require('../services/resendEmailAdapter');
      const { getNotificationConfig } = require('../config/notificationConfig');
      const cfg = getNotificationConfig();
      ResendEmailAdapter.sendTrackedEmail({
        to: cfg.emailReplyTo,
        templateKey: 'support_response',
        templateData: {
          subject: `[Contact Inquiry] ${subject ? String(subject).trim() : 'General Inquiry'} — ${String(name).trim()}`,
          headline: `New Public Inquiry from ${String(name).trim()}`,
          message: `From: ${String(name).trim()} (${String(email).trim()})${company ? ` · Company: ${String(company).trim()}` : ''}\n\n${String(message).trim()}`,
        },
        category: 'PLATFORM',
      }).catch(() => {});
    } catch (_) {}

    res.status(201).json({
      success: true,
      message: 'Thank you! Your message has been received and our team will respond shortly.',
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getPublicCatalogue = async (req, res) => {
  try {
    const accept = String(req.headers.accept || '');
    if (accept.includes('text/html') && !accept.includes('application/json') && req.query.format !== 'json') {
      const webBase = (process.env.ENTERPRISE_WEB_URL || process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
      return res.redirect(302, `${webBase}/c/${encodeURIComponent(req.params.token)}`);
    }
    const data = await CatalogueService.getPublicCatalogueByToken(req.params.token);
    res.json({ success: true, data });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

exports.getPublicCataloguePdf = async (req, res) => {
  try {
    const cat = await Catalogue.findOne({ shareToken: req.params.token }).select('_id businessId').lean();
    if (!cat) {
      return res.status(404).json({ success: false, message: 'Catalogue link not found' });
    }
    const { buffer, filename } = await CataloguePdfService.generatePdfBuffer({
      businessId: cat.businessId,
      catalogueId: cat._id,
      userId: null,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', String(buffer.length));
    res.send(buffer);
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

exports.getPublicQuotation = async (req, res) => {
  try {
    // If opened directly in a web browser (not an API/XHR JSON call), redirect to the interactive customer quotation page
    const accept = String(req.headers.accept || '');
    if (accept.includes('text/html') && !accept.includes('application/json') && req.query.format !== 'json') {
      const webBase = (process.env.ENTERPRISE_WEB_URL || process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
      return res.redirect(302, `${webBase}/q/${encodeURIComponent(req.params.token)}`);
    }
    const data = await QuotationService.getPublicQuotationByToken(req.params.token);
    res.json({ success: true, data });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

exports.getPublicQuotationPdf = async (req, res) => {
  try {
    const q = await Quotation.findOne({ shareToken: req.params.token }).select('_id businessId').lean();
    if (!q) {
      return res.status(404).json({ success: false, message: 'Quotation link not found' });
    }
    const { buffer, filename } = await QuotationPdfService.generatePdfBuffer({
      businessId: q.businessId,
      quotationId: q._id,
      userId: null,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', String(buffer.length));
    res.send(buffer);
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

exports.respondPublicQuotation = async (req, res) => {
  try {
    const { decision, actorName, reason } = req.body || {};
    if (!['ACCEPTED', 'REJECTED'].includes(String(decision).toUpperCase())) {
      return res.status(400).json({ success: false, message: 'Decision must be ACCEPTED or REJECTED' });
    }
    const q = await Quotation.findOne({ shareToken: req.params.token }).lean();
    if (!q) {
      return res.status(404).json({ success: false, message: 'Quotation link not found' });
    }
    const updated = await QuotationService.transitionStatus({
      businessId: q.businessId,
      quotationId: q._id,
      targetStatus: String(decision).toUpperCase(),
      userId: null,
      reason: reason || '',
      actorLabel: actorName || q.customerSnapshot?.name || 'Customer',
    });
    res.json({ success: true, data: updated });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};
