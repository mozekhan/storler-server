const crypto = require('crypto');
const PricingSettings = require('../models/PricingSettings');
const PriceList = require('../models/PriceList');
const ProductPricing = require('../models/ProductPricing');
const ProductPrice = require('../models/ProductPrice');
const PricingRule = require('../models/PricingRule');
const CustomerGroup = require('../models/CustomerGroup');
const CustomerPriceAgreement = require('../models/CustomerPriceAgreement');
const PricingApproval = require('../models/PricingApproval');
const PricingAuditLog = require('../models/PricingAuditLog');
const Product = require('../models/Product');
const Notification = require('../models/Notification');
const User = require('../models/User');
const BusinessMembership = require('../models/BusinessMembership');
const PricingEngineService = require('./pricingEngineService');
const MoneyMath = require('../utils/moneyMath');
const { AppError } = require('../middleware/errorHandler');

class PricingManagementService {
  _broadcastPricingUpdate(businessId, storeId = null, changeType = 'SETTINGS', meta = {}) {
    try {
      const io = global.__storlerIO;
      if (!io || !businessId) return;
      const payload = {
        businessId: String(businessId),
        storeId: storeId ? String(storeId) : null,
        changeType,
        updatedAt: new Date().toISOString(),
        ...meta,
      };
      io.to(`business-${businessId}`).emit('pricing:updated', payload);
      if (storeId) {
        io.to(`store-${storeId}`).emit('pricing:updated', payload);
      }
    } catch (_) {}
  }

