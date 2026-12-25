// routes/barcodeRoutes.js
const express = require('express');
const router = express.Router();
const barcodeController = require('../controllers/barcodeController');
const protect = require('../middleware/auth');
const tenantScope = require('../middleware/tenantScope');
const storeContext = require('../middleware/storeContext');
const rbacMiddleware = require('../middleware/rbac');
const rateLimiters = require('../middleware/rateLimit');
const { requireFeature } = require('../middleware/subscription');
const { Permissions } = require('../config/roles');

router.use(protect);
router.use(tenantScope);
router.use(storeContext);

// Server-authoritative barcode lookup (rate-limited for scan protection)
router.get(
  '/resolve',
  rateLimiters.scan,
  rbacMiddleware(['product:read']),
  barcodeController.resolveBarcode,
);

router.get(
  '/label-options',
  rbacMiddleware(['product:read']),
  barcodeController.getLabelOptions,
);

router.get(
  '/print-history',
  rbacMiddleware(['product:read']),
  barcodeController.getPrintHistory,
);

// Individual barcode image (SVG or 300-DPI PNG)
router.get(
  '/products/:id/image',
  rbacMiddleware(['product:read']),
  barcodeController.getProductBarcodeImage,
);

// Controlled barcode regeneration (Pro & Enterprise only + product:update)
router.post(
  '/products/:id/regenerate',
  requireFeature('barcodeConfiguration'),
  rbacMiddleware([Permissions.PRODUCT_UPDATE]),
  barcodeController.regenerateBarcode,
);

// Individual & bulk PDF label generation (Pro & Enterprise only)
router.post(
  '/labels/pdf',
  requireFeature('barcodeConfiguration'),
  rbacMiddleware(['product:read']),
  barcodeController.generateLabelsPdf,
);

// Safe business-scoped backfill for existing products missing barcodes (Pro & Enterprise only)
router.post(
  '/backfill',
  requireFeature('barcodeConfiguration'),
  rbacMiddleware([Permissions.PRODUCT_UPDATE]),
  barcodeController.runBusinessBackfill,
);

module.exports = router;
