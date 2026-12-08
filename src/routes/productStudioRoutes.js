const express = require('express');
const multer = require('multer');
const router = express.Router();
const { protect } = require('../middleware/auth');
const tenantScope = require('../middleware/tenantScope');
const storeContext = require('../middleware/storeContext');
const rbacMiddleware = require('../middleware/rbac');
const { requireFeature, checkLimit } = require('../middleware/subscription');
const rateLimiters = require('../middleware/rateLimit');
const { Permissions } = require('../config/roles');
const controller = require('../controllers/productStudioController');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: Number(process.env.MAX_PRODUCT_IMAGE_BYTES || 12 * 1024 * 1024),
  },
});

router.use(protect, tenantScope, storeContext);

router.get('/meta', rbacMiddleware(Permissions.PRODUCT_READ), controller.getMeta);
router.post('/sign-upload', rbacMiddleware(Permissions.PRODUCT_CREATE, Permissions.PRODUCT_UPDATE), controller.getSignedUploadParams);

// Original upload with optional AI enhancement fallback (works gracefully even on FREE/BASIC plans)
router.post(
  '/upload',
  rateLimiters.sensitive,
  rbacMiddleware(Permissions.PRODUCT_CREATE, Permissions.PRODUCT_UPDATE, Permissions.PRODUCT_STUDIO_USE),
  upload.single('image'),
  controller.uploadAndProcess,
);

// Explicit AI regeneration/enhancement (PRO & ENTERPRISE gated + monthly enhancement quota)
router.post(
  '/reprocess',
  rateLimiters.sensitive,
  rbacMiddleware(Permissions.PRODUCT_STUDIO_USE, Permissions.PRODUCT_UPDATE),
  requireFeature('aiProductStudio'),
  checkLimit('aiEnhancementsPerMonth'),
  controller.reprocess,
);

router.post('/approve', rbacMiddleware(Permissions.PRODUCT_STUDIO_APPROVE, Permissions.PRODUCT_UPDATE), requireFeature('aiProductStudio'), controller.approve);
router.post('/restore-original', rbacMiddleware(Permissions.PRODUCT_STUDIO_USE, Permissions.PRODUCT_UPDATE), requireFeature('aiProductStudio'), controller.restoreOriginal);

router.get('/jobs', rbacMiddleware(Permissions.PRODUCT_READ), controller.listJobs);
router.get('/jobs/:jobId', rbacMiddleware(Permissions.PRODUCT_READ), controller.getJob);
router.post('/jobs/:jobId/cancel', rbacMiddleware(Permissions.PRODUCT_STUDIO_USE, Permissions.PRODUCT_UPDATE), requireFeature('aiProductStudio'), controller.cancelJob);
router.delete('/products/:productId/images', rbacMiddleware(Permissions.PRODUCT_UPDATE, Permissions.PRODUCT_DELETE), controller.deleteImages);

module.exports = router;
