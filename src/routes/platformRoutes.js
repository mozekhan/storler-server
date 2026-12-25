// routes/platformRoutes.js
const express = require('express');
const router = express.Router();
const { protectPlatform, requirePlatformPermission } = require('../middleware/platformAuth');
const platformController = require('../controllers/platformController');
const platformAdminController = require('../controllers/platformAdminController');
const platformEmailController = require('../controllers/platformEmailController');
const platformAnalyticsService = require('../reporting/services/platformAnalyticsService');
const rateLimiters = require('../middleware/rateLimit');
const responseCache = require('../middleware/responseCache');

// ---- AUTH (mounted at /api/platform/admin) ----
const authRouter = express.Router();
authRouter.post('/login', rateLimiters.auth, platformAdminController.login);
authRouter.post('/refresh', platformAdminController.refresh);
authRouter.post('/logout', protectPlatform, platformAdminController.logout);
authRouter.get('/me', protectPlatform, platformAdminController.me);
authRouter.post('/2fa/setup', protectPlatform, platformAdminController.setup2FA);
authRouter.post('/2fa/verify', protectPlatform, platformAdminController.verify2FA);
authRouter.post('/2fa/disable', protectPlatform, platformAdminController.disable2FA);

router.use('/admin', authRouter);

// ---- Everything below requires platform auth ----
router.use(protectPlatform);

// Stats / analytics / health
router.get('/audit-logs', requirePlatformPermission('audit:view'), require('../controllers/platformAuditController').list);
router.get('/stats', requirePlatformPermission('platform:stats'), responseCache(60), platformController.getStats);
router.get('/analytics', requirePlatformPermission('platform:stats'), responseCache(120), platformController.getAnalytics);
router.get('/health', requirePlatformPermission('platform:stats'), platformController.getHealth);

