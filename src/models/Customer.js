const mongoose = require('mongoose');

const customerSchema = new mongoose.Schema(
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
    name: {
      type: String,
      required: true,
      trim: true,
    },
    phone: {
      type: String,
      trim: true,
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
    },
    location: {
      city: String,
      state: String,
      address: String,
    },
    customerGroup: {
      type: String,
      enum: ['RETAIL', 'WHOLESALE', 'VIP', 'CORPORATE', 'OTHER'],
      default: 'RETAIL',
    },
    creditLimit: {
      type: Number,
      default: 0,
      min: 0,
    },
    currentBalance: {
      type: Number,
      default: 0,
      min: 0,
    },
    totalSpent: {
      type: Number,
      default: 0,
      min: 0,
    },
    orderCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    firstPurchaseAt: Date,
    lastPurchaseAt: Date,
    notes: String,
    isActive: {
      type: Boolean,
      default: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
  },
  { timestamps: true },
);

customerSchema.index({ businessId: 1, name: 1 });
customerSchema.index({ businessId: 1, phone: 1 });
customerSchema.index({ businessId: 1, customerGroup: 1 });
customerSchema.index({ businessId: 1, currentBalance: -1 });
customerSchema.index({ businessId: 1, lastPurchaseAt: -1 });

module.exports = mongoose.model('Customer', customerSchema);
