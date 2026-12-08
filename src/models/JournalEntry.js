const mongoose = require('mongoose');

const journalLineSchema = new mongoose.Schema(
  {
    accountId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'FinancialAccount',
      required: true,
    },
    accountCode: { type: String, required: true },
    accountName: { type: String, required: true },
    accountType: { type: String, required: true },
    accountSubType: String,
    storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', default: null },
    debit: { type: Number, default: 0, min: 0 },
    credit: { type: Number, default: 0, min: 0 },
    memo: String,
  },
  { _id: true },
);

const journalEntrySchema = new mongoose.Schema(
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
    entryNumber: {
      type: String,
      required: true,
      trim: true,
    },
    transactionDate: {
      type: Date,
      required: true,
      default: Date.now,
    },
    description: {
      type: String,
      required: true,
      trim: true,
    },
    sourceType: {
      type: String,
      enum: [
        'SALE',
        'PAYMENT',
        'REFUND',
        'PURCHASE',
        'SUPPLIER_PAYMENT',
        'EXPENSE',
        'CAPITAL_CONTRIBUTION',
        'OWNER_WITHDRAWAL',
        'LOAN_PROCEEDS',
        'LOAN_REPAYMENT',
        'ASSET_PURCHASE',
        'ADJUSTMENT',
        'OPENING_BALANCE',
        'REVERSAL',
      ],
      required: true,
    },
    sourceId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    reference: String,
    currency: {
      type: String,
      uppercase: true,
      default: 'NGN',
    },
    totalDebit: { type: Number, required: true, min: 0 },
    totalCredit: { type: Number, required: true, min: 0 },
    lines: {
      type: [journalLineSchema],
      validate: {
        validator: (v) => Array.isArray(v) && v.length >= 2,
        message: 'Journal entry must contain at least 2 balanced lines',
      },
    },
    status: {
      type: String,
      enum: ['POSTED', 'REVERSED'],
      default: 'POSTED',
    },
    periodId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'FinancialPeriod',
    },
    reversedEntryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'JournalEntry',
      default: null,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    postedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true },
);

journalEntrySchema.pre('validate', function () {
  const debits = (this.lines || []).reduce((s, l) => s + Number(l.debit || 0), 0);
  const credits = (this.lines || []).reduce((s, l) => s + Number(l.credit || 0), 0);
  this.totalDebit = Math.round((debits + Number.EPSILON) * 100) / 100;
  this.totalCredit = Math.round((credits + Number.EPSILON) * 100) / 100;
  if (Math.abs(this.totalDebit - this.totalCredit) > 0.01) {
    throw new Error(
      `Journal entry does not balance: debits=${this.totalDebit}, credits=${this.totalCredit}`,
    );
  }
  if (this.totalDebit <= 0) {
    throw new Error('Journal entry total must be positive');
  }
});

journalEntrySchema.index({ businessId: 1, entryNumber: 1 }, { unique: true });
journalEntrySchema.index({ businessId: 1, transactionDate: -1 });
journalEntrySchema.index({ businessId: 1, sourceType: 1, sourceId: 1 });
journalEntrySchema.index({ businessId: 1, 'lines.accountId': 1, transactionDate: -1 });

module.exports = mongoose.model('JournalEntry', journalEntrySchema);
