const mongoose = require("mongoose");

const storeSchema = new mongoose.Schema({
  businessId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Business",
    required: true,
    index: true,
  },
  name: {
    type: String,
    required: true,
    trim: true,
  },
  code: {
    type: String,
    required: true,
    uppercase: true,
    trim: true,
  },
  address: {
    street: String,
    city: String,
    state: String,
    country: String,
    zipCode: String,
  },
  phone: String,
  email: String,
  taxRate: {
    type: Number,
    default: 0,
    min: 0,
    max: 100,
  },
  currency: {
    type: String,
    default: "USD",
  },
  timezone: {
    type: String,
    default: "UTC",
  },
  receiptFooter: String,
  receiptSettings: {
    paperSize: { type: String, enum: ['58mm', '80mm', 'A4'] },
    showLogo: Boolean,
    showQrCode: Boolean,
    showCustomerDetails: Boolean,
    showTaxBreakdown: Boolean,
    showDiscounts: Boolean,
  },
  isActive: {
    type: Boolean,
    default: true,
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
});

storeSchema.index({ businessId: 1, code: 1 }, { unique: true });

module.exports = mongoose.model("Store", storeSchema);
