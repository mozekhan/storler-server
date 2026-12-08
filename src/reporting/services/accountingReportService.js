const JournalEntry = require('../../models/JournalEntry');
const FinancialAccount = require('../../models/FinancialAccount');
const Expense = require('../../models/Expense');
const Transaction = require('../../models/Transaction');
const Payment = require('../../models/Payment');
const PurchaseOrder = require('../../models/PurchaseOrder');
const BusinessBudget = require('../../models/BusinessBudget');
const {
  computeCoreFinancialPeriodMetrics,
  computeInventorySnapshot,
  COMPLETED_STATUSES,
} = require('../calculations/financialMetrics');
const accountingService = require('../../services/accountingService');
const { getMongoDateBucket } = require('../utils/dateRange');
const { roundMoney, safePercentage, divSafe, addMoney, subMoney } = require('../utils/money');
const { CALCULATION_VERSION } = require('../metrics/definitions');

const EXPENSE_BUCKET_MAP = {
  rent: 'Rent',
  salaries: 'Salaries & Payroll',
  salary: 'Salaries & Payroll',
  payroll: 'Salaries & Payroll',
  utilities: 'Utilities',
  utility: 'Utilities',
  electricity: 'Utilities',
  water: 'Utilities',
  transport: 'Transportation',
  transportation: 'Transportation',
  logistics: 'Transportation',
  fuel: 'Fuel',
  internet: 'Internet & Comms',
  data: 'Internet & Comms',
  maintenance: 'Maintenance & Repairs',
  repair: 'Maintenance & Repairs',
  marketing: 'Marketing & Advertising',
  advertising: 'Marketing & Advertising',
  packaging: 'Packaging & Supplies',
  supplies: 'Packaging & Supplies',
  bank: 'Bank Charges',
  charges: 'Bank Charges',
  admin: 'Administrative Expenses',
  administrative: 'Administrative Expenses',
};

function classifyExpenseCategory(raw = '') {
  const lower = String(raw).toLowerCase().trim();
  for (const [kw, label] of Object.entries(EXPENSE_BUCKET_MAP)) {
    if (lower.includes(kw)) return label;
  }
  return 'Other Operating Expenses';
}

