const mongoose = require('mongoose');

const notificationCampaignSchema = new mongoose.Schema(
  {
    campaignType: {
      type: String,
      enum: [
        'ANNOUNCEMENT',
        'MAINTENANCE',
        'SECURITY',
        'BILLING',
        'FEATURE',
        'DIRECT_NOTICE',
        'SUPPORT',
        'NEWSLETTER',
        'PROMOTION',
        'DISCOUNT_OFFER',
      ],
      required: true,
      default: 'ANNOUNCEMENT',
    },
    category: {
      type: String,
      default: 'PLATFORM',
    },
    subject: { type: String, required: true, trim: true },
    headline: { type: String, default: '', trim: true },
    bodyHtml: { type: String, required: true },
    ctaLabel: { type: String, default: '' },
    ctaUrl: { type: String, default: '' },
    channels: {
      type: [String],
      enum: ['EMAIL', 'IN_APP', 'PUSH'],
      default: ['EMAIL', 'IN_APP'],
    },
    audienceRules: {
      audienceType: {
        type: String,
        enum: [
          'ALL_BUSINESSES',
          'ALL_USERS',
          'BUSINESS_OWNERS',
          'SELECTED_BUSINESSES',
          'BY_PLAN',
          'BY_STATUS',
          'BY_ROLE',
          'SELECTED_USERS',
          'CUSTOM',
        ],
        default: 'ALL_USERS',
      },
      businessIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Business' }],
      userIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
      plans: [String],
      statuses: [String],
      roles: [String],
      customEmails: [String],
    },
    requiresAcknowledgement: {
      type: Boolean,
      default: false,
    },
    priority: {
      type: String,
      enum: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'],
      default: 'MEDIUM',
    },
    scheduledAt: {
      type: Date,
      default: null,
      index: true,
    },
    status: {
      type: String,
      enum: ['DRAFT', 'SCHEDULED', 'SENDING', 'SENT', 'PARTIAL', 'FAILED', 'CANCELLED', 'DRY_RUN'],
      default: 'DRAFT',
      index: true,
    },
    deliveryStatistics: {
      totalRecipients: { type: Number, default: 0 },
      emailSent: { type: Number, default: 0 },
      emailDelivered: { type: Number, default: 0 },
      emailFailed: { type: Number, default: 0 },
      emailSuppressed: { type: Number, default: 0 },
      inAppCreated: { type: Number, default: 0 },
      acknowledgedCount: { type: Number, default: 0 },
    },
    errorSummary: { type: String, default: '' },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PlatformAdmin',
      default: null,
    },
    createdByEmail: { type: String, default: '' },
    sentAt: { type: Date, default: null },
  },
  { timestamps: true }
);

notificationCampaignSchema.index({ createdAt: -1 });
notificationCampaignSchema.index({ status: 1, scheduledAt: 1 });

module.exports = mongoose.model('NotificationCampaign', notificationCampaignSchema);
