// src/controllers/documentDesignController.js
const DocumentDesignService = require('../services/documentDesignService');
const AiDocumentDesignService = require('../services/aiDocumentDesignService');
const UnifiedDocumentRenderer = require('../services/unifiedDocumentRenderer');
const CatalogueService = require('../services/catalogueService');
const Quotation = require('../models/Quotation');
const { validateContrast, sanitizeDesignConfig } = require('../config/documentDesignSchema');

exports.getMeta = async (req, res) => {
  res.json({ success: true, data: DocumentDesignService.getStudioMeta() });
};

exports.listTemplates = async (req, res) => {
  try {
    const data = await DocumentDesignService.listTemplates({
      businessId: req.businessId,
      documentType: req.query.documentType || null,
      category: req.query.category || null,
      includeArchived: req.query.includeArchived === 'true',
      storeId: req.activeStoreId || null,
    });
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.getTemplate = async (req, res) => {
  try {
    const data = await DocumentDesignService.getTemplateById({
      businessId: req.businessId,
      id: req.params.id,
    });
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.createTemplate = async (req, res) => {
  try {
    const data = await DocumentDesignService.createTemplate({
      businessId: req.businessId,
      storeId: req.body?.storeId || null,
      userId: req.user._id,
      payload: req.body || {},
    });
    res.status(201).json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.updateTemplate = async (req, res) => {
  try {
    const data = await DocumentDesignService.updateTemplate({
      businessId: req.businessId,
      id: req.params.id,
      userId: req.user._id,
      payload: req.body || {},
    });
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.deleteTemplate = async (req, res) => {
  try {
    const data = await DocumentDesignService.deleteTemplate({
      businessId: req.businessId,
      id: req.params.id,
      userId: req.user._id,
    });
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.duplicateTemplate = async (req, res) => {
  try {
    const data = await DocumentDesignService.duplicateTemplate({
      businessId: req.businessId,
      id: req.params.id,
      userId: req.user._id,
      nameOverride: req.body?.name || null,
    });
    res.status(201).json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.setDefaultTemplate = async (req, res) => {
  try {
    const data = await DocumentDesignService.setDefaultTemplate({
      businessId: req.businessId,
      templateIdOrCode: req.params.id,
      documentType: req.body?.documentType || null,
      storeId: req.body?.storeId || null,
    });
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

/**
 * POST /api/v1/document-design/templates/:id/preview
 * Renders a live PDF preview buffer using real tenant business data + requested designConfiguration.
 */
exports.previewTemplatePdf = async (req, res) => {
  try {
    const resolved = await DocumentDesignService.resolveTemplate({
      businessId: req.businessId,
      templateIdOrCode: req.params.id,
      documentType: req.body?.documentType || 'CATALOGUE',
    });

    const docType = String(req.body?.documentType || resolved.template.documentType || 'CATALOGUE').toUpperCase();
    const designConfig = sanitizeDesignConfig(
      req.body?.designConfiguration || resolved.designConfiguration,
      resolved.designConfiguration,
    );
    const branding = await DocumentDesignService.getBusinessBranding(req.businessId);
    const brandingSnap = DocumentDesignService.buildBrandingSnapshot(branding, req.body?.brandingOverrides || {});

    let buffer;
    if (docType === 'QUOTATION') {
      let quotationDoc = null;
      if (req.body?.quotationId) {
        quotationDoc = await Quotation.findOne({ _id: req.body.quotationId, businessId: req.businessId }).lean();
      }
      if (!quotationDoc) {
        const sampleProducts = await CatalogueService.resolveMatchingProducts(req.businessId, { limit: 4 });
        const sampleItems = (sampleProducts.length > 0
          ? sampleProducts.slice(0, 3).map((p) => ({
              name: p.name,
              sku: p.sku,
              description: p.description || '',
              unitOfMeasure: p.unitOfMeasure || 'each',
              imageUrl: p.imageUrl,
              quantity: 2,
              unitPrice: p.unitPrice || 15000,
              lineTax: Math.round((p.unitPrice || 15000) * 2 * 0.075),
              lineTotal: Math.round((p.unitPrice || 15000) * 2 * 1.075),
            }))
          : [
              { name: 'Enterprise Sample Item A', sku: 'SKU-001', description: 'Live preview sample item', unitOfMeasure: 'pcs', quantity: 2, unitPrice: 25000, lineTax: 3750, lineTotal: 53750 },
              { name: 'Enterprise Sample Item B', sku: 'SKU-002', description: 'Live preview sample item', unitOfMeasure: 'box', quantity: 1, unitPrice: 40000, lineTax: 3000, lineTotal: 43000 },
            ]);
        const subtotal = sampleItems.reduce((s, i) => s + i.quantity * i.unitPrice, 0);
        const taxTotal = sampleItems.reduce((s, i) => s + i.lineTax, 0);
        quotationDoc = {
          quotationNumber: 'QT-PREVIEW-001',
          revisionNumber: 1,
          title: 'Commercial Quotation Preview',
          status: 'DRAFT',
          issueDate: new Date(),
          expiryDate: new Date(Date.now() + 14 * 86400000),
          currency: branding.currency || 'NGN',
          customerSnapshot: {
            name: 'Sample Client',
            companyName: 'Client Enterprise Ltd',
            email: 'procurement@client.example',
            phone: '+234 800 000 0000',
          },
          items: sampleItems,
          subtotal,
          discountTotal: 0,
          taxTotal,
          deliveryFee: 0,
          additionalCharges: 0,
          totalAmount: subtotal + taxTotal,
          termsAndConditions: 'Valid for 14 days from issue date. Subject to standard commercial terms.',
        };
      }
      buffer = await UnifiedDocumentRenderer.renderQuotationPdf({
        quotation: quotationDoc,
        designConfiguration: designConfig,
        brandingSnapshot: brandingSnap,
      });
    } else {
      const sampleProducts = await CatalogueService.resolveMatchingProducts(req.businessId, { limit: 12 });
      const sampleCatalogue = {
        catalogueNumber: 'CAT-PREVIEW-001',
        documentVersion: 1,
        title: req.body?.title || `${branding.name} Product Catalogue`,
        subtitle: req.body?.subtitle || branding.slogan || 'Official Product Showcase',
        currency: branding.currency || 'NGN',
        itemsSnapshot: sampleProducts,
        options: designConfig.content,
      };
      buffer = await UnifiedDocumentRenderer.renderCataloguePdf({
        catalogue: sampleCatalogue,
        designConfiguration: designConfig,
        brandingSnapshot: brandingSnap,
      });
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="preview-${docType.toLowerCase()}.pdf"`);
    res.setHeader('Content-Length', String(buffer.length));
    res.send(buffer);
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

// ===== BUSINESS BRANDING =====

exports.getBranding = async (req, res) => {
  try {
    const data = await DocumentDesignService.getBusinessBranding(req.businessId);
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.updateBranding = async (req, res) => {
  try {
    const data = await DocumentDesignService.updateBusinessBranding(
      req.businessId,
      req.body || {},
      req.user._id,
    );
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.uploadBrandAsset = async (req, res) => {
  try {
    if (!req.file?.buffer) {
      return res.status(400).json({ success: false, message: 'Logo image file is required' });
    }
    const data = await DocumentDesignService.uploadBrandLogo({
      businessId: req.businessId,
      buffer: req.file.buffer,
      mimeType: req.file.mimetype,
      assetType: req.body?.assetType || 'logo',
    });
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.validatePaletteContrast = async (req, res) => {
  const report = validateContrast(req.body?.colors || {});
  res.json({ success: true, data: report });
};

// ===== AI DESIGN STUDIO =====

exports.aiGenerateTemplate = async (req, res) => {
  try {
    const branding = await DocumentDesignService.getBusinessBranding(req.businessId).catch(() => ({}));
    const data = await AiDocumentDesignService.generateTemplateFromPrompt({
      documentType: req.body?.documentType || 'CATALOGUE',
      prompt: req.body?.prompt,
      industry: req.body?.industry || branding.industry,
      style: req.body?.style || '',
      preferredColors: req.body?.preferredColors || [],
      orientation: req.body?.orientation || '',
      businessBranding: branding,
    });
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.aiRefineTemplate = async (req, res) => {
  try {
    const branding = await DocumentDesignService.getBusinessBranding(req.businessId).catch(() => ({}));
    const data = await AiDocumentDesignService.refineTemplateWithPrompt({
      documentType: req.body?.documentType || 'CATALOGUE',
      currentDesignConfiguration: req.body?.designConfiguration || req.body?.currentDesignConfiguration,
      instruction: req.body?.instruction || req.body?.prompt,
      businessBranding: branding,
    });
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.aiAnalyseBrand = async (req, res) => {
  try {
    const branding = await DocumentDesignService.getBusinessBranding(req.businessId).catch(() => ({}));
    const data = await AiDocumentDesignService.analyseBrandLogo({
      imageBuffer: req.file?.buffer || null,
      imageUrl: req.body?.logoUrl || branding.logoUrl || null,
    });
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.aiAnalyseReference = async (req, res) => {
  try {
    if (!req.file?.buffer) {
      return res.status(400).json({ success: false, message: 'Reference design image is required' });
    }
    const data = await AiDocumentDesignService.analyseReferenceDesign({
      imageBuffer: req.file.buffer,
      documentType: req.body?.documentType || 'CATALOGUE',
      notes: req.body?.notes || '',
    });
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};
