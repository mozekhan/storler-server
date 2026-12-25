const express = require('express');
const router = express.Router();
const protect = require('../middleware/auth');
const tenantScope = require('../middleware/tenantScope');
const storeContext = require('../middleware/storeContext');
const rbacMiddleware = require('../middleware/rbac');
const { requireFeature } = require('../middleware/subscription');
const { Permissions } = require('../config/roles');
const ctrl = require('../controllers/pricingController');

// Strictly business-domain authenticated & tenant-scoped (PlatformAdmin tokens cannot access)
router.use(protect, tenantScope, storeContext);

// Central cart/line pricing evaluation (POST bypasses client GET caches)
router.post(
  '/evaluate',
  rbacMiddleware([
    Permissions.PRICING_READ,
    Permissions.TRANSACTION_CREATE,
    Permissions.QUOTATION_CREATE,
  ]),
  ctrl.evaluateCart
);

// Business / Store Pricing Settings
router.get('/settings', rbacMiddleware([Permissions.PRICING_READ]), ctrl.getSettings);
router.put('/settings', requireFeature('customPricing'), rbacMiddleware([Permissions.PRICING_UPDATE]), ctrl.updateSettings);

// Dynamic Price Lists
router.get(
  '/price-lists',
  rbacMiddleware([Permissions.PRICING_READ, Permissions.TRANSACTION_CREATE, Permissions.QUOTATION_CREATE]),
  ctrl.listPriceLists
);
router.post('/price-lists', requireFeature('customPricing'), rbacMiddleware([Permissions.PRICING_MANAGE_PRICE_LISTS]), ctrl.createPriceList);
router.put('/price-lists/:id', requireFeature('customPricing'), rbacMiddleware([Permissions.PRICING_MANAGE_PRICE_LISTS]), ctrl.updatePriceList);
router.patch('/price-lists/:id/toggle', requireFeature('customPricing'), rbacMiddleware([Permissions.PRICING_MANAGE_PRICE_LISTS]), ctrl.togglePriceList);
router.delete('/price-lists/:id', requireFeature('customPricing'), rbacMiddleware([Permissions.PRICING_DELETE]), ctrl.deletePriceList);

// Product-Level Pricing Configuration (Units, Variants, Tiers, Price Lists, Floor, Negotiation)
router.get(
  '/products/:productId',
  rbacMiddleware([Permissions.PRICING_READ, Permissions.PRODUCT_READ]),
  ctrl.getProductPricing
);
router.put(
  '/products/:productId',
  requireFeature('customPricing'),
  rbacMiddleware([Permissions.PRICING_UPDATE, Permissions.PRODUCT_UPDATE]),
  ctrl.saveProductPricing
);

// Pricing Rules (Promotions, Quantity Tiers, Order Thresholds, Mixed Bundles)
router.get('/rules', rbacMiddleware([Permissions.PRICING_READ]), ctrl.listRules);
router.post('/rules', requireFeature('customPricing'), rbacMiddleware([Permissions.PRICING_MANAGE_RULES]), ctrl.createRule);
router.put('/rules/:id', requireFeature('customPricing'), rbacMiddleware([Permissions.PRICING_MANAGE_RULES]), ctrl.updateRule);
router.delete('/rules/:id', requireFeature('customPricing'), rbacMiddleware([Permissions.PRICING_DELETE]), ctrl.deleteRule);

// Customer Groups
router.get(
  '/customer-groups',
  rbacMiddleware([Permissions.PRICING_READ, Permissions.CUSTOMER_READ]),
  ctrl.listCustomerGroups
);
router.post(
  '/customer-groups',
  requireFeature('customPricing'),
  rbacMiddleware([Permissions.PRICING_MANAGE_CUSTOMER_AGREEMENTS, Permissions.CUSTOMER_MANAGE]),
  ctrl.createCustomerGroup
);
router.put(
  '/customer-groups/:id',
  requireFeature('customPricing'),
  rbacMiddleware([Permissions.PRICING_MANAGE_CUSTOMER_AGREEMENTS, Permissions.CUSTOMER_MANAGE]),
  ctrl.updateCustomerGroup
);
router.delete(
  '/customer-groups/:id',
  requireFeature('customPricing'),
  rbacMiddleware([Permissions.PRICING_DELETE]),
  ctrl.deleteCustomerGroup
);

// Customer Price Agreements
router.get(
  '/customer-agreements',
  rbacMiddleware([Permissions.PRICING_READ, Permissions.CUSTOMER_READ]),
  ctrl.listCustomerAgreements
);
router.post(
  '/customer-agreements',
  requireFeature('customPricing'),
  rbacMiddleware([Permissions.PRICING_MANAGE_CUSTOMER_AGREEMENTS]),
  ctrl.createCustomerAgreement
);
router.put(
  '/customer-agreements/:id',
  requireFeature('customPricing'),
  rbacMiddleware([Permissions.PRICING_MANAGE_CUSTOMER_AGREEMENTS]),
  ctrl.updateCustomerAgreement
);
router.delete(
  '/customer-agreements/:id',
  requireFeature('customPricing'),
  rbacMiddleware([Permissions.PRICING_DELETE, Permissions.PRICING_MANAGE_CUSTOMER_AGREEMENTS]),
  ctrl.deleteCustomerAgreement
);

// Negotiation & Override Approval Workflow
router.post(
  '/approvals',
  rbacMiddleware([Permissions.TRANSACTION_CREATE, Permissions.QUOTATION_CREATE, Permissions.PRICING_OVERRIDE]),
  ctrl.requestApproval
);
router.get(
  '/approvals',
  rbacMiddleware([Permissions.PRICING_READ, Permissions.PRICING_APPROVE]),
  ctrl.listApprovals
);
router.post('/approvals/:id/approve', rbacMiddleware([Permissions.PRICING_APPROVE]), ctrl.approveRequest);
router.post('/approvals/:id/reject', rbacMiddleware([Permissions.PRICING_APPROVE]), ctrl.rejectRequest);

// Pricing Audit Logs
router.get('/audit-logs', rbacMiddleware([Permissions.PRICING_READ, Permissions.AUDIT_READ]), ctrl.listAuditLogs);

module.exports = router;
