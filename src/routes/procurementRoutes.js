const express = require('express');
const router = express.Router();
const protect = require('../middleware/auth');
const tenantScope = require('../middleware/tenantScope');
const storeContext = require('../middleware/storeContext');
const rbacMiddleware = require('../middleware/rbac');
const { Permissions } = require('../config/roles');
const ctrl = require('../controllers/procurementController');

router.use(protect, tenantScope, storeContext);

// Suppliers
router.get('/suppliers', rbacMiddleware([Permissions.SUPPLIER_READ, Permissions.PURCHASE_READ, Permissions.REPORT_SUPPLIER_READ]), ctrl.listSuppliers);
router.post('/suppliers', rbacMiddleware([Permissions.SUPPLIER_MANAGE, Permissions.PURCHASE_MANAGE]), ctrl.createSupplier);
router.patch('/suppliers/:id', rbacMiddleware([Permissions.SUPPLIER_MANAGE, Permissions.PURCHASE_MANAGE]), ctrl.updateSupplier);

// Purchase Orders
router.get('/purchases', rbacMiddleware([Permissions.PURCHASE_READ, Permissions.REPORT_PURCHASE_READ, Permissions.INVENTORY_READ]), ctrl.listPurchases);
router.post('/purchases', rbacMiddleware([Permissions.PURCHASE_CREATE, Permissions.PURCHASE_MANAGE, Permissions.INVENTORY_ADJUST]), ctrl.createPurchase);
router.post('/purchases/:id/receive', rbacMiddleware([Permissions.PURCHASE_MANAGE, Permissions.INVENTORY_ADJUST]), ctrl.receivePurchase);
router.post('/purchases/:id/pay', rbacMiddleware([Permissions.PURCHASE_MANAGE, Permissions.PAYMENT_PROCESS]), ctrl.payPurchase);

// Returns
router.get('/returns', rbacMiddleware([Permissions.RETURN_PROCESS, Permissions.TRANSACTION_READ_ALL, Permissions.INVENTORY_READ]), ctrl.listReturns);
router.post('/returns', rbacMiddleware([Permissions.RETURN_PROCESS, Permissions.PAYMENT_REFUND]), ctrl.createReturn);

module.exports = router;
