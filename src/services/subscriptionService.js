// services/subscriptionService.js
const Subscription = require('../models/Subscription');
const Plan = require('../models/Plan');
const UsageCounter = require('../models/UsageCounter');
const { AppError } = require('../middleware/errorHandler');

class SubscriptionService {
  /**
   * Get the current active subscription for a business.
   * Returns { subscription, plan } or throws 403 if none/invalid.
   */
  async getActiveSubscription(businessId) {
    const subscription = await Subscription.findOne({
      businessId,
      status: { $in: ['TRIAL', 'ACTIVE', 'PAST_DUE'] },
    })
      .sort({ currentPeriodEnd: -1 })
      .populate('planId');

    if (!subscription) {
      throw new AppError(
        'No active subscription found for this business. Please subscribe to continue.',
        403,
        'NO_SUBSCRIPTION',
      );
    }

    // Check expiration — grace period logic
    const now = new Date();
    if (subscription.currentPeriodEnd && now > subscription.currentPeriodEnd) {
      // If we're past grace period end, mark expired
      if (subscription.gracePeriodEnd && now > subscription.gracePeriodEnd) {
        subscription.status = 'EXPIRED';
        await subscription.save();
        throw new AppError(
          'Your subscription has expired. Please renew to continue.',
          403,
          'SUBSCRIPTION_EXPIRED',
        );
      }
      // Within grace period — allowed but flagged
      subscription.status = 'PAST_DUE';
      await subscription.save();
    }

    return { subscription, plan: subscription.planId };
  }

  /**
   * Does this business's plan include a feature?
   */
  async hasFeature(businessId, featureKey) {
    try {
      const { plan } = await this.getActiveSubscription(businessId);
      return plan.features?.get(featureKey) === true;
    } catch {
      // No subscription = no features
      return false;
    }
  }

  /**
   * What is the limit for a resource? -1 = unlimited.
   */
  async getLimit(businessId, limitKey) {
    try {
      const { plan } = await this.getActiveSubscription(businessId);
      const v = plan.limits?.get(limitKey);
      return typeof v === 'number' ? v : 0;
    } catch {
      return 0;
    }
  }

  /**
   * Current usage for a limit key (e.g. products).
   * Reads from UsageCounter for the current period, or counts live as a fallback.
   */
  async getUsage(businessId, limitKey) {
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

    // If the counter has the key, use it. Otherwise count live.
    if (counter.counters.get(limitKey) !== undefined) {
      return counter.counters.get(limitKey);
    }

    // Live count fallback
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
      staff: require('../models/User'),
      warehouses: require('../models/Inventory'), // placeholder until Phase 4 adds Warehouse model
      businesses: require('../models/Business'),
      categories: require('../models/Product'),
    };
    return map[limitKey];
  }

  /**
   * Check whether incrementing a limit would exceed the plan.
   * Throws AppError with a clear upgrade message if not allowed.
   */
  async checkLimit(businessId, limitKey, increment = 1) {
    const limit = await this.getLimit(businessId, limitKey);
    if (limit === -1) return; // unlimited

    const usage = await this.getUsage(businessId, limitKey);
    if (usage + increment > limit) {
      const { plan } = await this.getActiveSubscription(businessId);
      throw new AppError(
        `You have reached the maximum number of ${limitKey} on your ${plan.name} plan (${limit}). Upgrade your plan to add more.`,
        403,
        'LIMIT_EXCEEDED',
      );
    }
  }

  /**
   * Increment a usage counter (call after successful creation).
   */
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
}

module.exports = new SubscriptionService();