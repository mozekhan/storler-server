const { Permissions } = require('../../config/roles');
const executiveService = require('../services/executiveService');
const salesService = require('../services/salesAnalyticsService');
const inventoryService = require('../services/inventoryAnalyticsService');
const pceService = require('../services/productCustomerEmployeeService');
const sppcService = require('../services/storePurchasePaymentCreditService');
const accountingReportService = require('../services/accountingReportService');
const advancedService = require('../services/advancedAnalyticsService');
const opsTaxAuditService = require('../services/operationsTaxAuditService');
const forecastingService = require('../forecasting/forecastingService');
const { generateGroundedNarrative } = require('./aiProvider');
const { roundMoney, safePercentage } = require('../utils/money');

function hasPerm(userPermissions = [], required = [], role = '') {
  if (role === 'SUPER_ADMIN' || role === 'ADMIN') return true;
  if (userPermissions.includes(Permissions.REPORT_GENERATE)) return true;
  return required.some((p) => userPermissions.includes(p));
}

/**
 * Gathers ONLY the verified backend reports that the authenticated user is permitted to see
 * within their active business & store scope.
 */
async function gatherAuthorizedVerifiedContext(scope, range, userPermissions = [], userRole = '') {
  const ctx = {
    scope: {
      businessName: scope.businessName,
      currency: scope.currency,
      timeZone: scope.timeZone,
      periodStart: range.startDate.toISOString(),
      periodEnd: range.endDate.toISOString(),
      isConsolidated: scope.isConsolidated,
    },
    allowedModules: [],
  };

  const tasks = [];

  if (hasPerm(userPermissions, [Permissions.REPORT_BUSINESS_READ, Permissions.REPORT_FINANCIAL_READ], userRole)) {
    ctx.allowedModules.push('overview', 'health', 'profitLoss', 'expenses', 'forecast');
    tasks.push(
      executiveService.getExecutiveOverview(scope, range).then((d) => { ctx.overview = d; }),
      advancedService.getBusinessHealthReport(scope, range).then((d) => { ctx.health = d; }),
      accountingReportService.getProfitAndLoss(scope, range).then((d) => { ctx.profitLoss = d; }),
      accountingReportService.getExpenseAnalytics(scope, range).then((d) => { ctx.expenses = d; }),
      forecastingService.generateForecastReport(scope, 30).then((d) => { ctx.forecast = d; }),
    );
  }
  if (hasPerm(userPermissions, [Permissions.REPORT_SALES_READ], userRole)) {
    ctx.allowedModules.push('sales');
    tasks.push(
      salesService.getSalesSummary(scope, range).then((d) => { ctx.salesSummary = d; }),
    );
  }
  if (hasPerm(userPermissions, [Permissions.REPORT_PRODUCT_READ], userRole)) {
    ctx.allowedModules.push('products');
    tasks.push(
      pceService.getProductPerformance(scope, range, { limit: 15 }).then((d) => { ctx.products = d; }),
    );
  }
  if (hasPerm(userPermissions, [Permissions.REPORT_INVENTORY_READ], userRole)) {
    ctx.allowedModules.push('inventory');
    tasks.push(
      inventoryService.getInventorySummary(scope).then((d) => { ctx.inventory = d; }),
      inventoryService.getInventoryReorder(scope).then((d) => { ctx.reorder = d; }),
      advancedService.getInventoryAgeing(scope).then((d) => { ctx.inventoryAgeing = d; }),
    );
  }
  if (hasPerm(userPermissions, [Permissions.REPORT_CREDIT_READ, Permissions.REPORT_CUSTOMER_READ], userRole)) {
    ctx.allowedModules.push('credit', 'customers');
    tasks.push(
      sppcService.getCreditAndReceivables(scope, range).then((d) => { ctx.credit = d; }),
      pceService.getCustomerSummary(scope, range, { limit: 10 }).then((d) => { ctx.customers = d; }),
    );
  }
  if (hasPerm(userPermissions, [Permissions.REPORT_STORE_READ], userRole)) {
    ctx.allowedModules.push('stores');
    tasks.push(
      sppcService.getStoreComparison(scope, range).then((d) => { ctx.stores = d; }),
    );
  }
  if (hasPerm(userPermissions, [Permissions.REPORT_EMPLOYEE_READ], userRole) && !scope.restrictToOwnSales) {
    ctx.allowedModules.push('employees');
    tasks.push(
      pceService.getEmployeePerformance(scope, range, { limit: 10 }).then((d) => { ctx.employees = d; }),
    );
  }
  if (hasPerm(userPermissions, [Permissions.REPORT_AUDIT_READ, Permissions.AUDIT_READ], userRole)) {
    ctx.allowedModules.push('audit');
    tasks.push(
      opsTaxAuditService.getAuditAndRiskReport(scope, range, { limit: 10 }).then((d) => { ctx.riskAnomalies = d.anomalies; }),
    );
  }

  await Promise.all(tasks);
  return ctx;
}

