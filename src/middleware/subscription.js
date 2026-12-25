// middleware/subscription.js
const SubscriptionService = require('../services/subscriptionService');
const { AUTH_DENIAL_CODES, denyWithDiagnostic } = require('../utils/authDiagnostics');
const {
  FEATURE_METADATA,
  LIMIT_METADATA,
  getNormalizedPublicPlans,
  resolveRequiredPlanForFeature,
} = require('../utils/featureCatalog');

/**
 * Require a boolean feature flag to be true on the business's active plan.
 */
const requireFeature = (featureKey) => async (req, res, next) => {
  try {
    if (!req.businessId) {
      return denyWithDiagnostic(res, {
        status: 400,
        code: AUTH_DENIAL_CODES.BUSINESS_CONTEXT_MISSING,
        message: 'Business context required',
        req,
      });
    }

    const entitlement = await SubscriptionService.resolveBusinessEntitlements(req.businessId);
    if (!entitlement.isActive) {
      const subCode = entitlement.errorCode || AUTH_DENIAL_CODES.SUBSCRIPTION_INACTIVE;
      return denyWithDiagnostic(res, {
        status: 403,
        code: subCode,
        message:
          entitlement.reason ||
          'Your subscription is inactive. Please renew or upgrade your plan to continue.',
        req,
        details: { featureKey, subErrorCode: entitlement.errorCode },
        publicDetails: {
          featureKey,
          currentPlan: entitlement.planCode || 'FREE',
          subscriptionStatus: entitlement.status || 'EXPIRED',
          upgradeRequired: true,
        },
      });
    }

    if (!entitlement.hasFeature(featureKey)) {
      const plans = await getNormalizedPublicPlans();
      const requiredPlan = resolveRequiredPlanForFeature(featureKey, plans);
      const featureMeta = FEATURE_METADATA[featureKey];
      const featureLabel = featureMeta?.label || featureKey;

      return denyWithDiagnostic(res, {
        status: 403,
        code: AUTH_DENIAL_CODES.FEATURE_NOT_INCLUDED,
        message: `${featureLabel} is available on the ${requiredPlan} plan. Upgrade to unlock it.`,
        req,
        details: { featureKey, planCode: entitlement.planCode, requiredPlan },
        publicDetails: {
          featureKey,
          featureLabel,
          currentPlan: entitlement.planCode || 'FREE',
          requiredPlan,
          upgradeRequired: true,
        },
      });
    }

    req.entitlement = entitlement;
    return next();
  } catch (error) {
    return next(error);
  }
};

/**
 * Pre-check a resource limit before allowing a create.
 */
const checkLimit = (limitKey) => async (req, res, next) => {
  try {
    if (!req.businessId) {
      return denyWithDiagnostic(res, {
        status: 400,
        code: AUTH_DENIAL_CODES.BUSINESS_CONTEXT_MISSING,
        message: 'Business context required',
        req,
      });
    }
    await SubscriptionService.checkLimit(req.businessId, limitKey);
    return next();
  } catch (error) {
    const subCodes = new Set([
      'LIMIT_EXCEEDED',
      'SUBSCRIPTION_INACTIVE',
      'SUBSCRIPTION_EXPIRED',
      'NO_SUBSCRIPTION',
    ]);
    if (subCodes.has(error.errorCode)) {
      const limitMeta = LIMIT_METADATA[limitKey];
      const publicDetails = {
        limitKey,
        limitLabel: limitMeta?.label || limitKey,
        upgradeRequired: true,
        ...(error.details || {}),
      };
      return denyWithDiagnostic(res, {
        status: 403,
        code: error.errorCode,
        message: error.message,
        req,
        details: publicDetails,
        publicDetails,
      });
    }
    return next(error);
  }
};

const requirePlan = (planCode) => async (req, res, next) => {
  try {
    if (!req.businessId) {
      return denyWithDiagnostic(res, {
        status: 400,
        code: AUTH_DENIAL_CODES.BUSINESS_CONTEXT_MISSING,
        message: 'Business context required',
        req,
      });
    }
    const entitlement = await SubscriptionService.resolveBusinessEntitlements(req.businessId);
    if (!entitlement.isActive || String(entitlement.planCode).toUpperCase() !== String(planCode).toUpperCase()) {
      return denyWithDiagnostic(res, {
        status: 403,
        code: AUTH_DENIAL_CODES.FEATURE_NOT_INCLUDED,
        message: `This feature requires the ${planCode} plan. Upgrade to unlock it.`,
        req,
        details: { requiredPlan: planCode, actualPlan: entitlement.planCode },
        publicDetails: {
          currentPlan: entitlement.planCode || 'FREE',
          requiredPlan: String(planCode).toUpperCase(),
          upgradeRequired: true,
        },
      });
    }
    req.entitlement = entitlement;
    return next();
  } catch (error) {
    return next(error);
  }
};

/**
 * Option A (Read-Only on Expired Subscription):
 * Allows read requests (GET/HEAD/OPTIONS) and billing/auth/notification routes,
 * but blocks mutating operational requests when the business subscription is expired/inactive.
 */
const READ_ONLY_EXEMPT_PREFIXES = [
  '/api/subscriptions',
  '/api/auth',
  '/api/notifications',
  '/api/support',
  '/api/users/switch-store',
  '/api/users/switch-business',
];

const enforceReadOnlyWhenExpired = async (req, res, next) => {
  try {
    if (!req.businessId) return next();
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();

    const fullPath = `${req.baseUrl || ''}${req.path || ''}` || req.originalUrl || '';
    if (READ_ONLY_EXEMPT_PREFIXES.some((prefix) => fullPath.startsWith(prefix))) {
      return next();
    }

    const entitlement = await SubscriptionService.resolveBusinessEntitlements(req.businessId);
    req.entitlement = entitlement;
    if (!entitlement.isActive) {
      const subCode = entitlement.errorCode || AUTH_DENIAL_CODES.SUBSCRIPTION_EXPIRED;
      return denyWithDiagnostic(res, {
        status: 403,
        code: subCode,
        message:
          'Your subscription has expired. Your account is in read-only mode — please renew your plan to create or modify records.',
        req,
        details: {
          readOnlyMode: true,
          subscriptionStatus: entitlement.status || 'EXPIRED',
        },
        publicDetails: {
          readOnlyMode: true,
          currentPlan: entitlement.planCode || 'FREE',
          subscriptionStatus: entitlement.status || 'EXPIRED',
          upgradeRequired: true,
        },
      });
    }

    return next();
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  requireFeature,
  checkLimit,
  requireSubscriptionLimit: checkLimit,
  requirePlan,
  enforceReadOnlyWhenExpired,
};
