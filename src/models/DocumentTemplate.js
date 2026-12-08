// src/models/DocumentTemplate.js
const mongoose = require('mongoose');

const documentTemplateSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      default: null, // null for official Storler system templates
      index: true,
    },
    storeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Store',
      default: null,
      index: true,
    },
    code: {
      type: String,
      trim: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      trim: true,
      default: '',
    },
    documentType: {
      type: String,
      enum: ['CATALOGUE', 'QUOTATION'],
      required: true,
      index: true,
    },
    templateCategory: {
      type: String,
      enum: ['OFFICIAL', 'BUSINESS', 'AI_GENERATED', 'ARCHIVED'],
      default: 'BUSINESS',
      index: true,
    },
    industry: {
      type: String,
      trim: true,
      default: 'General Business',
    },
    ownership: {
      type: String,
      enum: ['OFFICIAL', 'BUSINESS', 'AI'],
      default: 'BUSINESS',
    },
    featuredCharacteristics: {
      type: [String],
      default: [],
    },
    thumbnailUrl: String,
    previewMeta: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    designConfiguration: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
      default: {},
    },
    brandingConfiguration: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    aiMetadata: {
      prompt: String,
      provider: String,
      model: String,
      refinementHistory: [
        {
          instruction: String,
          appliedAt: { type: Date, default: Date.now },
        },
      ],
    },
    isDefault: {
      type: Boolean,
      default: false,
      index: true,
    },
    isOfficial: {
      type: Boolean,
      default: false,
      index: true,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    isArchived: {
      type: Boolean,
      default: false,
      index: true,
    },
    version: {
      type: Number,
      default: 1,
      min: 1,
    },
    duplicatedFromId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DocumentTemplate',
      default: null,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true },
);

documentTemplateSchema.index({ businessId: 1, documentType: 1, isArchived: 1 });
documentTemplateSchema.index({ businessId: 1, documentType: 1, storeId: 1, isDefault: 1 });

module.exports = mongoose.model('DocumentTemplate', documentTemplateSchema);
