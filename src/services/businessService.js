// services/businessService.js
const mongoose = require('mongoose');
const User = require('../models/User');
const Business = require('../models/Business');
const BusinessMembership = require('../models/BusinessMembership');
const Plan = require('../models/Plan');
const Subscription = require('../models/Subscription');
const SubscriptionTransaction = require('../models/SubscriptionTransaction');
const ProductFieldConfig = require('../models/ProductFieldConfig');
const BaseService = require('./baseService');
const { AppError } = require('../middleware/errorHandler');

const DEFAULT_PRODUCT_FIELDS = [
  { key: 'sku', label: 'SKU', type: 'sku', required: true, order: 1, isSystem: true, visible: true },
  { key: 'name', label: 'Product Name', type: 'text', required: true, order: 2, isSystem: true, visible: true },
  { key: 'description', label: 'Description', type: 'longtext', required: false, order: 3, isSystem: false, visible: true },
  { key: 'category', label: 'Category', type: 'text', required: true, order: 4, isSystem: false, visible: true },
  { key: 'subCategory', label: 'Sub-Category', type: 'text', required: false, order: 5, isSystem: false, visible: true },
  { key: 'brand', label: 'Brand', type: 'text', required: false, order: 6, isSystem: false, visible: true },
  { key: 'barcode', label: 'Barcode', type: 'barcode', required: false, order: 7, isSystem: false, visible: true },
  { key: 'unitOfMeasure', label: 'Unit of Measure', type: 'text', required: false, order: 8, isSystem: false, visible: true },
];

const DEFAULT_PRICING_FIELDS = [
  { key: 'unitPrice', label: 'Retail Price', type: 'currency', required: true, order: 1, isSystem: true, visible: true },
  { key: 'costPrice', label: 'Cost Price', type: 'currency', required: false, order: 2, isSystem: false, visible: true },
  { key: 'taxRate', label: 'Tax Rate (%)', type: 'number', required: false, order: 3, isSystem: false, visible: true, validation: { min: 0, max: 100 } },
];

const slugify = (str) =>
  String(str)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

