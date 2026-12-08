// models/Expense.js
const mongoose = require('mongoose');

const expenseSchema = new mongoose.Schema(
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
    category: {
      type: String,
      required: true,
      // Common categories: rent, utilities, salaries, supplies, marketing,
      // transport, maintenance, taxes, inventory_purchase, software, logistics, other
    },
    customCategory: { type: String, trim: true },
    description: { type: String, required: true, trim: true },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'NGN', uppercase: true },
    date: { type: Date, required: true, index: true },
    paymentMethod: {
      type: String,
      enum: ['CASH', 'CARD', 'TRANSFER', 'MOBILE_MONEY', 'CREDIT', 'OTHER'],
      default: 'CASH',
    },
    evidenceType: {
      type: String,
      enum: ['NONE', 'RECEIPT_IMAGE', 'TRANSACTION_ID', 'INVOICE_NUMBER', 'DOCUMENT_URL'],
      default: 'NONE',
    },
    reference: String,  // receipt number, transaction ID, invoice number, etc.
    attachmentUrl: String,  // uploaded receipt image or document URL
    status: {
      type: String,
      enum: ['PENDING', 'APPROVED', 'REJECTED'],
      default: 'APPROVED',
      index: true,
    },
    recordedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    approvedAt: Date,
    notes: String,
  },
  { timestamps: true },
);

expenseSchema.index({ businessId: 1, date: -1 });
expenseSchema.index({ businessId: 1, storeId: 1, date: -1 });
expenseSchema.index({ businessId: 1, category: 1, date: -1 });
expenseSchema.index({ businessId: 1, status: 1, date: -1 });
expenseSchema.index({ businessId: 1, storeId: 1, status: 1, date: -1 });
expenseSchema.index({ businessId: 1, paymentMethod: 1, date: -1 });

module.exports = mongoose.model('Expense', expenseSchema);