// src/services/cataloguePdfService.js
const mongoose = require('mongoose');
const Catalogue = require('../models/Catalogue');
const Store = require('../models/Store');
const CatalogueGenerationLog = require('../models/CatalogueGenerationLog');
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

class CataloguePdfService {
  async generatePdfBuffer({ businessId, catalogueId, userId, templateOverrideId = null, designOverride = null }) {
    const startMs = Date.now();
    const catalogue = await Catalogue.findOne({ _id: catalogueId, businessId });
    if (!catalogue) throw new AppError('Catalogue not found', 404);

    // Resolve design configuration:
    // 1. Explicit designOverride
    // 2. Explicit templateOverrideId OR live custom template (ObjectId) so Studio edits apply
    // 3. Saved catalogue.designConfiguration
    // 4. Resolved template / business default fallback
    let designConfig = designOverride || null;
    const isCustomTemplateRef =
      !designConfig &&
      !templateOverrideId &&
      catalogue.selectedTemplateId &&
      mongoose.Types.ObjectId.isValid(String(catalogue.selectedTemplateId));

    if (!designConfig && (templateOverrideId || isCustomTemplateRef || !catalogue.designConfiguration)) {
      try {
        const resolved = await DocumentDesignService.resolveTemplate({
          businessId,
          templateIdOrCode: templateOverrideId || catalogue.selectedTemplateId || catalogue.templateCode || catalogue.template,
          documentType: 'CATALOGUE',
        });
        designConfig = resolved.designConfiguration;
      } catch {
        designConfig = catalogue.designConfiguration || null;
      }
    }
    if (!designConfig) {
      designConfig = catalogue.designConfiguration || {};
    }

    const liveBranding = await DocumentDesignService.getBusinessBranding(businessId).catch(() => ({}));
    const savedBranding = catalogue.brandingSnapshot || catalogue.businessProfileSnapshot || {};
    const baseBranding = mergeLiveBranding(savedBranding, liveBranding);

    let storeSnap = catalogue.storeSnapshot || null;
    if (!storeSnap && catalogue.storeId) {
      const store = await Store.findOne({ _id: catalogue.storeId, businessId }).lean().catch(() => null);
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
      catalogue.shareToken && webBase
        ? `${webBase.replace(/\/$/, '')}/c/${catalogue.shareToken}`
        : null;

    try {
      const buffer = await UnifiedDocumentRenderer.renderCataloguePdf({
        catalogue: catalogue.toObject(),
        designConfiguration: designConfig,
        brandingSnapshot,
        publicShareUrl,
      });

      catalogue.pdfExportCount = (catalogue.pdfExportCount || 0) + 1;
      catalogue.lastGeneratedAt = new Date();
      if (catalogue.status === 'DRAFT') catalogue.status = 'GENERATED';
      await catalogue.save();

      await CatalogueGenerationLog.create({
        businessId,
        catalogueId: catalogue._id,
        generatedBy: userId,
        template: catalogue.templateCode || catalogue.template || 'CAT_CLASSIC_BUSINESS',
        itemCount: (catalogue.itemsSnapshot || []).length,
        fileSizeBytes: buffer.length,
        durationMs: Date.now() - startMs,
        status: 'SUCCESS',
      }).catch(() => {});

      return {
        buffer,
        filename: `${catalogue.catalogueNumber || 'catalogue'}.pdf`,
        catalogue: catalogue.toObject(),
      };
    } catch (err) {
      await CatalogueGenerationLog.create({
        businessId,
        catalogueId: catalogue._id,
        generatedBy: userId,
        template: catalogue.templateCode || catalogue.template || 'CAT_CLASSIC_BUSINESS',
        itemCount: (catalogue.itemsSnapshot || []).length,
        durationMs: Date.now() - startMs,
        status: 'FAILED',
        errorMessage: err.message,
      }).catch(() => {});
      throw err;
    }
  }
}

module.exports = new CataloguePdfService();
