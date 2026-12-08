const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
const executiveService = require('../services/executiveService');
const salesService = require('../services/salesAnalyticsService');
const inventoryService = require('../services/inventoryAnalyticsService');
const pceService = require('../services/productCustomerEmployeeService');
const sppcService = require('../services/storePurchasePaymentCreditService');
const accountingReportService = require('../services/accountingReportService');
const opsTaxAuditService = require('../services/operationsTaxAuditService');
const advancedService = require('../services/advancedAnalyticsService');

async function resolveReportDataset(reportType, scope, range, query = {}) {
  switch (reportType) {
    case 'overview':
      return executiveService.getExecutiveOverview(scope, range, query.groupBy || 'day');
    case 'sales':
    case 'sales_summary':
      return salesService.getSalesSummary(scope, range);
    case 'sales_transactions':
      return salesService.getSalesTransactions(scope, range, { ...query, limit: 250 });
    case 'profit_loss':
    case 'financial':
      return accountingReportService.getProfitAndLoss(scope, range);
    case 'cash_flow':
      return accountingReportService.getCashFlowStatement(scope, range);
    case 'balance_sheet':
      return accountingReportService.getBalanceSheet(scope, range.endDate);
    case 'expenses':
      return accountingReportService.getExpenseAnalytics(scope, range);
    case 'inventory':
    case 'inventory_valuation':
      return inventoryService.getInventoryValuation(scope, { ...query, limit: 500 });
    case 'products':
      return pceService.getProductPerformance(scope, range, { limit: 250 });
    case 'abc_xyz':
      return advancedService.getAbcXyzAnalysis(scope, range);
    case 'customers':
      return pceService.getCustomerSummary(scope, range, { limit: 250 });
    case 'employees':
      return pceService.getEmployeePerformance(scope, range, { limit: 250 });
    case 'stores':
      return sppcService.getStoreComparison(scope, range);
    case 'purchases':
      return sppcService.getPurchasesAndSuppliers(scope, range);
    case 'payments':
      return sppcService.getPaymentsAnalytics(scope, range);
    case 'credit':
      return sppcService.getCreditAndReceivables(scope, range);
    case 'tax':
      return opsTaxAuditService.getTaxSummary(scope, range);
    case 'audit':
      return opsTaxAuditService.getAuditAndRiskReport(scope, range, { limit: 200 });
    default:
      return executiveService.getExecutiveOverview(scope, range, 'day');
  }
}

function extractTabularRows(reportType, data) {
  if (!data) return [];
  if (Array.isArray(data.kpis) && reportType === 'overview') {
    return data.kpis.map((k) => ({
      Metric: k.name,
      Actual: k.actual,
      Previous: k.previous,
      Change: k.absoluteDifference,
      ChangePercent: k.percentageChange !== null ? `${k.percentageChange}%` : 'N/A',
      Trend: k.trend,
    }));
  }
  const candidates = [
    data.transactions,
    data.items,
    data.products,
    data.employees,
    data.stores,
    data.suppliers,
    data.openLedgers,
    data.topCustomers,
    data.byCategory,
    data.byMethod,
    data.logs,
    data.movements,
  ];
  for (const arr of candidates) {
    if (Array.isArray(arr) && arr.length > 0) {
      return arr.map((row) => {
        const flat = {};
        for (const [k, v] of Object.entries(row)) {
          if (k === '_id' || k === 'items') continue;
          if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) {
            flat[k] = v.name || v.storeName || v.sku || JSON.stringify(v);
          } else {
            flat[k] = v instanceof Date ? v.toISOString() : v;
          }
        }
        return flat;
      });
    }
  }
  if (data.statement) {
    return [
      { Section: 'Gross Sales', Amount: data.statement.revenue?.grossSales },
      { Section: 'Sales Discounts', Amount: data.statement.revenue?.salesDiscounts },
      { Section: 'Sales Returns', Amount: data.statement.revenue?.salesReturns },
      { Section: 'Net Sales', Amount: data.statement.revenue?.netSales },
      { Section: 'Cost of Goods Sold', Amount: data.statement.directCosts?.costOfGoodsSold },
      { Section: 'Gross Profit', Amount: data.statement.grossProfit },
      { Section: 'Operating Expenses', Amount: data.statement.operatingExpenses?.totalOperatingExpenses },
      { Section: 'Operating Profit', Amount: data.statement.operatingProfit },
      { Section: 'Net Profit', Amount: data.statement.netProfit },
    ];
  }
  if (data.summary && typeof data.summary === 'object') {
    return Object.entries(data.summary).map(([Metric, Value]) => ({ Metric, Value }));
  }
  return [];
}

