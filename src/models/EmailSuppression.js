const mongoose = require('mongoose');

const emailSuppressionSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      index: true,
    },
    scope: {
      type: String,
      enum: ['ALL', 'MARKETING'],
      default: 'MARKETING',
    },
    reason: {
      type: String,
      enum: ['HARD_BOUNCE', 'COMPLAINT', 'MARKETING_UNSUBSCRIBE', 'MANUAL_BLOCK'],
      required: true,
    },
    source: {
      type: String,
      default: 'webhook',
    },
    providerEventId: {
      type: String,
      default: null,
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

emailSuppressionSchema.index({ email: 1, scope: 1 }, { unique: true });

module.exports = mongoose.model('EmailSuppression', emailSuppressionSchema);