// Phase 6: Granular SaaS Platform BI Analytics (SUPER_ADMIN / platform:stats only)
const wrapPlatform = (fn) => async (req, res) => {
  try {
    const data = await fn();
    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};
router.get('/analytics/overview', requirePlatformPermission('platform:stats'), responseCache(60), wrapPlatform(platformAnalyticsService.getPlatformOverview));
router.get('/analytics/businesses', requirePlatformPermission('platform:stats'), responseCache(60), wrapPlatform(platformAnalyticsService.getPlatformOverview));
router.get('/analytics/subscriptions', requirePlatformPermission('platform:stats'), responseCache(60), wrapPlatform(platformAnalyticsService.getSubscriptionAnalytics));
router.get('/analytics/revenue', requirePlatformPermission('platform:stats'), responseCache(60), wrapPlatform(platformAnalyticsService.getPlatformRevenueAnalytics));
router.get('/analytics/usage', requirePlatformPermission('platform:stats'), responseCache(60), wrapPlatform(platformAnalyticsService.getPlatformUsageAnalytics));
router.get('/analytics/system', requirePlatformPermission('platform:stats'), wrapPlatform(platformAnalyticsService.getPlatformSystemOperations));
router.get('/analytics/product-studio', requirePlatformPermission('platform:stats'), responseCache(60), wrapPlatform(platformAnalyticsService.getProductStudioAnalytics));

// Users
router.get('/users', requirePlatformPermission('users:manage'), platformController.getUsers);
router.patch('/users/:id/status', requirePlatformPermission('users:manage'), platformController.setUserStatus);
router.delete('/users/:id', requirePlatformPermission('users:manage'), platformController.deleteUser);

// Businesses & Stores
router.get('/businesses', requirePlatformPermission('businesses:manage'), platformController.getBusinesses);
router.patch('/businesses/:id/status', requirePlatformPermission('businesses:manage'), platformController.setBusinessStatus);
router.get('/stores', requirePlatformPermission('businesses:manage'), platformController.getStores);

// Plans
router.get('/plans', requirePlatformPermission('plans:manage'), platformController.getPlans);
router.post('/plans', requirePlatformPermission('plans:manage'), platformController.createPlan);
router.patch('/plans/:id', requirePlatformPermission('plans:manage'), platformController.updatePlan);
router.delete('/plans/:id', requirePlatformPermission('plans:manage'), platformController.archivePlan);

// Subscriptions
router.get('/subscriptions', requirePlatformPermission('subscriptions:manage'), platformController.getSubscriptions);
router.post('/subscriptions/grant', requirePlatformPermission('subscriptions:manage'), platformController.grantSubscription);
router.post('/subscriptions/:id/extend', requirePlatformPermission('subscriptions:manage'), platformController.extendSubscription);
router.post('/subscriptions/:id/cancel', requirePlatformPermission('subscriptions:manage'), platformController.cancelSubscription);

// Payments (SubscriptionTransaction ledger)
router.get('/payments', requirePlatformPermission('payments:view'), platformController.getPayments);

// Platform Admins CRUD
router.get('/admins', requirePlatformPermission('admins:manage'), platformController.getAdmins);
router.post('/admins', requirePlatformPermission('admins:manage'), platformController.createAdmin);
router.patch('/admins/:id', requirePlatformPermission('admins:manage'), platformController.updateAdmin);

// Bulk Email Campaigns (Legacy Resend endpoint preserved for backward compatibility)
router.get('/emails/meta', requirePlatformPermission('users:manage'), platformEmailController.getMeta);
router.post('/emails/preview-audience', requirePlatformPermission('users:manage'), platformEmailController.previewAudience);
router.post('/emails/bulk', requirePlatformPermission('users:manage'), platformEmailController.sendBulk);
router.get('/emails/history', requirePlatformPermission('users:manage'), platformEmailController.listHistory);

// Centralized Enterprise Notification & Communication Centre (Platform Admin)
const notifMgmt = require('../controllers/notificationManagementController');
router.get('/notifications/analytics', requirePlatformPermission('notifications:manage'), notifMgmt.getPlatformAnalytics);
router.get('/notifications/deliveries', requirePlatformPermission('notifications:manage'), notifMgmt.listPlatformDeliveries);
router.post('/notifications/deliveries/:id/retry', requirePlatformPermission('notifications:manage'), notifMgmt.retryPlatformDelivery);
router.get('/notifications/settings', requirePlatformPermission('notifications:manage'), notifMgmt.getPlatformSettings);
router.put('/notifications/settings', requirePlatformPermission('notifications:manage'), notifMgmt.updatePlatformSettings);
router.post('/notifications/campaigns/preview-audience', requirePlatformPermission('notifications:manage'), notifMgmt.previewCampaignAudience);
router.post('/notifications/campaigns/test-email', requirePlatformPermission('notifications:manage'), notifMgmt.sendCampaignTestEmail);
router.post('/notifications/campaigns', requirePlatformPermission('notifications:manage'), notifMgmt.createCampaign);
router.get('/notifications/campaigns', requirePlatformPermission('notifications:manage'), notifMgmt.listCampaigns);
router.post('/notifications/campaigns/:id/cancel', requirePlatformPermission('notifications:manage'), notifMgmt.cancelCampaign);
router.get('/notifications/templates', requirePlatformPermission('notifications:manage'), notifMgmt.listTemplates);
router.post('/notifications/templates', requirePlatformPermission('notifications:manage'), notifMgmt.saveTemplate);
router.get('/notifications/audit-logs', requirePlatformPermission('notifications:manage'), notifMgmt.listPlatformAuditLogs);

// Dedicated Business Support Channels & Ticket Management
const supportController = require('../controllers/supportController');
router.get('/support/channels', requirePlatformPermission('support:manage'), supportController.getChannels);
router.put('/support/channels', requirePlatformPermission('support:manage'), supportController.adminUpdateChannels);
router.get('/support/tickets', requirePlatformPermission('support:manage'), supportController.adminListTickets);
router.get('/support/tickets/:id', requirePlatformPermission('support:manage'), supportController.adminGetTicket);
router.post('/support/tickets/:id/reply', requirePlatformPermission('support:manage'), supportController.adminReplyTicket);
router.patch('/support/tickets/:id/status', requirePlatformPermission('support:manage'), supportController.adminUpdateTicketStatus);
router.post('/support/tickets/:id/assign', requirePlatformPermission('support:manage'), supportController.adminAssignTicket);

module.exports = router;
