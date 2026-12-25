const mongoose = require('mongoose');

const additionalRecipientSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, trim: true, lowercase: true },
    name: { type: String, trim: true, default: '' },
    categories: { type: [String], default: ['OPERATIONS', 'SECURITY', 'BILLING'] },
    isActive: { type: Boolean, default: true },
  },
  { _id: false }
);

const routingRuleSchema = new mongoose.Schema(
  {
    eventType: { type: String, required: true, trim: true },
    roles: { type: [String], default: ['BUSINESS_OWNER'] },
    extraEmails: { type: [String], default: [] },
    emailEnabled: { type: Boolean, default: true },
    inAppEnabled: { type: Boolean, default: true },
  },
  { _id: false }
);

const DEFAULT_ROUTING_RULES = [
  { eventType: 'LARGE_TRANSACTION', roles: ['BUSINESS_OWNER', 'FINANCE_MANAGER'], emailEnabled: true, inAppEnabled: true },
  { eventType: 'UNUSUAL_DISCOUNT', roles: ['BUSINESS_OWNER', 'SALES_MANAGER'], emailEnabled: true, inAppEnabled: true },
  { eventType: 'PRICE_OVERRIDE_REQUESTED', roles: ['BUSINESS_OWNER', 'ADMIN', 'SALES_MANAGER', 'FINANCE_MANAGER'], emailEnabled: true, inAppEnabled: true },
  { eventType: 'BELOW_MARGIN_SALE', roles: ['BUSINESS_OWNER', 'FINANCE_MANAGER'], emailEnabled: true, inAppEnabled: true },
  { eventType: 'REFUND_PROCESSED', roles: ['BUSINESS_OWNER', 'FINANCE_MANAGER'], emailEnabled: true, inAppEnabled: true },
  { eventType: 'LOW_STOCK_ALERT', roles: ['WAREHOUSE_MANAGER', 'ADMIN'], emailEnabled: true, inAppEnabled: true },
  { eventType: 'STOCK_ADJUSTED', roles: ['BUSINESS_OWNER', 'WAREHOUSE_MANAGER'], emailEnabled: false, inAppEnabled: true },
  { eventType: 'PRODUCT_DELETED', roles: ['BUSINESS_OWNER', 'ADMIN'], emailEnabled: true, inAppEnabled: true },
  { eventType: 'STAFF_INVITED', roles: ['BUSINESS_OWNER', 'ADMIN'], emailEnabled: true, inAppEnabled: true },
  { eventType: 'SECURITY_ALERT', roles: ['BUSINESS_OWNER', 'ADMIN'], emailEnabled: true, inAppEnabled: true },
  { eventType: 'BILLING_ALERT', roles: ['BUSINESS_OWNER', 'FINANCE_MANAGER'], emailEnabled: true, inAppEnabled: true },
];

const businessNotificationSettingsSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      required: true,
      unique: true,
      index: true,
    },
    officialEmail: {
      type: String,
      trim: true,
      lowercase: true,
      default: '',
    },
    additionalRecipients: {
      type: [additionalRecipientSchema],
      default: [],
    },
    eventRoutingRules: {
      type: [routingRuleSchema],
      default: () => DEFAULT_ROUTING_RULES,
    },
    thresholds: {
      largeTransactionAmount: { type: Number, min: 0, default: 500000 },
      unusualDiscountPercent: { type: Number, min: 0, max: 100, default: 20 },
      lowStockThreshold: { type: Number, min: 0, default: 10 },
      enableBelowMarginAlert: { type: Boolean, default: true },
      enableRefundAlert: { type: Boolean, default: true },
      enableProductDeleteAlert: { type: Boolean, default: true },
      enableSaleCancellationAlert: { type: Boolean, default: true },
    },
    summaryPreferences: {
      dailySummaryEnabled: { type: Boolean, default: false },
      weeklySummaryEnabled: { type: Boolean, default: true },
      recipientRoles: { type: [String], default: ['BUSINESS_OWNER', 'FINANCE_MANAGER'] },
    },
    channels: {
      emailEnabled: { type: Boolean, default: true },
      inAppEnabled: { type: Boolean, default: true },
      pushEnabled: { type: Boolean, default: true },
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

businessNotificationSettingsSchema.statics.DEFAULT_ROUTING_RULES = DEFAULT_ROUTING_RULES;

module.exports = mongoose.model('BusinessNotificationSettings', businessNotificationSettingsSchema);
