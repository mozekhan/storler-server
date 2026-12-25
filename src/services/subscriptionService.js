// services/subscriptionService.js
const Subscription = require('../models/Subscription');
const Plan = require('../models/Plan');
const UsageCounter = require('../models/UsageCounter');
const { AppError } = require('../middleware/errorHandler');
const { mergePlanEntitlements } = require('../config/planDefaults');

const ENTITLEMENT_CACHE_TTL_MS = 15 * 1000; // 15s micro-cache; invalidated on any mutation
const DEFAULT_GRACE_PERIOD_DAYS = Number(process.env.SUBSCRIPTION_GRACE_DAYS || 5);

const FEATURE_ALIASES = {
  enterprise_dashboard: 'enterpriseDashboard',
  enterpriseDashboard: 'enterpriseDashboard',
  advanced_reports: 'advancedReports',
  advancedReports: 'advancedReports',
  warehouse_management: 'warehouseManagement',
  warehouseManagement: 'warehouseManagement',
  multi_store: 'multiStore',
  multiStore: 'multiStore',
  custom_product_fields: 'customProductFields',
  customProductFields: 'customProductFields',
  custom_pricing: 'customPricing',
  customPricing: 'customPricing',
  api_access: 'apiAccess',
  apiAccess: 'apiAccess',
  ai_product_studio: 'aiProductStudio',
  aiProductStudio: 'aiProductStudio',
  product_catalogue: 'productCatalogue',
  productCatalogue: 'productCatalogue',
  catalogue_pdf_export: 'cataloguePdfExport',
  cataloguePdfExport: 'cataloguePdfExport',
  quotation_management: 'quotationManagement',
  quotationManagement: 'quotationManagement',
  quotation_pdf_export: 'quotationPdfExport',
  quotationPdfExport: 'quotationPdfExport',
  custom_document_templates: 'customDocumentTemplates',
  customDocumentTemplates: 'customDocumentTemplates',
};

function mapToPlainObject(mapOrObj) {
  if (!mapOrObj) return {};
  if (mapOrObj instanceof Map || typeof mapOrObj.entries === 'function') {
    return Object.fromEntries(mapOrObj.entries());
  }
  return { ...mapOrObj };
}

class SubscriptionService {
  constructor() {
    this._entitlementCache = new Map();
  }

  invalidateBusinessEntitlements(businessId) {
    if (!businessId) {
      this._entitlementCache.clear();
      return;
    }
    this._entitlementCache.delete(String(businessId));
  }

  /**
   * Single Source of Truth for active subscription + live plan resolution.
   * Handles TRIAL, ACTIVE, PAST_DUE, grace windows, manual grants, and expiry.
   */
  async getActiveSubscription(businessId) {
    if (!businessId) {
      throw new AppError('Business context required', 400, 'BUSINESS_CONTEXT_MISSING');
    }

    const subscription = await Subscription.findOne({
      businessId,
      status: { $in: ['TRIAL', 'ACTIVE', 'PAST_DUE'] },
    })
      .sort({ currentPeriodEnd: -1, createdAt: -1 })
      .populate('planId');

    if (!subscription) {
      throw new AppError(
        'No active subscription found for this business. Please subscribe to continue.',
        403,
        'NO_SUBSCRIPTION',
      );
    }

    const now = new Date();
    const isFreePlan = String(subscription.planCode || subscription.planId?.code || '').toUpperCase() === 'FREE';

    // FREE plans never expire — self-heal any legacy FREE record that drifted into PAST_DUE
    if (isFreePlan) {
      if (subscription.status !== 'ACTIVE' || subscription.currentPeriodEnd) {
        subscription.status = 'ACTIVE';
        subscription.currentPeriodEnd = null;
        subscription.gracePeriodEnd = null;
        await subscription.save().catch(() => {});
      }
    } else if (subscription.currentPeriodEnd && now > subscription.currentPeriodEnd) {
      // Automatically grant default grace period on first transition past period end
      let graceEnd = subscription.gracePeriodEnd;
      if (!graceEnd && DEFAULT_GRACE_PERIOD_DAYS > 0 && subscription.status !== 'PAST_DUE') {
        graceEnd = new Date(
          subscription.currentPeriodEnd.getTime() + DEFAULT_GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000,
        );
        subscription.gracePeriodEnd = graceEnd;
      }

      if (graceEnd && now <= graceEnd) {
        if (subscription.status !== 'PAST_DUE') {
          subscription.status = 'PAST_DUE';
          await subscription.save();
        }
      } else {
        subscription.status = 'EXPIRED';
        await subscription.save();
        this.invalidateBusinessEntitlements(businessId);
        throw new AppError(
          'Your subscription has expired. Your account is in read-only mode — please renew to continue.',
          403,
          'SUBSCRIPTION_EXPIRED',
        );
      }
    }

    let plan = subscription.planId;
    if (!plan && subscription.planCode) {
      plan = await Plan.findOne({ code: subscription.planCode });
    }

    // Build synthesized fallback plan from snapshot if plan document isn't linked
    if (!plan) {
      const snap = subscription.planSnapshot || {};
      plan = {
        code: subscription.planCode,
        name: subscription.planCode,
        priceNGN: 0,
        priceUSD: 0,
        interval: 'MONTHLY',
        features: new Map(Object.entries(mapToPlainObject(snap.features))),
        limits: new Map(Object.entries(mapToPlainObject(snap.limits))),
      };
    }

    return { subscription, plan };
  }

