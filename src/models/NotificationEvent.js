const mongoose = require('mongoose');

/**
 * Transactional Outbox / Event Registry record.
 * Guarantees idempotency (unique eventId) and reliable async processing
 * with exponential backoff and dead-letter handling.
 */
const notificationEventSchema = new mongoose.Schema(
  {
    eventId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    eventType: {
      type: String,
      required: true,
      index: true,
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
      required: true,
      index: true,
    },
    severity: {
      type: String,
      enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'],
      default: 'MEDIUM',
    },
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      default: null,
      index: true,
    },
    storeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Store',
      default: null,
    },
    entityType: { type: String, default: '' },
    entityId: { type: mongoose.Schema.Types.ObjectId, default: null },
    dedupeKey: { type: String, default: null, index: true },
    eventPayload: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    processingStatus: {
      type: String,
      enum: ['PENDING', 'PROCESSING', 'COMPLETED', 'PARTIAL', 'FAILED', 'DEAD_LETTER'],
      default: 'PENDING',
      index: true,
    },
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 5 },
    nextAttemptAt: { type: Date, default: Date.now, index: true },
    lastError: { type: String, default: null },
    processedAt: { type: Date, default: null },
    stats: {
      recipientsResolved: { type: Number, default: 0 },
      emailsSent: { type: Number, default: 0 },
      emailsFailed: { type: Number, default: 0 },
      inAppCreated: { type: Number, default: 0 },
    },
  },
  { timestamps: true }
);

notificationEventSchema.index({ processingStatus: 1, nextAttemptAt: 1 });
notificationEventSchema.index({ dedupeKey: 1, createdAt: -1 });

module.exports = mongoose.model('NotificationEvent', notificationEventSchema);