class BusinessService extends BaseService {
  /**
   * Create a new business.
   *
   * Atomic (uses a Mongo session): creates Business + OWNER membership +
   * FREE subscription + ProductFieldConfigs all-or-nothing. If any step
   * fails, nothing is persisted.
   *
   * @param {object} data — { name, category, currency, timezone }
   * @param {objectId} userId — the creating user (becomes OWNER)
   * @returns { business, membership, subscription }
   */
  async createBusiness(data, userId, ip, userAgent) {
    const { name, category = 'retail', currency = 'NGN', timezone = 'Africa/Lagos' } = data;

    if (!name || !name.trim()) {
      throw new AppError('Business name is required', 400);
    }

    // Find the FREE plan — required for the default subscription
    const freePlan = await Plan.findOne({ code: 'FREE', isActive: true });
    if (!freePlan) {
      throw new AppError(
        'Default plan not found. Please contact support.',
        500,
        'PLAN_NOT_CONFIGURED',
      );
    }

    // Generate a unique slug
    let baseSlug = slugify(name);
    if (!baseSlug) baseSlug = `business-${Date.now()}`;
    let slug = baseSlug;
    let n = 1;
    while (await Business.exists({ slug })) {
      slug = `${baseSlug}-${n}`;
      n += 1;
    }

    // Start a session for transactional creation
    const session = await mongoose.startSession();
    let result;

    try {
      await session.withTransaction(async () => {
        // 1. Create the business
        const [business] = await Business.create(
          [
            {
              name: name.trim(),
              slug,
              ownerId: userId,
              category,
              currency: currency.toUpperCase(),
              timezone,
              isActive: true,
              onboardingStep: 'created',
              metrics: { storeCount: 0, productCount: 0, staffCount: 1 },
            },
          ],
          { session },
        );

        // 2. Create the OWNER membership
        const [membership] = await BusinessMembership.create(
          [
            {
              businessId: business._id,
              userId,
              role: 'OWNER',
              legacyRole: 'BUSINESS_OWNER',
              storeAccess: [],     // Owner has access to all stores
              status: 'ACTIVE',
              joinedAt: new Date(),
            },
          ],
          { session },
        );

        // 3. Create the FREE subscription (never expires)
        const now = new Date();

        const [subscription] = await Subscription.create(
          [
            {
              businessId: business._id,
              planId: freePlan._id,
              planCode: freePlan.code,
              planSnapshot: {
                features: Object.fromEntries(freePlan.features || []),
                limits: Object.fromEntries(freePlan.limits || []),
              },
              status: 'ACTIVE',
              provider: 'MANUAL',
              currentPeriodStart: now,
              currentPeriodEnd: null,
              autoRenew: false,
            },
          ],
          { session },
        );

        // 4. Record the subscription transaction (audit trail)
        await SubscriptionTransaction.create(
          [
            {
              subscriptionId: subscription._id,
              businessId: business._id,
              provider: 'MANUAL',
              providerEventId: `onboarding_${business._id}_${Date.now()}`,
              eventType: 'MANUAL_GRANT',
              amount: 0,
              currency: 'NGN',
              rawPayload: { source: 'onboarding', note: 'Free plan on signup' },
            },
          ],
          { session },
        );

        // 5. Seed default ProductFieldConfigs
        await ProductFieldConfig.create(
          [
            {
              businessId: business._id,
              entity: 'product',
              fields: DEFAULT_PRODUCT_FIELDS,
              version: 1,
            },
            {
              businessId: business._id,
              entity: 'pricing',
              fields: DEFAULT_PRICING_FIELDS,
              version: 1,
            },
          ],
          { session, ordered: true, },
        );

        result = { business, membership, subscription };
      });
    } finally {
      await session.endSession();
    }

    // Log audit outside the session (non-critical)
    await this.auditLog(
      userId,
      null,
      'CREATE',
      'Store',  // reuse resource type
      result.business._id,
      result.business._id,
      {
        after: {
          name: result.business.name,
          slug: result.business.slug,
          category: result.business.category,
          plan: freePlan.code,
        },
        metadata: {
          ipAddress: ip,
          userAgent,
          source: 'onboarding',
        },
      },
    ).catch(() => {});

    return result;
  }

  /**
   * List businesses the user has access to.
   * Returns businesses with the user's role from their membership.
   */
  async getMyBusinesses(userId) {
    const memberships = await BusinessMembership.find({
      userId,
      status: 'ACTIVE',
    })
      .populate({
        path: 'businessId',
        match: { isActive: true },
        select: 'name slug category currency timezone isActive logoUrl metrics createdAt',
      })
      .populate('storeAccess', 'name code')
      .lean();

    return memberships
      .filter((m) => m.businessId)
      .map((m) => ({
        ...m.businessId,
        role: m.role,
        storeAccess: m.storeAccess,
        membershipId: m._id,
      }));
  }

  /**
   * Get a single business by ID — access-controlled.
   */
  async getBusinessById(businessId, userId, userRole) {
    const business = await Business.findById(businessId)
      .populate('ownerId', 'firstName lastName email phone')
      .lean();
    if (!business) {
      throw new AppError('Business not found', 404);
    }

    if (!['SUPER_ADMIN', 'BUSINESS_OWNER'].includes(userRole)) {
      const membership = await BusinessMembership.findOne({
        businessId,
        userId,
        status: 'ACTIVE',
      });
      if (!membership) {
        throw new AppError('You do not have access to this business', 403);
      }
    }

    const Store = require('../models/Store');
    const Product = require('../models/Product');
    const [stores, productCount, staffCount, subscription] = await Promise.all([
      Store.find({ businessId }).select('name code isActive phone email address').lean(),
      Product.countDocuments({ businessId, isActive: { $ne: false } }),
      BusinessMembership.countDocuments({ businessId, status: 'ACTIVE' }),
      Subscription.findOne({ businessId })
        .sort({ currentPeriodEnd: -1, createdAt: -1 })
        .select('planCode status currentPeriodStart currentPeriodEnd gracePeriodEnd')
        .lean(),
    ]);

    return {
      ...business,
      stores,
      subscription: subscription || null,
      metrics: {
        storeCount: stores.length,
        productCount,
        staffCount,
      },
    };
  }

