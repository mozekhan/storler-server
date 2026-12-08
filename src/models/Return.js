const mongoose = require('mongoose');

const returnItemSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    sku: String,
    name: String,
    category: String,
    quantity: { type: Number, required: true, min: 1 },
    unitPrice: { type: Number, default: 0, min: 0 },
    unitCost: { type: Number, default: 0, min: 0 },
    refundAmount: { type: Number, default: 0, min: 0 },
    taxAmount: { type: Number, default: 0, min: 0 },
    restocked: { type: Boolean, default: true },
    condition: {
      type: String,
      enum: ['GOOD', 'DAMAGED', 'DEFECTIVE', 'EXPIRED'],
      default: 'GOOD',
    },
  },
  { _id: true },
);

const returnSchema = new mongoose.Schema(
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
    returnNumber: {
      type: String,
      required: true,
      trim: true,
    },
    returnType: {
      type: String,
      enum: ['CUSTOMER_RETURN', 'SUPPLIER_RETURN', 'EXCHANGE', 'WARRANTY_CLAIM'],
      default: 'CUSTOMER_RETURN',
    },
    transactionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Transaction',
    },
    purchaseOrderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PurchaseOrder',
    },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Customer',
    },
    supplierId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Supplier',
    },
    items: [returnItemSchema],
    totalRefundAmount: { type: Number, default: 0, min: 0 },
    totalTaxReversed: { type: Number, default: 0, min: 0 },
    refundMethod: {
      type: String,
      enum: ['CASH', 'CARD', 'TRANSFER', 'MOBILE_MONEY', 'STORE_CREDIT', 'NONE'],
      default: 'CASH',
    },
    reason: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      enum: ['PENDING', 'COMPLETED', 'REJECTED'],
      default: 'COMPLETED',
    },
    processedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    processedAt: { type: Date, default: Date.now },
    notes: String,
  },
  { timestamps: true },
);

returnSchema.index({ businessId: 1, returnNumber: 1 }, { unique: true });
returnSchema.index({ businessId: 1, storeId: 1, processedAt: -1 });
returnSchema.index({ businessId: 1, returnType: 1, processedAt: -1 });
returnSchema.index({ transactionId: 1 });

module.exports = mongoose.model('Return', returnSchema);
