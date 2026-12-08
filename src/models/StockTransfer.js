const mongoose = require('mongoose');

const stockTransferSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      required: true,
      index: true,
    },
    transferNumber: {
      type: String,
      required: true,
      trim: true,
    },
    fromStoreId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Store',
      required: true,
    },
    toStoreId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Store',
      required: true,
    },
    items: [
      {
        productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
        sku: String,
        name: String,
        quantity: { type: Number, required: true, min: 1 },
        unitCost: { type: Number, default: 0 },
      },
    ],
    transferCost: { type: Number, default: 0, min: 0 },
    status: {
      type: String,
      enum: ['PENDING', 'IN_TRANSIT', 'RECEIVED', 'CANCELLED'],
      default: 'IN_TRANSIT',
    },
    dispatchedAt: { type: Date, default: Date.now },
    expectedArrivalAt: Date,
    receivedAt: Date,
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    receivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    notes: String,
  },
  { timestamps: true },
);

stockTransferSchema.index({ businessId: 1, transferNumber: 1 }, { unique: true });
stockTransferSchema.index({ businessId: 1, status: 1, dispatchedAt: -1 });

module.exports = mongoose.model('StockTransfer', stockTransferSchema);
