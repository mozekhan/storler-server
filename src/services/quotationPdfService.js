// src/services/quotationPdfService.js
const Quotation = require('../models/Quotation');
const Store = require('../models/Store');
const QuotationActivity = require('../models/QuotationActivity');
const DocumentDesignService = require('./documentDesignService');
const UnifiedDocumentRenderer = require('./unifiedDocumentRenderer');
const { AppError } = require('../middleware/errorHandler');

class QuotationPdfService {
  async generatePdfBuffer({ businessId, quotationId, userId, templateOverrideId = null, designOverride = null }) {
    const q = await Quotation.findOne({ _id: quotationId, businessId }).lean();
    if (!q) throw new AppError('Quotation not found', 404);

    let designConfig = designOverride || q.designSnapshot || null;
    if (!designConfig || templateOverrideId) {
      const resolved = await DocumentDesignService.resolveTemplate({
        businessId,
        templateIdOrCode: templateOverrideId || q.selectedTemplateId || q.templateCode || 'QT_CLASSIC_PROFESSIONAL',
        documentType: 'QUOTATION',
      });
      designConfig = designOverride || resolved.designConfiguration;
    }

    const baseBranding =
      q.brandingSnapshot ||
      q.businessProfileSnapshot ||
      (await DocumentDesignService.getBusinessBranding(businessId).catch(() => ({})));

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

    const webBase = process.env.ENTERPRISE_WEB_URL || process.env.FRONTEND_URL || process.env.PUBLIC_API_URL || '';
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