async function getProfitAndLoss(scope, range) {
  const currency = scope.currency;
  const expenseMatch = {
    businessId: scope.businessId,
    status: 'APPROVED',
    date: { $gte: range.startDate, $lte: range.endDate },
  };
  if (scope.matchStore) expenseMatch.storeId = scope.matchStore;

  const [core, expenseCats, journalAccounts] = await Promise.all([
    computeCoreFinancialPeriodMetrics(scope, range.startDate, range.endDate),
    Expense.aggregate([
      { $match: expenseMatch },
      {
        $group: {
          _id: '$category',
          total: { $sum: '$amount' },
          count: { $sum: 1 },
        },
      },
      { $sort: { total: -1 } },
    ]),
    JournalEntry.aggregate([
      {
        $match: {
          businessId: scope.businessId,
          status: 'POSTED',
          transactionDate: { $gte: range.startDate, $lte: range.endDate },
        },
      },
      { $unwind: '$lines' },
      {
        $group: {
          _id: '$lines.accountSubType',
          debits: { $sum: '$lines.debit' },
          credits: { $sum: '$lines.credit' },
        },
      },
    ]),
  ]);

  const jlMap = new Map(journalAccounts.map((j) => [j._id, j]));
  const otherOperatingIncome = roundMoney(
    Math.max(0, (jlMap.get('OTHER_INCOME')?.credits || 0) - (jlMap.get('OTHER_INCOME')?.debits || 0)),
    currency,
  );
  const financeCosts = roundMoney(
    Math.max(0, (jlMap.get('FINANCE_COST')?.debits || 0) - (jlMap.get('FINANCE_COST')?.credits || 0)),
    currency,
  );
  const depreciation = roundMoney(
    Math.max(0, (jlMap.get('DEPRECIATION')?.debits || 0) - (jlMap.get('DEPRECIATION')?.credits || 0)),
    currency,
  );
  const taxExpense = roundMoney(
    Math.max(0, (jlMap.get('TAX_EXPENSE')?.debits || 0) - (jlMap.get('TAX_EXPENSE')?.credits || 0)),
    currency,
  );

  // Itemize standardized Operating Expenses
  const bucketTotals = new Map();
  for (const row of expenseCats) {
    const label = classifyExpenseCategory(row._id);
    bucketTotals.set(label, roundMoney((bucketTotals.get(label) || 0) + (row.total || 0), currency));
  }

  const operatingExpensesTotal = roundMoney(
    Array.from(bucketTotals.values()).reduce((s, v) => s + v, 0),
    currency,
  );
  const operatingProfit = subMoney(
    addMoney(core.grossProfit, otherOperatingIncome, currency),
    operatingExpensesTotal,
    currency,
  );
  const profitBeforeTax = subMoney(
    operatingProfit,
    addMoney(financeCosts, depreciation, currency),
    currency,
  );
  const netProfit = subMoney(profitBeforeTax, taxExpense, currency);

  return {
    currency,
    period: { preset: range.period, startDate: range.startDate, endDate: range.endDate },
    statement: {
      revenue: {
        grossSales: core.grossSales,
        salesReturns: core.returns,
        salesDiscounts: core.discounts,
        netSales: core.netSales,
        otherOperatingIncome,
        totalOperatingRevenue: addMoney(core.netSales, otherOperatingIncome, currency),
      },
      directCosts: {
        costOfGoodsSold: core.cogs,
      },
      grossProfit: core.grossProfit,
      grossProfitMargin: core.grossProfitMargin,
      operatingExpenses: {
        breakdown: Array.from(bucketTotals.entries()).map(([category, amount]) => ({
          category,
          amount,
        })),
        rawCategories: expenseCats.map((c) => ({
          category: c._id,
          amount: roundMoney(c.total, currency),
          count: c.count,
        })),
        totalOperatingExpenses: operatingExpensesTotal,
      },
      operatingProfit,
      operatingMargin: safePercentage(operatingProfit, core.netSales, 2),
      additionalExpenses: {
        financeCosts,
        depreciation,
        taxExpense,
      },
      profitBeforeTax,
      netProfit,
      netProfitMargin: safePercentage(netProfit, core.netSales, 2),
    },
    generatedAt: new Date().toISOString(),
    calculationVersion: CALCULATION_VERSION,
  };
}

