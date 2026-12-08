const express = require('express');
const router = express.Router();
const protect = require('../middleware/auth');
const tenantScope = require('../middleware/tenantScope');
const storeContext = require('../middleware/storeContext');
const rbacMiddleware = require('../middleware/rbac');
const { Permissions } = require('../config/roles');
const ctrl = require('../controllers/accountingController');

router.use(protect, tenantScope, storeContext);

// Double-entry accounts & journals
router.get('/accounts', rbacMiddleware([Permissions.ACCOUNTING_READ, Permissions.REPORT_FINANCIAL_READ]), ctrl.getAccounts);
router.get('/journals', rbacMiddleware([Permissions.ACCOUNTING_READ, Permissions.REPORT_FINANCIAL_READ]), ctrl.listJournalEntries);
router.post('/journals', rbacMiddleware([Permissions.ACCOUNTING_MANAGE]), ctrl.postJournalEntry);
router.post('/treasury', rbacMiddleware([Permissions.ACCOUNTING_MANAGE, Permissions.PAYMENT_PROCESS]), ctrl.recordTreasuryAction);
router.post('/journals/:id/reverse', rbacMiddleware([Permissions.ACCOUNTING_MANAGE]), ctrl.reverseJournalEntry);

// Periods
router.get('/periods', rbacMiddleware([Permissions.ACCOUNTING_READ, Permissions.REPORT_FINANCIAL_READ]), ctrl.listPeriods);
router.post('/periods/close', rbacMiddleware([Permissions.ACCOUNTING_MANAGE]), ctrl.closePeriod);
router.post('/periods/:id/reopen', rbacMiddleware([Permissions.ACCOUNTING_MANAGE]), ctrl.reopenPeriod);

// Budgets & Tax Rules
router.get('/budgets', rbacMiddleware([Permissions.REPORT_BUDGET_READ, Permissions.ACCOUNTING_READ]), ctrl.listBudgets);
router.post('/budgets', rbacMiddleware([Permissions.ACCOUNTING_MANAGE, Permissions.EXPENSE_MANAGE]), ctrl.createBudget);
router.get('/tax-rules', rbacMiddleware([Permissions.REPORT_TAX_READ, Permissions.ACCOUNTING_READ]), ctrl.listTaxRules);
router.post('/tax-rules', rbacMiddleware([Permissions.ACCOUNTING_MANAGE, Permissions.STORE_MANAGE]), ctrl.createTaxRule);

// Inter-store Transfers
router.get('/transfers', rbacMiddleware([Permissions.INVENTORY_READ, Permissions.REPORT_OPERATIONS_READ]), ctrl.listTransfers);
router.post('/transfers', rbacMiddleware([Permissions.INVENTORY_ADJUST]), ctrl.createTransfer);
router.post('/transfers/:id/receive', rbacMiddleware([Permissions.INVENTORY_ADJUST, Permissions.INVENTORY_RELEASE]), ctrl.receiveTransfer);

module.exports = router;
