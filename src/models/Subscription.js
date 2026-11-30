// models/Subscription.js
const mongoose = require('mongoose');

const subscriptionSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      required: true,
      index: true,
    },
    planId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Plan',
      required: true,
    },
    // Snapshot of the plan at purchase time — historical pricing/features
    planCode: { type: String, required: true },
    planSnapshot: { type: Object, required: true },

    status: {
      type: String,
      enum: ['TRIAL', 'ACTIVE', 'PAST_DUE', 'CANCELLED', 'EXPIRED'],
      default: 'TRIAL',
      index: true,
    },

    // Payment provider
    provider: {
      type: String,
      enum: ['GOOGLE_PLAY', 'APP_STORE', 'PAYSTACK', 'STRIPE', 'MANUAL'],
      required: true,
    },
    providerSubId: {
      // Google Play subscription token, Apple original_transaction_id,
      // Paystack subscription code, Stripe subscription id
      type: String,
      index: true,
    },

    currentPeriodStart: Date,
    currentPeriodEnd: Date,
    trialEnd: Date,
    gracePeriodEnd: Date,

    cancelledAt: Date,
    cancelReason: String,

    // Populated by the PaymentService integration in Phase 4
    lastPaymentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'SubscriptionTransaction',
    },
    autoRenew: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true },
);

// A provider sub ID can only belong to ONE business (across providers).
subscriptionSchema.index(
  { provider: 1, providerSubId: 1 },
  {
    unique: true,
    partialFilterExpression: { providerSubId: { $type: 'string' } },
  },
);

subscriptionSchema.index({ businessId: 1, status: 1 });
subscriptionSchema.index({ status: 1, currentPeriodEnd: 1 });

module.exports = mongoose.model('Subscription', subscriptionSchema);