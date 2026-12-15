// middleware/enterpriseGate.js
const SubscriptionService = require('../services/subscriptionService');
const { isBusinessOwnerRole } = require('../config/roles');
const { AUTH_DENIAL_CODES, denyWithDiagnostic } = require('../utils/authDiagnostics');

module.exports = async function enterpriseGate(req, res, next) {
  try {
    if (!req.businessId) {
      return denyWithDiagnostic(res, {
        status: 400,
        code: AUTH_DENIAL_CODES.BUSINESS_CONTEXT_MISSING,
        message: 'Business context required',
        req,
      });
    }

    // 1. Check authoritative subscription entitlement
    const entitlement = await SubscriptionService.resolveBusinessEntitlements(req.businessId);
    if (!entitlement.isActive) {
      return denyWithDiagnostic(res, {
        status: 403,
        code: entitlement.errorCode || AUTH_DENIAL_CODES.SUBSCRIPTION_INACTIVE,
        message: entitlement.reason || 'An active subscription is required to access the Enterprise Web Dashboard.',
        req,
        publicDetails: {
          featureKey: 'enterpriseDashboard',
          currentPlan: entitlement.planCode || 'FREE',
          requiredPlan: 'ENTERPRISE',
          subscriptionStatus: entitlement.status || 'EXPIRED',
          upgradeRequired: true,
        },
      });
    }

    if (!entitlement.hasFeature('enterpriseDashboard')) {
      return denyWithDiagnostic(res, {
        status: 403,
        code: AUTH_DENIAL_CODES.FEATURE_NOT_INCLUDED,
        message:
          'The Enterprise Web Dashboard requires an active Enterprise subscription. Upgrade your plan to access this feature.',
        req,
        details: { planCode: entitlement.planCode, provider: entitlement.provider },
        publicDetails: {
          featureKey: 'enterpriseDashboard',
          featureLabel: 'Enterprise Web Portal',
          currentPlan: entitlement.planCode || 'FREE',
          requiredPlan: 'ENTERPRISE',
          upgradeRequired: true,
        },
      });
    }

    // 2. Check business role authorization — OWNER / BUSINESS_OWNER / ADMIN
    const membershipRole = req.businessMembership?.role || null;
    const isAllowedRole =
      membershipRole === 'OWNER' ||
      membershipRole === 'ADMIN' ||
      (isBusinessOwnerRole(req.user?.role) && Boolean(req.businessMembership));

    if (!isAllowedRole) {
      return denyWithDiagnostic(res, {
        status: 403,
        code: AUTH_DENIAL_CODES.MISSING_PERMISSION,
        message: 'The Enterprise Web Dashboard is available to business owners and administrators only.',
        req,
        details: { membershipRole },
      });
    }

    req.enterpriseRole = membershipRole || 'OWNER';
    req.entitlement = entitlement;
    return next();
  } catch (error) {
    return next(error);
  }
};
