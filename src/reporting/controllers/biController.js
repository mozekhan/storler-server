const { resolveReportScope } = require('../utils/scope');
const { resolveDateRange } = require('../utils/dateRange');
const { METRIC_DEFINITIONS, CALCULATION_VERSION } = require('../metrics/definitions');
const { computeCoreFinancialPeriodMetrics, computeInventorySnapshot } = require('../calculations/financialMetrics');
const { reconcileScope } = require('../reconciliation/reconciliationService');
const executiveService = require('../services/executiveService');
const salesService = require('../services/salesAnalyticsService');
const inventoryService = require('../services/inventoryAnalyticsService');
const pceService = require('../services/productCustomerEmployeeService');
const sppcService = require('../services/storePurchasePaymentCreditService');
const accountingReportService = require('../services/accountingReportService');
const opsTaxAuditService = require('../services/operationsTaxAuditService');
const advancedService = require('../services/advancedAnalyticsService');
const forecastingService = require('../forecasting/forecastingService');
const aiAssistantService = require('../ai/biAssistantService');
const exportService = require('../exports/exportService');
const ReportDefinition = require('../../models/ReportDefinition');
const ReportSchedule = require('../../models/ReportSchedule');
const ReportExport = require('../../models/ReportExport');
const AuditLog = require('../../models/AuditLog');

function wrap(handler) {
  return async (req, res, next) => {
    try {
      await handler(req, res, next);
    } catch (err) {
      const status = err.statusCode || err.status || 500;
      return res.status(status).json({
        success: false,
        message: err.message || 'Failed to generate report',
      });
    }
  };
}

exports.getMetricDefinitions = wrap(async (req, res) => {
  res.json({
    success: true,
    data: {
      calculationVersion: CALCULATION_VERSION,
      metrics: METRIC_DEFINITIONS,
    },
  });
});

exports.getReconciliation = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const [reconciliation, financial, inventory] = await Promise.all([
    reconcileScope(scope, range.startDate, range.endDate),
    computeCoreFinancialPeriodMetrics(scope, range.startDate, range.endDate),
    computeInventorySnapshot(scope),
  ]);
  res.json({
    success: true,
    data: {
      scope: {
        businessId: scope.businessId,
        businessName: scope.businessName,
        currency: scope.currency,
        timeZone: scope.timeZone,
        storeIds: scope.storeIds,
      },
      period: { preset: range.period, startDate: range.startDate, endDate: range.endDate },
      reconciliation,
      verifiedTotals: {
        netSales: financial.netSales,
        totalRevenue: financial.totalRevenue,
        cogs: financial.cogs,
        grossProfit: financial.grossProfit,
        totalExpenses: financial.totalExpenses,
        netProfit: financial.netProfit,
        totalCollected: financial.collections.totalCollected,
        inventoryValuationAtCost: inventory.valuationAtCost,
      },
      generatedAt: new Date().toISOString(),
      calculationVersion: CALCULATION_VERSION,
    },
  });
});

exports.getOverview = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await executiveService.getExecutiveOverview(scope, range, q.groupBy || 'day');
  res.json({ success: true, data });
});

exports.getSalesSummary = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await salesService.getSalesSummary(scope, range);
  res.json({ success: true, data });
});

exports.getSalesTrends = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await salesService.getSalesTrends(scope, range, q.groupBy || 'day');
  res.json({ success: true, data });
});

exports.getSalesBreakdown = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await salesService.getSalesBreakdown(scope, range, q.dimension || 'product', q);
  res.json({ success: true, data });
});

exports.getSalesTransactions = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await salesService.getSalesTransactions(scope, range, q);
  res.json({ success: true, data });
});

exports.getSalesIntelligence = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await salesService.getSalesIntelligence(scope, range);
  res.json({ success: true, data });
});

exports.getInventorySummary = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const data = await inventoryService.getInventorySummary(scope);
  res.json({ success: true, data });
});

