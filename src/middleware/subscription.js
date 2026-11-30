// middleware/subscription.js
const SubscriptionService = require('../services/subscriptionService');

/**
 * Require a boolean feature flag to be true on the business's plan.
 *
 * Usage:
 *   router.post('/warehouse/release', requireFeature('warehouseManagement'), ...)
 */
const requireFeature = (featureKey) => async (req, res, next) => {
  try {
    if (!req.businessId) {
      return res.status(400).json({
        success: false,
        message: 'Business context required',
      });
    }

    const has = await SubscriptionService.hasFeature(req.businessId, featureKey);
    if (!has) {
      return res.status(403).json({
        success: false,
        error: 'FEATURE_NOT_AVAILABLE',
        message: `Your current plan does not include "${featureKey}". Please upgrade to continue.`,
      });
    }
    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Pre-check a resource limit before allowing a create.
 * The actual increment happens in the controller AFTER save succeeds.
 *
 * Usage:
 *   router.post('/products', checkLimit('products'), createProduct)
 */
const checkLimit = (limitKey) => async (req, res, next) => {
  try {
    if (!req.businessId) {
      return res.status(400).json({
        success: false,
        message: 'Business context required',
      });
    }
    await SubscriptionService.checkLimit(req.businessId, limitKey);
    next();
  } catch (error) {
    if (error.errorCode === 'LIMIT_EXCEEDED') {
      return res.status(403).json({
        success: false,
        error: 'LIMIT_EXCEEDED',
        message: error.message,
      });
    }
    next(error);
  }
};

/**
 * Require a specific plan code (rare — usually use requireFeature).
 */
const requirePlan = (planCode) => async (req, res, next) => {
  try {
    if (!req.businessId) {
      return res.status(400).json({ success: false, message: 'Business context required' });
    }
    const { plan } = await SubscriptionService.getActiveSubscription(req.businessId);
    if (plan.code !== planCode) {
      return res.status(403).json({
        success: false,
        error: 'PLAN_REQUIRED',
        message: `This feature requires the ${planCode} plan.`,
      });
    }
    next();
  } catch (error) {
    next(error);
  }
};

module.exports = { requireFeature, checkLimit, requirePlan };