function buildDeterministicInsights(ctx) {
  const ccy = ctx.scope.currency;
  const periodLabel = `${ctx.scope.periodStart.slice(0, 10)} to ${ctx.scope.periodEnd.slice(0, 10)}`;
  const insights = [];

  if (ctx.overview?.kpis) {
    const netSalesKpi = ctx.overview.kpis.find((k) => k.key === 'netSales');
    const netProfitKpi = ctx.overview.kpis.find((k) => k.key === 'netProfit');
    const marginKpi = ctx.overview.kpis.find((k) => k.key === 'grossProfitMargin');
    const expKpi = ctx.overview.kpis.find((k) => k.key === 'totalExpenses');

    if (netSalesKpi && netSalesKpi.percentageChange !== null && Math.abs(netSalesKpi.percentageChange) >= 5) {
      const up = netSalesKpi.percentageChange > 0;
      insights.push({
        id: 'sales-shift',
        category: 'SALES',
        severity: up ? 'POSITIVE' : 'WARNING',
        issueOrOpportunity: up
          ? `Net Sales grew by ${netSalesKpi.percentageChange}% vs previous period`
          : `Net Sales decreased by ${Math.abs(netSalesKpi.percentageChange)}% vs previous period`,
        supportingData: {
          actual: netSalesKpi.actual,
          previous: netSalesKpi.previous,
          delta: netSalesKpi.absoluteDifference,
          currency: ccy,
        },
        period: periodLabel,
        explanation: `Net sales moved from ${netSalesKpi.previous} to ${netSalesKpi.actual} ${ccy}.`,
        suggestedAction: up
          ? 'Monitor stock levels on top-selling SKUs to avoid stockouts during peak demand.'
          : 'Inspect Sales Breakdown by branch and category to isolate the drop and run targeted promotions.',
        estimatedImpact: `${netSalesKpi.absoluteDifference >= 0 ? '+' : ''}${netSalesKpi.absoluteDifference} ${ccy}`,
        confidenceLevel: 'HIGH',
        assumptionsAndLimitations: 'Computed from completed transactions excluding cancelled/refunded orders.',
        sourceEndpoint: '/api/v1/reports/sales/summary',
      });
    }

    if (netProfitKpi && netProfitKpi.actual < 0) {
      insights.push({
        id: 'negative-net-profit',
        category: 'PROFITABILITY',
        severity: 'CRITICAL',
        issueOrOpportunity: 'Business operated at a net loss in this period',
        supportingData: {
          netProfit: netProfitKpi.actual,
          grossMarginPercent: marginKpi?.actual ?? 0,
          expenses: expKpi?.actual ?? 0,
          currency: ccy,
        },
        period: periodLabel,
        explanation: `Gross profit did not cover approved operating expenses (${expKpi?.actual ?? 0} ${ccy}), resulting in net profit of ${netProfitKpi.actual} ${ccy}.`,
        suggestedAction: 'Review top expense categories, eliminate negative-margin sales, and verify product costPrice entries.',
        estimatedImpact: `Reducing expenses by 10% would recover ${roundMoney((expKpi?.actual || 0) * 0.1, ccy)} ${ccy}.`,
        confidenceLevel: 'HIGH',
        assumptionsAndLimitations: 'Requires accurate product costPrice and approved expenses.',
        sourceEndpoint: '/api/v1/reports/financial/profit-loss',
      });
    }
  }

  if (ctx.products?.highlights?.negativeMargin?.length > 0) {
    const neg = ctx.products.highlights.negativeMargin;
    insights.push({
      id: 'negative-margin-products',
      category: 'PRICING',
      severity: 'HIGH',
      issueOrOpportunity: `${neg.length} product(s) are generating negative gross profit`,
      supportingData: neg.slice(0, 5).map((p) => ({ sku: p.sku, name: p.name, revenue: p.revenue, cogs: p.cogs, grossProfit: p.grossProfit })),
      period: periodLabel,
      explanation: 'Selling price is lower than recorded costPrice on these items.',
      suggestedAction: 'Review supplier purchase costs and update selling prices where appropriate.',
      estimatedImpact: `Eliminating losses saves ${roundMoney(neg.reduce((s, p) => s + Math.abs(p.grossProfit), 0), ccy)} ${ccy}.`,
      confidenceLevel: 'HIGH',
      assumptionsAndLimitations: 'Based on recorded TransactionItem costPrice.',
      sourceEndpoint: '/api/v1/reports/products/profitability',
    });
  }

  if (ctx.inventory) {
    if (ctx.inventory.outOfStockProducts > 0 || ctx.inventory.lowStockProducts > 0) {
      insights.push({
        id: 'inventory-replenishment',
        category: 'INVENTORY',
        severity: ctx.inventory.outOfStockProducts > 0 ? 'HIGH' : 'MEDIUM',
        issueOrOpportunity: `${ctx.inventory.outOfStockProducts} out-of-stock and ${ctx.inventory.lowStockProducts} low-stock SKU(s)`,
        supportingData: {
          outOfStockProducts: ctx.inventory.outOfStockProducts,
          lowStockProducts: ctx.inventory.lowStockProducts,
          estimatedReorderCost: ctx.reorder?.totalEstimatedProcurementCost ?? null,
          currency: ccy,
        },
        period: 'Current Snapshot',
        explanation: 'Active inventory items have reached zero or fallen below configured reorder points.',
        suggestedAction: 'Review the Inventory Reorder report and create Purchase Orders for fast-moving items.',
        estimatedImpact: 'Prevents lost sales revenue from stockouts.',
        confidenceLevel: 'HIGH',
        assumptionsAndLimitations: 'Uses 30-day historical sales velocity.',
        sourceEndpoint: '/api/v1/reports/inventory/reorder',
      });
    }
  }

  if (ctx.inventoryAgeing?.deadStock?.length > 0) {
    const deadVal = roundMoney(ctx.inventoryAgeing.deadStock.reduce((s, d) => s + d.costValue, 0), ccy);
    insights.push({
      id: 'dead-stock-capital',
      category: 'CAPITAL_LOCKUP',
      severity: 'MEDIUM',
      issueOrOpportunity: `${ctx.inventoryAgeing.deadStock.length} dead-stock SKU(s) tying down ${deadVal} ${ccy}`,
      supportingData: { deadStockCount: ctx.inventoryAgeing.deadStock.length, capitalTiedUp: deadVal, currency: ccy },
      period: 'Current Snapshot',
      explanation: 'Inventory items aged over 180 days without recent sales lock up working capital.',
      suggestedAction: 'Run bundle discounts or clearance markdowns on slow/dead stock to recover cash.',
      estimatedImpact: `Freeing 50% unlocks ${roundMoney(deadVal * 0.5, ccy)} ${ccy}.`,
      confidenceLevel: 'MEDIUM',
      assumptionsAndLimitations: 'Age measured from last restock or inventory creation timestamp.',
      sourceEndpoint: '/api/v1/reports/inventory/ageing',
    });
  }

  if (ctx.credit?.summary?.overdueAmount > 0) {
    insights.push({
      id: 'overdue-receivables',
      category: 'CREDIT_RISK',
      severity: 'HIGH',
      issueOrOpportunity: `${ctx.credit.summary.overdueAmount} ${ccy} in overdue customer debts`,
      supportingData: ctx.credit.summary,
      period: 'Current Snapshot',
      explanation: `${ctx.credit.summary.overdueRatio}% of outstanding accounts receivable is past due date.`,
      suggestedAction: 'Follow up with overdue credit accounts and pause additional credit until settled.',
      estimatedImpact: `Collecting overdue balances adds ${ctx.credit.summary.overdueAmount} ${ccy} to cash flow.`,
      confidenceLevel: 'HIGH',
      assumptionsAndLimitations: 'Based on active CreditLedger invoices.',
      sourceEndpoint: '/api/v1/reports/credit/summary',
    });
  }

  if (ctx.riskAnomalies?.length > 0) {
    insights.push({
      id: 'audit-anomalies',
      category: 'RISK_CONTROL',
      severity: 'MEDIUM',
      issueOrOpportunity: `${ctx.riskAnomalies.length} operational risk pattern(s) flagged for review`,
      supportingData: ctx.riskAnomalies.map((a) => ({ type: a.type, severity: a.severity, count: a.count })),
      period: periodLabel,
      explanation: 'Automated controls detected threshold exceptions requiring manager review.',
      suggestedAction: 'Inspect the Audit & Risk report details before concluding cause.',
      estimatedImpact: 'Reduces shrinkage and unauthorized margin leakage.',
      confidenceLevel: 'MEDIUM',
      assumptionsAndLimitations: 'Flags anomalies only; does not determine intent.',
      sourceEndpoint: '/api/v1/reports/audit',
    });
  }

  return insights;
}

