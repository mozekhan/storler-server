const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const tenantScope = require('../middleware/tenantScope');
const storeContext = require('../middleware/storeContext');
const rbacMiddleware = require('../middleware/rbac');
const { requireFeature, checkLimit } = require('../middleware/subscription');
const { Permissions } = require('../config/roles');
const controller = require('../controllers/quotationController');

router.use(protect, tenantScope, storeContext, requireFeature('quotationManagement'));

router.get('/dashboard', rbacMiddleware(Permissions.QUOTATION_READ), controller.getDashboard);
router.get('/', rbacMiddleware(Permissions.QUOTATION_READ), controller.listQuotations);
router.post(
  '/',
  rbacMiddleware(Permissions.QUOTATION_CREATE),
  checkLimit('quotationsPerMonth'),
  controller.createQuotation,
);

router.get('/:id', rbacMiddleware(Permissions.QUOTATION_READ), controller.getQuotation);
router.patch('/:id', rbacMiddleware(Permissions.QUOTATION_UPDATE), controller.updateQuotation);
router.post('/:id/revise', rbacMiddleware(Permissions.QUOTATION_UPDATE), controller.reviseQuotation);
router.post('/:id/status/:status', rbacMiddleware(Permissions.QUOTATION_SEND, Permissions.QUOTATION_APPROVE, Permissions.QUOTATION_UPDATE), controller.transitionStatus);
router.post('/:id/share', rbacMiddleware(Permissions.QUOTATION_SEND), controller.shareQuotation);
router.post('/:id/convert', rbacMiddleware(Permissions.QUOTATION_CONVERT), controller.convertToTransaction);
router.post('/:id/accept', rbacMiddleware(Permissions.QUOTATION_APPROVE, Permissions.QUOTATION_UPDATE), controller.acceptQuotation);
router.post('/:id/reject', rbacMiddleware(Permissions.QUOTATION_APPROVE, Permissions.QUOTATION_UPDATE), controller.rejectQuotation);
router.post('/:id/generate', rbacMiddleware(Permissions.QUOTATION_READ), requireFeature('quotationPdfExport'), controller.exportPdf);
router.post('/:id/preview', rbacMiddleware(Permissions.QUOTATION_READ), requireFeature('quotationPdfExport'), controller.exportPdf);
router.get(
  '/:id/pdf',
  rbacMiddleware(Permissions.QUOTATION_READ),
  requireFeature('quotationPdfExport'),
  controller.exportPdf,
);
router.delete('/:id', rbacMiddleware(Permissions.QUOTATION_DELETE), controller.deleteQuotation);

module.exports = router;
