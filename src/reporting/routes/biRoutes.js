const express = require('express');
const router = express.Router();
const protect = require('../../middleware/auth');
const tenantScope = require('../../middleware/tenantScope');
const storeContext = require('../../middleware/storeContext');
const rbacMiddleware = require('../../middleware/rbac');
const { requireFeature } = require('../../middleware/subscription');
const { Permissions } = require('../../config/roles');
const { validateQuery } = require('../validators/reportValidator');
const biController = require('../controllers/biController');

router.use(protect, tenantScope, storeContext, requireFeature('advancedReports'));

// Meta & Reconciliation
router.get(
  '/meta/definitions',
  rbacMiddleware([
    Permissions.REPORT_GENERATE,
    Permissions.REPORT_BUSINESS_READ,
    Permissions.REPORT_SALES_READ,
    Permissions.REPORT_FINANCIAL_READ,
    Permissions.REPORT_INVENTORY_READ,
  ]),
  biController.getMetricDefinitions,
);

router.get(
  '/reconciliation',
  rbacMiddleware([
    Permissions.REPORT_FINANCIAL_READ,
    Permissions.REPORT_AUDIT_READ,
    Permissions.ACCOUNTING_READ,
    Permissions.REPORT_GENERATE,
  ]),
  validateQuery(),
  biController.getReconciliation,
);

