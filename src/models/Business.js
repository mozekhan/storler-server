// models/Business.js
const mongoose = require('mongoose');

const businessSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    category: {
      // Retail, wholesale, pharmacy, etc. — free-form for now, taxonomy
      // can be formalized in Phase 3 if product needs it.
      type: String,
      default: 'general',
    },
    currency: {
      type: String,
      default: 'NGN',
      uppercase: true,
    },
    timezone: {
      type: String,
      default: 'Africa/Lagos',
    },
    logoUrl: String,
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    onboardingStep: {
      type: String,
      enum: ['created', 'store_setup', 'product_setup', 'completed'],
      default: 'created',
    },
    // Business-level settings that used to live on Store (or didn't exist)
    settings: {
      invoicePrefix: { type: String, default: 'INV' },
      receiptFooter: { type: String, default: 'Thank you for your business!' },
      taxRate: { type: Number, default: 0, min: 0, max: 100 },
      defaultLowStockThreshold: { type: Number, default: 5 },
    },
    // Denormalized for fast queries; kept in sync by Phase 3 usage tracker
    metrics: {
      storeCount: { type: Number, default: 0 },
      productCount: { type: Number, default: 0 },
      staffCount: { type: Number, default: 0 },
    },
  },
  { timestamps: true },
);

businessSchema.index({ ownerId: 1, isActive: 1 });
businessSchema.index({ isActive: 1, createdAt: -1 });

module.exports = mongoose.model('Business', businessSchema);