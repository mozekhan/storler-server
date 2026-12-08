const mongoose = require('mongoose');

const reportScheduleSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      required: true,
      index: true,
    },
    name: { type: String, required: true, trim: true },
    reportType: { type: String, required: true, trim: true },
    frequency: {
      type: String,
      enum: ['DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY'],
      required: true,
    },
    fileFormat: {
      type: String,
      enum: ['PDF', 'XLSX', 'CSV'],
      default: 'PDF',
    },
    filters: { type: mongoose.Schema.Types.Mixed, default: {} },
    deliveryChannels: [{ type: String, enum: ['IN_APP', 'EMAIL'], default: 'IN_APP' }],
    recipients: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    emailRecipients: [String],
    timezone: { type: String, default: 'Africa/Lagos' },
    nextRunAt: Date,
    lastRunAt: Date,
    lastError: String,
    status: { type: String, enum: ['ACTIVE', 'PAUSED', 'FAILED'], default: 'ACTIVE' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

reportScheduleSchema.index({ businessId: 1, status: 1, nextRunAt: 1 });

module.exports = mongoose.model('ReportSchedule', reportScheduleSchema);
