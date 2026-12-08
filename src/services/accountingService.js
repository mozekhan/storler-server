const FinancialAccount = require('../models/FinancialAccount');
const JournalEntry = require('../models/JournalEntry');
const FinancialPeriod = require('../models/FinancialPeriod');
const Business = require('../models/Business');
const { AppError } = require('../middleware/errorHandler');
const { roundMoney } = require('../reporting/utils/money');

const DEFAULT_COA = [
  { code: '1000', name: 'Cash on Hand', type: 'ASSET', subType: 'CASH', normalBalance: 'DEBIT', isSystem: true },
  { code: '1010', name: 'Bank Account', type: 'ASSET', subType: 'BANK', normalBalance: 'DEBIT', isSystem: true },
  { code: '1100', name: 'Accounts Receivable', type: 'ASSET', subType: 'ACCOUNTS_RECEIVABLE', normalBalance: 'DEBIT', isSystem: true },
  { code: '1200', name: 'Inventory Asset', type: 'ASSET', subType: 'INVENTORY', normalBalance: 'DEBIT', isSystem: true },
  { code: '1300', name: 'Input VAT Recoverable', type: 'ASSET', subType: 'TAX_INPUT', normalBalance: 'DEBIT', isSystem: true },
  { code: '1500', name: 'Equipment & Fixed Assets', type: 'ASSET', subType: 'FIXED_ASSET', normalBalance: 'DEBIT', isSystem: true },
  { code: '2000', name: 'Accounts Payable', type: 'LIABILITY', subType: 'ACCOUNTS_PAYABLE', normalBalance: 'CREDIT', isSystem: true },
  { code: '2100', name: 'VAT / Tax Payable', type: 'LIABILITY', subType: 'TAX_PAYABLE', normalBalance: 'CREDIT', isSystem: true },
  { code: '2200', name: 'Accrued / Unpaid Expenses', type: 'LIABILITY', subType: 'UNPAID_EXPENSE', normalBalance: 'CREDIT', isSystem: true },
  { code: '2500', name: 'Loans Payable', type: 'LIABILITY', subType: 'LOAN', normalBalance: 'CREDIT', isSystem: true },
  { code: '3000', name: 'Owner Capital', type: 'EQUITY', subType: 'OWNER_CAPITAL', normalBalance: 'CREDIT', isSystem: true },
  { code: '3100', name: 'Retained Earnings', type: 'EQUITY', subType: 'RETAINED_EARNINGS', normalBalance: 'CREDIT', isSystem: true },
  { code: '3200', name: 'Owner Withdrawals / Drawings', type: 'EQUITY', subType: 'OWNER_WITHDRAWAL', normalBalance: 'DEBIT', isSystem: true },
  { code: '4000', name: 'Sales Revenue', type: 'REVENUE', subType: 'SALES_REVENUE', normalBalance: 'CREDIT', isSystem: true },
  { code: '4050', name: 'Sales Discounts', type: 'REVENUE', subType: 'SALES_DISCOUNT', normalBalance: 'DEBIT', isSystem: true },
  { code: '4060', name: 'Sales Returns', type: 'REVENUE', subType: 'SALES_RETURN', normalBalance: 'DEBIT', isSystem: true },
  { code: '4100', name: 'Other Operating Income', type: 'REVENUE', subType: 'OTHER_INCOME', normalBalance: 'CREDIT', isSystem: true },
  { code: '5000', name: 'Cost of Goods Sold (COGS)', type: 'COGS', subType: 'COGS', normalBalance: 'DEBIT', isSystem: true },
  { code: '6000', name: 'Operating Expenses', type: 'EXPENSE', subType: 'OPERATING_EXPENSE', normalBalance: 'DEBIT', isSystem: true },
  { code: '6100', name: 'Finance & Interest Expense', type: 'EXPENSE', subType: 'FINANCE_COST', normalBalance: 'DEBIT', isSystem: true },
  { code: '6200', name: 'Depreciation Expense', type: 'EXPENSE', subType: 'DEPRECIATION', normalBalance: 'DEBIT', isSystem: true },
  { code: '6900', name: 'Income Tax Expense', type: 'EXPENSE', subType: 'TAX_EXPENSE', normalBalance: 'DEBIT', isSystem: true },
];

