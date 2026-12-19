// src/services/quotationPdfService.js
const mongoose = require('mongoose');
const Quotation = require('../models/Quotation');
const Store = require('../models/Store');
const QuotationActivity = require('../models/QuotationActivity');
const DocumentDesignService = require('./documentDesignService');
const UnifiedDocumentRenderer = require('./unifiedDocumentRenderer');
const { AppError } = require('../middleware/errorHandler');

function mergeLiveBranding(savedSnap = {}, liveBranding = {}) {
  const base = { ...(savedSnap || {}) };
  const live = liveBranding || {};
  const liveFields = [
    'name',
    'registeredName',
    'tradingName',
    'logoUrl',
    'secondaryLogoUrl',
    'brandIconUrl',
    'slogan',
    'description',
    'registrationNumber',
    'taxId',
    'industry',
    'phone',
    'email',
    'website',
    'address',
    'currency',
    'brandColor',
  ];
  for (const key of liveFields) {
    if (live[key] !== undefined && live[key] !== null && String(live[key]).trim() !== '') {
      base[key] = live[key];
    }
  }
  if (live.socialHandles && typeof live.socialHandles === 'object') {
    base.socialHandles = { ...(base.socialHandles || {}), ...live.socialHandles };
  }
  return base;
}

class QuotationPdfService {
  async generatePdfBuffer({ businessId, quotationId, userId, templateOverrideId = null, designOverride = null }) {
    const q = await Quotation.findOne({ _id: quotationId, businessId }).lean();
    if (!q) throw new AppError('Quotation not found', 404);

    let designConfig = designOverride || null;
    const isCustomTemplateRef =
      !designConfig &&
      !templateOverrideId &&
      q.selectedTemplateId &&
      mongoose.Types.ObjectId.isValid(String(q.selectedTemplateId));

    if (!designConfig && (templateOverrideId || isCustomTemplateRef || !q.designSnapshot)) {
      try {
        const resolved = await DocumentDesignService.resolveTemplate({
          businessId,
          templateIdOrCode: templateOverrideId || q.selectedTemplateId || q.templateCode || 'QT_CLASSIC_PROFESSIONAL',
          documentType: 'QUOTATION',
        });
        designConfig = resolved.designConfiguration;
      } catch {
        designConfig = q.designSnapshot || null;
      }
    }
    if (!designConfig) {
      designConfig = q.designSnapshot || {};
    }

    const liveBranding = await DocumentDesignService.getBusinessBranding(businessId).catch(() => ({}));
    const savedBranding = q.brandingSnapshot || q.businessProfileSnapshot || {};
    const baseBranding = mergeLiveBranding(savedBranding, liveBranding);

    let storeSnap = q.storeSnapshot || null;
    if (!storeSnap && q.storeId) {
      const store = await Store.findOne({ _id: q.storeId, businessId }).lean().catch(() => null);
      if (store) {
        const addr = store.address;
        storeSnap = {
          name: store.name || '',
          code: store.code || '',
          address:
            typeof addr === 'string'
              ? addr
              : [addr?.street, addr?.city, addr?.state, addr?.zipCode, addr?.country].filter(Boolean).join(', '),
          phone: store.phone || '',
          email: store.email || '',
        };
      }
    }

    const brandingSnapshot = DocumentDesignService.buildBrandingSnapshot(baseBranding, {
      ...(storeSnap
        ? {
            branchName: storeSnap.name,
            branchCode: storeSnap.code,
            branchAddress: storeSnap.address,
            branchPhone: storeSnap.phone,
            branchEmail: storeSnap.email,
          }
        : {}),
    });

    const webBase =
      process.env.ENTERPRISE_WEB_URL ||
      process.env.PUBLIC_WEB_URL ||
      process.env.FRONTEND_URL ||
      '';
    const publicShareUrl =
      q.shareToken && webBase
        ? `${webBase.replace(/\/$/, '')}/q/${q.shareToken}`
        : null;

    const buffer = await UnifiedDocumentRenderer.renderQuotationPdf({
      quotation: q,
      designConfiguration: designConfig,
      brandingSnapshot,
      publicShareUrl,
    });

    await QuotationActivity.create({
      businessId,
      quotationId: q._id,
      action: 'PDF_EXPORTED',
      actorId: userId,
      message: `Exported PDF for ${q.quotationNumber}`,
    }).catch(() => {});

    return { buffer, filename: `${q.quotationNumber}.pdf` };
  }
}

module.exports = new QuotationPdfService();
