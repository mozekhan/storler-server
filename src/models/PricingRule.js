const mongoose = require('mongoose');

const pricingRuleSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: [true, 'Rule name is required'],
      trim: true,
      maxlength: 140,
    },
    code: {
      type: String,
      trim: true,
      uppercase: true,
      maxlength: 60,
      default: '',
    },
    description: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
    ruleType: {
      type: String,
      enum: ['PROMOTION', 'QUANTITY_TIER', 'ORDER_THRESHOLD', 'MIXED_BUNDLE', 'CATEGORY_DISCOUNT'],
      required: true,
      default: 'PROMOTION',
    },
    storeIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Store' }],
    priceListIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'PriceList' }],
    customerGroupIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'CustomerGroup' }],
    productIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Product' }],
    categories: [{ type: String, trim: true }],
    conditions: {
      minQuantity: { type: Number, min: 0, default: null },
      maxQuantity: { type: Number, min: 0, default: null },
      minOrderAmount: { type: Number, min: 0, default: null },
      minDistinctProducts: { type: Number, min: 0, default: null },
      daysOfWeek: { type: [Number], default: [] }, // 0=Sun..6=Sat
      startTime: { type: String, default: null }, // "HH:mm"
      endTime: { type: String, default: null },   // "HH:mm"
    },
    action: {
      discountType: {
        type: String,
        enum: ['PERCENT', 'FIXED_AMOUNT', 'FIXED_UNIT_PRICE'],
        required: true,
        default: 'PERCENT',
      },
      value: {
        type: Number,
        required: true,
        min: 0,
      },
      maxDiscountAmount: {
        type: Number,
        min: 0,
        default: null,
      },
    },
    priority: { type: Number, default: 100 },
    stackable: { type: Boolean, default: true },
    exclusive: { type: Boolean, default: false },
    startDate: { type: Date, default: null },
    endDate: { type: Date, default: null },
    usageLimit: { type: Number, min: 0, default: null },
    usageCount: { type: Number, min: 0, default: 0 },
    isActive: { type: Boolean, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

pricingRuleSchema.index({ businessId: 1, isActive: 1, priority: 1 });
pricingRuleSchema.index({ businessId: 1, startDate: 1, endDate: 1 });

module.exports = mongoose.model('PricingRule', pricingRuleSchema);