async function getCashFlowStatement(scope, range) {
  const currency = scope.currency;

  const paymentMatch = {
    businessId: scope.businessId,
    status: 'COMPLETED',
    method: { $ne: 'CREDIT' },
    processedAt: { $gte: range.startDate, $lte: range.endDate },
    ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
  };
  const expenseMatch = {
    businessId: scope.businessId,
    status: 'APPROVED',
    paymentMethod: { $ne: 'CREDIT' },
    date: { $gte: range.startDate, $lte: range.endDate },
    ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
  };

  const [collectionsAgg, expensesList, purchasesPaidAgg, journals, cashAccounts] = await Promise.all([
    Payment.aggregate([
      { $match: paymentMatch },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]),
    Expense.find(expenseMatch).select('category amount').lean(),
    PurchaseOrder.aggregate([
      { $match: { businessId: scope.businessId, ...(scope.matchStore ? { storeId: scope.matchStore } : {}) } },
      { $unwind: '$payments' },
      { $match: { 'payments.paidAt': { $gte: range.startDate, $lte: range.endDate } } },
      { $group: { _id: null, total: { $sum: '$payments.amount' } } },
    ]),
    JournalEntry.find({
      businessId: scope.businessId,
      status: 'POSTED',
      transactionDate: { $gte: range.startDate, $lte: range.endDate },
      sourceType: {
        $in: [
          'ASSET_PURCHASE',
          'CAPITAL_CONTRIBUTION',
          'OWNER_WITHDRAWAL',
          'LOAN_PROCEEDS',
          'LOAN_REPAYMENT',
        ],
      },
    }).lean(),
    FinancialAccount.find({
      businessId: scope.businessId,
      subType: { $in: ['CASH', 'BANK'] },
    }).lean(),
  ]);

  const customerCollections = roundMoney(collectionsAgg[0]?.total || 0, currency);
  const supplierPayments = roundMoney(purchasesPaidAgg[0]?.total || 0, currency);

  let salaries = 0;
  let rent = 0;
  let utilities = 0;
  let otherOpEx = 0;
  for (const e of expensesList) {
    const label = classifyExpenseCategory(e.category);
    if (label === 'Salaries & Payroll') salaries += e.amount;
    else if (label === 'Rent') rent += e.amount;
    else if (label === 'Utilities') utilities += e.amount;
    else otherOpEx += e.amount;
  }

  let equipmentPurchases = 0;
  let capitalContributions = 0;
  let ownerWithdrawals = 0;
  let loanProceeds = 0;
  let loanPrincipalRepayments = 0;
  let interestPayments = 0;

  for (const je of journals) {
    if (je.sourceType === 'ASSET_PURCHASE') equipmentPurchases += je.totalDebit;
    else if (je.sourceType === 'CAPITAL_CONTRIBUTION') capitalContributions += je.totalDebit;
    else if (je.sourceType === 'OWNER_WITHDRAWAL') ownerWithdrawals += je.totalDebit;
    else if (je.sourceType === 'LOAN_PROCEEDS') loanProceeds += je.totalDebit;
    else if (je.sourceType === 'LOAN_REPAYMENT') {
      for (const l of je.lines) {
        if (l.accountSubType === 'LOAN') loanPrincipalRepayments += l.debit;
        if (l.accountSubType === 'FINANCE_COST') interestPayments += l.debit;
      }
    }
  }

  const operatingOutflows =
    supplierPayments + salaries + rent + utilities + otherOpEx;
  const netOperating = subMoney(customerCollections, operatingOutflows, currency);
  const netInvesting = roundMoney(-equipmentPurchases, currency);
  const netFinancing = roundMoney(
    capitalContributions + loanProceeds - ownerWithdrawals - loanPrincipalRepayments - interestPayments,
    currency,
  );
  const totalInflows = roundMoney(customerCollections + capitalContributions + loanProceeds, currency);
  const totalOutflows = roundMoney(
    operatingOutflows + equipmentPurchases + ownerWithdrawals + loanPrincipalRepayments + interestPayments,
    currency,
  );
  const netCashMovement = subMoney(totalInflows, totalOutflows, currency);

  const ledgerAvailable = cashAccounts.length > 0;
  const closingCash = ledgerAvailable
    ? roundMoney(cashAccounts.reduce((s, a) => s + (a.currentBalance || 0), 0), currency)
    : null;
  const openingCash = closingCash !== null ? subMoney(closingCash, netCashMovement, currency) : null;

  return {
    currency,
    period: { preset: range.period, startDate: range.startDate, endDate: range.endDate },
    operating: {
      customerCollections,
      supplierPayments: roundMoney(supplierPayments, currency),
      salaries: roundMoney(salaries, currency),
      rent: roundMoney(rent, currency),
      utilities: roundMoney(utilities, currency),
      otherOperatingCashOutflows: roundMoney(otherOpEx, currency),
      netOperatingCashFlow: netOperating,
    },
    investing: {
      equipmentAndAssetPurchases: roundMoney(equipmentPurchases, currency),
      netInvestingCashFlow: netInvesting,
    },
    financing: {
      ownerCapitalContributions: roundMoney(capitalContributions, currency),
      ownerWithdrawals: roundMoney(ownerWithdrawals, currency),
      loanProceeds: roundMoney(loanProceeds, currency),
      loanPrincipalRepayments: roundMoney(loanPrincipalRepayments, currency),
      interestPayments: roundMoney(interestPayments, currency),
      netFinancingCashFlow: netFinancing,
    },
    summary: {
      ledgerInitialized: ledgerAvailable,
      openingCash,
      totalInflows,
      totalOutflows,
      netCashMovement,
      closingCash,
    },
    generatedAt: new Date().toISOString(),
  };
}

