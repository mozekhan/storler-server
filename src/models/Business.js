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
    country: {
      type: String,
      default: 'NG',
      uppercase: true,
    },
    timezone: {
      type: String,
      default: 'Africa/Lagos',
    },
    logoUrl: String,
    tradingName: String,
    slogan: String,
    taxId: String,
    phone: String,
    email: String,
    website: String,
    address: String,
    registrationNumber: String,
    brandColor: {
      type: String,
      default: '#5145CD',
    },
    documentBranding: {
      registeredName: String,
      tradingName: String,
      secondaryLogoUrl: String,
      brandIconUrl: String,
      slogan: String,
      description: String,
      taxId: String,
      industry: String,
      businessType: String,
      socialHandles: {
        instagram: String,
        facebook: String,
        twitter: String,
        linkedin: String,
        whatsapp: String,
      },
      brandPalette: {
        type: mongoose.Schema.Types.Mixed,
        default: null,
      },
      defaultCatalogueTemplateId: String,
      defaultQuotationTemplateId: String,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    emailVerified: {
      type: Boolean,
    },
    emailVerifiedAt: Date,
    onboardingStep: {
      type: String,
      enum: ['created', 'store_setup', 'product_setup', 'completed'],
      default: 'created',
    },
    // Business-level settings that used to live on Store (or didn't exist)
    settings: {
      invoicePrefix: { type: String, default: 'INV' },
      quotationPrefix: { type: String, default: 'QT' },
      receiptFooter: { type: String, default: 'Thank you for your business!' },
      quotationTermsDefault: {
        type: String,
        default: 'Prices are subject to availability. Payment due upon acceptance unless agreed otherwise.',
      },
      catalogueTagline: String,
      taxRate: { type: Number, default: 0, min: 0, max: 100 },
      defaultLowStockThreshold: { type: Number, default: 5 },
      receiptSettings: {
        paperSize: { type: String, enum: ['58mm', '80mm', 'A4'], default: '80mm' },
        showLogo: { type: Boolean, default: true },
        showQrCode: { type: Boolean, default: true },
        showCustomerDetails: { type: Boolean, default: true },
        showTaxBreakdown: { type: Boolean, default: true },
        showDiscounts: { type: Boolean, default: true },
      },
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