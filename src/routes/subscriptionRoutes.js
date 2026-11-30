// routes/subscriptionRoutes.js
const express = require('express');
const router = express.Router();
const protect = require('../middleware/auth');
const tenantScope = require('../middleware/tenantScope');
const subscriptionController = require('../controllers/subscriptionController');
const subscriptionPurchaseController = require('../controllers/subscriptionPurchaseController');

router.use(protect);
router.use(tenantScope);

router.get('/plans', subscriptionController.getAvailablePlans); // public-ish
router.get('/current', subscriptionController.getCurrent);
router.get('/usage', subscriptionController.getUsage);

router.get('/history', subscriptionPurchaseController.getHistory);
router.post('/verify-purchase', subscriptionPurchaseController.verifyPurchase);

module.exports = router;