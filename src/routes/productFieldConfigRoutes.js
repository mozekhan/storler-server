// routes/productFieldConfigRoutes.js
const express = require('express');
const router = express.Router();
const protect = require('../middleware/auth');
const rbacMiddleware = require('../middleware/rbac');
const { requireFeature } = require('../middleware/subscription');
const tenantScope = require('../middleware/tenantScope');
const controller = require('../controllers/productFieldConfigController');

router.use(protect);
router.use(tenantScope);

router.get('/product', requireFeature('customProductFields'), controller.getProductConfig);
router.get('/pricing', requireFeature('customPricing'), controller.getPricingConfig);
router.put(
  '/product',
  requireFeature('customProductFields'),
  rbacMiddleware(['product:update', 'store:manage']),
  controller.updateProductConfig,
);
router.put(
  '/pricing',
  requireFeature('customPricing'),
  rbacMiddleware(['product:update', 'store:manage']),
  controller.updatePricingConfig,
);

module.exports = router;