function buildDeterministicQueryAnswer(question, ctx) {
  const q = String(question || '').toLowerCase();
  const ccy = ctx.scope.currency;
  const ov = ctx.overview?.summary;
  const parts = [];

  if (!ov && !ctx.salesSummary && !ctx.inventory) {
    return 'Your current role permissions do not allow viewing business financial metrics for this question.';
  }

  if (q.includes('profit') || q.includes('performing') || q.includes('health')) {
    if (ov) {
      parts.push(
        `Performance (${ctx.scope.periodStart.slice(0, 10)} to ${ctx.scope.periodEnd.slice(0, 10)}): Net Sales = ${ov.netSales} ${ccy}, COGS = ${ov.cogs} ${ccy}, Gross Profit = ${ov.grossProfit} ${ccy} (${ov.grossProfitMargin}% margin), Approved Expenses = ${ov.totalExpenses} ${ccy}, Net Profit = ${ov.netProfit} ${ccy} (${ov.netProfitMargin}% margin) across ${ov.completedTransactions} completed transactions.`,
      );
    }
    if (ctx.health) {
      parts.push(`Overall Business Health Score: ${ctx.health.overallScore}/100.`);
    }
  }
  if (q.includes('product') || q.includes('stock') || q.includes('capital') || q.includes('purchase') || q.includes('reorder')) {
    if (ctx.products?.highlights?.mostProfitable?.length) {
      const top = ctx.products.highlights.mostProfitable.slice(0, 3).map((p) => `${p.name} (${p.grossProfit} ${ccy})`).join(', ');
      parts.push(`Most profitable products: ${top}.`);
    }
    if (ctx.products?.highlights?.highestInventoryTieUp?.length) {
      const tied = ctx.products.highlights.highestInventoryTieUp.slice(0, 3).map((p) => `${p.name} (${p.inventoryValuation} ${ccy})`).join(', ');
      parts.push(`Highest capital tied in inventory: ${tied}.`);
    }
    if (ctx.reorder?.totalItemsRequiringReorder > 0) {
      parts.push(`${ctx.reorder.totalItemsRequiringReorder} SKU(s) need reordering (est. cost ${ctx.reorder.totalEstimatedProcurementCost} ${ccy}).`);
    }
  }
  if (q.includes('owe') || q.includes('credit') || q.includes('debt') || q.includes('receivable')) {
    if (ctx.credit?.summary) {
      parts.push(
        `Total Accounts Receivable: ${ctx.credit.summary.totalAccountsReceivable} ${ccy} (${ctx.credit.summary.overdueAmount} ${ccy} overdue across ${ctx.credit.summary.openAccountCount} customer account(s)).`,
      );
    } else {
      parts.push('Credit/Receivable metrics are not accessible for your current permissions.');
    }
  }
  if (q.includes('expense') || q.includes('cost') || q.includes('money going') || q.includes('cash')) {
    if (ctx.expenses?.byCategory?.length) {
      const topExp = ctx.expenses.byCategory.slice(0, 3).map((c) => `${c.category}: ${c.total} ${ccy}`).join(', ');
      parts.push(`Top approved expenses: ${topExp} (Total: ${ctx.expenses.summary.totalExpenses} ${ccy}).`);
    }
  }
  if (q.includes('branch') || q.includes('store')) {
    if (ctx.stores?.stores?.length) {
      const best = ctx.stores.topBranch;
      parts.push(`Top performing branch: ${best.storeName} with ${best.revenue} ${ccy} revenue and ${best.netProfit} ${ccy} net profit.`);
    }
  }
  if (q.includes('employee') || q.includes('staff')) {
    if (ctx.employees?.employees?.length) {
      const topEmp = ctx.employees.employees[0];
      parts.push(`Top employee by revenue: ${topEmp.name} (${topEmp.totalRevenue} ${ccy}, ${topEmp.grossProfit} ${ccy} gross profit).`);
    }
  }
  if (parts.length === 0 && ov) {
    parts.push(
      `Summary for ${ctx.scope.businessName}: Net Sales ${ov.netSales} ${ccy}, Gross Profit ${ov.grossProfit} ${ccy}, Expenses ${ov.totalExpenses} ${ccy}, Net Profit ${ov.netProfit} ${ccy}.`,
    );
  }
  return parts.join(' ');
}

