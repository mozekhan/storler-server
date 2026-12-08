// src/services/cataloguePdfService.js
const Catalogue = require('../models/Catalogue');
const Store = require('../models/Store');
const CatalogueGenerationLog = require('../models/CatalogueGenerationLog');
const DocumentDesignService = require('./documentDesignService');
const UnifiedDocumentRenderer = require('./unifiedDocumentRenderer');
const { AppError } = require('../middleware/errorHandler');

class CataloguePdfService {
  async generatePdfBuffer({ businessId, catalogueId, userId, templateOverrideId = null, designOverride = null }) {
    const startMs = Date.now();
    const catalogue = await Catalogue.findOne({ _id: catalogueId, businessId });
    if (!catalogue) throw new AppError('Catalogue not found', 404);

    // Resolve design configuration: explicit override -> saved catalogue designConfiguration -> selectedTemplateId / legacy template
    let designConfig = designOverride || catalogue.designConfiguration || null;
    if (!designConfig || templateOverrideId) {
      const resolved = await DocumentDesignService.resolveTemplate({
        businessId,
        templateIdOrCode: templateOverrideId || catalogue.selectedTemplateId || catalogue.templateCode || catalogue.template,
        documentType: 'CATALOGUE',
      });
      designConfig = designOverride || resolved.designConfiguration;
    }

    const baseBranding =
      catalogue.brandingSnapshot ||
      catalogue.businessProfileSnapshot ||
      (await DocumentDesignService.getBusinessBranding(businessId).catch(() => ({})));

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

    const publicBase = process.env.PUBLIC_API_URL || process.env.API_BASE_URL || '';
    const publicShareUrl =
      catalogue.shareToken && publicBase
        ? `${publicBase.replace(/\/$/, '')}/api/public/catalogues/${catalogue.shareToken}`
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
