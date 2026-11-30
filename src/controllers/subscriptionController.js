// controllers/subscriptionController.js
const SubscriptionService = require('../services/subscriptionService');
const Subscription = require('../models/Subscription');
const UsageCounter = require('../models/UsageCounter');
const Plan = require('../models/Plan');

/**
 * GET /api/subscriptions/current
 * Returns the active subscription, plan details, and current usage.
 */
exports.getCurrent = async (req, res) => {
  try {
    const { subscription, plan } = await SubscriptionService.getActiveSubscription(
      req.businessId,
    );

    // Snapshot usage for the limit keys the plan actually has
    const limitKeys = [...(plan.limits?.keys() || [])];
    const usage = {};
    for (const key of limitKeys) {
      usage[key] = await SubscriptionService.getUsage(req.businessId, key);
    }

    res.json({
      success: true,
      data: {
        subscription: {
          _id: subscription._id,
          status: subscription.status,
          provider: subscription.provider,
          currentPeriodStart: subscription.currentPeriodStart,
          currentPeriodEnd: subscription.currentPeriodEnd,
          trialEnd: subscription.trialEnd,
          autoRenew: subscription.autoRenew,
        },
        plan: {
          code: plan.code,
          name: plan.name,
          priceNGN: plan.priceNGN,
          priceUSD: plan.priceUSD,
          interval: plan.interval,
          features: Object.fromEntries(plan.features || []),
          limits: Object.fromEntries(plan.limits || []),
        },
        usage,
      },
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
      error: error.errorCode,
    });
  }
};

/**
 * GET /api/subscriptions/plans
 * Public list of available plans (for the upgrade screen).
 */
exports.getAvailablePlans = async (req, res) => {
  try {
    const plans = await Plan.find({ isActive: true, isPublic: true })
      .sort({ sortOrder: 1 })
      .lean();
    res.json({ success: true, data: plans });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * GET /api/subscriptions/usage
 * Just the usage counters (fast endpoint for dashboards).
 */
exports.getUsage = async (req, res) => {
  try {
    const { plan } = await SubscriptionService.getActiveSubscription(req.businessId);
    const usage = {};
    for (const key of [...(plan.limits?.keys() || [])]) {
      usage[key] = {
        current: await SubscriptionService.getUsage(req.businessId, key),
        limit: plan.limits.get(key),
      };
    }
    res.json({ success: true, data: usage });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};