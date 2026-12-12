const mongoose = require('mongoose');
const crypto = require('crypto');

const channelToggleSchema = new mongoose.Schema(
  {
    email: { type: Boolean, default: true },
    inApp: { type: Boolean, default: true },
    push: { type: Boolean, default: true },
  },
  { _id: false }
);

const notificationPreferenceSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      default: null,
      index: true,
    },
    categoryPreferences: {
      accountUpdates: { type: channelToggleSchema, default: () => ({ email: true, inApp: true, push: true }) },
      businessActivities: { type: channelToggleSchema, default: () => ({ email: true, inApp: true, push: true }) },
      salesSummaries: { type: channelToggleSchema, default: () => ({ email: true, inApp: true, push: false }) },
      inventory: { type: channelToggleSchema, default: () => ({ email: true, inApp: true, push: true }) },
      staffActivities: { type: channelToggleSchema, default: () => ({ email: true, inApp: true, push: true }) },
      billing: { type: channelToggleSchema, default: () => ({ email: true, inApp: true, push: true }) },
      platformAnnouncements: { type: channelToggleSchema, default: () => ({ email: true, inApp: true, push: false }) },
      productUpdates: { type: channelToggleSchema, default: () => ({ email: true, inApp: true, push: false }) },
      promotions: { type: channelToggleSchema, default: () => ({ email: false, inApp: false, push: false }) },
      newsletters: { type: channelToggleSchema, default: () => ({ email: false, inApp: false, push: false }) },
    },
    channelPreferences: {
      emailEnabled: { type: Boolean, default: true },
      inAppEnabled: { type: Boolean, default: true },
      pushEnabled: { type: Boolean, default: true },
    },
    marketingConsent: {
      granted: { type: Boolean, default: false },
      grantedAt: { type: Date, default: null },
      revokedAt: { type: Date, default: null },
      source: { type: String, default: 'default' },
      ipAddress: { type: String, default: null },
    },
    unsubscribeToken: {
      type: String,
      default: () => crypto.randomBytes(24).toString('hex'),
      index: true,
    },
  },
  { timestamps: true }
);

notificationPreferenceSchema.index({ userId: 1, businessId: 1 }, { unique: true });

module.exports = mongoose.model('NotificationPreference', notificationPreferenceSchema);