  /**
   * Update business settings.
   * Only OWNER and ADMIN memberships can edit.
   */
  async updateBusiness(businessId, updateData, userId, ip, userAgent) {
    const business = await Business.findById(businessId);
    if (!business) {
      throw new AppError('Business not found', 404);
    }

    const membership = await BusinessMembership.findOne({
      businessId,
      userId,
      status: 'ACTIVE',
    });
    if (!membership || !['OWNER', 'ADMIN'].includes(membership.role)) {
      throw new AppError(
        'Only owners and administrators can edit business settings',
        403,
      );
    }

    const allowed = [
      'name',
      'tradingName',
      'slogan',
      'category',
      'currency',
      'country',
      'timezone',
      'logoUrl',
      'phone',
      'email',
      'website',
      'address',
      'registrationNumber',
      'taxId',
      'brandColor',
    ];
    const before = business.toObject();

    for (const field of allowed) {
      if (updateData[field] !== undefined) {
        business[field] = updateData[field];
      }
    }

    // If business contact email changed, reset its verification state
    if (
      updateData.email !== undefined &&
      String(updateData.email || '').trim().toLowerCase() !== String(before.email || '').trim().toLowerCase()
    ) {
      business.emailVerified = false;
      business.emailVerifiedAt = null;
    }

    if (updateData.settings && typeof updateData.settings === 'object') {
      business.settings = {
        ...(business.settings?.toObject ? business.settings.toObject() : business.settings || {}),
        ...updateData.settings,
      };
    }

    // Keep documentBranding synced so Catalogues, Quotations & Receipts stay consistent
    business.documentBranding = {
      ...(business.documentBranding?.toObject ? business.documentBranding.toObject() : business.documentBranding || {}),
      ...(updateData.documentBranding || {}),
      ...(updateData.tradingName !== undefined ? { tradingName: updateData.tradingName } : {}),
      ...(updateData.slogan !== undefined ? { slogan: updateData.slogan } : {}),
      ...(updateData.taxId !== undefined ? { taxId: updateData.taxId } : {}),
      ...(updateData.category !== undefined ? { industry: updateData.category } : {}),
    };

    await business.save();

    await this.auditLog(
      userId,
      membership.role,
      'UPDATE',
      'Store',
      business._id,
      business._id,
      {
        before: { name: before.name, category: before.category },
        after: { name: business.name, category: business.category },
        metadata: { ipAddress: ip, userAgent },
      },
    );

    return business;
  }

  /**
   * Mark a business's onboarding as complete.
   * Called by the last step of the mobile onboarding wizard.
   */
  async markOnboardingComplete(businessId, userId) {
    const business = await Business.findById(businessId);
    if (!business) {
      throw new AppError('Business not found', 404);
    }

    const membership = await BusinessMembership.findOne({
      businessId,
      userId,
      status: 'ACTIVE',
    });
    if (!membership) {
      throw new AppError('Access denied', 403);
    }

    if (business.onboardingStep !== 'completed') {
      business.onboardingStep = 'completed';
      await business.save();
    }

    // ✅ Round 24: also advance the user's onboarding progress
    try {
      await User.updateOne(
        { _id: userId, onboardingStep: { $ne: 'completed' } },
        { $set: { onboardingStep: 'completed' } },
      );
    } catch (err) {
      console.warn('[markOnboardingComplete] user update failed:', err.message);
    }

    return business;
  }
}

module.exports = new BusinessService();