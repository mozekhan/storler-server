const mongoose = require('mongoose');

const customerPriceAgreementSchema = new mongoose.Schema(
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
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Customer',
      default: null,
      index: true,
    },
    customerGroupId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CustomerGroup',
      default: null,
      index: true,
    },
    scopeType: {
      type: String,
      enum: ['PRODUCT', 'CATEGORY', 'ALL'],
      default: 'PRODUCT',
    },
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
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
      default: '',
    },
    category: {
      type: String,
      trim: true,
      default: '',
    },
    agreementType: {
      type: String,
      enum: ['FIXED_PRICE', 'PERCENT_DISCOUNT', 'FIXED_DISCOUNT', 'PRICE_LIST'],
      required: true,
    },
    value: {
      type: Number,
      min: 0,
      default: 0,
    },
    priceListId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PriceList',
      default: null,
    },
    minQuantity: {
      type: Number,
      min: 0,
      default: 1,
    },
    startDate: {
      type: Date,
      default: null,
    },
    endDate: {
      type: Date,
      default: null,
    },
    contractReference: {
      type: String,
      trim: true,
      maxlength: 100,
      default: '',
    },
    notes: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
    priority: {
      type: Number,
      default: 10,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

customerPriceAgreementSchema.index({ businessId: 1, customerId: 1, isActive: 1, startDate: 1, endDate: 1 });
customerPriceAgreementSchema.index({ businessId: 1, customerGroupId: 1, isActive: 1, startDate: 1, endDate: 1 });
customerPriceAgreementSchema.index({ businessId: 1, productId: 1, isActive: 1 });

module.exports = mongoose.model('CustomerPriceAgreement', customerPriceAgreementSchema);
