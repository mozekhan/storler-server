const mongoose = require("mongoose");

const transactionSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Business",
      required: true,
      index: true,
    },
    transactionNumber: {
      type: String,
      required: true,
    },
    storeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Store",
      required: true,
    },

    // Sales Phase
    salesAttendantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      default: null,
    },
    channel: {
      type: String,
      enum: ["POS", "MOBILE", "WEB", "API"],
      default: "MOBILE",
    },
    currency: {
      type: String,
      uppercase: true,
      trim: true,
      default: "NGN",
    },
    exchangeRate: {
      type: Number,
      default: 1,
    },

    items: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "TransactionItem",
      },
    ],
    subtotal: {
      type: Number,
      default: 0,
    },
    costTotal: {
      type: Number,
      default: 0,
    },
    taxTotal: {
      type: Number,
      default: 0,
    },
    discountTotal: {
      type: Number,
      default: 0,
    },
    priceListId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PriceList",
      default: null,
    },
    documentDiscountType: {
      type: String,
      enum: ["NONE", "PERCENT", "FIXED"],
      default: "NONE",
    },
    documentDiscountValue: {
      type: Number,
      default: 0,
      min: 0,
    },
    deliveryFee: {
      type: Number,
      default: 0,
      min: 0,
    },
    additionalCharges: {
      type: Number,
      default: 0,
      min: 0,
    },
    pricingApprovalId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PricingApproval",
      default: null,
    },
    pricingSummarySnapshot: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    totalAmount: {
      type: Number,
      default: 0,
    },
    paidAmount: {
      type: Number,
      default: 0,
    },
    balanceDue: {
      type: Number,
      default: 0,
    },
    isCreditSale: {
      type: Boolean,
      default: false,
    },
    cancelledBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    cancelledAt: Date,
    cancelReason: String,
    salesTimestamp: Date,

    // QR Codes - Each step has its own QR.
    // "QR" fields hold a rendered PNG data-URL (data:image/png;base64,...)
    // for on-screen <Image> display. "QRData" fields hold the raw signed
    // compact JSON string that was actually encoded into that image -
    // this is what must be used for re-printing/scanning validation
    // (QRService.validateQR expects exactly this string). Keep both in
    // sync: they are always generated from the same QRService.generateQR()
    // call, never regenerated independently.
    salesQR: String, // QR image after item selection (Step 1)
    salesQRData: String, // Raw signed payload for salesQR
    salesQRGeneratedAt: Date,
    paymentQR: String, // QR image after payment (Step 2)
    paymentQRData: String, // Raw signed payload for paymentQR
    paymentQRGeneratedAt: Date,
    releaseQR: String, // QR image after warehouse release (Step 3)
    releaseQRData: String, // Raw signed payload for releaseQR
    releaseQRGeneratedAt: Date,
    invoiceQR: String, // QR image for final invoice (Step 4)
    invoiceQRData: String, // Raw signed payload for invoiceQR
    invoiceQRGeneratedAt: Date,

    // QR Status Tracking
    qrStatus: {
      salesQRScanned: {
        type: Boolean,
        default: false,
      },
      salesQRScannedAt: Date,
      salesQRScannedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
      paymentQRScanned: {
        type: Boolean,
        default: false,
      },
      paymentQRScannedAt: Date,
      paymentQRScannedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
      releaseQRScanned: {
        type: Boolean,
        default: false,
      },
      releaseQRScannedAt: Date,
      releaseQRScannedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
      invoiceQRScanned: {
        type: Boolean,
        default: false,
      },
      invoiceQRScannedAt: Date,
      invoiceQRScannedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    },

    salesReceiptPrinted: {
      type: Boolean,
      default: false,
    },
    salesStatus: {
      type: String,
      enum: ["PENDING", "SALES_QR_PRINTED", "CANCELLED"],
      default: "PENDING",
    },

    // Finance Phase
    financeAttendantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    paymentMethod: {
      type: String,
      enum: ["CASH", "CARD", "TRANSFER", "CREDIT", "MOBILE_MONEY"],
    },
    paymentAmount: Number,
    amountPaid: Number,
    changeAmount: Number,
    paymentTimestamp: Date,
    paymentReceiptPrinted: {
      type: Boolean,
      default: false,
    },
    paymentStatus: {
      type: String,
      enum: ["PENDING", "PAID", "REFUNDED"],
      default: "PENDING",
    },

    // Warehouse Phase
    warehouseStaffId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    releaseTimestamp: Date,
    itemsReleased: [
      {
        productId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Product",
        },
        productName: String,
        sku: String,
        purchasedQuantity: Number,
        quantityReleased: Number,
        totalReleasedQuantity: Number,
        remainingQuantity: Number,
        releaseBatch: Number,
        unitPrice: Number,
        totalPrice: Number,
        releasedBy: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
        },
        releasedAt: {
          type: Date,
          default: Date.now,
        },
      },
    ],
    finalInvoiceNumber: String,
    finalInvoicePrinted: {
      type: Boolean,
      default: false,
    },
    warehouseStatus: {
      type: String,
      enum: ["PENDING", "RELEASED", "PARTIAL", "PARTIALLY_RELEASED"],
      default: "PENDING",
    },
    releaseCount: {
      type: Number,
      default: 0,
    },

    // Workflow State
    status: {
      type: String,
      enum: [
        "PENDING", // Initial state
        "SALES_QR",
        "PAID",
        "PAYMENT_QR", // Payment QR generated - ready for warehouse scan
        "PARTIALLY_RELEASED", // Partial release recorded - eligible for remaining release
        "RELEASE_QR", // Release QR generated - ready for invoice
        "INVOICE_QR",
        "COMPLETED", // Transaction complete
        "CANCELLED",
        "REFUNDED",
      ],
      default: "PENDING",
    },

    // Receipt Data Cache
    receiptData: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },

    // Audit
    auditTrail: [
      {
        action: String,
        actorId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
        },
        actorRole: String,
        timestamp: {
          type: Date,
          default: Date.now,
        },
        details: Object,
        ipAddress: String,
        deviceInfo: String,
      },
    ],
  },
  {
    timestamps: true,
  },
);

transactionSchema.index({ storeId: 1, status: 1 });
transactionSchema.index({ salesTimestamp: -1 });
transactionSchema.index({ finalInvoiceNumber: 1 });
transactionSchema.index({ storeId: 1, transactionNumber: 1 }, { unique: true });
transactionSchema.index({ businessId: 1, createdAt: -1 });
transactionSchema.index({ businessId: 1, storeId: 1, createdAt: -1 });
transactionSchema.index({ businessId: 1, storeId: 1, status: 1, createdAt: -1 });
transactionSchema.index({ businessId: 1, storeId: 1, warehouseStatus: 1, status: 1, createdAt: 1 });
transactionSchema.index({ businessId: 1, paymentStatus: 1, paymentTimestamp: -1 });
transactionSchema.index({ businessId: 1, salesAttendantId: 1, createdAt: -1 });
transactionSchema.index({ businessId: 1, paymentMethod: 1, createdAt: -1 });
transactionSchema.index({ businessId: 1, customerId: 1, createdAt: -1 });

module.exports = mongoose.model("Transaction", transactionSchema);