function generateCsvBuffer(rows) {
  if (!rows || rows.length === 0) return Buffer.from('No records available for selected period\n', 'utf8');
  const headers = Array.from(
    rows.reduce((set, r) => {
      Object.keys(r).forEach((k) => set.add(k));
      return set;
    }, new Set()),
  );
  const escape = (val) => {
    const str = val === null || val === undefined ? '' : String(val);
    return `"${str.replace(/"/g, '""')}"`;
  };
  const lines = [
    headers.map(escape).join(','),
    ...rows.map((r) => headers.map((h) => escape(r[h])).join(',')),
  ];
  return Buffer.from(lines.join('\n'), 'utf8');
}

async function generateXlsxBuffer(reportType, scope, range, rows, summaryObj = null) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Storler Business Intelligence';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet(reportType.slice(0, 30) || 'Report');
  sheet.addRow([`${scope.businessName} — ${reportType.toUpperCase()} REPORT`]);
  sheet.addRow([
    `Period: ${range.startDate.toISOString().slice(0, 10)} to ${range.endDate.toISOString().slice(0, 10)} | Currency: ${scope.currency}`,
  ]);
  sheet.addRow([]);

  if (rows.length > 0) {
    const headers = Object.keys(rows[0]);
    const headerRow = sheet.addRow(headers);
    headerRow.font = { bold: true };
    for (const r of rows) {
      sheet.addRow(headers.map((h) => r[h] ?? ''));
    }
    sheet.columns.forEach((col) => {
      col.width = 20;
    });
  } else {
    sheet.addRow(['No tabular rows available']);
  }

  if (summaryObj && typeof summaryObj === 'object') {
    const sumSheet = workbook.addWorksheet('Summary');
    sumSheet.addRow(['Metric', 'Value']).font = { bold: true };
    for (const [k, v] of Object.entries(summaryObj)) {
      if (typeof v !== 'object' || v === null) {
        sumSheet.addRow([k, v]);
      }
    }
  }

  const buf = await workbook.xlsx.writeBuffer();
  return Buffer.from(buf);
}

async function generatePdfBuffer(reportType, scope, range, rows, summaryObj = null) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fontSize(18).text(scope.businessName || 'Storler Business Intelligence', { align: 'left' });
    doc.fontSize(13).fillColor('#4F46E5').text(`${reportType.replace(/_/g, ' ').toUpperCase()} REPORT`);
    doc
      .fontSize(9)
      .fillColor('#6B7280')
      .text(
        `Period: ${range.startDate.toISOString().slice(0, 10)} to ${range.endDate.toISOString().slice(0, 10)} | Currency: ${scope.currency} | Generated: ${new Date().toISOString()}`,
      );
    doc.moveDown();

    if (summaryObj && typeof summaryObj === 'object') {
      doc.fontSize(11).fillColor('#111827').text('Key Summary', { underline: true });
      doc.moveDown(0.3);
      for (const [k, v] of Object.entries(summaryObj)) {
        if (typeof v !== 'object' || v === null) {
          doc.fontSize(9).fillColor('#374151').text(`${k}: ${v}`);
        }
      }
      doc.moveDown();
    }

    doc.fontSize(11).fillColor('#111827').text('Report Details', { underline: true });
    doc.moveDown(0.4);

    if (rows.length === 0) {
      doc.fontSize(9).fillColor('#6B7280').text('No detailed rows in the selected period.');
    } else {
      const headers = Object.keys(rows[0]).slice(0, 6);
      doc.fontSize(8).fillColor('#111827').text(headers.join('  |  '));
      doc.moveDown(0.2);
      for (const r of rows.slice(0, 80)) {
        const line = headers.map((h) => String(r[h] ?? '').slice(0, 22)).join('  |  ');
        doc.fontSize(8).fillColor('#374151').text(line);
      }
    }

    doc.end();
  });
}

module.exports = {
  resolveReportDataset,
  extractTabularRows,
  generateCsvBuffer,
  generateXlsxBuffer,
  generatePdfBuffer,
};
