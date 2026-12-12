const express = require('express');
const router = express.Router();
const protect = require('../middleware/auth');
const tenantScope = require('../middleware/tenantScope');
const storeContext = require('../middleware/storeContext');
const rbacMiddleware = require('../middleware/rbac');
const { checkLimit } = require('../middleware/subscription');
const { Permissions } = require('../config/roles');
const ctrl = require('../controllers/customerCreditController');

router.use(protect, tenantScope, storeContext);

router.get('/credit', rbacMiddleware([Permissions.CUSTOMER_READ, Permissions.REPORT_CREDIT_READ, Permissions.PAYMENT_PROCESS]), ctrl.listCreditLedger);
router.post('/credit', rbacMiddleware([Permissions.CUSTOMER_MANAGE, Permissions.PAYMENT_PROCESS]), ctrl.createCreditEntry);
router.post('/credit/:id/repay', rbacMiddleware([Permissions.PAYMENT_PROCESS, Permissions.CUSTOMER_MANAGE]), ctrl.repayCredit);

router.get('/', rbacMiddleware([Permissions.CUSTOMER_READ, Permissions.TRANSACTION_CREATE]), ctrl.listCustomers);
router.get('/:id', rbacMiddleware([Permissions.CUSTOMER_READ, Permissions.TRANSACTION_CREATE]), ctrl.getCustomerById);
router.post('/', rbacMiddleware([Permissions.CUSTOMER_MANAGE, Permissions.TRANSACTION_CREATE]), checkLimit('customers'), ctrl.createCustomer);
router.patch('/:id', rbacMiddleware([Permissions.CUSTOMER_MANAGE]), ctrl.updateCustomer);

module.exports = router;
