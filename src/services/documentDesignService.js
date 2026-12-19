// src/services/documentDesignService.js
const mongoose = require('mongoose');
const DocumentTemplate = require('../models/DocumentTemplate');
const Business = require('../models/Business');
const AuditLog = require('../models/AuditLog');
const CloudinaryService = require('./cloudinaryService');
const { AppError } = require('../middleware/errorHandler');
const {
  PAGE_SIZES,
  ORIENTATIONS,
  FONT_FAMILIES,
  LAYOUT_TYPES,
  PRODUCT_CARD_STYLES,
  HEADER_STYLES,
  FOOTER_STYLES,
  LOGO_POSITIONS,
  IMAGE_CROPS,
  BACKGROUND_PATTERNS,
  PREDEFINED_PALETTES,
  DEFAULT_DESIGN_CONFIG,
  sanitizeDesignConfig,
  validateContrast,
  sanitizeHex,
  sanitizeText,
} = require('../config/documentDesignSchema');
const {
  OFFICIAL_CATALOGUE_TEMPLATES,
  OFFICIAL_QUOTATION_TEMPLATES,
  ALL_OFFICIAL_TEMPLATES,
  OFFICIAL_TEMPLATES_BY_CODE,
  resolveOfficialTemplate,
} = require('../config/officialDocumentTemplates');

class DocumentDesignService {
  getStudioMeta() {
    return {
      pageSizes: PAGE_SIZES,
      orientations: ORIENTATIONS,
      fontFamilies: Object.values(FONT_FAMILIES),
      layoutTypes: LAYOUT_TYPES,
      productCardStyles: PRODUCT_CARD_STYLES,
      headerStyles: HEADER_STYLES,
      footerStyles: FOOTER_STYLES,
      logoPositions: LOGO_POSITIONS,
      imageCrops: IMAGE_CROPS,
      backgroundPatterns: BACKGROUND_PATTERNS,
      predefinedPalettes: PREDEFINED_PALETTES,
      defaultDesignConfiguration: DEFAULT_DESIGN_CONFIG,
      officialCounts: {
        catalogue: OFFICIAL_CATALOGUE_TEMPLATES.length,
        quotation: OFFICIAL_QUOTATION_TEMPLATES.length,
      },
    };
  }

  /**
   * Lists Official Storler templates + Business Custom & AI templates for a tenant.
   */
  async listTemplates({ businessId, documentType = null, category = null, includeArchived = false, storeId = null }) {
    const biz = await Business.findById(businessId)
      .select('documentBranding brandColor')
      .lean();

    const defaultCatId = biz?.documentBranding?.defaultCatalogueTemplateId || 'CAT_CLASSIC_BUSINESS';
    const defaultQtId = biz?.documentBranding?.defaultQuotationTemplateId || 'QT_CLASSIC_PROFESSIONAL';

    const query = { businessId };
    if (documentType) query.documentType = String(documentType).toUpperCase();
    if (!includeArchived) query.isArchived = { $ne: true };
    if (category && category !== 'ALL' && category !== 'OFFICIAL') {
      if (category === 'ARCHIVED') {
        query.isArchived = true;
      } else {
        query.templateCategory = category;
      }
    }

    const customDocs =
      category === 'OFFICIAL'
        ? []
        : await DocumentTemplate.find(query)
            .sort({ isDefault: -1, updatedAt: -1 })
            .lean();

    const officialPool =
      category && !['ALL', 'OFFICIAL'].includes(category)
        ? []
        : ALL_OFFICIAL_TEMPLATES.filter((t) =>
            documentType ? t.documentType === String(documentType).toUpperCase() : true,
          ).map((t) => ({
            ...t,
            _id: t.code,
            isDefault:
              (t.documentType === 'CATALOGUE' && defaultCatId === t.code) ||
              (t.documentType === 'QUOTATION' && defaultQtId === t.code),
            version: 1,
            contrastReport: validateContrast(t.designConfiguration?.colors),
          }));

    const formattedCustom = customDocs.map((doc) => {
      const idStr = String(doc._id);
      const isDefault =
        Boolean(doc.isDefault) ||
        (doc.documentType === 'CATALOGUE' && defaultCatId === idStr) ||
        (doc.documentType === 'QUOTATION' && defaultQtId === idStr);
      return {
        ...doc,
        isDefault,
        contrastReport: validateContrast(doc.designConfiguration?.colors),
      };
    });

    // If storeId is provided and there is a store-specific default, highlight it cleanly
    if (storeId) {
      const storeDefault = formattedCustom.find(
        (d) => d.storeId && String(d.storeId) === String(storeId) && d.isDefault,
      );
      if (storeDefault) {
        for (const t of officialPool) {
          if (t.documentType === storeDefault.documentType) t.isDefault = false;
        }
      }
    }

    return {
      official: officialPool,
      custom: formattedCustom.filter((d) => !d.isArchived && d.templateCategory !== 'AI_GENERATED'),
      aiGenerated: formattedCustom.filter((d) => !d.isArchived && d.templateCategory === 'AI_GENERATED'),
      archived: formattedCustom.filter((d) => d.isArchived),
      all: [...officialPool, ...formattedCustom],
    };
  }

