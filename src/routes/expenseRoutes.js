// routes/expenseRoutes.js
const express = require('express');
const router = express.Router();
const protect = require('../middleware/auth');
const rbacMiddleware = require('../middleware/rbac');
const tenantScope = require('../middleware/tenantScope');
const expenseController = require('../controllers/expenseController');

router.use(protect);
router.use(tenantScope);

router.get('/', rbacMiddleware(['payment:process', 'report:generate', 'store:manage']), expenseController.list);
router.post('/', rbacMiddleware(['payment:process', 'store:manage']), expenseController.create);
router.patch('/:id', rbacMiddleware(['payment:process', 'store:manage']), expenseController.update);
router.delete('/:id', rbacMiddleware(['store:manage']), expenseController.remove);
router.get('/summary', rbacMiddleware(['report:generate', 'store:manage']), expenseController.summary);

module.exports = router;