// routes/subscriptionRoutes.js
const express = require('express');
const router = express.Router();
const protect = require('../middleware/auth');
const tenantScope = require('../middleware/tenantScope');
const rbacMiddleware = require('../middleware/rbac');
const subscriptionController = require('../controllers/subscriptionController');
const subscriptionPurchaseController = require('../controllers/subscriptionPurchaseController');

router.use(protect);
router.use(tenantScope);

router.get('/plans', subscriptionController.getAvailablePlans);
router.get('/current', subscriptionController.getCurrent);
router.get('/usage', subscriptionController.getUsage);

router.get('/history', rbacMiddleware(['store:manage', 'accounting:read']), subscriptionPurchaseController.getHistory);
router.post('/verify-purchase', rbacMiddleware(['store:manage', 'accounting:manage']), subscriptionPurchaseController.verifyPurchase);
router.post('/switch-to-free', subscriptionController.switchToFree);

module.exports = router;