const mongoose = require('mongoose');

const notificationAuditLogSchema = new mongoose.Schema(
  {
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    actorType: {
      type: String,
      enum: ['USER', 'PLATFORM_ADMIN', 'SYSTEM'],
      default: 'USER',
    },
    actorEmail: { type: String, default: '' },
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      default: null,
      index: true,
    },
    action: {
      type: String,
      required: true,
      index: true,
    },
    summary: { type: String, default: '' },
    affectedRecipients: { type: Number, default: 0 },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    ipAddress: { type: String, default: null },
  },
  { timestamps: true }
);

notificationAuditLogSchema.index({ createdAt: -1 });
notificationAuditLogSchema.index({ businessId: 1, createdAt: -1 });

module.exports = mongoose.model('NotificationAuditLog', notificationAuditLogSchema);
