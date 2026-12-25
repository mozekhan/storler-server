const express = require('express');
const router = express.Router();

const healthController = require('../controllers/healthController');

// Import all route modules
const authRoutes = require('./authRoutes');
const userRoutes = require('./userRoutes');
const businessRoutes = require('./businessRoutes');
const storeRoutes = require('./storeRoutes');
const productRoutes = require('./productRoutes');
const inventoryRoutes = require('./inventoryRoutes');
const transactionRoutes = require('./transactionRoutes');
const warehouseRoutes = require('./warehouseRoutes');
const paymentRoutes = require('./paymentRoutes');
const reportRoutes = require('./reportRoutes');
const receiptRoutes = require('./receiptsRoutes');
const notificationRoutes = require('./notificationRoutes');
const adminRoutes = require('./adminRoutes');
const subscriptionRoutes = require('./subscriptionRoutes');
const productFieldConfigRoutes = require('./productFieldConfigRoutes');
const enterpriseRoutes = require('./enterpriseRoutes');
const platformRoutes = require('./platformRoutes');
const expenseRoutes =  require('./expenseRoutes');
const publicRoutes = require('./publicRoutes');
const customerRoutes = require('./customerRoutes');
const procurementRoutes = require('./procurementRoutes');
const accountingRoutes = require('./accountingRoutes');
const biRoutes = require('../reporting/routes/biRoutes');
const productStudioRoutes = require('./productStudioRoutes');
const catalogueRoutes = require('./catalogueRoutes');
const quotationRoutes = require('./quotationRoutes');
const documentDesignRoutes = require('./documentDesignRoutes');
const pricingRoutes = require('./pricingRoutes');
const supportRoutes = require('./supportRoutes');
const barcodeRoutes = require('./barcodeRoutes');
const exportRoutes = require('./exportRoutes');


// Mount routes
router.use('/auth', authRoutes);
router.use('/users', userRoutes);
router.use('/businesses', businessRoutes);
router.use('/stores', storeRoutes);
router.use('/products', productRoutes);
router.use('/inventory', inventoryRoutes);
router.use('/transactions', transactionRoutes);
router.use('/warehouse', warehouseRoutes);
router.use('/payments', paymentRoutes);
router.use('/reports', reportRoutes);
router.use('/receipts', receiptRoutes);
router.use('/notifications', notificationRoutes);
router.use('/admin', adminRoutes);
router.use('/subscriptions', subscriptionRoutes);
router.use('/product-field-config', productFieldConfigRoutes);
router.use('/enterprise', enterpriseRoutes);
router.use('/platform', platformRoutes);
router.use('/v1/admin', platformRoutes);
router.use('/expenses', expenseRoutes);
router.use('/public', publicRoutes);
router.use('/customers', customerRoutes);
router.use('/accounting', accountingRoutes);
router.use('/', procurementRoutes);
router.use('/v1/reports', biRoutes);
router.use('/v1/product-studio', productStudioRoutes);
router.use('/v1/catalogues', catalogueRoutes);
router.use('/v1/quotations', quotationRoutes);
router.use('/v1/document-design', documentDesignRoutes);
router.use('/pricing', pricingRoutes);
router.use('/support', supportRoutes);
router.use('/barcodes', barcodeRoutes);
router.use('/exports', exportRoutes);


router.post(
  '/webhooks/revenuecat',
  express.json({ limit: '1mb' }),
  require('../controllers/subscriptionPurchaseController').revenueCatWebhook,
);

// Cryptographically verified Resend delivery webhook (uses raw body for Svix HMAC check)
router.post(
  '/webhooks/resend',
  express.raw({ type: 'application/json', limit: '1mb' }),
  require('../controllers/resendWebhookController').handleResendWebhook,
);

// Public RFC-8058 one-click marketing unsubscribe (never disables security/verification emails)
router.get(
  '/public/notifications/unsubscribe',
  require('../controllers/resendWebhookController').handleMarketingUnsubscribe,
);
router.post(
  '/public/notifications/unsubscribe',
  require('../controllers/resendWebhookController').handleMarketingUnsubscribe,
);

// Health check
router.get('/health', healthController.liveness);
router.get('/ready', healthController.readiness);

module.exports = router;