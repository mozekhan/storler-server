// models/UsageCounter.js
const mongoose = require('mongoose');

const usageCounterSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      required: true,
      index: true,
    },
    periodStart: {
      type: Date,
      required: true,
    },
    periodEnd: {
      type: Date,
      required: true,
    },
    counters: {
      type: Map,
      of: Number,
      default: {},
      // Keys: products, stores, staff, warehouses, categories,
      // transactions_this_month, api_calls_today (etc.)
    },
  },
  { timestamps: true },
);

usageCounterSchema.index(
  { businessId: 1, periodStart: 1 },
  { unique: true },
);

module.exports = mongoose.model('UsageCounter', usageCounterSchema);