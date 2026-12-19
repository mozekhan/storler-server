// src/routes/documentDesignRoutes.js
const express = require('express');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const router = express.Router();

const { protect } = require('../middleware/auth');
const tenantScope = require('../middleware/tenantScope');
const storeContext = require('../middleware/storeContext');
const rbacMiddleware = require('../middleware/rbac');
const { requireFeature } = require('../middleware/subscription');
const { Permissions } = require('../config/roles');
const controller = require('../controllers/documentDesignController');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'];
    const extOk = /\.(jpe?g|png|webp|gif)$/i.test(file.originalname || '');
    if (allowed.includes(file.mimetype) || (file.mimetype === 'application/octet-stream' && extOk)) {
      return cb(null, true);
    }
    return cb(new Error('Only JPEG, PNG, GIF, and WebP images are supported'));
  },
});

const aiRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'AI Design Studio rate limit reached. Please wait a few minutes and try again.',
  },
});

router.use(protect, tenantScope, storeContext, requireFeature('productCatalogue'));

// Studio metadata & contrast validation
router.get('/meta', rbacMiddleware(Permissions.CATALOGUE_READ, Permissions.QUOTATION_READ), controller.getMeta);
router.post('/validate-contrast', rbacMiddleware(Permissions.CATALOGUE_READ, Permissions.QUOTATION_READ), controller.validatePaletteContrast);

// Templates CRUD & library
router.get('/templates', rbacMiddleware(Permissions.CATALOGUE_READ, Permissions.QUOTATION_READ), controller.listTemplates);
router.get('/templates/:id', rbacMiddleware(Permissions.CATALOGUE_READ, Permissions.QUOTATION_READ), controller.getTemplate);
router.post(
  '/templates',
  requireFeature('customDocumentTemplates'),
  rbacMiddleware(Permissions.DOCUMENT_TEMPLATE_MANAGE, Permissions.CATALOGUE_CREATE, Permissions.QUOTATION_CREATE),
  controller.createTemplate,
);
router.patch(
  '/templates/:id',
  requireFeature('customDocumentTemplates'),
  rbacMiddleware(Permissions.DOCUMENT_TEMPLATE_MANAGE, Permissions.CATALOGUE_MANAGE),
  controller.updateTemplate,
);
router.delete(
  '/templates/:id',
  requireFeature('customDocumentTemplates'),
  rbacMiddleware(Permissions.DOCUMENT_TEMPLATE_MANAGE, Permissions.CATALOGUE_MANAGE),
  controller.deleteTemplate,
);
router.post(
  '/templates/:id/duplicate',
  requireFeature('customDocumentTemplates'),
  rbacMiddleware(Permissions.DOCUMENT_TEMPLATE_MANAGE, Permissions.CATALOGUE_CREATE, Permissions.QUOTATION_CREATE),
  controller.duplicateTemplate,
);
router.post(
  '/templates/:id/set-default',
  requireFeature('customDocumentTemplates'),
  rbacMiddleware(Permissions.DOCUMENT_TEMPLATE_MANAGE, Permissions.CATALOGUE_MANAGE),
  controller.setDefaultTemplate,
);
router.post(
  '/templates/:id/preview',
  rbacMiddleware(Permissions.CATALOGUE_READ, Permissions.QUOTATION_READ),
  controller.previewTemplatePdf,
);

// Business Branding identity
router.get('/branding', rbacMiddleware(Permissions.CATALOGUE_READ, Permissions.QUOTATION_READ), controller.getBranding);
router.put(
  '/branding',
  requireFeature('customDocumentTemplates'),
  rbacMiddleware(Permissions.DOCUMENT_TEMPLATE_MANAGE, Permissions.CATALOGUE_MANAGE),
  controller.updateBranding,
);
router.post(
  '/branding/logo',
  requireFeature('customDocumentTemplates'),
  rbacMiddleware(Permissions.DOCUMENT_TEMPLATE_MANAGE, Permissions.CATALOGUE_MANAGE),
  upload.single('logo'),
  controller.uploadBrandAsset,
);

// AI Design Studio endpoints (rate-limited)
router.post(
  '/ai/generate',
  aiRateLimiter,
  requireFeature('customDocumentTemplates'),
  rbacMiddleware(Permissions.DOCUMENT_TEMPLATE_MANAGE, Permissions.CATALOGUE_CREATE, Permissions.QUOTATION_CREATE),
  controller.aiGenerateTemplate,
);
router.post(
  '/ai/refine',
  aiRateLimiter,
  requireFeature('customDocumentTemplates'),
  rbacMiddleware(Permissions.DOCUMENT_TEMPLATE_MANAGE, Permissions.CATALOGUE_CREATE, Permissions.QUOTATION_CREATE),
  controller.aiRefineTemplate,
);
router.post(
  '/ai/analyse-brand',
  aiRateLimiter,
  requireFeature('customDocumentTemplates'),
  rbacMiddleware(Permissions.DOCUMENT_TEMPLATE_MANAGE, Permissions.CATALOGUE_MANAGE),
  upload.single('logo'),
  controller.aiAnalyseBrand,
);
router.post(
  '/ai/analyse-reference',
  aiRateLimiter,
  requireFeature('customDocumentTemplates'),
  rbacMiddleware(Permissions.DOCUMENT_TEMPLATE_MANAGE, Permissions.CATALOGUE_CREATE),
  upload.single('reference'),
  controller.aiAnalyseReference,
);

module.exports = router;
