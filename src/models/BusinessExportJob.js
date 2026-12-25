// models/BusinessExportJob.js
const mongoose = require('mongoose');

const businessExportJobSchema = new mongoose.Schema(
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
    },
    scope: {
      type: String,
      enum: ['ENTIRE_BUSINESS', 'SINGLE_STORE'],
      default: 'ENTIRE_BUSINESS',
    },
    requestedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    format: {
      type: String,
      enum: ['PDF', 'XLSX', 'CSV'],
      required: true,
    },
    modules: {
      type: [String],
      default: [],
    },
    dateFrom: { type: Date, default: null },
    dateTo: { type: Date, default: null },
    status: {
      type: String,
      enum: ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED'],
      default: 'PROCESSING',
    },
    recordCounts: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    fileSizeBytes: { type: Number, default: 0 },
    error: { type: String, default: null },
    completedAt: { type: Date, default: null },
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
      index: { expireAfterSeconds: 0 },
    },
  },
  { timestamps: true },
);

businessExportJobSchema.index({ businessId: 1, createdAt: -1 });

module.exports = mongoose.model('BusinessExportJob', businessExportJobSchema);
