const mongoose = require('mongoose');

const quotationRevisionSchema = new mongoose.Schema(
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
    revisionNumber: {
      type: Number,
      required: true,
    },
    quotationNumber: String,
    statusAtSnapshot: String,
    reason: String,
    snapshot: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
  },
  { timestamps: true },
);

quotationRevisionSchema.index({ quotationId: 1, revisionNumber: -1 });

module.exports = mongoose.model('QuotationRevision', quotationRevisionSchema);
