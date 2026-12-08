// routes/publicRoutes.js
const express = require('express');
const router = express.Router();
const publicController = require('../controllers/publicController');
const rateLimiters = require('../middleware/rateLimit');

router.get('/plans', publicController.getPublicPlans);
router.post('/contact', rateLimiters.auth, publicController.submitContact);
router.get('/catalogues/:token', publicController.getPublicCatalogue);
router.get('/catalogues/:token/pdf', publicController.getPublicCataloguePdf);
router.get('/quotations/:token', publicController.getPublicQuotation);
router.get('/quotations/:token/pdf', publicController.getPublicQuotationPdf);
router.post('/quotations/:token/respond', rateLimiters.api, publicController.respondPublicQuotation);

module.exports = router;
