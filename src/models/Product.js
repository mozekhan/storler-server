const mongoose = require("mongoose");

const productSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Business",
      required: true,
      index: true,
    },
    sku: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    description: String,
    category: {
      type: String,
      required: true,
    },
    subCategory: String,
    brand: String,
    unitPrice: {
      type: Number,
      required: true,
      min: 0,
    },
    costPrice: {
      type: Number,
      min: 0,
    },
    customFields: {
      type: Map,
      of: mongoose.Schema.Types.Mixed,
      default: {},
    },
    customPricing: {
      type: Map,
      of: Number,
      default: {},
    },
    variants: [
      {
        _id: mongoose.Schema.Types.ObjectId,
        sku: String,
        barcode: String,
        attributes: { type: Map, of: String },
        customPricing: { type: Map, of: Number },
        customFields: { type: Map, of: mongoose.Schema.Types.Mixed },
      },
    ],
    taxRate: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },
    storeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Store",
      required: true,
    },
    warehouseLocation: {
      aisle: String,
      shelf: String,
      bin: String,
    },
    barcode: {
      type: String,
      trim: true,
      uppercase: true,
    },
    barcodeFormat: {
      type: String,
      enum: ["CODE128", "EAN13", "EAN8", "UPCA", "CODE39", "QR"],
      default: "CODE128",
    },
    barcodeSource: {
      type: String,
      enum: ["AUTO", "EXTERNAL"],
      default: "AUTO",
    },
    barcodeGeneratedAt: Date,
    barcodeHistory: [
      {
        code: { type: String, trim: true, uppercase: true },
        format: { type: String, default: "CODE128" },
        replacedAt: { type: Date, default: Date.now },
        replacedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        reason: String,
        active: { type: Boolean, default: false },
      },
    ],
    barcodePrintCount: {
      type: Number,
      default: 0,
    },
    lastBarcodePrintedAt: Date,
    imageUrl: String,
    // Storler AI Product Studio fields (imageUrl remains synced as active primary image for backward compatibility)
    originalImageUrl: String,
    originalPublicId: String,
    enhancedImageUrl: String,
    enhancedPublicId: String,
    activeImageVersion: {
      type: String,
      enum: ["NONE", "ORIGINAL", "ENHANCED"],
      default: "NONE",
    },
    processingStatus: {
      type: String,
      enum: [
        "NONE",
        "PENDING",
        "UPLOADED",
        "ANALYZING",
        "PROCESSING",
        "COMPLETED",
        "FAILED",
        "CANCELLED",
      ],
      default: "NONE",
    },
    enhancementStyle: {
      type: String,
      enum: [
        "AUTO STUDIO",
        "CLEAN WHITE",
        "PREMIUM STUDIO",
        "NATURAL LIGHTING",
        "LIFESTYLE",
        "FUTURISTIC",
        "ADVERT POSTER",
        "LUXURY EDITORIAL",
        "NEON CYBER",
        "MINIMALIST PEDESTAL",
        "OUTDOOR SUNLIGHT",
        "SOCIAL MEDIA READY",
      ],
      default: "AUTO STUDIO",
    },
    imageMetadata: {
      width: Number,
      height: Number,
      format: String,
      bytes: Number,
      aspectRatio: String,
      originalWidth: Number,
      originalHeight: Number,
      originalFormat: String,
      originalBytes: Number,
      detectedCategory: String,
      qualityAssessment: {
        blurScore: Number,
        brightnessScore: Number,
        clutterDetected: Boolean,
        resolutionOk: Boolean,
        issues: [String],
      },
      provider: String,
      model: String,
      promptSummary: String,
      approvedAt: Date,
      approvedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    },
    processingError: String,
    lastJobId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ProductImageJob",
    },
    processingHistory: [
      {
        jobId: { type: mongoose.Schema.Types.ObjectId, ref: "ProductImageJob" },
        status: String,
        style: String,
        action: String,
        provider: String,
        message: String,
        createdAt: { type: Date, default: Date.now },
      },
    ],
    images: [
      {
        url: String,
        originalImageUrl: String,
        originalPublicId: String,
        enhancedImageUrl: String,
        enhancedPublicId: String,
        activeImageVersion: {
          type: String,
          enum: ["NONE", "ORIGINAL", "ENHANCED"],
          default: "ORIGINAL",
        },
        processingStatus: {
          type: String,
          enum: [
            "NONE",
            "PENDING",
            "UPLOADED",
            "ANALYZING",
            "PROCESSING",
            "COMPLETED",
            "FAILED",
            "CANCELLED",
          ],
          default: "NONE",
        },
        enhancementStyle: {
          type: String,
          default: "AUTO STUDIO",
        },
        isPrimary: {
          type: Boolean,
          default: false,
        },
        imageMetadata: mongoose.Schema.Types.Mixed,
        createdAt: { type: Date, default: Date.now },
      },
    ],
    minStockLevel: {
      type: Number,
      default: 5,
    },
    maxStockLevel: Number,
    unitOfMeasure: {
      type: String,
      default: "each",
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
    updatedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  },
);

productSchema.index({ businessId: 1, sku: 1 }, { unique: true });
productSchema.index({ businessId: 1, storeId: 1, isActive: 1, createdAt: -1 });
productSchema.index({ businessId: 1, createdAt: -1 });
productSchema.index({ businessId: 1, category: 1, isActive: 1 });
productSchema.index({ businessId: 1, barcode: 1 });
productSchema.index(
  { barcode: 1 },
  {
    unique: true,
    partialFilterExpression: { barcode: { $type: "string", $gt: "" } },
  },
);
productSchema.index({ businessId: 1, "variants.barcode": 1 });
productSchema.index({ businessId: 1, "barcodeHistory.code": 1 });

module.exports = mongoose.model("Product", productSchema);
