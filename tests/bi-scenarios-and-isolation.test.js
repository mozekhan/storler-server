const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const JournalEntry = require('../src/models/JournalEntry');
const Store = require('../src/models/Store');
const { resolveReportScope } = require('../src/reporting/utils/scope');
const { validateQuery } = require('../src/reporting/validators/reportValidator');
const { generateCsvBuffer, generateXlsxBuffer, generatePdfBuffer } = require('../src/reporting/exports/exportService');
const { Permissions } = require('../src/config/roles');
const { buildKpiCard } = require('../src/reporting/calculations/financialMetrics');

test('Double-entry JournalEntry rejects unbalanced debit/credit lines', async () => {
  const bizId = new mongoose.Types.ObjectId();
  const acctCash = new mongoose.Types.ObjectId();
  const acctSales = new mongoose.Types.ObjectId();

  const unbalanced = new JournalEntry({
    businessId: bizId,
    entryNumber: 'JE-TEST-001',
    description: 'Unbalanced test entry',
    sourceType: 'SALE',
    totalDebit: 100,
    totalCredit: 90,
    lines: [
      { accountId: acctCash, accountCode: '1000', accountName: 'Cash', accountType: 'ASSET', debit: 100, credit: 0 },
      { accountId: acctSales, accountCode: '4000', accountName: 'Sales', accountType: 'REVENUE', debit: 0, credit: 90 },
    ],
  });

  await assert.rejects(() => unbalanced.validate(), /does not balance/);

  const balanced = new JournalEntry({
    businessId: bizId,
    entryNumber: 'JE-TEST-002',
    description: 'Balanced capital contribution',
    sourceType: 'CAPITAL_CONTRIBUTION',
    totalDebit: 50000,
    totalCredit: 50000,
    lines: [
      { accountId: acctCash, accountCode: '1010', accountName: 'Bank', accountType: 'ASSET', debit: 50000, credit: 0 },
      { accountId: acctSales, accountCode: '3000', accountName: 'Owner Capital', accountType: 'EQUITY', debit: 0, credit: 50000 },
    ],
  });

  await balanced.validate();
  assert.equal(balanced.totalDebit, 50000);
  assert.equal(balanced.totalCredit, 50000);
});

test('resolveReportScope enforces tenant/store isolation and own-sales constraint', async (t) => {
  const bizId = new mongoose.Types.ObjectId();
  const allowedStoreId = new mongoose.Types.ObjectId();
  const forbiddenStoreId = new mongoose.Types.ObjectId();
  const userId = new mongoose.Types.ObjectId();

  const req = {
    businessId: bizId,
    business: { _id: bizId, name: 'Test Biz', currency: 'NGN', timezone: 'Africa/Lagos', settings: { taxRate: 7.5 } },
    businessMembership: { role: 'STAFF', storeAccess: [allowedStoreId] },
    user: {
      _id: userId,
      role: 'SALES_ATTENDANT',
      storeId: allowedStoreId,
      assignedStores: [allowedStoreId],
      permissions: [Permissions.REPORT_SALES_READ, Permissions.TRANSACTION_READ_OWN],
    },
  };

  // Accessing forbidden store must reject with 403
  await assert.rejects(
    () => resolveReportScope(req, { storeId: String(forbiddenStoreId) }),
    (err) => err.statusCode === 403,
  );

  // Mock Store.countDocuments returning 1 for valid business-owned store
  const mockCount = t.mock.method(Store, 'countDocuments', async () => 1);
  const scope = await resolveReportScope(req, { storeId: String(allowedStoreId) });
  assert.equal(String(scope.businessId), String(bizId));
  assert.equal(scope.currency, 'NGN');
  assert.equal(scope.restrictToOwnSales, true);
  assert.equal(mockCount.mock.callCount(), 1);

  // If store does not belong to business (countDocuments === 0), ADMIN must also be rejected with 403
  t.mock.method(Store, 'countDocuments', async () => 0);
  await assert.rejects(
    () =>
      resolveReportScope(
        {
          ...req,
          businessMembership: { role: 'OWNER', storeAccess: [] },
          user: { _id: userId, role: 'ADMIN', permissions: [] },
        },
        { storeId: String(forbiddenStoreId) },
      ),
    (err) => err.statusCode === 403,
  );

  // Missing businessId must fail with 400
  await assert.rejects(
    () => resolveReportScope({ user: req.user }, {}),
    (err) => err.statusCode === 400,
  );
});

test('validateQuery rejects invalid report query params cleanly', () => {
  const mw = validateQuery();
  let capturedErr = null;
  mw({ query: { period: 'not_a_real_period', limit: 999999 } }, {}, (err) => {
    capturedErr = err;
  });
  assert.ok(capturedErr);
  assert.equal(capturedErr.statusCode, 400);

  let okErr = null;
  const reqOk = { query: { period: 'this_month', page: '2', limit: '25' } };
  mw(reqOk, {}, (err) => {
    okErr = err || null;
  });
  assert.equal(okErr, null);
  assert.equal(reqOk.validatedQuery.page, 2);
  assert.equal(reqOk.validatedQuery.limit, 25);
});

test('Export generators build valid CSV, XLSX, and PDF buffers', async () => {
  const scope = { businessName: 'Storler Demo Mart', currency: 'NGN' };
  const range = {
    startDate: new Date('2026-11-01T00:00:00Z'),
    endDate: new Date('2026-11-30T23:59:59Z'),
  };
  const rows = [
    { Product: 'Rice 50kg', Units: 10, Revenue: 850000 },
    { Product: 'Vegetable Oil 5L', Units: 24, Revenue: 360000 },
  ];

  const csv = generateCsvBuffer(rows);
  assert.ok(Buffer.isBuffer(csv));
  assert.ok(csv.toString('utf8').includes('Rice 50kg'));

  const xlsx = await generateXlsxBuffer('sales', scope, range, rows, { TotalRevenue: 1210000 });
  assert.ok(Buffer.isBuffer(xlsx));
  assert.ok(xlsx.length > 500);

  const pdf = await generatePdfBuffer('sales', scope, range, rows, { TotalRevenue: 1210000 });
  assert.ok(Buffer.isBuffer(pdf));
  assert.equal(pdf.slice(0, 4).toString('utf8'), '%PDF');
});

test('buildKpiCard formats growth, trend, and metric definition metadata', () => {
  const kpi = buildKpiCard('netSales', 150000, 100000, 'NGN');
  assert.equal(kpi.actual, 150000);
  assert.equal(kpi.previous, 100000);
  assert.equal(kpi.absoluteDifference, 50000);
  assert.equal(kpi.percentageChange, 50);
  assert.equal(kpi.trend, 'up');
  assert.equal(kpi.currency, 'NGN');
  assert.ok(kpi.formula);
});
