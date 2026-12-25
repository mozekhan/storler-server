// models/BarcodePrintJob.js
const mongoose = require('mongoose');

const barcodePrintJobSchema = new mongoose.Schema(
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
    },
    printedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    mode: {
      type: String,
      enum: ['SINGLE', 'BULK'],
      default: 'SINGLE',
    },
    labelSize: {
      type: String,
      enum: ['40x30', '50x30', '50x40', '60x40', 'A4_SHEET', 'CUSTOM'],
      default: '50x30',
    },
    barcodeType: {
      type: String,
      enum: ['CODE128', 'QR'],
      default: 'CODE128',
    },
    outputFormat: {
      type: String,
      enum: ['PDF', 'PNG', 'SVG', 'ESCPOS', 'TSPL'],
      default: 'PDF',
    },
    totalLabels: {
      type: Number,
      required: true,
      min: 1,
    },
    items: [
      {
        productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
        sku: String,
        name: String,
        barcode: String,
        quantity: { type: Number, required: true, min: 1 },
      },
    ],
  },
  { timestamps: true },
);

barcodePrintJobSchema.index({ businessId: 1, createdAt: -1 });

module.exports = mongoose.model('BarcodePrintJob', barcodePrintJobSchema);
