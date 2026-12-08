const test = require('node:test');
const assert = require('node:assert/strict');

const money = require('../src/reporting/utils/money');
const { resolveDateRange } = require('../src/reporting/utils/dateRange');
const { METRIC_DEFINITIONS, CALCULATION_VERSION } = require('../src/reporting/metrics/definitions');
const { Roles, Permissions, RolePermissions } = require('../src/config/roles');
const reportCache = require('../src/reporting/cache/reportCache');

test('Money utilities perform decimal-safe arithmetic without float drift', () => {
  assert.equal(money.addMoney(0.1, 0.2, 'NGN'), 0.3);
  assert.equal(money.subMoney(100.1, 0.05, 'NGN'), 100.05);
  assert.equal(money.mulMoney(19.99, 3, 'NGN'), 59.97);
  assert.equal(money.sumMoney([10.12, 20.34, 0.54], 'NGN'), 31);
  assert.equal(money.divSafe(100, 0), 0);
  assert.equal(money.safePercentage(25, 200), 12.5);
  assert.equal(money.safePercentage(25, 0), 0);
});

test('Growth calculations handle zero previous period without NaN or Infinity', () => {
  const g1 = money.calculateGrowth(500, 0, 'NGN');
  assert.equal(g1.actual, 500);
  assert.equal(g1.previous, 0);
  assert.equal(g1.absoluteDifference, 500);
  assert.equal(g1.percentageChange, 100);
  assert.equal(g1.trend, 'up');

  const g2 = money.calculateGrowth(0, 0, 'NGN');
  assert.equal(g2.percentageChange, 0);
  assert.equal(g2.trend, 'flat');

  const g3 = money.calculateGrowth(150, 200, 'NGN');
  assert.equal(g3.percentageChange, -25);
  assert.equal(g3.trend, 'down');
});

test('Mixed currency conversion refuses unverified summing', () => {
  const same = money.resolveReportingAmount(1000, 'NGN', 'NGN', 1);
  assert.equal(same, 1000);

  const mismatch = money.resolveReportingAmount(100, 'USD', 'NGN', 1);
  assert.equal(mismatch.unsupportedConversion, true);

  const converted = money.resolveReportingAmount(100, 'USD', 'NGN', 1550);
  assert.equal(converted, 155000);
});

test('Date range resolver computes bounded ranges and comparison periods', () => {
  const range = resolveDateRange({ period: 'this_month', compare: 'previous' }, 'Africa/Lagos');
  assert.ok(range.startDate instanceof Date);
  assert.ok(range.endDate instanceof Date);
  assert.ok(range.startDate <= range.endDate);
  assert.ok(range.previousStartDate < range.startDate);
  assert.ok(range.previousEndDate < range.startDate);

  assert.throws(() => {
    resolveDateRange({ startDate: '2026-05-10', endDate: '2026-05-01' }, 'Africa/Lagos');
  });

  assert.throws(() => {
    resolveDateRange({ startDate: '2020-01-01', endDate: '2026-01-01' }, 'Africa/Lagos');
  });
});

test('Central metric registry documents formulas and version', () => {
  assert.ok(CALCULATION_VERSION);
  for (const key of ['grossSales', 'netSales', 'cogs', 'grossProfit', 'netProfit', 'inventoryValuation']) {
    const def = METRIC_DEFINITIONS[key];
    assert.ok(def, `Missing metric definition for ${key}`);
    assert.ok(def.formula);
    assert.ok(Array.isArray(def.sourceCollections) && def.sourceCollections.length > 0);
  }
});

test('RolePermissions isolate finance/sales/warehouse/admin BI access accurately', () => {
  assert.ok(RolePermissions[Roles.ADMIN].includes(Permissions.REPORT_FINANCIAL_READ));
  assert.ok(RolePermissions[Roles.SALES_MANAGER].includes(Permissions.REPORT_SALES_READ));
  assert.ok(!RolePermissions[Roles.SALES_MANAGER].includes(Permissions.REPORT_AUDIT_READ));
  assert.ok(!RolePermissions[Roles.SALES_ATTENDANT].includes(Permissions.REPORT_FINANCIAL_READ));
  assert.ok(RolePermissions[Roles.FINANCE_MANAGER].includes(Permissions.REPORT_PROFIT_READ));
  assert.ok(RolePermissions[Roles.WAREHOUSE_MANAGER].includes(Permissions.REPORT_INVENTORY_READ));
  assert.ok(!RolePermissions[Roles.WAREHOUSE_STAFF].includes(Permissions.REPORT_PROFIT_READ));
});

test('ReportCache keys strictly isolate tenants by businessId', () => {
  reportCache.clear();
  const scopeA = { businessId: 'bizA', storeIds: ['s1'], restrictToOwnSales: false };
  const scopeB = { businessId: 'bizB', storeIds: ['s1'], restrictToOwnSales: false };
  const keyA = reportCache.buildKey(scopeA, 'overview', { period: 'this_month' });
  const keyB = reportCache.buildKey(scopeB, 'overview', { period: 'this_month' });
  assert.notEqual(keyA, keyB);
  reportCache.set(keyA, { revenue: 100 });
  assert.deepEqual(reportCache.get(keyA), { revenue: 100 });
  assert.equal(reportCache.get(keyB), null);
  reportCache.invalidateBusiness('bizA');
  assert.equal(reportCache.get(keyA), null);
});
