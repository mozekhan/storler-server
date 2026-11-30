// models/ProductFieldConfig.js
const mongoose = require('mongoose');

const fieldDefSchema = new mongoose.Schema(
  {
    key: {
      // Stable identifier, snake_case
      type: String,
      required: true,
      trim: true,
    },
    label: {
      // Display label ("Brand", "Size", "Batch Number")
      type: String,
      required: true,
      trim: true,
    },
    type: {
      type: String,
      required: true,
      enum: [
        'text', 'number', 'decimal', 'currency', 'date', 'datetime',
        'select', 'multiselect', 'checkbox', 'boolean', 'longtext',
        'image', 'file', 'barcode', 'sku', 'url',
      ],
    },
    required: { type: Boolean, default: false },
    visible: { type: Boolean, default: true },
    order: { type: Number, required: true },
    options: [String], // for select/multiselect
    defaultValue: mongoose.Schema.Types.Mixed,
    validation: {
      min: Number,
      max: Number,
      pattern: String,
      maxLength: Number,
    },
    description: String,
    // `isSystem: true` → cannot be deleted (Product name, SKU, etc.)
    isSystem: { type: Boolean, default: false },
  },
  { _id: false },
);

const productFieldConfigSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      required: true,
      index: true,
    },
    entity: {
      // 'product' = custom product fields; 'pricing' = custom pricing fields
      type: String,
      required: true,
      enum: ['product', 'pricing'],
    },
    fields: [fieldDefSchema],
    version: {
      // Bumped on every edit — used by migration and audit
      type: Number,
      default: 1,
    },
  },
  { timestamps: true },
);

productFieldConfigSchema.index(
  { businessId: 1, entity: 1 },
  { unique: true },
);

module.exports = mongoose.model('ProductFieldConfig', productFieldConfigSchema);