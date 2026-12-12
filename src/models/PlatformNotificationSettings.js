const mongoose = require('mongoose');

const teamRecipientSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, trim: true, lowercase: true },
    name: { type: String, trim: true, default: '' },
    isActive: { type: Boolean, default: true },
  },
  { _id: false }
);

const platformNotificationSettingsSchema = new mongoose.Schema(
  {
    singletonKey: {
      type: String,
      default: 'PLATFORM_DEFAULT',
      unique: true,
    },
    platformRecipients: { type: [teamRecipientSchema], default: [] },
    securityTeamRecipients: { type: [teamRecipientSchema], default: [] },
    techOpsRecipients: { type: [teamRecipientSchema], default: [] },
    billingTeamRecipients: { type: [teamRecipientSchema], default: [] },
    supportTeamRecipients: { type: [teamRecipientSchema], default: [] },
    severityRouting: {
      CRITICAL: {
        channels: { type: [String], default: ['EMAIL', 'IN_APP'] },
        teams: { type: [String], default: ['platform', 'security', 'techOps'] },
        dedupeWindowMinutes: { type: Number, default: 5 },
        escalateAfterMinutes: { type: Number, default: 15 },
      },
      HIGH: {
        channels: { type: [String], default: ['EMAIL', 'IN_APP'] },
        teams: { type: [String], default: ['security', 'techOps'] },
        dedupeWindowMinutes: { type: Number, default: 15 },
        escalateAfterMinutes: { type: Number, default: 60 },
      },
      MEDIUM: {
        channels: { type: [String], default: ['IN_APP', 'EMAIL'] },
        teams: { type: [String], default: ['techOps'] },
        dedupeWindowMinutes: { type: Number, default: 30 },
        escalateAfterMinutes: { type: Number, default: 240 },
      },
      LOW: {
        channels: { type: [String], default: ['IN_APP'] },
        teams: { type: [String], default: ['support'] },
        dedupeWindowMinutes: { type: Number, default: 60 },
        escalateAfterMinutes: { type: Number, default: 0 },
      },
    },
    thresholds: {
      failedLoginSpikeCount: { type: Number, default: 10 },
      rateLimitAlertThreshold: { type: Number, default: 50 },
      emailFailureRatePercent: { type: Number, default: 10 },
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PlatformAdmin',
      default: null,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('PlatformNotificationSettings', platformNotificationSettingsSchema);
