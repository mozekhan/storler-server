const mongoose = require("mongoose");

const transactionItemSchema = new mongoose.Schema({
  businessId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Business",
    required: true,
    index: true,
  },
  storeId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Store",
  },
  transactionId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Transaction",
    required: true,
  },
  productId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Product",
    required: true,
  },
  variantSku: String,
  sku: {
    type: String,
    required: true,
  },
  name: {
    type: String,
    required: true,
  },
  quantity: {
    type: Number,
    required: true,
    min: 0,
  },
  unitPrice: {
    type: Number,
    required: true,
    min: 0,
  },
  costPrice: {
    type: Number,
    default: 0,
    min: 0,
  },
  totalPrice: {
    type: Number,
    required: true,
    min: 0,
  },
  taxRate: {
    type: Number,
    default: 0,
    min: 0,
    max: 100,
  },
  taxAmount: {
    type: Number,
    default: 0,
    min: 0,
  },
  discountAmount: {
    type: Number,
    default: 0,
    min: 0,
  },
  discountPercentage: {
    type: Number,
    default: 0,
    min: 0,
    max: 100,
  },
  description: {
    type: String,
    default: "",
  },

  category: String,

  subCategory: String,

  brand: String,

  barcode: String,

  imageUrl: String,

  unitOfMeasure: String,
  unitCode: {
    type: String,
    default: "BASE",
    uppercase: true,
    trim: true,
  },
  conversionFactor: {
    type: Number,
    default: 1,
    min: 0.0001,
  },
  baseUnitQuantity: {
    type: Number,
    default: null,
    min: 0,
  },
  pricingSnapshot: {
    type: mongoose.Schema.Types.Mixed,
    default: null,
  },
  warehouseLocation: {
    aisle: String,
    shelf: String,
    bin: String,
  },
  isReleased: {
    type: Boolean,
    default: false,
  },
  releasedQuantity: {
    type: Number,
    default: 0,
  },
  taxType: {
    type: String,
    enum: ["STANDARD", "EXEMPT", "ZERO_RATED"],
    default: "STANDARD",
  },
  returnedQuantity: {
    type: Number,
    default: 0,
    min: 0,
  },
  cogsAmount: {
    type: Number,
    default: 0,
    min: 0,
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
});

transactionItemSchema.index({ transactionId: 1 });
transactionItemSchema.index({ productId: 1 });
transactionItemSchema.index({ businessId: 1, productId: 1, createdAt: -1 });
transactionItemSchema.index({ businessId: 1, storeId: 1, createdAt: -1 });
transactionItemSchema.index({ businessId: 1, category: 1, createdAt: -1 });
transactionItemSchema.index({ businessId: 1, transactionId: 1 });

module.exports = mongoose.model("TransactionItem", transactionItemSchema);
