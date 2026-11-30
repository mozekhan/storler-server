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
      // transport, maintenance, taxes, other
    },
    description: { type: String, required: true, trim: true },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'NGN', uppercase: true },
    date: { type: Date, required: true, index: true },
    paymentMethod: {
      type: String,
      enum: ['CASH', 'CARD', 'TRANSFER', 'MOBILE_MONEY', 'CREDIT', 'OTHER'],
      default: 'CASH',
    },
    reference: String,  // receipt number, invoice, etc.
    attachmentUrl: String,  // receipt image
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

module.exports = mongoose.model('Expense', expenseSchema);