// Executive Overview
router.get(
  '/overview',
  rbacMiddleware([Permissions.REPORT_BUSINESS_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getOverview,
);

// Sales Analytics
router.get(
  '/sales/summary',
  rbacMiddleware([Permissions.REPORT_SALES_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getSalesSummary,
);
router.get(
  '/sales/trends',
  rbacMiddleware([Permissions.REPORT_SALES_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getSalesTrends,
);
router.get(
  '/sales/breakdown',
  rbacMiddleware([Permissions.REPORT_SALES_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getSalesBreakdown,
);
router.get(
  '/sales/transactions',
  rbacMiddleware([Permissions.REPORT_SALES_READ, Permissions.TRANSACTION_READ_ALL, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getSalesTransactions,
);
router.get(
  '/sales/intelligence',
  rbacMiddleware([Permissions.REPORT_SALES_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getSalesIntelligence,
);

// Inventory Analytics
router.get(
  '/inventory/summary',
  rbacMiddleware([Permissions.REPORT_INVENTORY_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getInventorySummary,
);
router.get(
  '/inventory/valuation',
  rbacMiddleware([Permissions.REPORT_INVENTORY_READ, Permissions.REPORT_FINANCIAL_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getInventoryValuation,
);
router.get(
  '/inventory/movements',
  rbacMiddleware([Permissions.REPORT_INVENTORY_READ, Permissions.REPORT_OPERATIONS_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getInventoryMovements,
);
router.get(
  '/inventory/turnover',
  rbacMiddleware([Permissions.REPORT_INVENTORY_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getInventoryTurnover,
);
router.get(
  '/inventory/reorder',
  rbacMiddleware([Permissions.REPORT_INVENTORY_READ, Permissions.REPORT_PURCHASE_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getInventoryReorder,
);

// Products, Customers, Employees
router.get(
  '/products/performance',
  rbacMiddleware([Permissions.REPORT_PRODUCT_READ, Permissions.REPORT_SALES_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getProductPerformance,
);
router.get(
  '/products/profitability',
  rbacMiddleware([Permissions.REPORT_PRODUCT_READ, Permissions.REPORT_PROFIT_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getProductProfitability,
);
router.get(
  '/customers/summary',
  rbacMiddleware([Permissions.REPORT_CUSTOMER_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getCustomerSummary,
);
router.get(
  '/employees/performance',
  rbacMiddleware([Permissions.REPORT_EMPLOYEE_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getEmployeePerformance,
);
router.get(
  '/employees/activity',
  rbacMiddleware([Permissions.REPORT_EMPLOYEE_READ, Permissions.REPORT_AUDIT_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getEmployeePerformance,
);

// Stores, Purchases, Suppliers, Payments, Credit, Receivables, Payables
router.get(
  '/stores/performance',
  rbacMiddleware([Permissions.REPORT_STORE_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getStoresComparison,
);
router.get(
  '/stores/comparison',
  rbacMiddleware([Permissions.REPORT_STORE_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getStoresComparison,
);
router.get(
  '/purchases/summary',
  rbacMiddleware([Permissions.REPORT_PURCHASE_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getPurchasesSummary,
);
router.get(
  '/suppliers/performance',
  rbacMiddleware([Permissions.REPORT_SUPPLIER_READ, Permissions.REPORT_PURCHASE_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getPurchasesSummary,
);
router.get(
  '/payables',
  rbacMiddleware([Permissions.REPORT_FINANCIAL_READ, Permissions.REPORT_SUPPLIER_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getPurchasesSummary,
);
router.get(
  '/payments/summary',
  rbacMiddleware([Permissions.REPORT_PAYMENT_READ, Permissions.REPORT_FINANCIAL_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getPaymentsSummary,
);
router.get(
  '/payments/reconciliation',
  rbacMiddleware([Permissions.REPORT_PAYMENT_READ, Permissions.REPORT_FINANCIAL_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getReconciliation,
);
router.get(
  '/credit/summary',
  rbacMiddleware([Permissions.REPORT_CREDIT_READ, Permissions.REPORT_FINANCIAL_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getCreditSummary,
);
router.get(
  '/credit/ageing',
  rbacMiddleware([Permissions.REPORT_CREDIT_READ, Permissions.REPORT_FINANCIAL_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getCreditSummary,
);
router.get(
  '/receivables',
  rbacMiddleware([Permissions.REPORT_CREDIT_READ, Permissions.REPORT_FINANCIAL_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getCreditSummary,
);

// Phase 3: Financial Statements, Accounting, Tax, Budgets, Returns, Operations, Audit, Industry
router.get(
  '/financial/profit-loss',
  rbacMiddleware([Permissions.REPORT_FINANCIAL_READ, Permissions.REPORT_PROFIT_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getProfitLoss,
);
router.get(
  '/financial/cash-flow',
  rbacMiddleware([Permissions.REPORT_FINANCIAL_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getCashFlow,
);
router.get(
  '/financial/balance-sheet',
  rbacMiddleware([Permissions.REPORT_FINANCIAL_READ, Permissions.ACCOUNTING_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getBalanceSheet,
);
router.get(
  '/financial/expenses',
  rbacMiddleware([Permissions.REPORT_FINANCIAL_READ, Permissions.EXPENSE_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getExpensesReport,
);
router.get(
  '/financial/profitability',
  rbacMiddleware([Permissions.REPORT_FINANCIAL_READ, Permissions.REPORT_PROFIT_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getProfitability,
);
router.get(
  '/budgets',
  rbacMiddleware([Permissions.REPORT_BUDGET_READ, Permissions.REPORT_FINANCIAL_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getBudgetsReport,
);
router.get(
  '/tax/summary',
  rbacMiddleware([Permissions.REPORT_TAX_READ, Permissions.REPORT_FINANCIAL_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getTaxSummary,
);
router.get(
  '/returns/summary',
  rbacMiddleware([Permissions.REPORT_SALES_READ, Permissions.REPORT_INVENTORY_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getReturnsSummary,
);
router.get(
  '/operations',
  rbacMiddleware([Permissions.REPORT_OPERATIONS_READ, Permissions.REPORT_INVENTORY_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getOperations,
);
router.get(
  '/audit',
  rbacMiddleware([Permissions.REPORT_AUDIT_READ, Permissions.AUDIT_READ]),
  validateQuery(),
  biController.getAuditReport,
);
router.get(
  '/industry',
  rbacMiddleware([Permissions.REPORT_BUSINESS_READ, Permissions.REPORT_SALES_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getIndustryReport,
);

// Phase 4: Advanced Analytics & Forecasting
router.get(
  '/products/abc-xyz',
  rbacMiddleware([Permissions.REPORT_PRODUCT_READ, Permissions.REPORT_INVENTORY_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getAbcXyz,
);
router.get(
  '/inventory/ageing',
  rbacMiddleware([Permissions.REPORT_INVENTORY_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getInventoryAgeing,
);
router.get(
  '/customers/retention',
  rbacMiddleware([Permissions.REPORT_CUSTOMER_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getCustomerRetention,
);
router.get(
  '/customers/segmentation',
  rbacMiddleware([Permissions.REPORT_CUSTOMER_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getCustomerRetention,
);
router.get(
  '/business-health',
  rbacMiddleware([Permissions.REPORT_BUSINESS_READ, Permissions.REPORT_FINANCIAL_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getBusinessHealth,
);
router.get(
  '/forecast',
  rbacMiddleware([Permissions.REPORT_FORECAST_READ, Permissions.REPORT_BUSINESS_READ, Permissions.REPORT_FINANCIAL_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getForecast,
);

// Phase 5: AI Business Intelligence Assistant
router.get(
  '/ai/insights',
  rbacMiddleware([Permissions.REPORT_AI_READ, Permissions.REPORT_BUSINESS_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getAiInsights,
);
router.post(
  '/ai/query',
  rbacMiddleware([Permissions.REPORT_AI_READ, Permissions.REPORT_BUSINESS_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.postAiQuery,
);
router.get(
  '/ai/management-report',
  rbacMiddleware([Permissions.REPORT_AI_READ, Permissions.REPORT_BUSINESS_READ, Permissions.REPORT_GENERATE]),
  validateQuery(),
  biController.getAiManagementReport,
);

// Exports (PDF, XLSX, CSV)
router.post(
  '/exports',
  rbacMiddleware([Permissions.REPORT_EXPORT, Permissions.REPORT_GENERATE]),
  biController.createAndStreamExport,
);
router.get(
  '/exports/stream',
  rbacMiddleware([Permissions.REPORT_EXPORT, Permissions.REPORT_GENERATE]),
  biController.createAndStreamExport,
);
router.get(
  '/exports',
  rbacMiddleware([Permissions.REPORT_EXPORT, Permissions.REPORT_GENERATE]),
  biController.listExports,
);
router.get(
  '/exports/:id',
  rbacMiddleware([Permissions.REPORT_EXPORT, Permissions.REPORT_GENERATE]),
  biController.getExportById,
);

// Saved Reports
router.get(
  '/saved',
  rbacMiddleware([Permissions.REPORT_BUSINESS_READ, Permissions.REPORT_SALES_READ, Permissions.REPORT_FINANCIAL_READ, Permissions.REPORT_INVENTORY_READ, Permissions.REPORT_GENERATE]),
  biController.listSavedReports,
);
router.post(
  '/saved',
  rbacMiddleware([Permissions.REPORT_BUSINESS_READ, Permissions.REPORT_SALES_READ, Permissions.REPORT_FINANCIAL_READ, Permissions.REPORT_INVENTORY_READ, Permissions.REPORT_GENERATE]),
  biController.createSavedReport,
);
router.patch(
  '/saved/:id',
  rbacMiddleware([Permissions.REPORT_BUSINESS_READ, Permissions.REPORT_SALES_READ, Permissions.REPORT_FINANCIAL_READ, Permissions.REPORT_INVENTORY_READ, Permissions.REPORT_GENERATE]),
  biController.updateSavedReport,
);
router.delete(
  '/saved/:id',
  rbacMiddleware([Permissions.REPORT_BUSINESS_READ, Permissions.REPORT_SALES_READ, Permissions.REPORT_FINANCIAL_READ, Permissions.REPORT_INVENTORY_READ, Permissions.REPORT_GENERATE]),
  biController.deleteSavedReport,
);

// Scheduled Reports
router.get(
  '/schedules',
  rbacMiddleware([Permissions.REPORT_SCHEDULE, Permissions.REPORT_GENERATE]),
  biController.listSchedules,
);
router.post(
  '/schedules',
  rbacMiddleware([Permissions.REPORT_SCHEDULE, Permissions.REPORT_GENERATE]),
  biController.createSchedule,
);
router.patch(
  '/schedules/:id',
  rbacMiddleware([Permissions.REPORT_SCHEDULE, Permissions.REPORT_GENERATE]),
  biController.updateSchedule,
);
router.delete(
  '/schedules/:id',
  rbacMiddleware([Permissions.REPORT_SCHEDULE, Permissions.REPORT_GENERATE]),
  biController.deleteSchedule,
);

module.exports = router;