async function getBalanceSheet(scope, asOfDate = new Date()) {
  const currency = scope.currency;
  const accounts = await accountingService.ensureDefaultChartOfAccounts(scope.businessId);

  const journalTotals = await JournalEntry.aggregate([
    {
      $match: {
        businessId: scope.businessId,
        status: 'POSTED',
        transactionDate: { $lte: asOfDate },
      },
    },
    { $unwind: '$lines' },
    {
      $group: {
        _id: '$lines.accountId',
        debit: { $sum: '$lines.debit' },
        credit: { $sum: '$lines.credit' },
      },
    },
  ]);

  const jeMap = new Map(journalTotals.map((j) => [String(j._id), j]));
  const postedEntriesCount = await JournalEntry.countDocuments({
    businessId: scope.businessId,
    status: 'POSTED',
    transactionDate: { $lte: asOfDate },
  });

  const assets = [];
  const liabilities = [];
  const equity = [];
  let revenueNet = 0;
  let expenseNet = 0;

  for (const acct of accounts) {
    const sums = jeMap.get(String(acct._id)) || { debit: 0, credit: 0 };
    const opening = Number(acct.openingBalance || 0);
    const bal =
      acct.normalBalance === 'DEBIT'
        ? roundMoney(opening + sums.debit - sums.credit, currency)
        : roundMoney(opening + sums.credit - sums.debit, currency);

    if (acct.type === 'ASSET') {
      assets.push({ code: acct.code, name: acct.name, subType: acct.subType, balance: bal });
    } else if (acct.type === 'LIABILITY') {
      liabilities.push({ code: acct.code, name: acct.name, subType: acct.subType, balance: bal });
    } else if (acct.type === 'EQUITY') {
      // Contra-equity drawings reduce total equity
      const signed = acct.subType === 'OWNER_WITHDRAWAL' ? -bal : bal;
      equity.push({ code: acct.code, name: acct.name, subType: acct.subType, balance: signed });
    } else if (acct.type === 'REVENUE') {
      revenueNet += acct.normalBalance === 'CREDIT' ? bal : -bal;
    } else if (acct.type === 'COGS' || acct.type === 'EXPENSE') {
      expenseNet += bal;
    }
  }

  const currentProfitOrLoss = roundMoney(revenueNet - expenseNet, currency);
  equity.push({
    code: '3999',
    name: 'Current Period Net Profit / (Loss)',
    subType: 'CURRENT_EARNINGS',
    balance: currentProfitOrLoss,
  });

  const totalAssets = roundMoney(assets.reduce((s, a) => s + a.balance, 0), currency);
  const totalLiabilities = roundMoney(liabilities.reduce((s, l) => s + l.balance, 0), currency);
  const totalEquity = roundMoney(equity.reduce((s, e) => s + e.balance, 0), currency);
  const liabilitiesPlusEquity = roundMoney(totalLiabilities + totalEquity, currency);
  const balanceDifference = roundMoney(totalAssets - liabilitiesPlusEquity, currency);

  return {
    currency,
    asOfDate,
    hasPostedLedgerEntries: postedEntriesCount > 0,
    postedEntriesCount,
    notice:
      postedEntriesCount === 0
        ? 'No general ledger journal entries have been posted yet. Post opening balances or transactions via /api/accounting to populate the balance sheet without fabrication.'
        : null,
    assets,
    liabilities,
    equity,
    totals: {
      totalAssets,
      totalLiabilities,
      totalEquity,
      liabilitiesPlusEquity,
      isBalanced: Math.abs(balanceDifference) < 0.02,
      balanceDifference,
    },
    generatedAt: new Date().toISOString(),
  };
}

