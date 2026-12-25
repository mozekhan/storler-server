// routes/enterpriseRoutes.js
const express = require('express');
const router = express.Router();
const protect = require('../middleware/auth');
const tenantScope = require('../middleware/tenantScope');
const storeContext = require('../middleware/storeContext');
const enterpriseGate = require('../middleware/enterpriseGate');
const enterpriseController = require('../controllers/enterpriseController');

router.use(protect);
router.use(tenantScope);

// `/businesses` is deliberately NOT behind enterpriseGate — every
// authenticated user needs to know which businesses they belong to in
// order to pick one. The dashboard pages themselves require Enterprise.
router.get('/businesses', enterpriseController.getMyBusinesses);
router.post('/switch-business', enterpriseController.switchBusiness);

// Everything below requires Enterprise + OWNER/ADMIN + validated store context
router.use(enterpriseGate);
router.use(storeContext);

router.get('/overview', enterpriseController.getOverview);
router.get('/revenue-chart', enterpriseController.getRevenueChart);
router.get('/stores-comparison', enterpriseController.getStoresComparison);
router.get('/top-products', enterpriseController.getTopProducts);
router.get('/consolidated-financials', enterpriseController.getConsolidatedFinancials);
router.get('/staff', enterpriseController.getStaff);
router.delete('/staff/:id', enterpriseController.deleteStaff);
router.get('/inventory-overview', enterpriseController.getInventoryOverview);
router.get('/notifications', enterpriseController.getNotifications);
router.put('/notifications/read-all', enterpriseController.markAllNotificationsRead);
router.put('/notifications/:id/read', enterpriseController.markNotificationRead);
router.delete('/notifications/:id', enterpriseController.deleteNotification);
router.delete('/notifications', enterpriseController.clearNotifications);

module.exports = router;