exports.getInventoryValuation = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const data = await inventoryService.getInventoryValuation(scope, q);
  res.json({ success: true, data });
});

exports.getInventoryMovements = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await inventoryService.getInventoryMovements(scope, range, q);
  res.json({ success: true, data });
});

exports.getInventoryTurnover = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await inventoryService.getInventoryTurnover(scope, range);
  res.json({ success: true, data });
});

exports.getInventoryReorder = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const data = await inventoryService.getInventoryReorder(scope);
  res.json({ success: true, data });
});

exports.getProductPerformance = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await pceService.getProductPerformance(scope, range, q);
  res.json({ success: true, data });
});

exports.getProductProfitability = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await pceService.getProductPerformance(scope, range, { ...q, sortBy: 'profit' });
  res.json({ success: true, data });
});

exports.getCustomerSummary = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await pceService.getCustomerSummary(scope, range, q);
  res.json({ success: true, data });
});

exports.getEmployeePerformance = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await pceService.getEmployeePerformance(scope, range, q);
  res.json({ success: true, data });
});

exports.getStoresComparison = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await sppcService.getStoreComparison(scope, range);
  res.json({ success: true, data });
});

exports.getPurchasesSummary = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await sppcService.getPurchasesAndSuppliers(scope, range);
  res.json({ success: true, data });
});

exports.getPaymentsSummary = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await sppcService.getPaymentsAnalytics(scope, range);
  res.json({ success: true, data });
});

exports.getCreditSummary = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await sppcService.getCreditAndReceivables(scope, range);
  res.json({ success: true, data });
});

exports.getProfitLoss = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await accountingReportService.getProfitAndLoss(scope, range);
  res.json({ success: true, data });
});

exports.getCashFlow = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await accountingReportService.getCashFlowStatement(scope, range);
  res.json({ success: true, data });
});

exports.getBalanceSheet = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await accountingReportService.getBalanceSheet(scope, range.endDate);
  res.json({ success: true, data });
});

exports.getExpensesReport = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await accountingReportService.getExpenseAnalytics(scope, range);
  res.json({ success: true, data });
});

exports.getProfitability = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await accountingReportService.getProfitabilityMetrics(scope, range);
  res.json({ success: true, data });
});

exports.getBudgetsReport = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await opsTaxAuditService.getBudgetsReport(scope, range);
  res.json({ success: true, data });
});

exports.getTaxSummary = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await opsTaxAuditService.getTaxSummary(scope, range);
  res.json({ success: true, data });
});

exports.getReturnsSummary = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await opsTaxAuditService.getReturnsSummary(scope, range);
  res.json({ success: true, data });
});

exports.getOperations = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await opsTaxAuditService.getOperationsSummary(scope, range);
  res.json({ success: true, data });
});

exports.getAuditReport = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await opsTaxAuditService.getAuditAndRiskReport(scope, range, q);
  res.json({ success: true, data });
});

exports.getIndustryReport = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await opsTaxAuditService.getIndustryAnalytics(scope, range);
  res.json({ success: true, data });
});

exports.getAbcXyz = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await advancedService.getAbcXyzAnalysis(scope, range);
  res.json({ success: true, data });
});

exports.getInventoryAgeing = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const data = await advancedService.getInventoryAgeing(scope);
  res.json({ success: true, data });
});

exports.getCustomerRetention = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await advancedService.getCustomerRetentionAndSegments(scope, range);
  res.json({ success: true, data });
});

exports.getBusinessHealth = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await advancedService.getBusinessHealthReport(scope, range);
  res.json({ success: true, data });
});

exports.getForecast = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const data = await forecastingService.generateForecastReport(scope, q.horizonDays || 30);
  res.json({ success: true, data });
});

exports.getAiInsights = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await aiAssistantService.getAIInsights(scope, range, req.user?.permissions || [], req.user?.role);
  res.json({ success: true, data });
});