  /**
   * Resolves a template by ObjectId or Official Code with strict tenant isolation.
   */
  async resolveTemplate({ businessId, templateIdOrCode, documentType = 'CATALOGUE' }) {
    const docType = String(documentType || 'CATALOGUE').toUpperCase();

    if (templateIdOrCode && OFFICIAL_TEMPLATES_BY_CODE[templateIdOrCode]) {
      const official = OFFICIAL_TEMPLATES_BY_CODE[templateIdOrCode];
      return {
        template: { ...official, _id: official.code, version: 1 },
        designConfiguration: sanitizeDesignConfig(official.designConfiguration),
        templateCode: official.code,
        templateVersion: 1,
      };
    }

    if (templateIdOrCode && mongoose.Types.ObjectId.isValid(templateIdOrCode)) {
      const doc = await DocumentTemplate.findById(templateIdOrCode).lean();
      if (!doc) throw new AppError('Document template not found', 404);
      if (!doc.isOfficial && String(doc.businessId) !== String(businessId)) {
        throw new AppError('You do not have access to this document template', 403);
      }
      return {
        template: doc,
        designConfiguration: sanitizeDesignConfig(doc.designConfiguration),
        templateCode: doc.code || String(doc._id),
        templateVersion: doc.version || 1,
      };
    }

    // Check business default template if no explicit ID provided
    if (!templateIdOrCode && businessId) {
      const biz = await Business.findById(businessId).select('documentBranding').lean();
      const defId =
        docType === 'QUOTATION'
          ? biz?.documentBranding?.defaultQuotationTemplateId
          : biz?.documentBranding?.defaultCatalogueTemplateId;
      if (defId && defId !== templateIdOrCode) {
        try {
          return await this.resolveTemplate({ businessId, templateIdOrCode: defId, documentType: docType });
        } catch {
          // Fall through to official default
        }
      }
    }

    const fallback = resolveOfficialTemplate(templateIdOrCode, docType);
    return {
      template: { ...fallback, _id: fallback.code, version: 1 },
      designConfiguration: sanitizeDesignConfig(fallback.designConfiguration),
      templateCode: fallback.code,
      templateVersion: 1,
    };
  }