async function getExpenseAnalytics(scope, range) {
  const currency = scope.currency;
  const match = {
    businessId: scope.businessId,
    status: 'APPROVED',
    date: { $gte: range.startDate, $lte: range.endDate },
    ...(scope.matchStore ? { storeId: scope.matchStore } : {}),
  };
  const bucket = getMongoDateBucket('$date', 'day', scope.timeZone);

  const [byCategory, byStore, byEmployee, trend, expenses, budgets, core] = await Promise.all([
    Expense.aggregate([
      { $match: match },
      { $group: { _id: '$category', total: { $sum: '$amount' }, count: { $sum: 1 }, avg: { $avg: '$amount' } } },
      { $sort: { total: -1 } },
    ]),
    Expense.aggregate([
      { $match: match },
      { $group: { _id: '$storeId', total: { $sum: '$amount' }, count: { $sum: 1 } } },
      { $lookup: { from: 'stores', localField: '_id', foreignField: '_id', as: 'store' } },
      { $unwind: { path: '$store', preserveNullAndEmptyArrays: true } },
      { $project: { storeId: '$_id', storeName: { $ifNull: ['$store.name', 'Unknown'] }, total: 1, count: 1 } },
      { $sort: { total: -1 } },
    ]),
    Expense.aggregate([
      { $match: match },
      { $group: { _id: '$recordedBy', total: { $sum: '$amount' }, count: { $sum: 1 } } },
      { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'user' } },
      { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
      {
        $project: {
          employeeId: '$_id',
          name: { $concat: [{ $ifNull: ['$user.firstName', ''] }, ' ', { $ifNull: ['$user.lastName', ''] }] },
          total: 1,
          count: 1,
        },
      },
      { $sort: { total: -1 } },
    ]),
    Expense.aggregate([
      { $match: match },
      { $group: { _id: bucket, total: { $sum: '$amount' }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]),
    Expense.find(match).select('category description amount date storeId').lean(),
    BusinessBudget.find({
      businessId: scope.businessId,
      budgetType: 'EXPENSE',
      status: 'ACTIVE',
      periodEnd: { $gte: range.startDate },
      periodStart: { $lte: range.endDate },
    }).lean(),
    computeCoreFinancialPeriodMetrics(scope, range.startDate, range.endDate),
  ]);

  const catAvgMap = new Map(byCategory.map((c) => [c._id, c.avg]));
  const anomalies = expenses
    .filter((e) => {
      const avg = catAvgMap.get(e.category) || 0;
      return avg > 0 && e.amount > avg * 2.5;
    })
    .map((e) => ({
      expenseId: e._id,
      category: e.category,
      description: e.description,
      amount: roundMoney(e.amount, currency),
      categoryAverage: roundMoney(catAvgMap.get(e.category), currency),
      date: e.date,
    }));

  const totalExpenses = roundMoney(byCategory.reduce((s, c) => s + c.total, 0), currency);
  const totalBudgeted = roundMoney(budgets.reduce((s, b) => s + (b.amount || 0), 0), currency);

  return {
    currency,
    summary: {
      totalExpenses,
      expenseCount: expenses.length,
      expenseToRevenueRatio: safePercentage(totalExpenses, core.netSales, 2),
      budgetedExpenses: totalBudgeted,
      budgetVariance: totalBudgeted > 0 ? roundMoney(totalBudgeted - totalExpenses, currency) : null,
    },
    byCategory: byCategory.map((c) => ({
      category: c._id,
      total: roundMoney(c.total, currency),
      count: c.count,
      sharePercent: safePercentage(c.total, totalExpenses, 2),
    })),
    byStore,
    byEmployee,
    trend: trend.map((t) => ({ period: t._id, total: roundMoney(t.total, currency), count: t.count })),
    anomalies,
    generatedAt: new Date().toISOString(),
  };
}

async function getProfitabilityMetrics(scope, range) {
  const currency = scope.currency;
  const [pnl, inv, bs] = await Promise.all([
    getProfitAndLoss(scope, range),
    computeInventorySnapshot(scope),
    getBalanceSheet(scope, range.endDate),
  ]);

  const grossProfit = pnl.statement.grossProfit;
  const netProfit = pnl.statement.netProfit;
  const netSales = pnl.statement.revenue.netSales;
  const totalAssets = bs.totals.totalAssets;
  const ownerEquity = bs.totals.totalEquity;

  return {
    currency,
    margins: {
      grossMargin: pnl.statement.grossProfitMargin,
      operatingMargin: pnl.statement.operatingMargin,
      netMargin: pnl.statement.netProfitMargin,
    },
    returnRatios: {
      gmroi: inv.valuationAtCost > 0 ? roundMoney(divSafe(grossProfit, inv.valuationAtCost, 2), currency) : 0,
      roaPercent: totalAssets > 0 ? safePercentage(netProfit, totalAssets, 2) : null,
      roiPercent: ownerEquity > 0 ? safePercentage(netProfit, ownerEquity, 2) : null,
      note:
        totalAssets <= 0 || ownerEquity <= 0
          ? 'ROA and ROI require General Ledger Asset & Equity balances.'
          : null,
    },
    profitBreakdown: {
      netSales,
      cogs: pnl.statement.directCosts.costOfGoodsSold,
      grossProfit,
      totalExpenses: pnl.statement.operatingExpenses.totalOperatingExpenses,
      netProfit,
    },
    generatedAt: new Date().toISOString(),
  };
}

module.exports = {
  getProfitAndLoss,
  getCashFlowStatement,
  getBalanceSheet,
  getExpenseAnalytics,
  getProfitabilityMetrics,
};