  /**
   * Unified business entitlement resolver used across middleware, controllers, and APIs.
   * Never throws on inactive subscription — returns structured `{ isActive, hasFeature, getLimit, ... }`.
   */
  async resolveBusinessEntitlements(businessId, { bypassCache = false } = {}) {
    if (!businessId) {
      return {
        isActive: false,
        reason: 'Business context required',
        errorCode: 'BUSINESS_CONTEXT_MISSING',
        planCode: null,
        planName: null,
        provider: null,
        isManualGrant: false,
        status: 'NONE',
        features: {},
        limits: {},
        subscription: null,
        plan: null,
        hasFeature: () => false,
        getLimit: () => 0,
      };
    }

    const cacheKey = String(businessId);
    if (!bypassCache) {
      const cached = this._entitlementCache.get(cacheKey);
      if (cached && Date.now() < cached.expiresAt) {
        return cached.value;
      }
    }

    try {
      const { subscription, plan } = await this.getActiveSubscription(businessId);
      const snap = subscription.planSnapshot || {};
      const planCode = plan?.code || subscription.planCode;
      const { features, limits, normalizedCode } = mergePlanEntitlements(
        planCode,
        mapToPlainObject(snap.features),
        mapToPlainObject(plan?.features),
        mapToPlainObject(snap.limits),
        mapToPlainObject(plan?.limits),
      );

      const isEnterpriseCode = normalizedCode === 'ENTERPRISE';

      const result = {
        isActive: true,
        reason: null,
        errorCode: null,
        planCode: plan?.code || subscription.planCode,
        planName: plan?.name || subscription.planCode,
        provider: subscription.provider,
        isManualGrant: subscription.provider === 'MANUAL',
        status: subscription.status,
        currentPeriodStart: subscription.currentPeriodStart,
        currentPeriodEnd: subscription.currentPeriodEnd,
        features,
        limits,
        subscription,
        plan,
        hasFeature(key) {
          const canonical = FEATURE_ALIASES[key] || key;
          if (features[canonical] === true || features[key] === true) return true;
          if (
            isEnterpriseCode &&
            features[canonical] !== false &&
            [
              'enterpriseDashboard',
              'productCatalogue',
              'cataloguePdfExport',
              'quotationManagement',
              'quotationPdfExport',
              'customDocumentTemplates',
              'aiProductStudio',
            ].includes(canonical)
          ) {
            return true;
          }
          return false;
        },
        getLimit(key) {
          const v = limits[key];
          return typeof v === 'number' ? v : 0;
        },
      };

      this._entitlementCache.set(cacheKey, {
        value: result,
        expiresAt: Date.now() + ENTITLEMENT_CACHE_TTL_MS,
      });
      return result;
    } catch (err) {
      return {
        isActive: false,
        reason: err.message || 'Subscription inactive',
        errorCode: err.errorCode || 'SUBSCRIPTION_INACTIVE',
        planCode: null,
        planName: null,
        provider: null,
        isManualGrant: false,
        status: err.errorCode === 'SUBSCRIPTION_EXPIRED' ? 'EXPIRED' : 'NONE',
        features: {},
        limits: {},
        subscription: null,
        plan: null,
        hasFeature: () => false,
        getLimit: () => 0,
      };
    }
  }

