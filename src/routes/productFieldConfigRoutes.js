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

// Read-only field configs are available to all plans so basic product create/edit works on FREE/BASIC.
// Customizing product/pricing field schemas (PUT) remains gated by plan entitlements.
router.get('/product', controller.getProductConfig);
router.get('/pricing', controller.getPricingConfig);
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