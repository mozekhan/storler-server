// routes/productFieldConfigRoutes.js
const express = require('express');
const router = express.Router();
const protect = require('../middleware/auth');
const rbacMiddleware = require('../middleware/rbac');
const tenantScope = require('../middleware/tenantScope');
const controller = require('../controllers/productFieldConfigController');

router.use(protect);
router.use(tenantScope);

router.get('/product', controller.getProductConfig);
router.get('/pricing', controller.getPricingConfig);
router.put(
  '/product',
  rbacMiddleware(['product:update', 'store:manage']),
  controller.updateProductConfig,
);
router.put(
  '/pricing',
  rbacMiddleware(['product:update', 'store:manage']),
  controller.updatePricingConfig,
);

module.exports = router;