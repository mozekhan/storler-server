const mongoose = require('mongoose');

const productImageJobSchema = new mongoose.Schema(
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
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
      default: null,
      index: true,
    },
    imageIndex: {
      type: Number,
      default: 0,
    },
    requestedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    status: {
      type: String,
      enum: [
        'PENDING',
        'UPLOADED',
        'ANALYZING',
        'PROCESSING',
        'COMPLETED',
        'FAILED',
        'CANCELLED',
      ],
      default: 'PENDING',
      index: true,
    },
    enhancementStyle: {
      type: String,
      enum: [
        'AUTO STUDIO',
        'CLEAN WHITE',
        'PREMIUM STUDIO',
        'NATURAL LIGHTING',
        'LIFESTYLE',
        'FUTURISTIC',
        'ADVERT POSTER',
        'LUXURY EDITORIAL',
        'NEON CYBER',
        'MINIMALIST PEDESTAL',
        'OUTDOOR SUNLIGHT',
        'SOCIAL MEDIA READY',
      ],
      default: 'AUTO STUDIO',
    },
    effectiveStyle: String,
    categoryProfile: {
      type: String,
      default: 'GENERAL_MERCHANDISE',
    },
    productCategoryInput: String,
    productName: String,
    originalImageUrl: String,
    originalPublicId: String,
    enhancedImageUrl: String,
    enhancedPublicId: String,
    originalMetadata: {
      width: Number,
      height: Number,
      format: String,
      bytes: Number,
    },
    enhancedMetadata: {
      width: Number,
      height: Number,
      format: String,
      bytes: Number,
    },
    analysis: {
      detectedCategory: String,
      primarySubject: String,
      blurScore: Number,
      brightnessScore: Number,
      clutterDetected: Boolean,
      resolutionOk: Boolean,
      issues: [String],
      recommendedStyle: String,
      lifestyleAllowed: Boolean,
    },
    provider: {
      type: String,
      default: 'cloudinary',
    },
    providerModel: String,
    promptUsed: String,
    attempts: {
      type: Number,
      default: 0,
    },
    maxAttempts: {
      type: Number,
      default: 3,
    },
    estimatedCostUSD: {
      type: Number,
      default: 0,
    },
    processingDurationMs: {
      type: Number,
      default: 0,
    },
    approved: {
      type: Boolean,
      default: false,
    },
    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    approvedAt: Date,
    errorCode: String,
    errorMessage: String,
    startedAt: Date,
    completedAt: Date,
    cancelledAt: Date,
  },
  { timestamps: true },
);

productImageJobSchema.index({ businessId: 1, createdAt: -1 });
productImageJobSchema.index({ businessId: 1, productId: 1, createdAt: -1 });
productImageJobSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model('ProductImageJob', productImageJobSchema);
