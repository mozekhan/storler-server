const mongoose = require('mongoose');

const quantityTierSchema = new mongoose.Schema(
  {
    minQty: {
      type: Number,
      required: true,
      min: [0.0001, 'Minimum quantity must be greater than 0'],
    },
    maxQty: {
      type: Number,
      default: null, // null = unlimited
    },
    unitPrice: {
      type: Number,
      min: 0,
      default: null,
    },
    discountPercent: {
      type: Number,
      min: 0,
      max: 100,
      default: null,
    },
  },
  { _id: false }
);

const productPriceSchema = new mongoose.Schema(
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
    priceListId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PriceList',
      default: null,
      index: true,
    },
    storeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Store',
      default: null,
      index: true,
    },
    variantSku: {
      type: String,
      trim: true,
      default: '',
    },
    unitCode: {
      type: String,
      trim: true,
      uppercase: true,
      default: 'BASE',
    },
    unitPrice: {
      type: Number,
      required: true,
      min: [0, 'Unit price cannot be negative'],
    },
    minPrice: {
      type: Number,
      min: 0,
      default: null,
    },
    currency: {
      type: String,
      default: 'NGN',
      uppercase: true,
      trim: true,
    },
    quantityTiers: {
      type: [quantityTierSchema],
      default: [],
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

// Prevent duplicate price entries for the same product + priceList + variant + unit + store
productPriceSchema.index(
  { businessId: 1, productId: 1, priceListId: 1, variantSku: 1, unitCode: 1, storeId: 1 },
  { unique: true }
);
productPriceSchema.index({ businessId: 1, productId: 1, isActive: 1 });

module.exports = mongoose.model('ProductPrice', productPriceSchema);
