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
    const entitlement = await SubscriptionService.resolveBusinessEntitlements(
      req.businessId,
      { bypassCache: true },
    );

    if (!entitlement.isActive || !entitlement.subscription) {
      return res.status(403).json({
        success: false,
        code: entitlement.errorCode || 'NO_SUBSCRIPTION',
        error: entitlement.errorCode || 'NO_SUBSCRIPTION',
        message: entitlement.reason || 'No active subscription found for this business.',
      });
    }

    const { subscription, plan } = entitlement;
    const limitKeys = Object.keys(entitlement.limits || {});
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
          isManualGrant: entitlement.isManualGrant,
          planCode: entitlement.planCode,
          currentPeriodStart: subscription.currentPeriodStart,
          currentPeriodEnd: subscription.currentPeriodEnd,
          trialEnd: subscription.trialEnd,
          gracePeriodEnd: subscription.gracePeriodEnd,
          autoRenew: subscription.autoRenew,
          createdAt: subscription.createdAt,
        },
        plan: {
          code: entitlement.planCode,
          name: entitlement.planName,
          priceNGN: plan?.priceNGN ?? 0,
          priceUSD: plan?.priceUSD ?? 0,
          interval: plan?.interval ?? 'MONTHLY',
          features: entitlement.features,
          limits: entitlement.limits,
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
    const entitlement = await SubscriptionService.resolveBusinessEntitlements(req.businessId, {
      bypassCache: true,
    });
    if (!entitlement.isActive) {
      return res.status(403).json({
        success: false,
        code: entitlement.errorCode || 'NO_SUBSCRIPTION',
        message: entitlement.reason || 'No active subscription found for this business.',
      });
    }
    const usage = {};
    for (const [key, limit] of Object.entries(entitlement.limits || {})) {
      usage[key] = {
        current: await SubscriptionService.getUsage(req.businessId, key),
        limit,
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