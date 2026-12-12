const mongoose = require('mongoose');

const notificationTemplateSchema = new mongoose.Schema(
  {
    templateKey: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    category: {
      type: String,
      enum: [
        'ONBOARDING',
        'OPERATIONS',
        'SECURITY',
        'BILLING',
        'STAFF',
        'PLATFORM',
        'MARKETING',
        'SYSTEM_ALERT',
      ],
      default: 'PLATFORM',
    },
    subject: { type: String, required: true },
    headline: { type: String, default: '' },
    content: { type: String, required: true },
    ctaLabel: { type: String, default: '' },
    ctaUrl: { type: String, default: '' },
    variables: { type: [String], default: [] },
    isSystem: { type: Boolean, default: false },
    active: { type: Boolean, default: true },
    version: { type: Number, default: 1 },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PlatformAdmin',
      default: null,
    },
  },
  { timestamps: true }
);

notificationTemplateSchema.index({ templateKey: 1, version: -1 }, { unique: true });

module.exports = mongoose.model('NotificationTemplate', notificationTemplateSchema);