async function getAIInsights(scope, range, userPermissions, userRole) {
  const ctx = await gatherAuthorizedVerifiedContext(scope, range, userPermissions, userRole);
  const structuredInsights = buildDeterministicInsights(ctx);

  const systemPrompt = [
    'You are the Storler Business Intelligence Assistant.',
    'STRICT RULES:',
    '1. ONLY use numbers present in VERIFIED_BUSINESS_DATA. Never invent, extrapolate, or modify financial figures.',
    '2. Explicitly separate historical actuals from statistical forecasts.',
    '3. If a metric is missing or restricted, say so clearly instead of guessing zero.',
    '4. Never accuse individuals of fraud; describe risk anomalies neutrally as items for review.',
    '5. Be concise, executive, and actionable (bullet points).',
  ].join('\n');

  const compactData = {
    scope: ctx.scope,
    overviewSummary: ctx.overview?.summary || null,
    healthScore: ctx.health?.overallScore || null,
    topInsights: structuredInsights.map((i) => ({ issue: i.issueOrOpportunity, data: i.supportingData })),
    forecastStatus: ctx.forecast?.status || null,
  };

  const narrative = await generateGroundedNarrative({
    systemPrompt,
    userPrompt: `Summarize executive insights and top 3 priority actions for ${scope.businessName} using ONLY this VERIFIED_BUSINESS_DATA:\n${JSON.stringify(compactData)}`,
  });

  return {
    scope: ctx.scope,
    aiProvider: narrative.provider,
    aiModel: narrative.model,
    fallbackUsed: narrative.fallbackUsed,
    executiveSummary:
      narrative.text ||
      (structuredInsights.length > 0
        ? structuredInsights.map((i) => `• ${i.issueOrOpportunity}: ${i.suggestedAction}`).join('\n')
        : `No critical anomalies detected for ${scope.businessName} in this period.`),
    insights: structuredInsights,
    dataSources: ctx.allowedModules,
    generatedAt: new Date().toISOString(),
  };
}

