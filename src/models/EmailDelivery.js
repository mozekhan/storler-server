const mongoose = require('mongoose');

const emailDeliverySchema = new mongoose.Schema(
  {
    notificationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Notification',
      default: null,
      index: true,
    },
    eventId: {
      type: String,
      default: null,
      index: true,
    },
    campaignId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'NotificationCampaign',
      default: null,
      index: true,
    },
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      default: null,
      index: true,
    },
    recipient: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      index: true,
    },
    recipientUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    provider: {
      type: String,
      default: 'RESEND',
    },
    providerMessageId: {
      type: String,
      default: null,
      index: true,
    },
    templateKey: {
      type: String,
      default: 'custom',
      index: true,
    },
    category: {
      type: String,
      default: 'TRANSACTIONAL',
      index: true,
    },
    subject: {
      type: String,
      default: '',
    },
    isMarketing: {
      type: Boolean,
      default: false,
    },
    status: {
      type: String,
      enum: [
        'QUEUED',
        'SENT',
        'DELIVERED',
        'DELAYED',
        'BOUNCED',
        'COMPLAINED',
        'FAILED',
        'SUPPRESSED',
        'DRY_RUN',
      ],
      default: 'QUEUED',
      index: true,
    },
    // Engagement kept strictly separate from delivery status
    engagement: {
      openedAt: { type: Date, default: null },
      openCount: { type: Number, default: 0 },
      clickedAt: { type: Date, default: null },
      clickCount: { type: Number, default: 0 },
    },
    idempotencyKey: {
      type: String,
      default: undefined,
      sparse: true,
      unique: true,
    },
    retryCount: { type: Number, default: 0 },
    lastError: { type: String, default: null },
    sentAt: { type: Date, default: null },
    deliveredAt: { type: Date, default: null },
    bouncedAt: { type: Date, default: null },
    complainedAt: { type: Date, default: null },
    webhookEventIds: { type: [String], default: [] },
    retryPayload: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
  },
  { timestamps: true }
);

emailDeliverySchema.index({ createdAt: -1 });
emailDeliverySchema.index({ status: 1, createdAt: -1 });
emailDeliverySchema.index({ businessId: 1, createdAt: -1 });

module.exports = mongoose.model('EmailDelivery', emailDeliverySchema);
