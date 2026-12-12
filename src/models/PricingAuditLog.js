const mongoose = require('mongoose');

const pricingAuditLogSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      required: true,
      index: true,
    },
    storeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Store',
      default: null,
      index: true,
    },
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    actorName: {
      type: String,
      default: '',
    },
    actorRole: {
      type: String,
      default: '',
    },
    entityType: {
      type: String,
      enum: [
        'PricingSettings',
        'PriceList',
        'ProductPricing',
        'ProductPrice',
        'PricingRule',
        'CustomerGroup',
        'CustomerPriceAgreement',
        'PricingApproval',
        'TransactionOverride',
        'QuotationOverride',
      ],
      required: true,
      index: true,
    },
    entityId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
      index: true,
    },
    action: {
      type: String,
      enum: [
        'CREATE',
        'UPDATE',
        'DELETE',
        'ACTIVATE',
        'DEACTIVATE',
        'PRICE_OVERRIDE',
        'APPROVAL_REQUESTED',
        'APPROVAL_GRANTED',
        'APPROVAL_REJECTED',
        'APPROVAL_CONSUMED',
      ],
      required: true,
    },
    summary: {
      type: String,
      default: '',
    },
    before: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    after: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    reason: {
      type: String,
      default: '',
    },
    transactionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Transaction',
      default: null,
    },
    approvalId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PricingApproval',
      default: null,
    },
    ipAddress: {
      type: String,
      default: null,
    },
  },
  { timestamps: true }
);

pricingAuditLogSchema.index({ businessId: 1, createdAt: -1 });
pricingAuditLogSchema.index({ businessId: 1, entityType: 1, entityId: 1, createdAt: -1 });

module.exports = mongoose.model('PricingAuditLog', pricingAuditLogSchema);