async function ensureDefaultChartOfAccounts(businessId) {
  const existingCount = await FinancialAccount.countDocuments({ businessId });
  if (existingCount > 0) {
    return FinancialAccount.find({ businessId, isActive: true }).sort({ code: 1 }).lean();
  }
  const biz = await Business.findById(businessId).select('currency').lean();
  const currency = biz?.currency || 'NGN';

  await FinancialAccount.bulkWrite(
    DEFAULT_COA.map((acct) => ({
      updateOne: {
        filter: { businessId, code: acct.code },
        update: { $setOnInsert: { ...acct, businessId, currency, openingBalance: 0, currentBalance: 0 } },
        upsert: true,
      },
    })),
  );
  return FinancialAccount.find({ businessId, isActive: true }).sort({ code: 1 }).lean();
}

async function assertPeriodOpen(businessId, transactionDate) {
  const closedPeriod = await FinancialPeriod.findOne({
    businessId,
    status: 'CLOSED',
    periodStart: { $lte: transactionDate },
    periodEnd: { $gte: transactionDate },
  }).lean();
  if (closedPeriod) {
    throw new AppError(
      `Accounting period "${closedPeriod.name}" is closed; post an adjusting entry in an open period instead.`,
      400,
    );
  }
}

async function postJournalEntry({
  businessId,
  storeId = null,
  transactionDate = new Date(),
  description,
  sourceType,
  sourceId = null,
  reference = null,
  lines = [],
  createdBy = null,
}) {
  if (!businessId || !description || !sourceType || !Array.isArray(lines) || lines.length < 2) {
    throw new AppError('Journal entry requires businessId, description, sourceType, and at least 2 lines', 400);
  }

  const txDate = new Date(transactionDate);
  await assertPeriodOpen(businessId, txDate);
  await ensureDefaultChartOfAccounts(businessId);

  const biz = await Business.findById(businessId).select('currency').lean();
  const currency = biz?.currency || 'NGN';

  const resolvedLines = [];
  let totalDebit = 0;
  let totalCredit = 0;

  for (const l of lines) {
    const debit = roundMoney(l.debit || 0, currency);
    const credit = roundMoney(l.credit || 0, currency);
    if (debit < 0 || credit < 0 || (debit === 0 && credit === 0)) {
      throw new AppError('Each journal line must have a non-negative debit or credit amount', 400);
    }
    let account = null;
    if (l.accountId) {
      account = await FinancialAccount.findOne({ _id: l.accountId, businessId });
    } else if (l.accountCode) {
      account = await FinancialAccount.findOne({ code: l.accountCode.toUpperCase(), businessId });
    } else if (l.subType) {
      account = await FinancialAccount.findOne({ subType: l.subType, businessId });
    }
    if (!account) {
      throw new AppError(`Financial account not found for line (${l.accountCode || l.subType || l.accountId})`, 404);
    }

    totalDebit += debit;
    totalCredit += credit;
    resolvedLines.push({
      accountId: account._id,
      accountCode: account.code,
      accountName: account.name,
      accountType: account.type,
      accountSubType: account.subType,
      storeId: l.storeId || storeId || null,
      debit,
      credit,
      memo: l.memo || '',
      _normalBalance: account.normalBalance,
    });
  }

  if (Math.abs(roundMoney(totalDebit - totalCredit, currency)) > 0.01) {
    throw new AppError(
      `Double-entry violation: debits (${roundMoney(totalDebit, currency)}) != credits (${roundMoney(totalCredit, currency)})`,
      400,
    );
  }

  const count = await JournalEntry.countDocuments({ businessId });
  const entryNumber = `JE-${txDate.getUTCFullYear()}-${String(count + 1).padStart(6, '0')}`;

  const entry = await JournalEntry.create({
    businessId,
    storeId,
    entryNumber,
    transactionDate: txDate,
    description,
    sourceType,
    sourceId,
    reference,
    currency,
    totalDebit: roundMoney(totalDebit, currency),
    totalCredit: roundMoney(totalCredit, currency),
    lines: resolvedLines.map(({ _normalBalance, ...rest }) => rest),
    status: 'POSTED',
    createdBy,
    postedAt: new Date(),
  });

  // Update cached currentBalance on FinancialAccounts respecting normalBalance
  for (const line of resolvedLines) {
    const delta =
      line._normalBalance === 'DEBIT'
        ? roundMoney(line.debit - line.credit, currency)
        : roundMoney(line.credit - line.debit, currency);
    await FinancialAccount.updateOne(
      { _id: line.accountId, businessId },
      { $inc: { currentBalance: delta } },
    );
  }

  return entry;
}