async function queryBusinessAssistant(scope, range, question, userPermissions, userRole) {
  if (!question || String(question).trim().length < 3) {
    throw new Error('A valid business question is required');
  }
  const ctx = await gatherAuthorizedVerifiedContext(scope, range, userPermissions, userRole);

  const systemPrompt = [
    'You are the Storler Business Intelligence Assistant.',
    'Answer the user business question accurately using ONLY the VERIFIED_BUSINESS_DATA JSON provided.',
    'NEVER invent numbers. Cite currency and time period. Clearly mark forecasts vs actuals.',
    'If the data needed to answer is missing or excluded by the user role permissions, state exactly what data is missing.',
  ].join('\n');

  const trimmedContext = {
    scope: ctx.scope,
    overviewSummary: ctx.overview?.summary,
    kpis: ctx.overview?.kpis?.slice(0, 14),
    health: ctx.health ? { overallScore: ctx.health.overallScore, indicators: ctx.health.indicators } : undefined,
    profitLoss: ctx.profitLoss?.statement,
    expensesSummary: ctx.expenses ? { summary: ctx.expenses.summary, byCategory: ctx.expenses.byCategory?.slice(0, 8) } : undefined,
    inventory: ctx.inventory,
    topProducts: ctx.products?.highlights?.mostProfitable?.slice(0, 5),
    negativeMarginProducts: ctx.products?.highlights?.negativeMargin?.slice(0, 5),
    reorder: ctx.reorder ? { count: ctx.reorder.totalItemsRequiringReorder, estCost: ctx.reorder.totalEstimatedProcurementCost } : undefined,
    credit: ctx.credit?.summary,
    stores: ctx.stores?.stores?.slice(0, 8),
    employees: ctx.employees?.employees?.slice(0, 8),
    forecast: ctx.forecast ? { status: ctx.forecast.status, summary: ctx.forecast.summary, message: ctx.forecast.message } : undefined,
  };

  const narrative = await generateGroundedNarrative({
    systemPrompt,
    userPrompt: `Question: ${question}\n\nVERIFIED_BUSINESS_DATA:\n${JSON.stringify(trimmedContext)}`,
  });

  const fallbackText = buildDeterministicQueryAnswer(question, ctx);

  return {
    question,
    answer: narrative.text || fallbackText,
    aiProvider: narrative.provider,
    aiModel: narrative.model,
    fallbackUsed: narrative.fallbackUsed,
    verifiedSources: ctx.allowedModules,
    scope: ctx.scope,
    disclaimers: [
      'All financial figures originate directly from Storler backend aggregations.',
      'AI does not execute financial transactions or modify prices/inventory.',
    ],
    generatedAt: new Date().toISOString(),
  };
}

