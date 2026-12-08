// middleware/subscription.js
const SubscriptionService = require('../services/subscriptionService');
const { AUTH_DENIAL_CODES, denyWithDiagnostic } = require('../utils/authDiagnostics');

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
      return denyWithDiagnostic(res, {
        status: 403,
        code: AUTH_DENIAL_CODES.SUBSCRIPTION_INACTIVE,
        message: entitlement.reason || 'An active subscription is required.',
        req,
        details: { featureKey, subErrorCode: entitlement.errorCode },
      });
    }

    if (!entitlement.hasFeature(featureKey)) {
      return denyWithDiagnostic(res, {
        status: 403,
        code: AUTH_DENIAL_CODES.FEATURE_NOT_INCLUDED,
        message: `Your current plan does not include "${featureKey}". Please upgrade to continue.`,
        req,
        details: { featureKey, planCode: entitlement.planCode },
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
    if (error.errorCode === 'LIMIT_EXCEEDED' || error.errorCode === 'SUBSCRIPTION_INACTIVE') {
      return denyWithDiagnostic(res, {
        status: 403,
        code:
          error.errorCode === 'LIMIT_EXCEEDED'
            ? 'LIMIT_EXCEEDED'
            : AUTH_DENIAL_CODES.SUBSCRIPTION_INACTIVE,
        message: error.message,
        req,
        details: { limitKey },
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
        message: `This feature requires the ${planCode} plan.`,
        req,
        details: { requiredPlan: planCode, actualPlan: entitlement.planCode },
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
      return denyWithDiagnostic(res, {
        status: 403,
        code: entitlement.errorCode || AUTH_DENIAL_CODES.SUBSCRIPTION_INACTIVE,
        message:
          'Your subscription has expired. Your account is currently in read-only mode — please renew your plan to create or modify records.',
        req,
        details: {
          readOnlyMode: true,
          subscriptionStatus: entitlement.status || 'EXPIRED',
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
