const mongoose = require('mongoose');

const creditPaymentSchema = new mongoose.Schema(
  {
    amount: { type: Number, required: true, min: 0 },
    method: {
      type: String,
      enum: ['CASH', 'CARD', 'TRANSFER', 'MOBILE_MONEY', 'OTHER'],
      default: 'CASH',
    },
    reference: String,
    paidAt: { type: Date, default: Date.now },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    notes: String,
  },
  { _id: true },
);

const creditLedgerSchema = new mongoose.Schema(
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
      required: true,
      index: true,
    },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Customer',
      required: true,
      index: true,
    },
    transactionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Transaction',
    },
    invoiceNumber: {
      type: String,
      trim: true,
    },
    currency: {
      type: String,
      uppercase: true,
      default: 'NGN',
    },
    originalAmount: {
      type: Number,
      required: true,
      min: 0,
    },
    amountPaid: {
      type: Number,
      default: 0,
      min: 0,
    },
    balanceDue: {
      type: Number,
      required: true,
      min: 0,
    },
    issuedAt: {
      type: Date,
      default: Date.now,
    },
    dueDate: {
      type: Date,
      required: true,
    },
    status: {
      type: String,
      enum: ['OPEN', 'PARTIAL', 'PAID', 'OVERDUE', 'WRITTEN_OFF'],
      default: 'OPEN',
      index: true,
    },
    payments: [creditPaymentSchema],
    issuedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    notes: String,
  },
  { timestamps: true },
);

creditLedgerSchema.index({ businessId: 1, status: 1, dueDate: 1 });
creditLedgerSchema.index({ businessId: 1, customerId: 1, status: 1 });
creditLedgerSchema.index({ businessId: 1, storeId: 1, createdAt: -1 });

module.exports = mongoose.model('CreditLedger', creditLedgerSchema);
