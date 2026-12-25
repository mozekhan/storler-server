const crypto = require('crypto');
const mongoose = require('mongoose');
const Business = require('../models/Business');
const Store = require('../models/Store');
const Product = require('../models/Product');
const Inventory = require('../models/Inventory');
const Counter = require('../models/Counter');
const Catalogue = require('../models/Catalogue');
const CatalogueGenerationLog = require('../models/CatalogueGenerationLog');
const SubscriptionService = require('./subscriptionService');
const DocumentDesignService = require('./documentDesignService');
const { sanitizeDesignConfig } = require('../config/documentDesignSchema');
const { AppError } = require('../middleware/errorHandler');

const CATALOGUE_TEMPLATES = ['CLASSIC', 'PREMIUM', 'WHOLESALE_PRICE_LIST', 'RETAIL'];

class CatalogueService {
  getTemplates() {
    return [
      {
        code: 'CLASSIC',
        name: 'Classic Executive',
        description: 'Structured 2-column catalogue with crisp product cards, SKU, and category headers.',
      },
      {
        code: 'PREMIUM',
        name: 'Premium Brand Showcase',
        description: 'Editorial layout with brand hero banner, soft elevation cards, and rich typography.',
      },
      {
        code: 'WHOLESALE_PRICE_LIST',
        name: 'Wholesale Price List',
        description: 'Dense B2B specification table built for trade buyers, distributors, and bulk orders.',
      },
      {
        code: 'RETAIL',
        name: 'Retail Visual Lookbook',
        description: '3-column storefront grid maximizing visual product photography and bold pricing.',
      },
    ];
  }

