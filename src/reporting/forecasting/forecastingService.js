const Transaction = require('../../models/Transaction');
const Expense = require('../../models/Expense');
const CreditLedger = require('../../models/CreditLedger');
const PurchaseOrder = require('../../models/PurchaseOrder');
const { COMPLETED_STATUSES } = require('../calculations/financialMetrics');
const { roundMoney, divSafe } = require('../utils/money');

function linearRegression(values) {
  const n = values.length;
  if (n < 2) return { slope: 0, intercept: values[0] || 0 };
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumX2 = 0;
  for (let i = 0; i < n; i++) {
    sumX += i;
    sumY += values[i];
    sumXY += i * values[i];
    sumX2 += i * i;
  }
  const denom = n * sumX2 - sumX * sumX;
  if (denom === 0) return { slope: 0, intercept: sumY / n };
  const slope = (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;
  return { slope, intercept };
}

async function generateForecastReport(scope, horizonDays = 30) {
  const currency = scope.currency;
  const daysBack = 90;
  const startHistory = new Date(Date.now() - daysBack * 86400000);

  const [dailySales, dailyExpenses, openReceivables, openPayables] = await Promise.all([
    Transaction.aggregate([
      {
        $match: {
          businessId: scope.businessId,
          ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
          status: { $in: COMPLETED_STATUSES },
          createdAt: { $gte: startHistory },
        },
      },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: scope.timeZone } },
          revenue: { $sum: '$totalAmount' },
          netSales: { $sum: '$subtotal' },
          txCount: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    Expense.aggregate([
      {
        $match: {
          businessId: scope.businessId,
          ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
          status: 'APPROVED',
          date: { $gte: startHistory },
        },
      },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$date', timezone: scope.timeZone } },
          total: { $sum: '$amount' },
        },
      },
    ]),
    CreditLedger.aggregate([
      {
        $match: {
          businessId: scope.businessId,
          ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
          status: { $in: ['OPEN', 'PARTIAL', 'OVERDUE'] },
        },
      },
      { $group: { _id: null, total: { $sum: '$balanceDue' } } },
    ]),
    PurchaseOrder.aggregate([
      {
        $match: {
          businessId: scope.businessId,
          ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
          balanceDue: { $gt: 0 },
          status: { $ne: 'CANCELLED' },
        },
      },
      { $group: { _id: null, total: { $sum: '$balanceDue' } } },
    ]),
  ]);

  if (dailySales.length < 5) {
    return {
      currency,
      status: 'INSUFFICIENT_DATA',
      activeHistoricalDays: dailySales.length,
      minimumDaysRequired: 5,
      message: `Only ${dailySales.length} active sales day(s) found in the past ${daysBack} days. At least 5 active days are required to compute a statistically grounded forecast.`,
      historicalSeries: dailySales,
      forecastSeries: [],
      summary: null,
    };
  }

  const revenues = dailySales.map((d) => d.revenue);
  const netSalesArr = dailySales.map((d) => d.netSales);
  const meanRev = revenues.reduce((s, v) => s + v, 0) / revenues.length;
  const stdDev = Math.sqrt(
    revenues.reduce((s, v) => s + Math.pow(v - meanRev, 2), 0) / revenues.length,
  );
  const reg = linearRegression(revenues);

  const avgDailyExpense =
    dailyExpenses.length > 0
      ? dailyExpenses.reduce((s, e) => s + e.total, 0) / Math.max(1, dailySales.length)
      : 0;

  const forecastSeries = [];
  let expectedRevenueTotal = 0;
  let expectedExpensesTotal = 0;
  const baseDate = new Date();
  const cappedHorizon = Math.min(90, Math.max(7, Number(horizonDays || 30)));

  for (let i = 1; i <= cappedHorizon; i++) {
    const d = new Date(baseDate.getTime() + i * 86400000);
    const label = d.toISOString().split('T')[0];
    const trendVal = Math.max(0, reg.intercept + reg.slope * (revenues.length + i - 1));
    // Blend 60% linear trend + 40% historical daily average to prevent runaway extrapolation
    const expected = Math.max(0, trendVal * 0.6 + meanRev * 0.4);
    const low = Math.max(0, expected - 1.28 * stdDev);
    const high = Math.max(0, expected + 1.28 * stdDev);

    expectedRevenueTotal += expected;
    expectedExpensesTotal += avgDailyExpense;

    forecastSeries.push({
      date: label,
      isForecast: true,
      expectedRevenue: roundMoney(expected, currency),
      lowConfidenceRevenue: roundMoney(low, currency),
      highConfidenceRevenue: roundMoney(high, currency),
      expectedExpense: roundMoney(avgDailyExpense, currency),
    });
  }

  const netSalesRatio = meanRev > 0 ? divSafe(netSalesArr.reduce((s, v) => s + v, 0), revenues.reduce((s, v) => s + v, 0), 4) : 1;

  return {
    currency,
    status: dailySales.length >= 21 ? 'READY' : 'LOW_CONFIDENCE',
    activeHistoricalDays: dailySales.length,
    horizonDays: cappedHorizon,
    assumptions: [
      `Based on ${dailySales.length} actual active sales days over the trailing ${daysBack} days.`,
      'Expected daily revenue blends linear trend (60%) and historical daily mean (40%).',
      'Confidence interval reflects +/- 1.28 standard deviations (~80% band).',
      'Forecast values are statistical estimates and are strictly separated from historical actuals.',
    ],
    historicalSeries: dailySales.map((d) => ({
      date: d._id,
      isForecast: false,
      actualRevenue: roundMoney(d.revenue, currency),
      transactions: d.txCount,
    })),
    forecastSeries,
    summary: {
      expectedDailyRevenue: roundMoney(expectedRevenueTotal / cappedHorizon, currency),
      expectedWeeklyRevenue: roundMoney((expectedRevenueTotal / cappedHorizon) * 7, currency),
      expectedHorizonRevenue: roundMoney(expectedRevenueTotal, currency),
      expectedHorizonNetSales: roundMoney(expectedRevenueTotal * netSalesRatio, currency),
      expectedHorizonExpenses: roundMoney(expectedExpensesTotal, currency),
      expectedCustomerReceivables: roundMoney(openReceivables[0]?.total || 0, currency),
      outstandingSupplierPayables: roundMoney(openPayables[0]?.total || 0, currency),
    },
    generatedAt: new Date().toISOString(),
  };
}

module.exports = {
  generateForecastReport,
};