  /**
   * Does this business's active plan include a feature?
   */
  async hasFeature(businessId, featureKey) {
    const ent = await this.resolveBusinessEntitlements(businessId);
    return ent.isActive && ent.hasFeature(featureKey);
  }

  /**
   * What is the limit for a resource? -1 = unlimited.
   */
  async getLimit(businessId, limitKey) {
    const ent = await this.resolveBusinessEntitlements(businessId);
    return ent.isActive ? ent.getLimit(limitKey) : 0;
  }

  /**
   * Current usage for a limit key (e.g. products).
   * Reads from UsageCounter for the current period, or counts live as a fallback.
   */
  async getUsage(businessId, limitKey) {
    // Entity-count limits must always be computed live so stale monthly caches cannot bypass plan caps
    if (limitKey === 'staff') {
      const BusinessMembership = require('../models/BusinessMembership');
      // Exclude the Business OWNER from the staff quota so BASIC (limit: 3) allows 3 staff members.
      // Include ACTIVE and pending INVITED memberships so invitations cannot bypass the plan cap.
      return BusinessMembership.countDocuments({
        businessId,
        status: { $in: ['ACTIVE', 'INVITED'] },
        role: { $ne: 'OWNER' },
      });
    }
    if (limitKey === 'stores') {
      const Store = require('../models/Store');
      return Store.countDocuments({ businessId, isActive: { $ne: false } });
    }
    if (limitKey === 'products') {
      const Product = require('../models/Product');
      return Product.countDocuments({ businessId, isActive: { $ne: false } });
    }
    if (limitKey === 'customers') {
      const Customer = require('../models/Customer');
      return Customer.countDocuments({ businessId, isActive: { $ne: false } });
    }
    if (limitKey === 'categories') {
      const Product = require('../models/Product');
      const cats = await Product.distinct('category', { businessId, category: { $nin: [null, ''] } });
      return cats.length;
    }

    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const periodEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);

    let counter = await UsageCounter.findOne({ businessId, periodStart });

    if (!counter) {
      counter = await UsageCounter.create({
        businessId,
        periodStart,
        periodEnd,
        counters: {},
      });
    }

    if (counter.counters.get(limitKey) !== undefined) {
      return counter.counters.get(limitKey);
    }