  async getTemplateById({ businessId, id }) {
    if (OFFICIAL_TEMPLATES_BY_CODE[id]) {
      const official = OFFICIAL_TEMPLATES_BY_CODE[id];
      return {
        ...official,
        _id: official.code,
        version: 1,
        contrastReport: validateContrast(official.designConfiguration?.colors),
      };
    }
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new AppError('Template not found', 404);
    }
    const doc = await DocumentTemplate.findById(id).lean();
    if (!doc) throw new AppError('Template not found', 404);
    if (!doc.isOfficial && String(doc.businessId) !== String(businessId)) {
      throw new AppError('Unauthorized template access across business boundary', 403);
    }
    return {
      ...doc,
      contrastReport: validateContrast(doc.designConfiguration?.colors),
    };
  }

  async createTemplate({ businessId, storeId = null, userId, payload = {} }) {
    const docType = String(payload.documentType || 'CATALOGUE').toUpperCase();
    if (!['CATALOGUE', 'QUOTATION'].includes(docType)) {
      throw new AppError('documentType must be CATALOGUE or QUOTATION', 400);
    }
    const name = sanitizeText(payload.name, 90);
    if (!name) throw new AppError('Template name is required', 400);

    const baseTemplate = payload.baseTemplateCode
      ? resolveOfficialTemplate(payload.baseTemplateCode, docType)
      : null;

    const designConfiguration = sanitizeDesignConfig(
      payload.designConfiguration || {},
      baseTemplate?.designConfiguration || DEFAULT_DESIGN_CONFIG,
    );

    const isAi = payload.ownership === 'AI' || payload.templateCategory === 'AI_GENERATED';

    const doc = await DocumentTemplate.create({
      businessId,
      storeId: storeId && mongoose.Types.ObjectId.isValid(storeId) ? storeId : null,
      code: payload.code ? sanitizeText(payload.code, 48).toUpperCase().replace(/\s+/g, '_') : undefined,
      name,
      description: sanitizeText(payload.description || '', 300),
      documentType: docType,
      templateCategory: isAi ? 'AI_GENERATED' : 'BUSINESS',
      industry: sanitizeText(payload.industry || 'General Business', 60),
      ownership: isAi ? 'AI' : 'BUSINESS',
      featuredCharacteristics: Array.isArray(payload.featuredCharacteristics)
        ? payload.featuredCharacteristics.slice(0, 6).map((c) => sanitizeText(c, 50))
        : [],
      previewMeta: {
        accentColor: designConfiguration.colors.primary,
        secondaryColor: designConfiguration.colors.secondary,
        backgroundColor: designConfiguration.colors.background,
        layoutType: designConfiguration.layout.type,
        columns: designConfiguration.layout.columns,
        headerStyle: designConfiguration.layout.headerStyle,
        orientation: designConfiguration.page.orientation,
        fontFamily: designConfiguration.typography.fontFamily,
      },
      designConfiguration,
      brandingConfiguration: payload.brandingConfiguration || {},
      aiMetadata: payload.aiMetadata || undefined,
      isOfficial: false,
      isDefault: Boolean(payload.isDefault),
      version: 1,
      createdBy: userId,
      updatedBy: userId,
    });

    if (payload.isDefault) {
      await this.setDefaultTemplate({ businessId, templateIdOrCode: String(doc._id), documentType: docType, storeId });
    }

    await AuditLog.create({
      businessId,
      actorId: userId,
      action: 'CREATE',
      resourceType: 'DocumentTemplate',
      resourceId: doc._id,
      details: { after: { name: doc.name, documentType: doc.documentType, ownership: doc.ownership } },
    }).catch(() => {});

    return {
      ...doc.toObject(),
      contrastReport: validateContrast(designConfiguration.colors),
    };
  }

  async updateTemplate({ businessId, id, userId, payload = {} }) {
    if (OFFICIAL_TEMPLATES_BY_CODE[id]) {
      throw new AppError('Official Storler templates cannot be modified directly. Duplicate or Save as New Template instead.', 403);
    }
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new AppError('Template not found', 404);
    }
    const doc = await DocumentTemplate.findById(id);
    if (!doc) throw new AppError('Template not found', 404);
    if (doc.isOfficial || String(doc.businessId) !== String(businessId)) {
      throw new AppError('Unauthorized template modification', 403);
    }

    if (payload.name !== undefined) {
      const cleanName = sanitizeText(payload.name, 90);
      if (!cleanName) throw new AppError('Template name cannot be empty', 400);
      doc.name = cleanName;
    }
    if (payload.description !== undefined) doc.description = sanitizeText(payload.description, 300);
    if (payload.industry !== undefined) doc.industry = sanitizeText(payload.industry, 60);
    if (typeof payload.isArchived === 'boolean') {
      doc.isArchived = payload.isArchived;
      doc.templateCategory = payload.isArchived
        ? 'ARCHIVED'
        : doc.ownership === 'AI'
          ? 'AI_GENERATED'
          : 'BUSINESS';
    }
    if (payload.designConfiguration) {
      const sanitized = sanitizeDesignConfig(payload.designConfiguration, doc.designConfiguration || DEFAULT_DESIGN_CONFIG);
      doc.designConfiguration = sanitized;
      doc.previewMeta = {
        accentColor: sanitized.colors.primary,
        secondaryColor: sanitized.colors.secondary,
        backgroundColor: sanitized.colors.background,
        layoutType: sanitized.layout.type,
        columns: sanitized.layout.columns,
        headerStyle: sanitized.layout.headerStyle,
        orientation: sanitized.page.orientation,
        fontFamily: sanitized.typography.fontFamily,
      };
    }
    if (payload.brandingConfiguration) {
      doc.brandingConfiguration = payload.brandingConfiguration;
    }

    doc.version = (doc.version || 1) + 1;
    doc.updatedBy = userId;
    await doc.save();

    if (payload.isDefault === true) {
      await this.setDefaultTemplate({
        businessId,
        templateIdOrCode: String(doc._id),
        documentType: doc.documentType,
        storeId: doc.storeId,
      });
    }

    return {
      ...doc.toObject(),
      contrastReport: validateContrast(doc.designConfiguration?.colors),
    };
  }

  async duplicateTemplate({ businessId, id, userId, nameOverride = null }) {
    const source = await this.getTemplateById({ businessId, id });
    return this.createTemplate({
      businessId,
      userId,
      payload: {
        name: nameOverride || `${source.name} (Copy)`,
        description: source.description,
        documentType: source.documentType,
        industry: source.industry,
        featuredCharacteristics: source.featuredCharacteristics,
        designConfiguration: source.designConfiguration,
        brandingConfiguration: source.brandingConfiguration,
        ownership: 'BUSINESS',
      },
    });
  }

  async deleteTemplate({ businessId, id, userId }) {
    if (OFFICIAL_TEMPLATES_BY_CODE[id]) {
      throw new AppError('Official Storler templates cannot be deleted', 403);
    }
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new AppError('Template not found', 404);
    }
    const doc = await DocumentTemplate.findById(id);
    if (!doc) throw new AppError('Template not found', 404);
    if (doc.isOfficial || String(doc.businessId) !== String(businessId)) {
      throw new AppError('Unauthorized template deletion', 403);
    }
    await doc.deleteOne();
    await AuditLog.create({
      businessId,
      actorId: userId,
      action: 'DELETE',
      resourceType: 'DocumentTemplate',
      resourceId: doc._id,
      details: { before: { name: doc.name, documentType: doc.documentType } },
    }).catch(() => {});
    return { deleted: true, id: String(id) };
  }

  async setDefaultTemplate({ businessId, templateIdOrCode, documentType, storeId = null }) {
    const resolved = await this.resolveTemplate({ businessId, templateIdOrCode, documentType });
    const docType = resolved.template.documentType;
    const idValue = String(resolved.template._id || resolved.templateCode);

    // Clear previous custom default flags in DocumentTemplate
    const clearQuery = { businessId, documentType: docType };
    if (storeId && mongoose.Types.ObjectId.isValid(storeId)) {
      clearQuery.storeId = storeId;
    } else {
      clearQuery.storeId = null;
    }
    await DocumentTemplate.updateMany(clearQuery, { $set: { isDefault: false } });

    if (mongoose.Types.ObjectId.isValid(idValue)) {
      await DocumentTemplate.updateOne(
        { _id: idValue, businessId },
        { $set: { isDefault: true, storeId: storeId || null } },
      );
    }

    if (!storeId) {
      const field =
        docType === 'QUOTATION'
          ? 'documentBranding.defaultQuotationTemplateId'
          : 'documentBranding.defaultCatalogueTemplateId';
      await Business.updateOne({ _id: businessId }, { $set: { [field]: idValue } });
    }

    return {
      documentType: docType,
      defaultTemplateId: idValue,
      templateName: resolved.template.name,
    };
  }

  // ===== BUSINESS BRANDING IDENTITY =====

  async getBusinessBranding(businessId) {
    const business = await Business.findById(businessId).lean();
    if (!business) throw new AppError('Business not found', 404);

    const db = business.documentBranding || {};
    const primaryHex = sanitizeHex(db.brandPalette?.primary || business.brandColor, '#5145CD');
    const palette = sanitizeDesignConfig({
      colors: {
        ...(db.brandPalette || {}),
        primary: primaryHex,
      },
    }).colors;

    return {
      businessId: String(business._id),
      name: business.name,
      registeredName: db.registeredName || business.name,
      tradingName: db.tradingName || business.name,
      logoUrl: business.logoUrl || '',
      secondaryLogoUrl: db.secondaryLogoUrl || '',
      brandIconUrl: db.brandIconUrl || '',
      slogan: db.slogan || business.settings?.catalogueTagline || '',
      description: db.description || '',
      registrationNumber: business.registrationNumber || '',
      taxId: db.taxId || '',
      industry: db.industry || business.category || 'general',
      businessType: db.businessType || '',
      currency: business.currency || 'NGN',
      phone: business.phone || '',
      email: business.email || '',
      website: business.website || '',
      address: business.address || '',
      socialHandles: {
        instagram: db.socialHandles?.instagram || '',
        facebook: db.socialHandles?.facebook || '',
        twitter: db.socialHandles?.twitter || '',
        linkedin: db.socialHandles?.linkedin || '',
        whatsapp: db.socialHandles?.whatsapp || '',
      },
      brandColor: primaryHex,
      brandPalette: palette,
      defaultCatalogueTemplateId: db.defaultCatalogueTemplateId || 'CAT_CLASSIC_BUSINESS',
      defaultQuotationTemplateId: db.defaultQuotationTemplateId || 'QT_CLASSIC_PROFESSIONAL',
      contrastReport: validateContrast(palette),
    };
  }

  async updateBusinessBranding(businessId, payload = {}, userId) {
    const business = await Business.findById(businessId);
    if (!business) throw new AppError('Business not found', 404);

    const sanitizeAssetUrl = (val) => {
      const s = String(val || '').trim();
      if (s.startsWith('data:image/')) return s.slice(0, 3_000_000);
      return s.slice(0, 1000);
    };

    if (payload.name !== undefined) business.name = sanitizeText(payload.name, 120) || business.name;
    if (payload.logoUrl !== undefined) business.logoUrl = sanitizeAssetUrl(payload.logoUrl);
    if (payload.phone !== undefined) business.phone = sanitizeText(payload.phone, 40);
    if (payload.email !== undefined) business.email = sanitizeText(payload.email, 120);
    if (payload.website !== undefined) business.website = sanitizeText(payload.website, 200);
    if (payload.address !== undefined) business.address = sanitizeText(payload.address, 300);
    if (payload.registrationNumber !== undefined) {
      business.registrationNumber = sanitizeText(payload.registrationNumber, 80);
    }

    const db = business.documentBranding || {};
    if (payload.registeredName !== undefined) db.registeredName = sanitizeText(payload.registeredName, 140);
    if (payload.tradingName !== undefined) db.tradingName = sanitizeText(payload.tradingName, 140);
    if (payload.secondaryLogoUrl !== undefined) db.secondaryLogoUrl = sanitizeAssetUrl(payload.secondaryLogoUrl);
    if (payload.brandIconUrl !== undefined) db.brandIconUrl = sanitizeAssetUrl(payload.brandIconUrl);
    if (payload.slogan !== undefined) db.slogan = sanitizeText(payload.slogan, 180);
    if (payload.description !== undefined) db.description = sanitizeText(payload.description, 600);
    if (payload.taxId !== undefined) db.taxId = sanitizeText(payload.taxId, 80);
    if (payload.industry !== undefined) {
      db.industry = sanitizeText(payload.industry, 80);
      business.category = db.industry || business.category;
    }
    if (payload.businessType !== undefined) db.businessType = sanitizeText(payload.businessType, 80);

    if (payload.socialHandles && typeof payload.socialHandles === 'object') {
      db.socialHandles = {
        instagram: sanitizeText(payload.socialHandles.instagram, 100),
        facebook: sanitizeText(payload.socialHandles.facebook, 100),
        twitter: sanitizeText(payload.socialHandles.twitter, 100),
        linkedin: sanitizeText(payload.socialHandles.linkedin, 100),
        whatsapp: sanitizeText(payload.socialHandles.whatsapp, 60),
      };
    }

    if (payload.brandPalette && typeof payload.brandPalette === 'object') {
      const sanitizedColors = sanitizeDesignConfig({ colors: payload.brandPalette }).colors;
      db.brandPalette = sanitizedColors;
      business.brandColor = sanitizedColors.primary;
    } else if (payload.brandColor) {
      const cleanHex = sanitizeHex(payload.brandColor, business.brandColor || '#5145CD');
      business.brandColor = cleanHex;
      db.brandPalette = {
        ...(db.brandPalette || DEFAULT_DESIGN_CONFIG.colors),
        primary: cleanHex,
      };
    }

    if (payload.defaultCatalogueTemplateId) {
      db.defaultCatalogueTemplateId = String(payload.defaultCatalogueTemplateId);
    }
    if (payload.defaultQuotationTemplateId) {
      db.defaultQuotationTemplateId = String(payload.defaultQuotationTemplateId);
    }

    business.documentBranding = db;
    business.markModified('documentBranding');
    await business.save();

    await AuditLog.create({
      businessId,
      actorId: userId,
      action: 'UPDATE',
      resourceType: 'BusinessBranding',
      resourceId: business._id,
      details: { after: { brandColor: business.brandColor, industry: db.industry } },
    }).catch(() => {});

    return this.getBusinessBranding(businessId);
  }

  async uploadBrandLogo({ businessId, buffer, mimeType, assetType = 'logo' }) {
    if (!buffer || !Buffer.isBuffer(buffer)) {
      throw new AppError('Image file is required', 400);
    }
    const cfg = CloudinaryService.getConfig();
    let assetUrl = '';

    if (cfg.isConfigured) {
      try {
        const uploaded = await CloudinaryService.uploadToCloudinary(buffer, {
          businessId,
          storeId: 'branding',
          productId: assetType,
          stage: 'original',
          filename: `${assetType}.png`,
          mimeType: mimeType || 'image/png',
        });
        assetUrl = uploaded.url;
      } catch (cloudErr) {
        console.warn('[DocumentDesignService.uploadBrandLogo] Cloudinary upload failed, falling back to data URI:', cloudErr?.message);
      }
    }

    if (!assetUrl) {
      // Safe compact PNG base64 data URI fallback for environments without Cloudinary or transient cloud failures
      let outBuf = buffer;
      let safeMime = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'].includes(mimeType)
        ? (mimeType === 'image/jpg' ? 'image/jpeg' : mimeType)
        : 'image/png';
      try {
        const sharp = require('sharp');
        outBuf = await sharp(buffer, { failOnError: false })
          .rotate()
          .resize(512, 512, { fit: 'inside', withoutEnlargement: true })
          .png({ compressionLevel: 8 })
          .toBuffer();
        safeMime = 'image/png';
      } catch {
        // Keep original buffer if sharp conversion fails
      }
      assetUrl = `data:${safeMime};base64,${outBuf.toString('base64')}`;
    }

    const fieldMap = {
      logo: { logoUrl: assetUrl },
      secondaryLogo: { secondaryLogoUrl: assetUrl },
      brandIcon: { brandIconUrl: assetUrl },
    };
    const updatePayload = fieldMap[assetType] || fieldMap.logo;
    await this.updateBusinessBranding(businessId, updatePayload);

    return { assetType, url: assetUrl };
  }

  buildBrandingSnapshot(branding = {}, overrides = {}) {
    return {
      name: overrides.name || branding.name || 'Storler Enterprise',
      registeredName: overrides.registeredName || branding.registeredName || branding.name || '',
      tradingName: overrides.tradingName || branding.tradingName || branding.name || '',
      logoUrl: overrides.logoUrl !== undefined ? overrides.logoUrl : branding.logoUrl || '',
      secondaryLogoUrl: overrides.secondaryLogoUrl || branding.secondaryLogoUrl || '',
      brandIconUrl: overrides.brandIconUrl || branding.brandIconUrl || '',
      slogan: overrides.slogan !== undefined ? overrides.slogan : branding.slogan || '',
      description: overrides.description !== undefined ? overrides.description : branding.description || '',
      registrationNumber: overrides.registrationNumber || branding.registrationNumber || '',
      taxId: overrides.taxId || branding.taxId || '',
      industry: overrides.industry || branding.industry || '',
      phone: overrides.phone || branding.phone || '',
      email: overrides.email || branding.email || '',
      website: overrides.website || branding.website || '',
      address: overrides.address || branding.address || '',
      currency: overrides.currency || branding.currency || 'NGN',
      brandColor: sanitizeHex(overrides.brandColor || branding.brandColor, '#5145CD'),
      socialHandles: overrides.socialHandles || branding.socialHandles || {},
      branchName: overrides.branchName || branding.branchName || '',
      branchCode: overrides.branchCode || branding.branchCode || '',
      branchAddress: overrides.branchAddress || branding.branchAddress || '',
      branchPhone: overrides.branchPhone || branding.branchPhone || '',
      branchEmail: overrides.branchEmail || branding.branchEmail || '',
    };
  }
}

module.exports = new DocumentDesignService();
