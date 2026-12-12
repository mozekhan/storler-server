const mongoose = require('mongoose');

const sellingUnitSchema = new mongoose.Schema(
  {
    code: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      maxlength: 30,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 60,
    },
    conversionFactor: {
      type: Number,
      required: true,
      min: [0.0001, 'Conversion factor must be greater than 0'],
      default: 1,
    },
    barcode: { type: String, trim: true, default: null },
    skuSuffix: { type: String, trim: true, default: null },
    standardPrice: { type: Number, min: 0, required: true },
    minSellingPrice: { type: Number, min: 0, default: null },
    isDefault: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
  },
  { _id: false }
);

const variantPricingSchema = new mongoose.Schema(
  {
    variantSku: {
      type: String,
      required: true,
      trim: true,
    },
    variantLabel: {
      type: String,
      trim: true,
      default: '',
    },
    standardPrice: { type: Number, min: 0, required: true },
    costPrice: { type: Number, min: 0, default: null },
    minSellingPrice: { type: Number, min: 0, default: null },
    isActive: { type: Boolean, default: true },
  },
  { _id: false }
);

const productPricingSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      required: true,
      index: true,
    },
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
      required: true,
      index: true,
    },
    storeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Store',
      default: null,
      index: true,
    },
    pricingMode: {
      type: String,
      enum: ['INHERIT_BUSINESS', 'FIXED', 'NEGOTIABLE', 'MULTI_LIST', 'TIERED', 'HYBRID'],
      default: 'INHERIT_BUSINESS',
    },
    standardPrice: {
      type: Number,
      required: true,
      min: [0, 'Standard price cannot be negative'],
    },
    minSellingPrice: {
      type: Number,
      min: 0,
      default: null,
    },
    maxDiscountPercent: {
      type: Number,
      min: 0,
      max: 100,
      default: null,
    },
    minMarginPercent: {
      type: Number,
      min: 0,
      max: 100,
      default: null,
    },
    negotiationModeOverride: {
      type: String,
      enum: ['INHERIT', 'DISABLED', 'CONTROLLED', 'FLEXIBLE_WITH_APPROVAL'],
      default: 'INHERIT',
    },
    taxRuleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TaxRule',
      default: null,
    },
    taxInclusiveOverride: {
      type: Boolean,
      default: null,
    },
    allowPromotions: { type: Boolean, default: true },
    allowQuantityTiers: { type: Boolean, default: true },
    allowCustomerPricing: { type: Boolean, default: true },
    allowDiscountStacking: { type: Boolean, default: null },
    baseUnit: {
      code: { type: String, trim: true, uppercase: true, default: 'UNIT' },
      name: { type: String, trim: true, default: 'Unit' },
    },
    sellingUnits: {
      type: [sellingUnitSchema],
      default: [],
    },
    variantPricing: {
      type: [variantPricingSchema],
      default: [],
    },
    promotionalPrice: {
      price: { type: Number, min: 0, default: null },
      startDate: { type: Date, default: null },
      endDate: { type: Date, default: null },
      label: { type: String, trim: true, default: '' },
      isActive: { type: Boolean, default: false },
    },
    effectiveFrom: { type: Date, default: null },
    effectiveTo: { type: Date, default: null },
    isActive: { type: Boolean, default: true },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

productPricingSchema.index({ businessId: 1, productId: 1, storeId: 1 }, { unique: true });

module.exports = mongoose.model('ProductPricing', productPricingSchema);
