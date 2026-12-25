const mongoose = require('mongoose');

const quotationItemSchema = new mongoose.Schema(
  {
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
      default: null,
    },
    sku: String,
    name: {
      type: String,
      required: true,
      trim: true,
    },
    description: String,
    category: String,
    imageUrl: String,
    unitOfMeasure: {
      type: String,
      default: 'each',
    },
    variantSku: {
      type: String,
      default: '',
    },
    unitCode: {
      type: String,
      default: 'BASE',
      uppercase: true,
      trim: true,
    },
    conversionFactor: {
      type: Number,
      default: 1,
      min: 0.0001,
    },
    pricingSnapshot: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    quantity: {
      type: Number,
      required: true,
      min: 0.01,
    },
    unitPrice: {
      type: Number,
      required: true,
      min: 0,
    },
    discountType: {
      type: String,
      enum: ['NONE', 'PERCENT', 'FIXED'],
      default: 'NONE',
    },
    discountValue: {
      type: Number,
      default: 0,
      min: 0,
    },
    taxRate: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },
    lineSubtotal: { type: Number, default: 0 },
    lineDiscount: { type: Number, default: 0 },
    lineTax: { type: Number, default: 0 },
    lineTotal: { type: Number, default: 0 },
  },
  { _id: false },
);

const quotationSchema = new mongoose.Schema(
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
    storeSnapshot: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    quotationNumber: {
      type: String,
      required: true,
      trim: true,
    },
    revisionNumber: {
      type: Number,
      default: 1,
      min: 1,
    },
    parentQuotationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Quotation',
      default: null,
    },
    title: {
      type: String,
      trim: true,
      default: 'Sales Quotation',
    },
    status: {
      type: String,
      enum: [
        'DRAFT',
        'ISSUED',
        'SENT',
        'VIEWED',
        'ACCEPTED',
        'REJECTED',
        'EXPIRED',
        'CANCELLED',
        'REVISED',
        'CONVERTED',
      ],
      default: 'DRAFT',
      index: true,
    },
    issueDate: {
      type: Date,
      default: Date.now,
    },
    expiryDate: {
      type: Date,
      required: true,
      index: true,
    },
    currency: {
      type: String,
      default: 'NGN',
    },
    priceListId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PriceList',
      default: null,
    },
    pricingApprovalId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PricingApproval',
      default: null,
    },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Customer',
      default: null,
      index: true,
    },
    customerSnapshot: {
      name: { type: String, required: true, trim: true },
      companyName: String,
      email: String,
      phone: String,
      address: String,
      customerGroup: String,
    },
    businessProfileSnapshot: {
      name: String,
      logoUrl: String,
      phone: String,
      email: String,
      website: String,
      address: String,
      registrationNumber: String,
      brandColor: String,
    },
    items: {
      type: [quotationItemSchema],
      validate: [(v) => Array.isArray(v) && v.length > 0, 'At least one quotation item is required'],
    },
    discountType: {
      type: String,
      enum: ['NONE', 'PERCENT', 'FIXED'],
      default: 'NONE',
    },
    discountValue: {
      type: Number,
      default: 0,
      min: 0,
    },
    subtotal: { type: Number, default: 0 },
    discountTotal: { type: Number, default: 0 },
    taxTotal: { type: Number, default: 0 },
    deliveryFee: { type: Number, default: 0, min: 0 },
    additionalCharges: { type: Number, default: 0, min: 0 },
    additionalChargesLabel: String,
    totalAmount: { type: Number, default: 0 },
    notes: String,
    termsAndConditions: String,
    termsList: [{ type: String, trim: true }],
    paymentInstructions: String,
    paymentAccountDetails: {
      bankName: { type: String, trim: true },
      accountName: { type: String, trim: true },
      accountNumber: { type: String, trim: true },
      paymentNote: { type: String, trim: true },
    },
    selectedTemplateId: {
      type: String,
      trim: true,
      default: null,
    },
    templateCode: {
      type: String,
      trim: true,
      default: 'QT_CLASSIC_PROFESSIONAL',
    },
    templateVersion: {
      type: Number,
      default: 1,
    },
    documentVersion: {
      type: Number,
      default: 1,
    },
    brandingSnapshot: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    designSnapshot: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    commercialTerms: {
      paymentTerms: String,
      paymentMethod: String,
      depositRequirement: String,
      deliveryTerms: String,
      deliveryTimeline: String,
      warrantyTerms: String,
      installationTerms: String,
      scopeOfWork: String,
      exclusions: String,
      specialConditions: String,
      referenceNumber: String,
    },
    acceptanceDetails: {
      preparedBy: String,
      authorizedSignatory: String,
      customerAcceptanceName: String,
      acceptanceDate: Date,
    },
    shareToken: {
      type: String,
      sparse: true,
      unique: true,
    },
    sharedAt: Date,
    viewedAt: Date,
    viewCount: { type: Number, default: 0 },
    acceptedAt: Date,
    acceptedByName: String,
    rejectedAt: Date,
    rejectionReason: String,
    cancelledAt: Date,
    cancellationReason: String,
    convertedAt: Date,
    convertedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    convertedTransactionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Transaction' },
    convertedTransactionNumber: String,
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    approvedAt: Date,
  },
  { timestamps: true },
);

quotationSchema.index({ businessId: 1, quotationNumber: 1 }, { unique: true });
quotationSchema.index({ businessId: 1, status: 1, issueDate: -1 });
quotationSchema.index({ businessId: 1, customerId: 1, issueDate: -1 });

module.exports = mongoose.model('Quotation', quotationSchema);
