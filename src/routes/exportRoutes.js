// routes/exportRoutes.js
const express = require('express');
const router = express.Router();
const exportController = require('../controllers/exportController');
const protect = require('../middleware/auth');
const tenantScope = require('../middleware/tenantScope');
const storeContext = require('../middleware/storeContext');
const rbacMiddleware = require('../middleware/rbac');
const rateLimiters = require('../middleware/rateLimit');
const { requireFeature } = require('../middleware/subscription');

router.use(protect);
router.use(tenantScope);
router.use(storeContext);

router.get('/options', exportController.getExportOptions);

// Strictly Pro & Enterprise only
router.post(
  '/',
  requireFeature('dataExport'),
  rbacMiddleware(['report:export', 'report:read', 'store:manage']),
  rateLimiters.reports,
  exportController.createExport,
);

router.get(
  '/history',
  requireFeature('dataExport'),
  rbacMiddleware(['report:export', 'report:read', 'store:manage']),
  exportController.getExportHistory,
);

module.exports = router;
