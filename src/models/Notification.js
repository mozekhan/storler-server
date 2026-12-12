const mongoose = require("mongoose");

const notificationSchema = new mongoose.Schema({
  businessId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Business",
    default: null,
    index: true,
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    default: null,
  },
  recipientAdminId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "PlatformAdmin",
    default: null,
    index: true,
  },
  recipientEmail: {
    type: String,
    trim: true,
    lowercase: true,
    default: null,
  },
  storeId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Store",
    default: null,
  },
  type: {
    type: String,
    enum: [
      "TRANSACTION",
      "INVENTORY",
      "PAYMENT",
      "SYSTEM",
      "REPORT",
      "PRODUCT_STUDIO",
      "DOCUMENT",
      "SECURITY",
      "BILLING",
      "ONBOARDING",
      "STAFF",
      "ANNOUNCEMENT",
      "MARKETING",
      "APPROVAL",
    ],
    default: "SYSTEM",
    required: true,
  },
  category: {
    type: String,
    enum: [
      "ONBOARDING",
      "OPERATIONS",
      "SECURITY",
      "BILLING",
      "STAFF",
      "PLATFORM",
      "MARKETING",
      "SYSTEM_ALERT",
    ],
    default: "OPERATIONS",
    index: true,
  },
  eventType: {
    type: String,
    default: null,
    index: true,
  },
  channels: {
    type: [String],
    default: ["IN_APP"],
  },
  actionUrl: {
    type: String,
    default: null,
  },
  campaignId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "NotificationCampaign",
    default: null,
    index: true,
  },
  requiresAcknowledgement: {
    type: Boolean,
    default: false,
  },
  acknowledgedAt: {
    type: Date,
    default: null,
  },
  dedupeKey: {
    type: String,
    default: null,
    index: true,
  },
  metadata: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
  },
  title: {
    type: String,
    required: true,
  },
  message: {
    type: String,
    required: true,
  },
  data: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
  },
  priority: {
    type: String,
    enum: ["LOW", "MEDIUM", "HIGH", "URGENT"],
    default: "MEDIUM",
  },
  read: {
    type: Boolean,
    default: false,
  },
  readAt: Date,
  delivered: {
    type: Boolean,
    default: false,
  },
  deliveredAt: Date,
  pushSent: {
    type: Boolean,
    default: false,
  },
  pushSentAt: Date,
  emailSent: {
    type: Boolean,
    default: false,
  },
  emailSentAt: Date,
  createdAt: {
    type: Date,
    default: Date.now,
  },
});

notificationSchema.index({ userId: 1, read: 1 });
notificationSchema.index({ userId: 1, createdAt: -1 });
notificationSchema.index({ storeId: 1 });
notificationSchema.index({ businessId: 1, userId: 1, read: 1 });
notificationSchema.index({ businessId: 1, createdAt: -1 });
notificationSchema.index({ businessId: 1, read: 1, createdAt: -1 });
notificationSchema.index({ businessId: 1, storeId: 1, read: 1, createdAt: -1 });
notificationSchema.index({ recipientAdminId: 1, read: 1, createdAt: -1 });
notificationSchema.index({ campaignId: 1, acknowledgedAt: 1 });

module.exports = mongoose.model("Notification", notificationSchema);
