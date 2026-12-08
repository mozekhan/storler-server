const mongoose = require('mongoose');

const supplierSchema = new mongoose.Schema(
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
    contactName: String,
    phone: String,
    email: { type: String, lowercase: true, trim: true },
    address: String,
    taxId: String,
    paymentTermsDays: {
      type: Number,
      default: 30,
      min: 0,
    },
    averageLeadTimeDays: {
      type: Number,
      default: 7,
      min: 0,
    },
    currentBalance: {
      type: Number,
      default: 0,
      min: 0,
    },
    totalPurchased: {
      type: Number,
      default: 0,
      min: 0,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    notes: String,
  },
  { timestamps: true },
);

supplierSchema.index({ businessId: 1, name: 1 });
supplierSchema.index({ businessId: 1, currentBalance: -1 });

module.exports = mongoose.model('Supplier', supplierSchema);