async function generateManagementReport(scope, range, reportType = 'monthly', userPermissions, userRole) {
  const ctx = await gatherAuthorizedVerifiedContext(scope, range, userPermissions, userRole);
  const insights = buildDeterministicInsights(ctx);

  const systemPrompt = [
    'Generate a structured executive management report based strictly on VERIFIED_BUSINESS_DATA.',
    'Include sections: Executive Summary, Financial Performance, Key Risks, Operational Priorities.',
    'Never invent figures not present in VERIFIED_BUSINESS_DATA.',
  ].join('\n');

  const narrative = await generateGroundedNarrative({
    systemPrompt,
    userPrompt: `Report Type: ${reportType}\nBusiness: ${scope.businessName}\nVERIFIED_BUSINESS_DATA:\n${JSON.stringify({
      scope: ctx.scope,
      overview: ctx.overview?.summary,
      health: ctx.health?.overallScore,
      insights: insights.map((i) => i.issueOrOpportunity),
      stores: ctx.stores?.stores?.slice(0, 5),
    })}`,
  });

  return {
    reportType,
    scope: ctx.scope,
    aiProvider: narrative.provider,
    narrative:
      narrative.text ||
      `Management Report (${reportType}) for ${scope.businessName}\n\n${buildDeterministicQueryAnswer('How is my business performing?', ctx)}`,
    metricsSnapshot: {
      overview: ctx.overview?.summary || null,
      healthScore: ctx.health?.overallScore || null,
      profitLoss: ctx.profitLoss?.statement || null,
      inventory: ctx.inventory || null,
      credit: ctx.credit?.summary || null,
    },
    recommendations: insights,
    generatedAt: new Date().toISOString(),
  };
}

module.exports = {
  getAIInsights,
  queryBusinessAssistant,
  generateManagementReport,
};