    const Model = this._modelForLimit(limitKey);
    if (!Model) return 0;
    const count = await Model.countDocuments({ businessId });
    counter.counters.set(limitKey, count);
    await counter.save();
    return count;
  }

  _modelForLimit(limitKey) {
    const map = {
      products: require('../models/Product'),
      stores: require('../models/Store'),
      staff: require('../models/BusinessMembership'),
      warehouses: require('../models/Store'),
      businesses: require('../models/Business'),
      categories: require('../models/Product'),
      customers: require('../models/Customer'),
    };
    return map[limitKey];
  }

  async checkLimit(businessId, limitKey, increment = 1) {
    const ent = await this.resolveBusinessEntitlements(businessId);
    if (!ent.isActive) {
      throw new AppError(
        ent.reason || 'Your subscription is inactive. Please renew your plan to continue.',
        403,
        ent.errorCode || 'SUBSCRIPTION_INACTIVE',
        {
          limitKey,
          currentPlan: ent.planCode || 'FREE',
          subscriptionStatus: ent.status || 'EXPIRED',
          upgradeRequired: true,
        },
        'SUBSCRIPTION',
      );
    }
    const limit = ent.getLimit(limitKey);
    if (limit === -1) return; // unlimited

    const usage = await this.getUsage(businessId, limitKey);
    if (usage + increment > limit) {
      const {
        LIMIT_METADATA,
        getNormalizedPublicPlans,
        resolveUpgradePlanForLimit,
      } = require('../utils/featureCatalog');
      const plans = await getNormalizedPublicPlans();
      const requiredPlan = resolveUpgradePlanForLimit(limitKey, limit, plans);
      const meta = LIMIT_METADATA[limitKey];
      const plural = meta?.plural || limitKey;

      throw new AppError(
        `You've reached your ${ent.planName || ent.planCode} plan limit of ${limit} ${plural}. Upgrade to unlock more capacity.`,
        403,
        'LIMIT_EXCEEDED',
        {
          limitKey,
          limitLabel: meta?.label || limitKey,
          currentUsage: usage,
          limit,
          currentPlan: ent.planCode || 'FREE',
          requiredPlan,
          upgradeRequired: true,
        },
        'SUBSCRIPTION',
      );
    }
  }

  async incrementUsage(businessId, limitKey, by = 1) {
    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const periodEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);

    await UsageCounter.updateOne(
      { businessId, periodStart },
      {
        $inc: { [`counters.${limitKey}`]: by },
        $setOnInsert: { businessId, periodStart, periodEnd },
      },
      { upsert: true },
    );
  }

  async decrementUsage(businessId, limitKey, by = 1) {
    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    await UsageCounter.updateOne(
      { businessId, periodStart },
      { $inc: { [`counters.${limitKey}`]: -by } },
    );
  }

  /**
   * Explicitly switch a business to the FREE plan (never expires, preserves 100% of existing data).
   * Intended as an explicit owner action when a paid plan expires (read-only mode) or when downgrading.
   */
  async switchToFreePlan(businessId, actorUser = null) {
    if (!businessId) {
      throw new AppError('Business context required', 400, 'BUSINESS_CONTEXT_MISSING');
    }

    const freePlan = await Plan.findOne({ code: 'FREE' });
    const { getCanonicalPlanDef } = require('../config/planDefaults');
    const canonicalFree = getCanonicalPlanDef('FREE');

    const now = new Date();

    // Cancel any existing non-FREE subscriptions cleanly without touching business data
    await Subscription.updateMany(
      {
        businessId,
        status: { $in: ['TRIAL', 'ACTIVE', 'PAST_DUE', 'EXPIRED'] },
        planCode: { $ne: 'FREE' },
      },
      {
        $set: {
          status: 'CANCELLED',
          autoRenew: false,
          cancelledAt: now,
          cancelReason: 'Owner switched to Free plan',
        },
      },
    );

    // Reuse or create an active never-expiring FREE subscription
    let freeSub = await Subscription.findOne({
      businessId,
      planCode: 'FREE',
    }).sort({ createdAt: -1 });

    const snapshotFeatures = freePlan?.features || canonicalFree?.features || {};
    const snapshotLimits = freePlan?.limits || canonicalFree?.limits || {};

    if (freeSub) {
      freeSub.planId = freePlan?._id || freeSub.planId;
      freeSub.status = 'ACTIVE';
      freeSub.provider = 'MANUAL';
      freeSub.currentPeriodStart = now;
      freeSub.currentPeriodEnd = null;
      freeSub.gracePeriodEnd = null;
      freeSub.autoRenew = false;
      freeSub.cancelledAt = null;
      freeSub.cancelReason = null;
      freeSub.planSnapshot = { features: snapshotFeatures, limits: snapshotLimits };
      await freeSub.save();
    } else {
      freeSub = await Subscription.create({
        businessId,
        planId: freePlan?._id || undefined,
        planCode: 'FREE',
        status: 'ACTIVE',
        provider: 'MANUAL',
        currentPeriodStart: now,
        currentPeriodEnd: null,
        gracePeriodEnd: null,
        autoRenew: false,
        planSnapshot: { features: snapshotFeatures, limits: snapshotLimits },
      });
    }

    this.invalidateBusinessEntitlements(businessId);

    // Audit log
    try {
      const AuditLog = require('../models/AuditLog');
      await AuditLog.create({
        businessId,
        actorId: actorUser?._id || null,
        actorRole: actorUser?.role || 'BUSINESS_OWNER',
        action: 'UPDATE',
        resourceType: 'Subscription',
        resourceId: freeSub._id,
        details: {
          action: 'SWITCH_TO_FREE',
          planCode: 'FREE',
          dataPreserved: true,
        },
      });
    } catch (_) {}

    return this.resolveBusinessEntitlements(businessId, { bypassCache: true });
  }

  /**
   * Proactive expiration & renewal reminder sweep (called on server startup + every 6h).
   * - Sends renewal reminders at 7d, 3d, 1d before expiry
   * - Moves overdue ACTIVE/TRIAL subscriptions into PAST_DUE (5-day grace window)
   * - Marks PAST_DUE subscriptions past gracePeriodEnd as EXPIRED (read-only mode)
   */
  async runExpirationSweep() {
    const now = new Date();
    const Business = require('../models/Business');
    const User = require('../models/User');
    let emailService = null;
    try {
      emailService = require('./emailService');
    } catch (_) {
      emailService = null;
    }

    const resolveOwner = async (businessId) => {
      const biz = await Business.findById(businessId).select('name ownerId').lean();
      if (!biz?.ownerId) return { biz, owner: null };
      const owner = await User.findById(biz.ownerId).select('name email').lean();
      return { biz, owner };
    };

    // 1. Move ACTIVE/TRIAL past currentPeriodEnd -> PAST_DUE (with grace) or EXPIRED
    const overdue = await Subscription.find({
      status: { $in: ['TRIAL', 'ACTIVE'] },
      currentPeriodEnd: { $lt: now },
      planCode: { $ne: 'FREE' },
    });

    for (const sub of overdue) {
      const graceEnd =
        sub.gracePeriodEnd ||
        new Date(sub.currentPeriodEnd.getTime() + DEFAULT_GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000);
      sub.gracePeriodEnd = graceEnd;

      if (now <= graceEnd) {
        sub.status = 'PAST_DUE';
        await sub.save();
        this.invalidateBusinessEntitlements(sub.businessId);
        if (emailService) {
          const { biz, owner } = await resolveOwner(sub.businessId);
          if (owner?.email) {
            emailService
              .sendSubscriptionGracePeriodEmail({
                to: owner.email,
                ownerName: owner.name,
                businessName: biz?.name,
                planName: sub.planCode,
                gracePeriodEnd: graceEnd,
              })
              .catch(() => {});
          }
        }
      } else {
        sub.status = 'EXPIRED';
        await sub.save();
        this.invalidateBusinessEntitlements(sub.businessId);
        if (emailService) {
          const { biz, owner } = await resolveOwner(sub.businessId);
          if (owner?.email) {
            emailService
              .sendSubscriptionExpiredEmail({
                to: owner.email,
                ownerName: owner.name,
                businessName: biz?.name,
                planName: sub.planCode,
              })
              .catch(() => {});
          }
        }
      }
    }

    // 2. Move PAST_DUE past gracePeriodEnd -> EXPIRED
    const pastGrace = await Subscription.find({
      status: 'PAST_DUE',
      gracePeriodEnd: { $lt: now },
    });

    for (const sub of pastGrace) {
      sub.status = 'EXPIRED';
      await sub.save();
      this.invalidateBusinessEntitlements(sub.businessId);
      if (emailService) {
        const { biz, owner } = await resolveOwner(sub.businessId);
        if (owner?.email) {
          emailService
            .sendSubscriptionExpiredEmail({
              to: owner.email,
              ownerName: owner.name,
              businessName: biz?.name,
              planName: sub.planCode,
            })
            .catch(() => {});
        }
      }
    }

    // 3. Send upcoming expiry reminders (7d, 3d, 1d)
    if (emailService) {
      const sevenDaysOut = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
      const expiringSoon = await Subscription.find({
        status: { $in: ['TRIAL', 'ACTIVE'] },
        planCode: { $ne: 'FREE' },
        currentPeriodEnd: { $gt: now, $lte: sevenDaysOut },
      });

      for (const sub of expiringSoon) {
        const daysLeft = Math.ceil((sub.currentPeriodEnd.getTime() - now.getTime()) / (24 * 60 * 60 * 1000));
        if (![7, 3, 1].includes(daysLeft)) continue;
        const reminderKey = `reminder_${daysLeft}d_${sub.currentPeriodEnd.toISOString().slice(0, 10)}`;
        const sentReminders = sub.metadata?.sentReminders || [];
        if (sentReminders.includes(reminderKey)) continue;

        const { biz, owner } = await resolveOwner(sub.businessId);
        if (owner?.email) {
          await emailService
            .sendSubscriptionExpiringSoonEmail({
              to: owner.email,
              ownerName: owner.name,
              businessName: biz?.name,
              planName: sub.planCode,
              daysLeft,
              expiresAt: sub.currentPeriodEnd,
            })
            .catch(() => {});

          sub.metadata = {
            ...(sub.metadata || {}),
            sentReminders: [...sentReminders, reminderKey],
          };
          sub.markModified('metadata');
          await sub.save();
        }
      }
    }
  }
}

module.exports = new SubscriptionService();
module.exports.FEATURE_ALIASES = FEATURE_ALIASES;
