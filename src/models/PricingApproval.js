const mongoose = require('mongoose');

const approvalItemSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    productName: { type: String, required: true },
    sku: { type: String, default: '' },
    variantSku: { type: String, default: '' },
    unitCode: { type: String, default: 'BASE' },
    quantity: { type: Number, required: true, min: 0.0001 },
    standardUnitPrice: { type: Number, required: true, min: 0 },
    resolvedUnitPrice: { type: Number, required: true, min: 0 },
    requestedUnitPrice: { type: Number, required: true, min: 0 },
    discountAmount: { type: Number, default: 0 },
    discountPercent: { type: Number, default: 0 },
    minPermittedPrice: { type: Number, default: null },
    costPrice: { type: Number, default: null },
    belowMinPrice: { type: Boolean, default: false },
    belowCost: { type: Boolean, default: false },
    violations: { type: [String], default: [] },
  },
  { _id: false }
);

const pricingApprovalSchema = new mongoose.Schema(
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
    requestedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    requestedByRole: {
      type: String,
      default: '',
    },
    contextType: {
      type: String,
      enum: ['POS_SALE', 'QUOTATION', 'ORDER'],
      default: 'POS_SALE',
    },
    referenceId: {
      type: String,
      default: null,
    },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Customer',
      default: null,
    },
    priceListId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PriceList',
      default: null,
    },
    currency: {
      type: String,
      default: 'NGN',
    },
    items: {
      type: [approvalItemSchema],
      required: true,
    },
    totalStandardAmount: { type: Number, default: 0 },
    totalRequestedAmount: { type: Number, default: 0 },
    totalDiscountAmount: { type: Number, default: 0 },
    reason: {
      type: String,
      required: [true, 'Approval reason is required'],
      trim: true,
      maxlength: 500,
    },
    status: {
      type: String,
      enum: ['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'CONSUMED'],
      default: 'PENDING',
      index: true,
    },
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
    reviewNotes: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
    rejectionReason: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
    approvalToken: {
      type: String,
      default: null,
      index: true,
    },
    consumedByTransactionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Transaction',
      default: null,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: true,
    },
  },
  { timestamps: true }
);

pricingApprovalSchema.index({ businessId: 1, status: 1, createdAt: -1 });
pricingApprovalSchema.index({ businessId: 1, storeId: 1, status: 1 });

module.exports = mongoose.model('PricingApproval', pricingApprovalSchema);
