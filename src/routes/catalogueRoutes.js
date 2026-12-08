const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const tenantScope = require('../middleware/tenantScope');
const storeContext = require('../middleware/storeContext');
const rbacMiddleware = require('../middleware/rbac');
const { requireFeature, checkLimit } = require('../middleware/subscription');
const { Permissions } = require('../config/roles');
const controller = require('../controllers/catalogueController');

router.use(protect, tenantScope, storeContext, requireFeature('productCatalogue'));

router.get('/templates', rbacMiddleware(Permissions.CATALOGUE_READ), controller.getTemplates);
router.get('/history', rbacMiddleware(Permissions.CATALOGUE_READ), controller.getHistory);
router.post('/preview', rbacMiddleware(Permissions.CATALOGUE_READ), controller.previewProducts);

router.get('/', rbacMiddleware(Permissions.CATALOGUE_READ), controller.listCatalogues);
router.post(
  '/',
  rbacMiddleware(Permissions.CATALOGUE_CREATE),
  checkLimit('cataloguesPerMonth'),
  controller.createCatalogue,
);

router.get('/:id', rbacMiddleware(Permissions.CATALOGUE_READ), controller.getCatalogue);
router.patch('/:id', rbacMiddleware(Permissions.CATALOGUE_CREATE, Permissions.CATALOGUE_MANAGE), controller.updateCatalogue);
router.post(
  '/:id/duplicate',
  rbacMiddleware(Permissions.CATALOGUE_CREATE),
  checkLimit('cataloguesPerMonth'),
  controller.duplicateCatalogue,
);
router.post('/:id/share', rbacMiddleware(Permissions.CATALOGUE_EXPORT, Permissions.CATALOGUE_MANAGE), controller.shareCatalogue);
router.post('/:id/archive', rbacMiddleware(Permissions.CATALOGUE_MANAGE), controller.archiveCatalogue);
router.get(
  '/:id/pdf',
  rbacMiddleware(Permissions.CATALOGUE_EXPORT),
  requireFeature('cataloguePdfExport'),
  controller.exportPdf,
);
router.post(
  '/:id/generate',
  rbacMiddleware(Permissions.CATALOGUE_EXPORT),
  requireFeature('cataloguePdfExport'),
  controller.exportPdf,
);
router.post(
  '/:id/preview',
  rbacMiddleware(Permissions.CATALOGUE_READ),
  controller.exportPdf,
);

module.exports = router;
