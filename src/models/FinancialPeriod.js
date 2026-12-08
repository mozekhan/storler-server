const mongoose = require('mongoose');

const financialPeriodSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    periodStart: {
      type: Date,
      required: true,
    },
    periodEnd: {
      type: Date,
      required: true,
    },
    status: {
      type: String,
      enum: ['OPEN', 'CLOSED'],
      default: 'OPEN',
    },
    closedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    closedAt: Date,
    auditHistory: [
      {
        action: { type: String, enum: ['OPENED', 'CLOSED', 'REOPENED'] },
        actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        reason: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true },
);

financialPeriodSchema.index({ businessId: 1, periodStart: 1, periodEnd: 1 });
financialPeriodSchema.index({ businessId: 1, status: 1 });

module.exports = mongoose.model('FinancialPeriod', financialPeriodSchema);