exports.postAiQuery = wrap(async (req, res) => {
  const q = { ...(req.validatedQuery || req.query), ...(req.body || {}) };
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await aiAssistantService.queryBusinessAssistant(
    scope,
    range,
    req.body?.question || q.question,
    req.user?.permissions || [],
    req.user?.role,
  );
  res.json({ success: true, data });
});

exports.getAiManagementReport = wrap(async (req, res) => {
  const q = req.validatedQuery || req.query;
  const scope = await resolveReportScope(req, q);
  const range = resolveDateRange(q, scope.timeZone);
  const data = await aiAssistantService.generateManagementReport(
    scope,
    range,
    q.reportType || 'monthly',
    req.user?.permissions || [],
    req.user?.role,
  );
  res.json({ success: true, data });
});

// ============================================================
// EXPORTS (PDF, XLSX, CSV)
// ============================================================
exports.createAndStreamExport = wrap(async (req, res) => {
  const payload = { ...(req.query || {}), ...(req.body || {}) };
  const reportType = payload.reportType || 'overview';
  const format = String(payload.format || payload.fileFormat || 'PDF').toUpperCase();
  const scope = await resolveReportScope(req, payload);
  const range = resolveDateRange(payload, scope.timeZone);

  const data = await exportService.resolveReportDataset(reportType, scope, range, payload);
  const rows = exportService.extractTabularRows(reportType, data);
  const summaryObj = data?.summary || data?.totals || null;
  const stamp = new Date().toISOString().slice(0, 10);
  const fileName = `storler_${reportType}_${stamp}.${format.toLowerCase()}`;

  const exportRecord = await ReportExport.create({
    businessId: scope.businessId,
    requestedBy: req.user._id,
    reportType,
    fileFormat: format,
    fileName,
    filters: payload,
    status: 'COMPLETED',
  });

  await AuditLog.create({
    businessId: scope.businessId,
    actorId: req.user._id,
    actorRole: req.user.role,
    action: 'PRINT',
    resourceType: 'ReportExport',
    resourceId: exportRecord._id,
    details: { after: { reportType, format, fileName } },
  }).catch(() => {});

  let buffer;
  let mimeType;
  if (format === 'CSV') {
    buffer = exportService.generateCsvBuffer(rows);
    mimeType = 'text/csv; charset=utf-8';
  } else if (format === 'XLSX') {
    buffer = await exportService.generateXlsxBuffer(reportType, scope, range, rows, summaryObj);
    mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  } else {
    buffer = await exportService.generatePdfBuffer(reportType, scope, range, rows, summaryObj);
    mimeType = 'application/pdf';
  }

  res.setHeader('Content-Type', mimeType);
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.setHeader('X-Export-Id', String(exportRecord._id));
  res.setHeader('Content-Length', buffer.length);
  return res.send(buffer);
});

exports.listExports = wrap(async (req, res) => {
  const exportsList = await ReportExport.find({ businessId: req.businessId })
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();
  res.json({ success: true, data: { exports: exportsList } });
});

exports.getExportById = wrap(async (req, res) => {
  const exp = await ReportExport.findOne({ _id: req.params.id, businessId: req.businessId }).lean();
  if (!exp) return res.status(404).json({ success: false, message: 'Export record not found' });
  res.json({ success: true, data: exp });
});

// ============================================================
// SAVED REPORTS
// ============================================================
exports.listSavedReports = wrap(async (req, res) => {
  const items = await ReportDefinition.find({
    businessId: req.businessId,
    $or: [{ createdBy: req.user._id }, { visibility: 'SHARED' }, { sharedWith: req.user._id }],
  })
    .populate('createdBy', 'firstName lastName')
    .sort({ updatedAt: -1 })
    .lean();
  res.json({ success: true, data: { savedReports: items } });
});

