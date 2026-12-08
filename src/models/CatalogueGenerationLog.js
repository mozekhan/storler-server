const mongoose = require('mongoose');

const catalogueGenerationLogSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      required: true,
      index: true,
    },
    catalogueId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Catalogue',
      required: true,
      index: true,
    },
    generatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    template: String,
    itemCount: { type: Number, default: 0 },
    fileSizeBytes: { type: Number, default: 0 },
    durationMs: { type: Number, default: 0 },
    status: {
      type: String,
      enum: ['SUCCESS', 'FAILED'],
      default: 'SUCCESS',
    },
    errorMessage: String,
  },
  { timestamps: true },
);

catalogueGenerationLogSchema.index({ businessId: 1, createdAt: -1 });

module.exports = mongoose.model('CatalogueGenerationLog', catalogueGenerationLogSchema);
