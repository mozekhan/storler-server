const mongoose = require('mongoose');

const emailCampaignLogSchema = new mongoose.Schema(
  {
    category: {
      type: String,
      enum: [
        'PROMOTION',
        'NEWSLETTER',
        'DISCOUNT_OFFER',
        'SECURITY',
        'INFORMATION',
        'MAINTENANCE',
      ],
      required: true,
      index: true,
    },
    subject: { type: String, required: true, trim: true },
    headline: { type: String, trim: true, default: '' },
    bodyHtml: { type: String, required: true },
    ctaLabel: { type: String, trim: true, default: '' },
    ctaUrl: { type: String, trim: true, default: '' },
    audienceType: {
      type: String,
      enum: ['ALL_USERS', 'BUSINESS_OWNERS', 'BY_PLAN', 'BY_STATUS', 'CUSTOM'],
      required: true,
    },
    audienceFilter: { type: mongoose.Schema.Types.Mixed, default: {} },
    totalRecipients: { type: Number, default: 0 },
    sentCount: { type: Number, default: 0 },
    failedCount: { type: Number, default: 0 },
    status: {
      type: String,
      enum: ['SENT', 'PARTIAL', 'FAILED', 'DRY_RUN'],
      default: 'SENT',
    },
    errorSummary: { type: String, default: '' },
    sentBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PlatformAdmin',
      required: true,
    },
    sentByEmail: { type: String, default: '' },
  },
  { timestamps: true },
);

emailCampaignLogSchema.index({ createdAt: -1 });

module.exports = mongoose.model('EmailCampaignLog', emailCampaignLogSchema);
