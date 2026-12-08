const mongoose = require('mongoose');

const ACCOUNT_TYPES = ['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'COGS', 'EXPENSE'];
const ACCOUNT_SUBTYPES = [
  'CASH',
  'BANK',
  'INVENTORY',
  'ACCOUNTS_RECEIVABLE',
  'FIXED_ASSET',
  'OTHER_ASSET',
  'ACCOUNTS_PAYABLE',
  'UNPAID_EXPENSE',
  'LOAN',
  'TAX_PAYABLE',
  'TAX_INPUT',
  'OTHER_LIABILITY',
  'OWNER_CAPITAL',
  'RETAINED_EARNINGS',
  'OWNER_WITHDRAWAL',
  'SALES_REVENUE',
  'OTHER_INCOME',
  'SALES_DISCOUNT',
  'SALES_RETURN',
  'COGS',
  'OPERATING_EXPENSE',
  'FINANCE_COST',
  'DEPRECIATION',
  'TAX_EXPENSE',
];

const financialAccountSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      required: true,
      index: true,
    },
    storeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Store',
      default: null,
    },
    code: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    type: {
      type: String,
      enum: ACCOUNT_TYPES,
      required: true,
    },
    subType: {
      type: String,
      enum: ACCOUNT_SUBTYPES,
      required: true,
    },
    normalBalance: {
      type: String,
      enum: ['DEBIT', 'CREDIT'],
      required: true,
    },
    currency: {
      type: String,
      uppercase: true,
      default: 'NGN',
    },
    openingBalance: {
      type: Number,
      default: 0,
    },
    currentBalance: {
      type: Number,
      default: 0,
    },
    isSystem: {
      type: Boolean,
      default: false,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true },
);

financialAccountSchema.index({ businessId: 1, code: 1 }, { unique: true });
financialAccountSchema.index({ businessId: 1, type: 1, subType: 1 });

module.exports = mongoose.model('FinancialAccount', financialAccountSchema);
module.exports.ACCOUNT_TYPES = ACCOUNT_TYPES;
module.exports.ACCOUNT_SUBTYPES = ACCOUNT_SUBTYPES;