  /**
   * Build live product list matching catalogue filters with stock aggregation & enhanced image preference.
   */
  async resolveMatchingProducts(businessId, filters = {}, options = {}) {
    const query = { businessId };
    if (filters.activeOnly !== false) query.isActive = true;
    if (filters.category) query.category = filters.category;
    if (filters.subCategory) query.subCategory = filters.subCategory;
    if (filters.brand) query.brand = new RegExp(`^${String(filters.brand).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    if (filters.storeId && mongoose.Types.ObjectId.isValid(filters.storeId)) {
      query.storeId = filters.storeId;
    }
    if (filters.priceMin !== undefined && filters.priceMin !== null && filters.priceMin !== '') {
      query.unitPrice = { ...(query.unitPrice || {}), $gte: Number(filters.priceMin) };
    }
    if (filters.priceMax !== undefined && filters.priceMax !== null && filters.priceMax !== '') {
      query.unitPrice = { ...(query.unitPrice || {}), $lte: Number(filters.priceMax) };
    }
    if (filters.skuSearch) {
      const rx = new RegExp(String(filters.skuSearch).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      query.$or = [{ sku: rx }, { name: rx }, { barcode: rx }];
    }
    if (Array.isArray(filters.selectedProductIds) && filters.selectedProductIds.length > 0) {
      query._id = { $in: filters.selectedProductIds };
    }

    const products = await Product.find(query)
      .sort({ category: 1, name: 1 })
      .limit(Number(filters.limit || 250))
      .lean();

    const productIds = products.map((p) => p._id);
    const invQuery = { businessId, productId: { $in: productIds } };
    if (filters.storeId && mongoose.Types.ObjectId.isValid(filters.storeId)) {
      invQuery.storeId = filters.storeId;
    }
    const inventories = productIds.length
      ? await Inventory.find(invQuery).select('productId quantity reservedQuantity').lean()
      : [];

    const stockByProduct = new Map();
    for (const inv of inventories) {
      const key = String(inv.productId);
      const avail = Math.max(0, Number(inv.quantity || 0) - Number(inv.reservedQuantity || 0));
      stockByProduct.set(key, (stockByProduct.get(key) || 0) + avail);
    }

    // Resolve catalogue prices through central PricingEngineService (respects product pricingMode, price lists & promos)
    const enginePriceByProduct = new Map();
    if (productIds.length > 0) {
      try {
        const PricingEngineService = require('./pricingEngineService');
        const evalRes = await PricingEngineService.evaluateCart({
          businessId,
          storeId: filters.storeId && mongoose.Types.ObjectId.isValid(filters.storeId) ? filters.storeId : null,
          customerId: filters.customerId && mongoose.Types.ObjectId.isValid(filters.customerId) ? filters.customerId : null,
          priceListId: filters.priceListId && mongoose.Types.ObjectId.isValid(filters.priceListId) ? filters.priceListId : null,
          items: products.map((p) => ({
            productId: p._id,
            unitCode: 'BASE',
            quantity: 1,
          })),
        });
        for (const item of evalRes?.items || []) {
          if (item?.productId != null && item?.unitPrice != null) {
            enginePriceByProduct.set(String(item.productId), Number(item.unitPrice));
          }
        }
      } catch (_) {}
    }

    const preferEnhanced = options.preferEnhancedImages !== false;
    const mapped = products.map((p) => {
      const stockQty = stockByProduct.get(String(p._id)) || 0;
      const resolvedUnitPrice = enginePriceByProduct.has(String(p._id))
        ? enginePriceByProduct.get(String(p._id))
        : Number(p.unitPrice || 0);
      const chosenImage =
        p.activeImageVersion === 'ORIGINAL'
          ? (p.originalImageUrl || p.imageUrl || p.enhancedImageUrl)
          : preferEnhanced
            ? (p.enhancedImageUrl || p.originalImageUrl || p.imageUrl)
            : (p.originalImageUrl || p.imageUrl || p.enhancedImageUrl);

      return {
        productId: p._id,
        sku: p.sku || '',
        name: p.name,
        description: p.description || '',
        category: p.category || 'Uncategorized',
        subCategory: p.subCategory || '',
        brand: p.brand || '',
        unitPrice: resolvedUnitPrice,
        costPrice: Number(p.costPrice || 0),
        unitOfMeasure: p.unitOfMeasure || 'each',
        barcode: p.barcode || '',
        imageUrl: chosenImage || '',
        activeImageVersion: p.activeImageVersion || (chosenImage ? 'ORIGINAL' : 'NONE'),
        stockQty,
        inStock: stockQty > 0,
      };
    });

    return filters.inStockOnly ? mapped.filter((item) => item.stockQty > 0) : mapped;
  }

  async _nextCatalogueNumber(businessId) {
    const year = new Date().getFullYear();
    const seq = await Counter.nextSequence(`catalogue:${businessId}:${year}`);
    return `CAT-${year}-${String(seq).padStart(6, '0')}`;
  }

  async _buildBusinessSnapshot(businessId) {
    const business = await Business.findById(businessId).lean();
    if (!business) throw new AppError('Business not found', 404);
    return {
      name: business.name,
      logoUrl: business.logoUrl || '',
      phone: business.phone || '',
      email: business.email || '',
      website: business.website || '',
      address: business.address || '',
      registrationNumber: business.registrationNumber || '',
      currency: business.currency || 'NGN',
      brandColor: business.brandColor || '#5145CD',
    };
  }

  async _buildStoreSnapshot(businessId, storeId) {
    if (!storeId || !mongoose.Types.ObjectId.isValid(storeId)) return null;
    const store = await Store.findOne({ _id: storeId, businessId }).lean();
    if (!store) return null;
    const addr = store.address;
    const addressStr =
      typeof addr === 'string'
        ? addr
        : [addr?.street, addr?.city, addr?.state, addr?.zipCode, addr?.country].filter(Boolean).join(', ');
    return {
      _id: store._id,
      name: store.name || '',
      code: store.code || '',
      address: addressStr,
      phone: store.phone || '',
      email: store.email || '',
    };
  }

  async createCatalogue({ businessId, storeId, userId, payload }) {
    const resolvedStoreId = payload.storeId || payload.filters?.storeId || storeId || null;
    const [bizSnap, storeSnap] = await Promise.all([
      this._buildBusinessSnapshot(businessId),
      this._buildStoreSnapshot(businessId, resolvedStoreId),
    ]);
    const fullBranding = await DocumentDesignService.getBusinessBranding(businessId).catch(() => bizSnap);
    const brandingSnapshot = DocumentDesignService.buildBrandingSnapshot(fullBranding, {
      ...(storeSnap
        ? {
            branchName: storeSnap.name,
            branchCode: storeSnap.code,
            branchAddress: storeSnap.address,
            branchPhone: storeSnap.phone,
            branchEmail: storeSnap.email,
          }
        : {}),
      ...(payload.brandingSnapshot || {}),
    });
    const resolvedTpl = await DocumentDesignService.resolveTemplate({
      businessId,
      templateIdOrCode: payload.selectedTemplateId || payload.templateCode || payload.template,
      documentType: 'CATALOGUE',
    });
    const designConfiguration = payload.designConfiguration
      ? sanitizeDesignConfig(payload.designConfiguration, resolvedTpl.designConfiguration)
      : resolvedTpl.designConfiguration;

    const filters = {
      ...(payload.filters || {}),
      ...(resolvedStoreId ? { storeId: resolvedStoreId } : {}),
    };
    const options = payload.options || {};
    const items = await this.resolveMatchingProducts(businessId, filters, options);
    const categories = new Set(items.map((i) => i.category || 'Uncategorized'));
    const catalogueNumber = await this._nextCatalogueNumber(businessId);

    const template = payload.template || resolvedTpl.templateCode || 'CAT_CLASSIC_BUSINESS';
    const doc = await Catalogue.create({
      businessId,
      storeId: resolvedStoreId,
      storeSnapshot: storeSnap,
      createdBy: userId,
      catalogueNumber,
      title: String(payload.title || `${bizSnap.name} Product Catalogue`).trim(),
      subtitle: payload.subtitle || '',
      description: payload.description || '',
      template,
      selectedTemplateId: String(resolvedTpl.template._id || resolvedTpl.templateCode),
      templateCode: resolvedTpl.templateCode,
      templateVersion: resolvedTpl.templateVersion || 1,
      documentVersion: 1,
      designConfiguration,
      brandingSnapshot,
      status: payload.generateImmediately ? 'GENERATED' : 'DRAFT',
      currency: payload.currency || bizSnap.currency || 'NGN',
      brandColor: payload.brandColor || designConfiguration.colors?.primary || bizSnap.brandColor || '#5145CD',
      filters,
      options,
      businessProfileSnapshot: bizSnap,
      itemsSnapshot: items,
      itemCount: items.length,
      categoryCount: categories.size,
      lastGeneratedAt: payload.generateImmediately ? new Date() : undefined,
    });

    await SubscriptionService.incrementUsage(businessId, 'cataloguesPerMonth', 1);
    return doc.toObject();
  }

  async previewProducts({ businessId, filters = {}, options = {} }) {
    const items = await this.resolveMatchingProducts(businessId, filters, options);
    const categories = [...new Set(items.map((i) => i.category || 'Uncategorized'))];
    return { items, itemCount: items.length, categories };
  }

  async listCatalogues({ businessId, storeId = null, status = null, page = 1, limit = 20 }) {
    const query = { businessId };
    if (status) query.status = status;
    else query.status = { $ne: 'ARCHIVED' };
    if (storeId && storeId !== 'all' && mongoose.Types.ObjectId.isValid(storeId)) {
      query.storeId = storeId;
    }
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const skip = (safePage - 1) * safeLimit;
    const [items, total] = await Promise.all([
      Catalogue.find(query)
        .select('-itemsSnapshot')
        .populate('storeId', 'name code address phone email')
        .sort({ updatedAt: -1 })
        .skip(skip)
        .limit(safeLimit)
        .lean(),
      Catalogue.countDocuments(query),
    ]);
    return {
      items,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        pages: Math.max(1, Math.ceil(total / safeLimit)),
      },
    };
  }

  async getCatalogue({ businessId, catalogueId }) {
    const doc = await Catalogue.findOne({ _id: catalogueId, businessId }).lean();
    if (!doc) throw new AppError('Catalogue not found', 404);
    return doc;
  }

  async updateCatalogue({ businessId, catalogueId, payload }) {
    const doc = await Catalogue.findOne({ _id: catalogueId, businessId });
    if (!doc) throw new AppError('Catalogue not found', 404);

    if (payload.title !== undefined) doc.title = String(payload.title).trim();
    if (payload.subtitle !== undefined) doc.subtitle = payload.subtitle;
    if (payload.description !== undefined) doc.description = payload.description;
    if (payload.template) {
      doc.template = payload.template;
    }
    if (payload.selectedTemplateId || payload.templateCode) {
      const resolvedTpl = await DocumentDesignService.resolveTemplate({
        businessId,
        templateIdOrCode: payload.selectedTemplateId || payload.templateCode,
        documentType: 'CATALOGUE',
      });
      doc.selectedTemplateId = String(resolvedTpl.template._id || resolvedTpl.templateCode);
      doc.templateCode = resolvedTpl.templateCode;
      doc.templateVersion = resolvedTpl.templateVersion || 1;
      doc.designConfiguration = payload.designConfiguration
        ? sanitizeDesignConfig(payload.designConfiguration, resolvedTpl.designConfiguration)
        : resolvedTpl.designConfiguration;
    } else if (payload.designConfiguration) {
      doc.designConfiguration = sanitizeDesignConfig(payload.designConfiguration, doc.designConfiguration || undefined);
    }
    if (payload.brandingSnapshot) {
      doc.brandingSnapshot = payload.brandingSnapshot;
    }
    doc.documentVersion = (doc.documentVersion || 1) + 1;
    if (payload.brandColor) doc.brandColor = payload.brandColor;
    if (payload.currency) doc.currency = payload.currency;
    if (payload.filters) doc.filters = { ...doc.filters?.toObject?.(), ...payload.filters };
    if (payload.options) doc.options = { ...doc.options?.toObject?.(), ...payload.options };

    if (payload.refreshSnapshot !== false) {
      const items = await this.resolveMatchingProducts(businessId, doc.filters, doc.options);
      doc.itemsSnapshot = items;
      doc.itemCount = items.length;
      doc.categoryCount = new Set(items.map((i) => i.category || 'Uncategorized')).size;
      doc.businessProfileSnapshot = await this._buildBusinessSnapshot(businessId);
      doc.status = 'GENERATED';
      doc.lastGeneratedAt = new Date();
    }

    await doc.save();
    return doc.toObject();
  }

  async duplicateCatalogue({ businessId, catalogueId, userId }) {
    const src = await Catalogue.findOne({ _id: catalogueId, businessId }).lean();
    if (!src) throw new AppError('Catalogue not found', 404);
    const catalogueNumber = await this._nextCatalogueNumber(businessId);

    const copy = await Catalogue.create({
      businessId,
      storeId: src.storeId,
      createdBy: userId,
      catalogueNumber,
      title: `${src.title} (Copy)`,
      subtitle: src.subtitle,
      description: src.description,
      template: src.template,
      status: 'DRAFT',
      currency: src.currency,
      brandColor: src.brandColor,
      filters: src.filters,
      options: src.options,
      businessProfileSnapshot: await this._buildBusinessSnapshot(businessId),
      itemsSnapshot: src.itemsSnapshot,
      itemCount: src.itemCount,
      categoryCount: src.categoryCount,
      duplicatedFromId: src._id,
    });

    await SubscriptionService.incrementUsage(businessId, 'cataloguesPerMonth', 1);
    return copy.toObject();
  }

  async archiveCatalogue({ businessId, catalogueId }) {
    const doc = await Catalogue.findOneAndUpdate(
      { _id: catalogueId, businessId },
      { $set: { status: 'ARCHIVED' } },
      { new: true },
    ).lean();
    if (!doc) throw new AppError('Catalogue not found', 404);
    return doc;
  }

  async enablePublicShare({ businessId, catalogueId }) {
    const doc = await Catalogue.findOne({ _id: catalogueId, businessId });
    if (!doc) throw new AppError('Catalogue not found', 404);
    if (!doc.shareToken) {
      doc.shareToken = crypto.randomBytes(18).toString('hex');
    }
    doc.isPublic = true;
    doc.status = 'PUBLISHED';
    await doc.save();
    return doc.toObject();
  }

  async getPublicCatalogueByToken(token) {
    const doc = await Catalogue.findOne({ shareToken: token, isPublic: true, status: { $ne: 'ARCHIVED' } })
      .select('-itemsSnapshot.costPrice -options.showCostPrices')
      .lean();
    if (!doc) throw new AppError('Catalogue link not found or expired', 404);
    return doc;
  }

  async getGenerationHistory({ businessId, catalogueId = null, limit = 30 }) {
    const query = { businessId };
    if (catalogueId) query.catalogueId = catalogueId;
    return CatalogueGenerationLog.find(query)
      .sort({ createdAt: -1 })
      .limit(Math.min(100, Number(limit) || 30))
      .lean();
  }
}

module.exports = new CatalogueService();
module.exports.CATALOGUE_TEMPLATES = CATALOGUE_TEMPLATES;
