// middleware/enterpriseGate.js
//
// Enterprise web dashboard authorization.
//
// Requires ALL of:
//   1. Authenticated user (via protect middleware)
//   2. Active business context (via tenantScope)
//   3. Business has enterpriseDashboard feature enabled
//   4. User's membership role is OWNER or ADMIN
//
// This is stricter than requireFeature alone — the enterprise dashboard
// is an owner/admin tool, not a staff tool.

const SubscriptionService = require('../services/subscriptionService');
const { AppError } = require('./errorHandler');

module.exports = async function enterpriseGate(req, res, next) {
  try {
    if (!req.businessId) {
      return res.status(400).json({
        success: false,
        message: 'Business context required',
      });
    }

    // 1. Check entitlement
    const hasEnterprise = await SubscriptionService.hasFeature(
      req.businessId,
      'enterpriseDashboard',
    );
    if (!hasEnterprise) {
      return res.status(403).json({
        success: false,
        error: 'ENTERPRISE_REQUIRED',
        message:
          'The Enterprise Web Dashboard requires an active Enterprise subscription. ' +
          'Upgrade your plan to access this feature.',
      });
    }

    // 2. Check role — OWNER or ADMIN only
    const role = req.businessMembership?.role || null;
    if (role !== 'OWNER' && role !== 'ADMIN') {
      return res.status(403).json({
        success: false,
        error: 'INSUFFICIENT_ROLE',
        message:
          'The Enterprise Web Dashboard is available to business owners and administrators only.',
      });
    }

    // 3. Attach role to request for downstream controllers
    req.enterpriseRole = role;

    return next();
  } catch (error) {
    console.error('[enterpriseGate] error:', error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};