const mongoose = require('mongoose');

const quotationActivitySchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      required: true,
      index: true,
    },
    quotationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Quotation',
      required: true,
      index: true,
    },
    action: {
      type: String,
      enum: [
        'CREATED',
        'UPDATED',
        'ISSUED',
        'SENT',
        'VIEWED',
        'REVISED',
        'ACCEPTED',
        'REJECTED',
        'EXPIRED',
        'CANCELLED',
        'CONVERTED',
        'PDF_EXPORTED',
        'SHARED',
      ],
      required: true,
    },
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    actorLabel: String,
    message: String,
    metadata: mongoose.Schema.Types.Mixed,
  },
  { timestamps: true },
);

quotationActivitySchema.index({ quotationId: 1, createdAt: -1 });

module.exports = mongoose.model('QuotationActivity', quotationActivitySchema);