  async logPricingAudit({
    businessId,
    storeId = null,
    user,
    entityType,
    entityId = null,
    action,
    summary = '',
    before = null,
    after = null,
    reason = '',
    transactionId = null,
    approvalId = null,
    ipAddress = null,
  }) {
    try {
      await PricingAuditLog.create({
        businessId,
        storeId,
        actorId: user?._id || user?.id,
        actorName: user ? `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.email : 'System',
        actorRole: user?.effectiveBusinessRole || user?.role || '',
        entityType,
        entityId,
        action,
        summary,
        before,
        after,
        reason,
        transactionId,
        approvalId,
        ipAddress,
      });
      if (['CREATE', 'UPDATE', 'DELETE', 'TOGGLE'].includes(action) && entityType !== 'PricingSettings') {
        this._broadcastPricingUpdate(businessId, storeId, entityType, { action, entityId: entityId ? String(entityId) : null });
      }
    } catch (err) {
      console.error('[PricingAuditLog] failed:', err.message);
    }
  }

  // ==================== PRICING SETTINGS ====================

  async getSettings(businessId, storeId = null) {
    let doc = await PricingSettings.findOne({ businessId, storeId: storeId || null })
      .populate('defaultPriceListId', 'name code currency')
      .lean();
    if (!doc && storeId) {
      doc = await PricingSettings.findOne({ businessId, storeId: null })
        .populate('defaultPriceListId', 'name code currency')
        .lean();
    }
    if (!doc) {
      return PricingEngineService.getDefaultSettings(businessId);
    }
    return doc;
  }

  async updateSettings(businessId, storeId = null, payload, user, ip) {
    const existing = await PricingSettings.findOne({ businessId, storeId: storeId || null });
    const before = existing ? existing.toObject() : null;

    const updateDoc = {
      ...payload,
      businessId,
      storeId: storeId || null,
      updatedBy: user._id,
    };
    delete updateDoc._id;
    delete updateDoc.configVersion;

    const updated = await PricingSettings.findOneAndUpdate(
      { businessId, storeId: storeId || null },
      { $set: updateDoc, $inc: { configVersion: 1 } },
      { new: true, upsert: true, runValidators: true }
    );

    await this.logPricingAudit({
      businessId,
      storeId,
      user,
      entityType: 'PricingSettings',
      entityId: updated._id,
      action: before ? 'UPDATE' : 'CREATE',
      summary: `Updated pricing settings (default method: ${updated.defaultPricingMethod}, negotiation: ${updated.negotiation?.mode}, v${updated.configVersion})`,
      before,
      after: updated.toObject(),
      ipAddress: ip,
    });

    this._broadcastPricingUpdate(businessId, storeId, 'SETTINGS', {
      configVersion: updated.configVersion,
    });

    return updated;
  }

  // ==================== PRICE LISTS ====================

  async listPriceLists(businessId, { includeInactive = false } = {}) {
    const query = { businessId };
    if (!includeInactive) query.isActive = true;
    return PriceList.find(query).sort({ isDefault: -1, priority: 1, name: 1 }).lean();
  }

  async createPriceList(businessId, payload, user, ip) {
    const code = (payload.code || payload.name || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 50);

    if (!code) throw new AppError('Price list name or code is required', 400);

    const dup = await PriceList.findOne({ businessId, code });
    if (dup) throw new AppError(`Price list with code "${code}" already exists`, 409);

    if (payload.isDefault) {
      await PriceList.updateMany({ businessId, isDefault: true }, { $set: { isDefault: false } });
    }

    const pl = await PriceList.create({
      businessId,
      name: payload.name.trim(),
      code,
      description: payload.description || '',
      currency: (payload.currency || 'NGN').toUpperCase(),
      storeIds: Array.isArray(payload.storeIds) ? payload.storeIds : [],
      priority: Number(payload.priority ?? 100),
      isDefault: Boolean(payload.isDefault),
      isActive: payload.isActive !== false,
      taxInclusiveOverride: payload.taxInclusiveOverride ?? null,
      effectiveFrom: payload.effectiveFrom || null,
      effectiveTo: payload.effectiveTo || null,
      createdBy: user._id,
      updatedBy: user._id,
    });

    await this.logPricingAudit({
      businessId,
      user,
      entityType: 'PriceList',
      entityId: pl._id,
      action: 'CREATE',
      summary: `Created price list "${pl.name}" (${pl.code})`,
      after: pl.toObject(),
      ipAddress: ip,
    });

    this._broadcastPricingUpdate(businessId, null, 'PRICE_LIST', { priceListId: pl._id });

    return pl;
  }

  async updatePriceList(businessId, id, payload, user, ip) {
    const pl = await PriceList.findOne({ _id: id, businessId });
    if (!pl) throw new AppError('Price list not found', 404);
    const before = pl.toObject();

    if (payload.isDefault && !pl.isDefault) {
      await PriceList.updateMany({ businessId, _id: { $ne: id } }, { $set: { isDefault: false } });
    }

    const allowed = [
      'name',
      'description',
      'currency',
      'storeIds',
      'priority',
      'isDefault',
      'isActive',
      'taxInclusiveOverride',
      'effectiveFrom',
      'effectiveTo',
    ];
    for (const k of allowed) {
      if (payload[k] !== undefined) pl[k] = payload[k];
    }
    pl.updatedBy = user._id;
    await pl.save();

    await this.logPricingAudit({
      businessId,
      user,
      entityType: 'PriceList',
      entityId: pl._id,
      action: 'UPDATE',
      summary: `Updated price list "${pl.name}"`,
      before,
      after: pl.toObject(),
      ipAddress: ip,
    });

    this._broadcastPricingUpdate(businessId, null, 'PRICE_LIST', { priceListId: pl._id });

    return pl;
  }

  async togglePriceList(businessId, id, user, ip) {
    const pl = await PriceList.findOne({ _id: id, businessId });
    if (!pl) throw new AppError('Price list not found', 404);
    pl.isActive = !pl.isActive;
    pl.updatedBy = user._id;
    await pl.save();

    await this.logPricingAudit({
      businessId,
      user,
      entityType: 'PriceList',
      entityId: pl._id,
      action: pl.isActive ? 'ACTIVATE' : 'DEACTIVATE',
      summary: `${pl.isActive ? 'Activated' : 'Deactivated'} price list "${pl.name}"`,
      ipAddress: ip,
    });

    this._broadcastPricingUpdate(businessId, null, 'PRICE_LIST', { priceListId: pl._id });

    return pl;
  }

  async deletePriceList(businessId, id, user, ip) {
    const pl = await PriceList.findOne({ _id: id, businessId });
    if (!pl) throw new AppError('Price list not found', 404);
    if (pl.isDefault) {
      throw new AppError('Cannot delete the default price list. Set another list as default first.', 400);
    }

    const before = pl.toObject();
    await ProductPrice.deleteMany({ businessId, priceListId: id });
    await pl.deleteOne();

    await this.logPricingAudit({
      businessId,
      user,
      entityType: 'PriceList',
      entityId: id,
      action: 'DELETE',
      summary: `Deleted price list "${before.name}"`,
      before,
      ipAddress: ip,
    });
    return { deleted: true };
  }

  // ==================== PRODUCT PRICING & PRODUCT PRICES ====================

  async getProductPricing(businessId, productId, storeId = null) {
    const product = await Product.findOne({ _id: productId, businessId }).lean();
    if (!product) throw new AppError('Product not found', 404);

    const [profile, prices, priceLists] = await Promise.all([
      ProductPricing.findOne({ businessId, productId, storeId: storeId || null }).lean(),
      ProductPrice.find({ businessId, productId }).populate('priceListId', 'name code currency').lean(),
      PriceList.find({ businessId, isActive: true }).sort({ priority: 1 }).lean(),
    ]);

    return {
      product: {
        _id: product._id,
        name: product.name,
        sku: product.sku,
        unitPrice: product.unitPrice,
        costPrice: product.costPrice,
        taxRate: product.taxRate,
        unitOfMeasure: product.unitOfMeasure,
        variants: product.variants || [],
      },
      profile: profile || {
        businessId,
        productId,
        storeId: storeId || null,
        pricingMode: 'INHERIT_BUSINESS',
        standardPrice: product.unitPrice,
        minSellingPrice: null,
        maxDiscountPercent: null,
        negotiationModeOverride: 'INHERIT',
        allowPromotions: true,
        allowQuantityTiers: true,
        allowCustomerPricing: true,
        baseUnit: { code: 'BASE', name: product.unitOfMeasure || 'Unit' },
        sellingUnits: [],
        variantPricing: [],
        promotionalPrice: { price: null, startDate: null, endDate: null, label: '', isActive: false },
      },
      prices,
      priceLists,
    };
  }

  async saveProductPricing(businessId, productId, payload, user, ip) {
    const product = await Product.findOne({ _id: productId, businessId });
    if (!product) throw new AppError('Product not found', 404);

    const storeId = payload.storeId || null;
    const existing = await ProductPricing.findOne({ businessId, productId, storeId });
    const before = existing ? existing.toObject() : null;

    const standardPrice =
      payload.standardPrice != null ? Number(payload.standardPrice) : Number(product.unitPrice);

    // Validate quantity tiers if supplied
    const priceEntries = Array.isArray(payload.prices) ? payload.prices : null;
    if (priceEntries) {
      for (const pe of priceEntries) {
        if (Array.isArray(pe.quantityTiers)) {
          const sorted = [...pe.quantityTiers].sort((a, b) => a.minQty - b.minQty);
          for (let i = 0; i < sorted.length; i++) {
            const t = sorted[i];
            if (t.maxQty != null && t.maxQty < t.minQty) {
              throw new AppError(`Invalid quantity tier: maxQty (${t.maxQty}) < minQty (${t.minQty})`, 400);
            }
            if (i > 0 && sorted[i - 1].maxQty != null && t.minQty <= sorted[i - 1].maxQty) {
              throw new AppError('Overlapping quantity tiers are not allowed', 400);
            }
          }
        }
      }
    }

    const profileData = {
      businessId,
      productId,
      storeId,
      pricingMode: payload.pricingMode || 'INHERIT_BUSINESS',
      standardPrice,
      minSellingPrice: payload.minSellingPrice === '' ? null : payload.minSellingPrice ?? null,
      maxDiscountPercent: payload.maxDiscountPercent === '' ? null : payload.maxDiscountPercent ?? null,
      minMarginPercent: payload.minMarginPercent === '' ? null : payload.minMarginPercent ?? null,
      negotiationModeOverride: payload.negotiationModeOverride || 'INHERIT',
      taxRuleId: payload.taxRuleId || null,
      taxInclusiveOverride: payload.taxInclusiveOverride ?? null,
      allowPromotions: payload.allowPromotions !== false,
      allowQuantityTiers: payload.allowQuantityTiers !== false,
      allowCustomerPricing: payload.allowCustomerPricing !== false,
      allowDiscountStacking: payload.allowDiscountStacking ?? null,
      baseUnit: payload.baseUnit || { code: 'BASE', name: product.unitOfMeasure || 'Unit' },
      sellingUnits: Array.isArray(payload.sellingUnits) ? payload.sellingUnits : [],
      variantPricing: Array.isArray(payload.variantPricing) ? payload.variantPricing : [],
      promotionalPrice: payload.promotionalPrice || { isActive: false },
      effectiveFrom: payload.effectiveFrom || null,
      effectiveTo: payload.effectiveTo || null,
      updatedBy: user._id,
    };

    const profile = await ProductPricing.findOneAndUpdate(
      { businessId, productId, storeId },
      { $set: profileData },
      { new: true, upsert: true, runValidators: true }
    );

    // Sync Product.unitPrice when updating business-wide standardPrice
    if (!storeId && standardPrice >= 0 && product.unitPrice !== standardPrice) {
      product.unitPrice = standardPrice;
      await product.save();
    }

    // Upsert ProductPrice entries if provided
    if (priceEntries) {
      const keepIds = [];
      for (const entry of priceEntries) {
        const filter = {
          businessId,
          productId,
          priceListId: entry.priceListId || null,
          variantSku: (entry.variantSku || '').trim(),
          unitCode: (entry.unitCode || 'BASE').trim().toUpperCase(),
          storeId: entry.storeId || null,
        };
        const saved = await ProductPrice.findOneAndUpdate(
          filter,
          {
            $set: {
              ...filter,
              unitPrice: Number(entry.unitPrice),
              minPrice: entry.minPrice === '' ? null : entry.minPrice ?? null,
              currency: (entry.currency || 'NGN').toUpperCase(),
              quantityTiers: Array.isArray(entry.quantityTiers) ? entry.quantityTiers : [],
              effectiveFrom: entry.effectiveFrom || null,
              effectiveTo: entry.effectiveTo || null,
              isActive: entry.isActive !== false,
              updatedBy: user._id,
            },
          },
          { new: true, upsert: true, runValidators: true }
        );
        keepIds.push(saved._id);
      }
      if (payload.replaceAllPrices) {
        await ProductPrice.deleteMany({ businessId, productId, _id: { $nin: keepIds } });
      }
    }

    await this.logPricingAudit({
      businessId,
      storeId,
      user,
      entityType: 'ProductPricing',
      entityId: profile._id,
      action: before ? 'UPDATE' : 'CREATE',
      summary: `Updated pricing configuration for "${product.name}" (mode: ${profile.pricingMode}, price: ${standardPrice})`,
      before,
      after: profile.toObject(),
      ipAddress: ip,
    });

    return this.getProductPricing(businessId, productId, storeId);
  }

  // ==================== PRICING RULES ====================

  async listRules(businessId, { includeInactive = false } = {}) {
    const query = { businessId };
    if (!includeInactive) query.isActive = true;
    return PricingRule.find(query).sort({ priority: 1, createdAt: -1 }).lean();
  }

  async createRule(businessId, payload, user, ip) {
    const rule = await PricingRule.create({
      ...payload,
      businessId,
      createdBy: user._id,
      updatedBy: user._id,
    });

    await this.logPricingAudit({
      businessId,
      user,
      entityType: 'PricingRule',
      entityId: rule._id,
      action: 'CREATE',
      summary: `Created pricing rule "${rule.name}" (${rule.ruleType})`,
      after: rule.toObject(),
      ipAddress: ip,
    });

    return rule;
  }

  async updateRule(businessId, id, payload, user, ip) {
    const rule = await PricingRule.findOne({ _id: id, businessId });
    if (!rule) throw new AppError('Pricing rule not found', 404);
    const before = rule.toObject();

    const disallowed = ['_id', 'businessId', 'createdBy', 'createdAt'];
    for (const [k, v] of Object.entries(payload)) {
      if (!disallowed.includes(k)) rule[k] = v;
    }
    rule.updatedBy = user._id;
    await rule.save();

    await this.logPricingAudit({
      businessId,
      user,
      entityType: 'PricingRule',
      entityId: rule._id,
      action: 'UPDATE',
      summary: `Updated pricing rule "${rule.name}"`,
      before,
      after: rule.toObject(),
      ipAddress: ip,
    });

    return rule;
  }

  async deleteRule(businessId, id, user, ip) {
    const rule = await PricingRule.findOne({ _id: id, businessId });
    if (!rule) throw new AppError('Pricing rule not found', 404);
    const before = rule.toObject();
    await rule.deleteOne();

    await this.logPricingAudit({
      businessId,
      user,
      entityType: 'PricingRule',
      entityId: id,
      action: 'DELETE',
      summary: `Deleted pricing rule "${before.name}"`,
      before,
      ipAddress: ip,
    });
    return { deleted: true };
  }

  // ==================== CUSTOMER GROUPS & AGREEMENTS ====================

  async listCustomerGroups(businessId) {
    return CustomerGroup.find({ businessId })
      .populate('defaultPriceListId', 'name code')
      .sort({ name: 1 })
      .lean();
  }

  async createCustomerGroup(businessId, payload, user, ip) {
    const code = (payload.code || payload.name || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 50);
    if (!code) throw new AppError('Customer group name is required', 400);

    const dup = await CustomerGroup.findOne({ businessId, code });
    if (dup) throw new AppError(`Customer group "${code}" already exists`, 409);

    const group = await CustomerGroup.create({
      businessId,
      name: payload.name.trim(),
      code,
      description: payload.description || '',
      defaultPriceListId: payload.defaultPriceListId || null,
      defaultDiscountPercent: Number(payload.defaultDiscountPercent || 0),
      isActive: payload.isActive !== false,
      createdBy: user._id,
    });

    await this.logPricingAudit({
      businessId,
      user,
      entityType: 'CustomerGroup',
      entityId: group._id,
      action: 'CREATE',
      summary: `Created customer group "${group.name}"`,
      after: group.toObject(),
      ipAddress: ip,
    });

    return group;
  }

  async updateCustomerGroup(businessId, id, payload, user, ip) {
    const group = await CustomerGroup.findOne({ _id: id, businessId });
    if (!group) throw new AppError('Customer group not found', 404);
    const before = group.toObject();
    for (const k of ['name', 'description', 'defaultPriceListId', 'defaultDiscountPercent', 'isActive']) {
      if (payload[k] !== undefined) group[k] = payload[k];
    }
    await group.save();

    await this.logPricingAudit({
      businessId,
      user,
      entityType: 'CustomerGroup',
      entityId: group._id,
      action: 'UPDATE',
      summary: `Updated customer group "${group.name}"`,
      before,
      after: group.toObject(),
      ipAddress: ip,
    });
    return group;
  }

  async deleteCustomerGroup(businessId, id, user, ip) {
    const group = await CustomerGroup.findOne({ _id: id, businessId });
    if (!group) throw new AppError('Customer group not found', 404);
    const before = group.toObject();
    await group.deleteOne();
    await this.logPricingAudit({
      businessId,
      user,
      entityType: 'CustomerGroup',
      entityId: id,
      action: 'DELETE',
      summary: `Deleted customer group "${before.name}"`,
      before,
      ipAddress: ip,
    });
    return { deleted: true };
  }

  async listCustomerAgreements(businessId, { customerId, customerGroupId, productId } = {}) {
    const query = { businessId };
    if (customerId) query.customerId = customerId;
    if (customerGroupId) query.customerGroupId = customerGroupId;
    if (productId) query.productId = productId;
    return CustomerPriceAgreement.find(query)
      .populate('customerId', 'name phone email')
      .populate('customerGroupId', 'name code')
      .populate('productId', 'name sku unitPrice')
      .populate('priceListId', 'name code')
      .sort({ createdAt: -1 })
      .lean();
  }

  async createCustomerAgreement(businessId, payload, user, ip) {
    if (!payload.customerId && !payload.customerGroupId) {
      throw new AppError('Either customerId or customerGroupId is required', 400);
    }
    const agreement = await CustomerPriceAgreement.create({
      ...payload,
      businessId,
      createdBy: user._id,
      updatedBy: user._id,
    });

    await this.logPricingAudit({
      businessId,
      user,
      entityType: 'CustomerPriceAgreement',
      entityId: agreement._id,
      action: 'CREATE',
      summary: `Created customer pricing agreement (${agreement.agreementType})`,
      after: agreement.toObject(),
      ipAddress: ip,
    });

    return agreement;
  }

  async updateCustomerAgreement(businessId, id, payload, user, ip) {
    const agreement = await CustomerPriceAgreement.findOne({ _id: id, businessId });
    if (!agreement) throw new AppError('Pricing agreement not found', 404);
    const before = agreement.toObject();
    const disallowed = ['_id', 'businessId', 'createdBy', 'createdAt'];
    for (const [k, v] of Object.entries(payload)) {
      if (!disallowed.includes(k)) agreement[k] = v;
    }
    agreement.updatedBy = user._id;
    await agreement.save();

    await this.logPricingAudit({
      businessId,
      user,
      entityType: 'CustomerPriceAgreement',
      entityId: agreement._id,
      action: 'UPDATE',
      summary: `Updated customer pricing agreement (${agreement.agreementType})`,
      before,
      after: agreement.toObject(),
      ipAddress: ip,
    });
    return agreement;
  }

  async deleteCustomerAgreement(businessId, id, user, ip) {
    const agreement = await CustomerPriceAgreement.findOne({ _id: id, businessId });
    if (!agreement) throw new AppError('Pricing agreement not found', 404);
    const before = agreement.toObject();
    await agreement.deleteOne();
    await this.logPricingAudit({
      businessId,
      user,
      entityType: 'CustomerPriceAgreement',
      entityId: id,
      action: 'DELETE',
      summary: `Deleted customer pricing agreement`,
      before,
      ipAddress: ip,
    });
    return { deleted: true };
  }

  // ==================== PRICING APPROVAL WORKFLOW ====================

  async requestApproval({ businessId, storeId, payload, user, ip }) {
    if (!payload.reason || !payload.reason.trim()) {
      throw new AppError('A reason is required to request price override approval', 400);
    }

    const evaluation = await PricingEngineService.evaluateCart({
      businessId,
      storeId,
      customerId: payload.customerId || null,
      priceListId: payload.priceListId || null,
      items: payload.items || [],
      user,
    });

    const settings = await this.getSettings(businessId, storeId);
    const expiryMinutes = settings?.approvalConfig?.approvalExpiryMinutes || 60;
    const expiresAt = new Date(Date.now() + expiryMinutes * 60 * 1000);

    const approvalItems = evaluation.items.map((item) => ({
      productId: item.productId,
      productName: item.name,
      sku: item.sku,
      variantSku: item.variantSku || '',
      unitCode: item.unitCode || 'BASE',
      quantity: item.quantity,
      standardUnitPrice: item.standardUnitPrice,
      resolvedUnitPrice: item.resolvedUnitPrice,
      requestedUnitPrice: item.unitPrice,
      discountAmount: item.discountAmount,
      discountPercent: item.discountPercentage,
      minPermittedPrice: item.pricingSnapshot?.effectiveMinPrice ?? null,
      costPrice: item.costPrice ?? null,
      belowMinPrice: Boolean(item.pricingSnapshot?.belowMinPrice),
      belowCost: Boolean(item.pricingSnapshot?.belowCost),
      violations: item.violations || [],
    }));

    const approval = await PricingApproval.create({
      businessId,
      storeId,
      requestedBy: user._id,
      requestedByRole: user.effectiveBusinessRole || user.role,
      contextType: payload.contextType || 'POS_SALE',
      referenceId: payload.referenceId || null,
      customerId: payload.customerId || null,
      priceListId: payload.priceListId || null,
      currency: evaluation.summary.currency,
      items: approvalItems,
      totalStandardAmount: evaluation.summary.grossSubtotal,
      totalRequestedAmount: evaluation.summary.totalAmount,
      totalDiscountAmount: evaluation.summary.discountTotal,
      reason: payload.reason.trim(),
      status: 'PENDING',
      expiresAt,
    });

    await this.logPricingAudit({
      businessId,
      storeId,
      user,
      entityType: 'PricingApproval',
      entityId: approval._id,
      action: 'APPROVAL_REQUESTED',
      summary: `Requested pricing approval (${approvalItems.length} items, discount: ${approval.totalDiscountAmount})`,
      reason: approval.reason,
      approvalId: approval._id,
      ipAddress: ip,
    });

    // Notify eligible approvers in the business (non-blocking)
    this._notifyApprovers(businessId, storeId, approval, user).catch(() => {});

    return approval;
  }

  async _notifyApprovers(businessId, storeId, approval, requester) {
    const memberships = await BusinessMembership.find({
      businessId,
      status: 'ACTIVE',
      role: { $in: ['OWNER', 'ADMIN', 'MANAGER'] },
    }).lean();
    const userIds = memberships.map((m) => m.userId).filter((id) => String(id) !== String(requester._id));
    if (userIds.length === 0) return;

    const NotificationEngineService = require('./notificationEngineService');
    await NotificationEngineService.emitEvent({
      eventType: 'PRICE_OVERRIDE_REQUESTED',
      businessId,
      storeId,
      actorId: requester._id,
      recipientUserIds: userIds,
      title: 'Price Override Approval Needed',
      message: `${requester.firstName || 'Staff'} requested a price override (${approval.currency} ${approval.totalDiscountAmount} discount). Reason: ${approval.reason}`,
      entityType: 'PricingApproval',
      entityId: approval._id,
      data: { approvalId: String(approval._id), contextType: approval.contextType },
    }).catch(() => {});
  }

  async listApprovals(businessId, { storeId, status, page = 1, limit = 20 } = {}) {
    // Auto-expire overdue PENDING approvals
    await PricingApproval.updateMany(
      { businessId, status: 'PENDING', expiresAt: { $lt: new Date() } },
      { $set: { status: 'EXPIRED' } }
    );

    const query = { businessId };
    if (storeId && storeId !== 'all') query.storeId = storeId;
    if (status) query.status = status;

    const skip = (Math.max(1, Number(page)) - 1) * Number(limit);
    const [approvals, total] = await Promise.all([
      PricingApproval.find(query)
        .populate('requestedBy', 'firstName lastName email role')
        .populate('reviewedBy', 'firstName lastName email role')
        .populate('customerId', 'name phone')
        .populate('storeId', 'name code')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit))
        .lean(),
      PricingApproval.countDocuments(query),
    ]);

    return {
      approvals,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        pages: Math.max(1, Math.ceil(total / Number(limit))),
      },
    };
  }

  async approveRequest(businessId, approvalId, { reviewNotes = '' } = {}, user, ip) {
    const approval = await PricingApproval.findOne({ _id: approvalId, businessId });
    if (!approval) throw new AppError('Approval request not found', 404);
    if (String(approval.requestedBy) === String(user._id)) {
      throw new AppError('You cannot approve your own price override request', 403);
    }
    if (approval.status !== 'PENDING') {
      throw new AppError(`Cannot approve request with status "${approval.status}"`, 400);
    }
    if (new Date() > new Date(approval.expiresAt)) {
      approval.status = 'EXPIRED';
      await approval.save();
      throw new AppError('Approval request has expired', 400);
    }

    approval.status = 'APPROVED';
    approval.reviewedBy = user._id;
    approval.reviewedAt = new Date();
    approval.reviewNotes = reviewNotes;
    approval.approvalToken = `PA-${crypto.randomBytes(16).toString('hex')}`;
    await approval.save();

    await this.logPricingAudit({
      businessId,
      storeId: approval.storeId,
      user,
      entityType: 'PricingApproval',
      entityId: approval._id,
      action: 'APPROVAL_GRANTED',
      summary: `Approved price override request (${approval.currency} ${approval.totalDiscountAmount} discount)`,
      reason: reviewNotes,
      approvalId: approval._id,
      ipAddress: ip,
    });

    if (approval.requestedBy) {
      const NotificationEngineService = require('./notificationEngineService');
      NotificationEngineService.emitEvent({
        eventType: 'PRICE_OVERRIDE_DECIDED',
        businessId,
        storeId: approval.storeId,
        actorId: user._id,
        recipientUserIds: [approval.requestedBy],
        title: 'Price Override Approved',
        message: `Your price override request (${approval.currency} ${approval.totalDiscountAmount} discount) was approved.`,
        entityType: 'PricingApproval',
        entityId: approval._id,
        data: { approvalId: String(approval._id), status: 'APPROVED' },
      }).catch(() => {});
    }

    return approval;
  }

  async rejectRequest(businessId, approvalId, { rejectionReason = '' } = {}, user, ip) {
    if (!rejectionReason.trim()) {
      throw new AppError('Rejection reason is required', 400);
    }
    const approval = await PricingApproval.findOne({ _id: approvalId, businessId });
    if (!approval) throw new AppError('Approval request not found', 404);
    if (String(approval.requestedBy) === String(user._id)) {
      throw new AppError('You cannot approve your own price override request', 403);
    }
    if (approval.status !== 'PENDING') {
      throw new AppError(`Cannot reject request with status "${approval.status}"`, 400);
    }

    approval.status = 'REJECTED';
    approval.reviewedBy = user._id;
    approval.reviewedAt = new Date();
    approval.rejectionReason = rejectionReason.trim();
    await approval.save();

    await this.logPricingAudit({
      businessId,
      storeId: approval.storeId,
      user,
      entityType: 'PricingApproval',
      entityId: approval._id,
      action: 'APPROVAL_REJECTED',
      summary: `Rejected price override request: ${rejectionReason.trim()}`,
      reason: rejectionReason.trim(),
      approvalId: approval._id,
      ipAddress: ip,
    });

    return approval;
  }

  async consumeApprovalToken(businessId, approvalToken, transactionId) {
    if (!approvalToken) return null;
    return PricingApproval.findOneAndUpdate(
      { businessId, approvalToken, status: 'APPROVED' },
      { $set: { status: 'CONSUMED', consumedByTransactionId: transactionId } },
      { new: true }
    );
  }

  // ==================== AUDIT LOGS ====================

  async listAuditLogs(businessId, { entityType, action, page = 1, limit = 25 } = {}) {
    const query = { businessId };
    if (entityType) query.entityType = entityType;
    if (action) query.action = action;

    const skip = (Math.max(1, Number(page)) - 1) * Number(limit);
    const [logs, total] = await Promise.all([
      PricingAuditLog.find(query).sort({ createdAt: -1 }).skip(skip).limit(Number(limit)).lean(),
      PricingAuditLog.countDocuments(query),
    ]);

    return {
      logs,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        pages: Math.max(1, Math.ceil(total / Number(limit))),
      },
    };
  }
}

module.exports = new PricingManagementService();
