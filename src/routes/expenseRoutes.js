// routes/expenseRoutes.js
const express = require('express');
const router = express.Router();
const protect = require('../middleware/auth');
const rbacMiddleware = require('../middleware/rbac');
const { Permissions } = require('../config/roles');
const tenantScope = require('../middleware/tenantScope');
const storeContext = require('../middleware/storeContext');
const expenseController = require('../controllers/expenseController');

router.use(protect);
router.use(tenantScope);
router.use(storeContext);

router.get('/', rbacMiddleware([Permissions.EXPENSE_READ, Permissions.STORE_MANAGE]), expenseController.list);
router.get('/summary', rbacMiddleware([Permissions.EXPENSE_READ, Permissions.REPORT_FINANCIAL_READ, Permissions.STORE_MANAGE]), expenseController.summary);
router.get('/:id', rbacMiddleware([Permissions.EXPENSE_READ, Permissions.STORE_MANAGE]), expenseController.getById);
router.post('/', rbacMiddleware([Permissions.EXPENSE_MANAGE, Permissions.STORE_MANAGE]), expenseController.create);
router.patch('/:id', rbacMiddleware([Permissions.EXPENSE_MANAGE, Permissions.STORE_MANAGE]), expenseController.update);
router.delete('/:id', rbacMiddleware([Permissions.EXPENSE_MANAGE, Permissions.STORE_MANAGE]), expenseController.remove);

module.exports = router;