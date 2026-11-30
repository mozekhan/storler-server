// routes/platformRoutes.js
const express = require('express');
const router = express.Router();
const { protectPlatform, requirePlatformPermission } = require('../middleware/platformAuth');
const platformController = require('../controllers/platformController');
const platformAdminController = require('../controllers/platformAdminController');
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

// Users
router.get('/users', requirePlatformPermission('users:manage'), platformController.getUsers);
router.patch('/users/:id/status', requirePlatformPermission('users:manage'), platformController.setUserStatus);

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

module.exports = router;
