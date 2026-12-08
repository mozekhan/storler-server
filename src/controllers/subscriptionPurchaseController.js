// controllers/subscriptionPurchaseController.js
const RevenueCatProvider = require('../services/paymentProvider/revenueCatProvider');
const SubscriptionService = require('../services/subscriptionService');
const Subscription = require('../models/Subscription');
const SubscriptionTransaction = require('../models/SubscriptionTransaction');
const BaseService = require('../services/baseService');

/**
 * POST /api/subscriptions/verify-purchase
 * Body: { appUserId }
 * Called by the client after a native purchase completes successfully.
 * Returns the current subscription state.
 */
exports.verifyPurchase = async (req, res) => {
  try {
    const { appUserId } = req.body;
    if (!appUserId) {
      return res.status(400).json({ success: false, message: 'appUserId is required' });
    }

    // Ensure the appUserId matches the caller's business (security)
    if (String(req.businessId) !== String(appUserId)) {
      return res.status(403).json({
        success: false,
        message: 'appUserId does not match your business',
      });
    }

    const result = await RevenueCatProvider.verifyPurchase({
      businessId: req.businessId,
      userId: req.user._id,
      appUserId,
    });
    SubscriptionService.invalidateBusinessEntitlements(req.businessId);

    res.json({ success: true, data: result });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
      error: error.errorCode,
    });
  }
};

/**
 * POST /api/webhooks/revenuecat
 * RevenueCat webhook — NOT authenticated by user JWT.
 * Authenticated by Authorization header matching REVENUECAT_WEBHOOK_SECRET.
 */
exports.revenueCatWebhook = async (req, res) => {
  try {
    const result = await RevenueCatProvider.handleWebhook(req.body, req.headers);
    if (result?.businessId) {
      SubscriptionService.invalidateBusinessEntitlements(result.businessId);
    } else {
      SubscriptionService.invalidateBusinessEntitlements(null);
    }
    res.json({ received: true, ...result });
  } catch (error) {
    console.error('[RevenueCat webhook] error:', error);
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * GET /api/subscriptions/history
 * Returns the ledger of subscription transactions for this business.
 */
exports.getHistory = async (req, res) => {
  try {
    const { page = 1, limit = 20 } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [transactions, total] = await Promise.all([
      SubscriptionTransaction.find({ businessId: req.businessId })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit))
        .lean(),
      SubscriptionTransaction.countDocuments({ businessId: req.businessId }),
    ]);

    res.json({
      success: true,
      data: {
        transactions,
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total,
          pages: Math.ceil(total / parseInt(limit)),
        },
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};