const mongoose = require('mongoose');

const reportDefinitionSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      required: true,
      index: true,
    },
    name: { type: String, required: true, trim: true },
    description: String,
    reportType: { type: String, required: true, trim: true },
    filters: { type: mongoose.Schema.Types.Mixed, default: {} },
    columns: [String],
    chartConfiguration: { type: mongoose.Schema.Types.Mixed, default: {} },
    visibility: { type: String, enum: ['PRIVATE', 'SHARED'], default: 'PRIVATE' },
    sharedWith: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

reportDefinitionSchema.index({ businessId: 1, createdBy: 1, updatedAt: -1 });

module.exports = mongoose.model('ReportDefinition', reportDefinitionSchema);
