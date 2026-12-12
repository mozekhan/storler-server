const mongoose = require('mongoose');

const PRICING_METHODS = [
  'FIXED',
  'NEGOTIABLE',
  'MULTI_LIST',
  'TIERED',
  'CUSTOMER_SPECIFIC',
  'PROMOTIONAL',
  'VARIANT',
  'MULTI_UNIT',
  'HYBRID',
];

const NEGOTIATION_MODES = ['DISABLED', 'CONTROLLED', 'FLEXIBLE_WITH_APPROVAL'];
const STACKING_MODES = ['PRIORITY_FIRST', 'BEST_PRICE', 'STACK_ALL', 'EXCLUSIVE'];
const ROUNDING_MODES = ['HALF_UP', 'HALF_EVEN', 'UP', 'DOWN'];

const roleLimitSchema = new mongoose.Schema(
  {
    role: { type: String, required: true, trim: true },
    maxDiscountPercent: { type: Number, min: 0, max: 100, default: 0 },
    maxDiscountAmount: { type: Number, min: 0, default: null },
    canSellBelowMinPrice: { type: Boolean, default: false },
    canSellBelowCost: { type: Boolean, default: false },
    requiresApprovalAbovePercent: { type: Number, min: 0, max: 100, default: 0 },
  },
  { _id: false }
);

const DEFAULT_ROLE_LIMITS = [
  { role: 'BUSINESS_OWNER', maxDiscountPercent: 100, maxDiscountAmount: null, canSellBelowMinPrice: true, canSellBelowCost: true, requiresApprovalAbovePercent: 100 },
  { role: 'SUPER_ADMIN', maxDiscountPercent: 100, maxDiscountAmount: null, canSellBelowMinPrice: true, canSellBelowCost: true, requiresApprovalAbovePercent: 100 },
  { role: 'ADMIN', maxDiscountPercent: 50, maxDiscountAmount: null, canSellBelowMinPrice: true, canSellBelowCost: false, requiresApprovalAbovePercent: 50 },
  { role: 'SALES_MANAGER', maxDiscountPercent: 25, maxDiscountAmount: null, canSellBelowMinPrice: false, canSellBelowCost: false, requiresApprovalAbovePercent: 25 },
  { role: 'FINANCE_MANAGER', maxDiscountPercent: 25, maxDiscountAmount: null, canSellBelowMinPrice: false, canSellBelowCost: false, requiresApprovalAbovePercent: 25 },
  { role: 'SALES_ATTENDANT', maxDiscountPercent: 5, maxDiscountAmount: null, canSellBelowMinPrice: false, canSellBelowCost: false, requiresApprovalAbovePercent: 5 },
  { role: 'FINANCE_CASHIER', maxDiscountPercent: 0, maxDiscountAmount: 0, canSellBelowMinPrice: false, canSellBelowCost: false, requiresApprovalAbovePercent: 0 },
];

const pricingSettingsSchema = new mongoose.Schema(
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
      index: true,
    },
    defaultPricingMethod: {
      type: String,
      enum: PRICING_METHODS,
      default: 'FIXED',
    },
    defaultPriceListId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PriceList',
      default: null,
    },
    enabledMethods: {
      type: [String],
      enum: PRICING_METHODS,
      default: ['FIXED', 'NEGOTIABLE', 'MULTI_LIST', 'TIERED', 'CUSTOMER_SPECIFIC', 'PROMOTIONAL', 'VARIANT', 'MULTI_UNIT'],
    },
    negotiation: {
      mode: {
        type: String,
        enum: NEGOTIATION_MODES,
        default: 'CONTROLLED',
      },
      requireReason: { type: Boolean, default: true },
      allowPriceIncrease: { type: Boolean, default: true },
      roleLimits: {
        type: [roleLimitSchema],
        default: () => DEFAULT_ROLE_LIMITS,
      },
    },
    minimumPricePolicy: {
      enforceMinSellingPrice: { type: Boolean, default: true },
      enforceMinMarginPercent: { type: Boolean, default: false },
      minMarginPercent: { type: Number, min: 0, max: 100, default: 0 },
      blockBelowCost: { type: Boolean, default: true },
    },
    discountStacking: {
      mode: {
        type: String,
        enum: STACKING_MODES,
        default: 'PRIORITY_FIRST',
      },
      priorityOrder: {
        type: [String],
        default: ['CUSTOMER_AGREEMENT', 'PRICE_LIST', 'QUANTITY_TIER', 'PROMOTION', 'NEGOTIATED'],
      },
      maxCombinedDiscountPercent: { type: Number, min: 0, max: 100, default: 50 },
    },
    quantityPricing: {
      enabled: { type: Boolean, default: true },
      evaluationScope: {
        type: String,
        enum: ['PER_LINE', 'PER_PRODUCT', 'PER_ORDER'],
        default: 'PER_LINE',
      },
      allowMixedProductBundles: { type: Boolean, default: true },
    },
    customerPricing: {
      enabled: { type: Boolean, default: true },
      autoApplyOnSelect: { type: Boolean, default: true },
    },
    promotionalPricing: {
      enabled: { type: Boolean, default: true },
    },
    taxConfig: {
      defaultTaxRuleId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'TaxRule',
        default: null,
      },
      taxInclusive: { type: Boolean, default: false },
      applyTaxAfterDiscount: { type: Boolean, default: true },
      roundingMode: {
        type: String,
        enum: ROUNDING_MODES,
        default: 'HALF_UP',
      },
      decimalPlaces: { type: Number, min: 0, max: 4, default: 2 },
    },
    currency: {
      type: String,
      default: 'NGN',
      uppercase: true,
      trim: true,
    },
    approvalConfig: {
      approvalExpiryMinutes: { type: Number, min: 5, max: 10080, default: 60 },
      notifyRoles: {
        type: [String],
        default: ['BUSINESS_OWNER', 'ADMIN', 'SALES_MANAGER', 'FINANCE_MANAGER'],
      },
      autoApproveWithinRoleLimit: { type: Boolean, default: true },
    },
    configVersion: {
      type: Number,
      default: 1,
      min: 1,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

pricingSettingsSchema.index({ businessId: 1, storeId: 1 }, { unique: true });

pricingSettingsSchema.statics.PRICING_METHODS = PRICING_METHODS;
pricingSettingsSchema.statics.NEGOTIATION_MODES = NEGOTIATION_MODES;
pricingSettingsSchema.statics.STACKING_MODES = STACKING_MODES;
pricingSettingsSchema.statics.DEFAULT_ROLE_LIMITS = DEFAULT_ROLE_LIMITS;

module.exports = mongoose.model('PricingSettings', pricingSettingsSchema);
