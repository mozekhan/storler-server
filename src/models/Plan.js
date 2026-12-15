// models/Plan.js
const mongoose = require('mongoose');

const planSchema = new mongoose.Schema(
  {
    code: {
      // Stable identifier used in code (never rename)
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
    },
    name: {
      // Display name ("Free", "Basic — Business", etc.)
      type: String,
      required: true,
    },
    description: String,
    tagline: String,
    ctaLabel: String,
    isHighlighted: {
      type: Boolean,
      default: false,
    },
    priceNGN: {
      type: Number,
      required: true,
      min: 0,
    },
    priceUSD: {
      type: Number,
      default: 0,
      min: 0,
    },
    interval: {
      type: String,
      enum: ['MONTHLY', 'YEARLY'],
      default: 'MONTHLY',
    },
    trialDays: {
      type: Number,
      default: 0,
      min: 0,
    },
    // Feature flags (boolean per feature)
    features: {
      type: Map,
      of: Boolean,
      default: {},
    },
    // Resource limits (-1 = unlimited)
    limits: {
      type: Map,
      of: Number,
      default: {},
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    isPublic: {
      // false = internal/hidden plan (e.g. manual enterprise contract)
      type: Boolean,
      default: true,
    },
    sortOrder: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true },
);

planSchema.index({ code: 1, isActive: 1 });

module.exports = mongoose.model('Plan', planSchema);