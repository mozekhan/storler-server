// models/SubscriptionTransaction.js
const mongoose = require('mongoose');

const subscriptionTransactionSchema = new mongoose.Schema(
  {
    subscriptionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Subscription',
      required: true,
      index: true,
    },
    businessId: {
      // Denormalized for fast per-business queries
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      required: true,
      index: true,
    },
    provider: {
      type: String,
      enum: ['GOOGLE_PLAY', 'APP_STORE', 'PAYSTACK', 'STRIPE', 'MANUAL'],
      required: true,
    },
    providerEventId: {
      // Unique per provider: Google purchase_token, Apple
      // appAccountToken+transaction_id, Paystack event id, Stripe event id
      type: String,
      required: true,
    },
    eventType: {
      type: String,
      required: true,
      // Examples: PURCHASE, RENEWAL, CANCELLATION, REFUND, GRACE_PERIOD,
      // EXPIRATION, MANUAL_GRANT, MANUAL_EXTEND
    },
    amount: Number,
    currency: String,
    // Raw webhook/verification payload (do not log this elsewhere)
    rawPayload: { type: Object, required: true },
    processedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true },
);

// Idempotency: one event per provider can only be processed once
subscriptionTransactionSchema.index(
  { provider: 1, providerEventId: 1 },
  { unique: true },
);

subscriptionTransactionSchema.index({ businessId: 1, createdAt: -1 });

module.exports = mongoose.model('SubscriptionTransaction', subscriptionTransactionSchema);