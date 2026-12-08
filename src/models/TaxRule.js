const mongoose = require('mongoose');

const taxRuleSchema = new mongoose.Schema(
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
    jurisdiction: {
      type: String,
      default: 'NG',
      uppercase: true,
    },
    taxType: {
      type: String,
      enum: ['VAT', 'WHT', 'SALES_TAX', 'EXEMPT', 'ZERO_RATED', 'OTHER'],
      required: true,
    },
    rate: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
    },
    isDefault: {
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

taxRuleSchema.index({ businessId: 1, taxType: 1, isActive: 1 });

module.exports = mongoose.model('TaxRule', taxRuleSchema);
