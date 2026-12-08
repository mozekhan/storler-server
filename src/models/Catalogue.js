const mongoose = require('mongoose');

const catalogueItemSnapshotSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    sku: String,
    name: { type: String, required: true },
    description: String,
    category: { type: String, default: 'Uncategorized' },
    subCategory: String,
    brand: String,
    unitPrice: { type: Number, default: 0 },
    costPrice: { type: Number, default: 0 },
    unitOfMeasure: { type: String, default: 'each' },
    barcode: String,
    imageUrl: String,
    activeImageVersion: String,
    stockQty: { type: Number, default: 0 },
    inStock: { type: Boolean, default: true },
  },
  { _id: false },
);

const catalogueSchema = new mongoose.Schema(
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
      index: true,
    },
    storeSnapshot: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    catalogueNumber: {
      type: String,
      trim: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    subtitle: {
      type: String,
      trim: true,
    },
    description: {
      type: String,
      trim: true,
    },
    template: {
      type: String,
      trim: true,
      default: 'CLASSIC',
    },
    selectedTemplateId: {
      type: String,
      trim: true,
      default: null,
    },
    templateCode: {
      type: String,
      trim: true,
      default: 'CAT_CLASSIC_BUSINESS',
    },
    templateVersion: {
      type: Number,
      default: 1,
    },
    documentVersion: {
      type: Number,
      default: 1,
    },
    designConfiguration: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    brandingSnapshot: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    status: {
      type: String,
      enum: ['DRAFT', 'GENERATED', 'PUBLISHED', 'ARCHIVED'],
      default: 'DRAFT',
      index: true,
    },
    currency: {
      type: String,
      default: 'NGN',
    },
    brandColor: {
      type: String,
      default: '#5145CD',
    },
    filters: {
      category: String,
      subCategory: String,
      storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', default: null },
      brand: String,
      priceMin: Number,
      priceMax: Number,
      inStockOnly: { type: Boolean, default: false },
      activeOnly: { type: Boolean, default: true },
      skuSearch: String,
      selectedProductIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Product' }],
    },
    options: {
      showPrices: { type: Boolean, default: true },
      showCostPrices: { type: Boolean, default: false },
      showSku: { type: Boolean, default: true },
      showBarcode: { type: Boolean, default: false },
      showStockQty: { type: Boolean, default: false },
      showDescription: { type: Boolean, default: true },
      showUnitOfMeasure: { type: Boolean, default: true },
      groupByCategory: { type: Boolean, default: true },
      includeTableOfContents: { type: Boolean, default: true },
      preferEnhancedImages: { type: Boolean, default: true },
      coverTagline: String,
      footerNote: String,
    },
    businessProfileSnapshot: {
      name: String,
      logoUrl: String,
      phone: String,
      email: String,
      website: String,
      address: String,
      registrationNumber: String,
      currency: String,
      brandColor: String,
    },
    itemsSnapshot: [catalogueItemSnapshotSchema],
    itemCount: {
      type: Number,
      default: 0,
    },
    categoryCount: {
      type: Number,
      default: 0,
    },
    pdfExportCount: {
      type: Number,
      default: 0,
    },
    lastGeneratedAt: Date,
    duplicatedFromId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Catalogue',
    },
    shareToken: {
      type: String,
      sparse: true,
      unique: true,
    },
    isPublic: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true },
);

catalogueSchema.index({ businessId: 1, catalogueNumber: 1 }, { unique: true, sparse: true });
catalogueSchema.index({ businessId: 1, status: 1, createdAt: -1 });

module.exports = mongoose.model('Catalogue', catalogueSchema);