exports.createSavedReport = wrap(async (req, res) => {
  const { name, description, reportType, filters, columns, chartConfiguration, visibility } = req.body;
  if (!name || !reportType) {
    return res.status(400).json({ success: false, message: 'name and reportType are required' });
  }
  const doc = await ReportDefinition.create({
    businessId: req.businessId,
    name,
    description,
    reportType,
    filters: filters || {},
    columns: columns || [],
    chartConfiguration: chartConfiguration || {},
    visibility: visibility || 'PRIVATE',
    createdBy: req.user._id,
  });
  res.status(201).json({ success: true, data: doc });
});

exports.updateSavedReport = wrap(async (req, res) => {
  const doc = await ReportDefinition.findOne({
    _id: req.params.id,
    businessId: req.businessId,
    createdBy: req.user._id,
  });
  if (!doc) return res.status(404).json({ success: false, message: 'Saved report not found' });
  for (const k of ['name', 'description', 'reportType', 'filters', 'columns', 'chartConfiguration', 'visibility', 'sharedWith']) {
    if (req.body[k] !== undefined) doc[k] = req.body[k];
  }
  await doc.save();
  res.json({ success: true, data: doc });
});

exports.deleteSavedReport = wrap(async (req, res) => {
  const doc = await ReportDefinition.findOneAndDelete({
    _id: req.params.id,
    businessId: req.businessId,
    createdBy: req.user._id,
  });
  if (!doc) return res.status(404).json({ success: false, message: 'Saved report not found' });
  res.json({ success: true, message: 'Saved report deleted' });
});

// ============================================================
// SCHEDULED REPORTS
// ============================================================
function computeNextRun(frequency) {
  const now = new Date();
  if (frequency === 'DAILY') return new Date(now.getTime() + 86400000);
  if (frequency === 'WEEKLY') return new Date(now.getTime() + 7 * 86400000);
  if (frequency === 'QUARTERLY') return new Date(now.getTime() + 90 * 86400000);
  return new Date(now.getTime() + 30 * 86400000);
}

exports.listSchedules = wrap(async (req, res) => {
  const schedules = await ReportSchedule.find({ businessId: req.businessId })
    .sort({ createdAt: -1 })
    .lean();
  res.json({ success: true, data: { schedules } });
});

exports.createSchedule = wrap(async (req, res) => {
  const { name, reportType, frequency, fileFormat, filters, deliveryChannels, emailRecipients } = req.body;
  if (!name || !reportType || !frequency) {
    return res.status(400).json({ success: false, message: 'name, reportType, and frequency are required' });
  }
  const schedule = await ReportSchedule.create({
    businessId: req.businessId,
    name,
    reportType,
    frequency,
    fileFormat: fileFormat || 'PDF',
    filters: filters || {},
    deliveryChannels: deliveryChannels || ['IN_APP'],
    recipients: [req.user._id],
    emailRecipients: emailRecipients || [],
    timezone: req.business?.timezone || 'Africa/Lagos',
    nextRunAt: computeNextRun(frequency),
    createdBy: req.user._id,
  });
  res.status(201).json({ success: true, data: schedule });
});

exports.updateSchedule = wrap(async (req, res) => {
  const schedule = await ReportSchedule.findOne({ _id: req.params.id, businessId: req.businessId });
  if (!schedule) return res.status(404).json({ success: false, message: 'Schedule not found' });
  for (const k of ['name', 'frequency', 'fileFormat', 'filters', 'deliveryChannels', 'emailRecipients', 'status']) {
    if (req.body[k] !== undefined) schedule[k] = req.body[k];
  }
  if (req.body.frequency) schedule.nextRunAt = computeNextRun(req.body.frequency);
  await schedule.save();
  res.json({ success: true, data: schedule });
});

exports.deleteSchedule = wrap(async (req, res) => {
  const schedule = await ReportSchedule.findOneAndDelete({ _id: req.params.id, businessId: req.businessId });
  if (!schedule) return res.status(404).json({ success: false, message: 'Schedule not found' });
  res.json({ success: true, message: 'Schedule deleted' });
});

exports.wrap = wrap;