async function reverseJournalEntry(businessId, entryId, userId, reason = 'Manual reversal') {
  const original = await JournalEntry.findOne({ _id: entryId, businessId });
  if (!original) throw new AppError('Journal entry not found', 404);
  if (original.status === 'REVERSED') {
    throw new AppError('Journal entry has already been reversed', 400);
  }

  const reversal = await postJournalEntry({
    businessId,
    storeId: original.storeId,
    transactionDate: new Date(),
    description: `REVERSAL of ${original.entryNumber}: ${reason}`,
    sourceType: 'REVERSAL',
    sourceId: original._id,
    reference: original.entryNumber,
    createdBy: userId,
    lines: original.lines.map((l) => ({
      accountId: l.accountId,
      storeId: l.storeId,
      debit: l.credit,
      credit: l.debit,
      memo: `Reverse ${l.memo || original.entryNumber}`,
    })),
  });

  original.status = 'REVERSED';
  original.reversedEntryId = reversal._id;
  await original.save();

  return { original, reversal };
}

async function autoPostSalePayment({ businessId, storeId, transaction, payment, method, userId }) {
  const total = Number(transaction?.totalAmount || 0);
  if (total <= 0) return null;
  const tax = Number(transaction?.taxTotal || 0);
  const netRevenue = Math.max(0, roundMoney(total - tax));
  const cogs = Number(transaction?.costTotal || 0);

  const debitSubType =
    method === 'CREDIT'
      ? 'ACCOUNTS_RECEIVABLE'
      : method === 'CASH'
        ? 'CASH'
        : 'BANK';

  const lines = [
    { subType: debitSubType, debit: total, memo: `${transaction.transactionNumber} (${method})` },
    ...(netRevenue > 0 ? [{ subType: 'SALES_REVENUE', credit: netRevenue, memo: 'Sales revenue' }] : []),
    ...(tax > 0 ? [{ subType: 'TAX_PAYABLE', credit: tax, memo: 'Output VAT collected' }] : []),
  ];
  if (cogs > 0) {
    lines.push(
      { subType: 'COGS', debit: cogs, memo: 'COGS recognized' },
      { subType: 'INVENTORY', credit: cogs, memo: 'Inventory reduced on sale' },
    );
  }
  return postJournalEntry({
    businessId,
    storeId,
    transactionDate: payment?.processedAt || new Date(),
    description: `Sale ${transaction.transactionNumber} (${method})`,
    sourceType: 'SALE',
    sourceId: transaction._id,
    reference: payment?.paymentNumber || transaction.transactionNumber,
    lines,
    createdBy: userId,
  });
}

async function autoPostExpense({ businessId, storeId, expense, userId }) {
  const amt = Number(expense?.amount || 0);
  if (amt <= 0) return null;
  const creditSubType =
    expense.paymentMethod === 'CREDIT'
      ? 'UNPAID_EXPENSE'
      : expense.paymentMethod === 'CASH'
        ? 'CASH'
        : 'BANK';
  return postJournalEntry({
    businessId,
    storeId,
    transactionDate: expense.date || new Date(),
    description: `Expense (${expense.category}): ${expense.description}`,
    sourceType: 'EXPENSE',
    sourceId: expense._id,
    reference: expense.reference,
    lines: [
      { subType: 'OPERATING_EXPENSE', debit: amt, memo: expense.category },
      { subType: creditSubType, credit: amt, memo: expense.paymentMethod },
    ],
    createdBy: userId,
  });
}

async function autoPostPurchaseReceipt({ businessId, storeId, po, userId }) {
  const total = Number(po?.totalAmount || 0);
  if (total <= 0) return null;
  const tax = Number(po.taxTotal || 0);
  const invCost = Math.max(0, roundMoney(total - tax));
  return postJournalEntry({
    businessId,
    storeId,
    transactionDate: po.receivedAt || new Date(),
    description: `Purchase Received ${po.poNumber}`,
    sourceType: 'PURCHASE',
    sourceId: po._id,
    reference: po.poNumber,
    lines: [
      ...(invCost > 0 ? [{ subType: 'INVENTORY', debit: invCost, memo: `Inventory ${po.poNumber}` }] : []),
      ...(tax > 0 ? [{ subType: 'TAX_INPUT', debit: tax, memo: `Input VAT ${po.poNumber}` }] : []),
      { subType: 'ACCOUNTS_PAYABLE', credit: total, memo: 'Supplier payable' },
    ],
    createdBy: userId,
  });
}

module.exports = {
  DEFAULT_COA,
  ensureDefaultChartOfAccounts,
  postJournalEntry,
  reverseJournalEntry,
  autoPostSalePayment,
  autoPostExpense,
  autoPostPurchaseReceipt,
};
