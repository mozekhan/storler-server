// controllers/subscriptionController.js
const SubscriptionService = require('../services/subscriptionService');
const {
  FEATURE_METADATA,
  LIMIT_METADATA,
  getNormalizedPublicPlans,
  buildFeatureRequirementsMap,
  computeUsageStatus,
} = require('../utils/featureCatalog');

/**
 * GET /api/subscriptions/current
 * Returns the active subscription, plan details, usage counters, and dynamic upgrade metadata.
 */
exports.getCurrent = async (req, res, next) => {
  try {
    const entitlement = await SubscriptionService.resolveBusinessEntitlements(
      req.businessId,
      { bypassCache: true },
    );

    if (!entitlement.isActive || !entitlement.subscription) {
      const code = entitlement.errorCode || 'NO_SUBSCRIPTION';
      return res.status(403).json({
        success: false,
        code,
        category: 'SUBSCRIPTION',
        error: code,
        message: entitlement.reason || 'No active subscription found for this business.',
        details: {
          currentPlan: entitlement.planCode || 'FREE',
          subscriptionStatus: entitlement.status || 'EXPIRED',
          readOnlyMode: true,
          upgradeRequired: true,
        },
        requestId: req.requestId || null,
      });
    }

    const { subscription, plan } = entitlement;
    const limitKeys = Object.keys(entitlement.limits || {});
    const usage = {};
    const usageDetails = {};

    for (const key of limitKeys) {
      const current = await SubscriptionService.getUsage(req.businessId, key);
      const limit = entitlement.limits[key];
      usage[key] = current;
      usageDetails[key] = {
        ...computeUsageStatus(current, limit),
        label: LIMIT_METADATA[key]?.label || key,
        upgradeHint: LIMIT_METADATA[key]?.upgradeHint || '',
      };
    }

    const normalizedPlans = await getNormalizedPublicPlans();
    const featureRequirements = buildFeatureRequirementsMap(normalizedPlans);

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
        usageDetails,
        featureRequirements,
        catalog: {
          features: FEATURE_METADATA,
          limits: LIMIT_METADATA,
        },
      },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/subscriptions/plans
 * Public list of available plans (merged with canonical features/limits + display metadata).
 */
exports.getAvailablePlans = async (req, res, next) => {
  try {
    const plans = await getNormalizedPublicPlans();
    res.json({
      success: true,
      data: plans,
      catalog: {
        features: FEATURE_METADATA,
        limits: LIMIT_METADATA,
      },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/subscriptions/usage
 * Fast usage counters endpoint for dashboards.
 */
exports.getUsage = async (req, res, next) => {
  try {
    const entitlement = await SubscriptionService.resolveBusinessEntitlements(req.businessId, {
      bypassCache: true,
    });
    if (!entitlement.isActive) {
      const code = entitlement.errorCode || 'NO_SUBSCRIPTION';
      return res.status(403).json({
        success: false,
        code,
        category: 'SUBSCRIPTION',
        error: code,
        message: entitlement.reason || 'No active subscription found for this business.',
        details: {
          currentPlan: entitlement.planCode || 'FREE',
          subscriptionStatus: entitlement.status || 'EXPIRED',
          upgradeRequired: true,
        },
        requestId: req.requestId || null,
      });
    }
    const usage = {};
    for (const [key, limit] of Object.entries(entitlement.limits || {})) {
      const current = await SubscriptionService.getUsage(req.businessId, key);
      usage[key] = {
        ...computeUsageStatus(current, limit),
        label: LIMIT_METADATA[key]?.label || key,
      };
    }
    res.json({ success: true, data: usage });
  } catch (error) {
    return next(error);
  }
};
