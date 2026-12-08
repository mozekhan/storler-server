const mongoose = require('mongoose');

const businessBudgetSchema = new mongoose.Schema(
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
    budgetName: {
      type: String,
      required: true,
      trim: true,
    },
    budgetType: {
      type: String,
      enum: ['REVENUE', 'EXPENSE', 'PURCHASE', 'INVENTORY', 'PAYROLL', 'MARKETING', 'PROFIT'],
      required: true,
    },
    category: {
      type: String,
      trim: true,
      default: 'ALL',
    },
    periodStart: {
      type: Date,
      required: true,
    },
    periodEnd: {
      type: Date,
      required: true,
    },
    amount: {
      type: Number,
      required: true,
      min: 0,
    },
    currency: {
      type: String,
      uppercase: true,
      default: 'NGN',
    },
    status: {
      type: String,
      enum: ['ACTIVE', 'ARCHIVED'],
      default: 'ACTIVE',
    },
    notes: String,
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

businessBudgetSchema.index({ businessId: 1, periodStart: 1, periodEnd: 1 });
businessBudgetSchema.index({ businessId: 1, budgetType: 1, status: 1 });

module.exports = mongoose.model('BusinessBudget', businessBudgetSchema);
