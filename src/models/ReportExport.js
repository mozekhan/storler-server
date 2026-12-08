const mongoose = require('mongoose');

const reportExportSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      required: true,
      index: true,
    },
    requestedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    reportType: { type: String, required: true },
    fileFormat: { type: String, enum: ['PDF', 'XLSX', 'CSV'], required: true },
    fileName: String,
    filters: { type: mongoose.Schema.Types.Mixed, default: {} },
    status: { type: String, enum: ['PENDING', 'COMPLETED', 'FAILED'], default: 'COMPLETED' },
    error: String,
    expiresAt: { type: Date, default: () => new Date(Date.now() + 7 * 86400000) },
  },
  { timestamps: true },
);

reportExportSchema.index({ businessId: 1, createdAt: -1 });
reportExportSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('ReportExport', reportExportSchema);
