// services/receiptService.js
const PDFGenerator = require("../utils/pdfGenerator");
const Receipt = require("../models/Receipt");
const Counter = require("../models/Counter");
const BaseService = require("./baseService");
const QRService = require("./qrService");
const { AppError } = require("../middleware/errorHandler");
const { assertSameBusiness, assertTenantAccess } = require("../utils/tenantAssert");
const { isBusinessOwnerRole } = require("../config/roles");
const path = require("path");
const fs = require("fs");

class ReceiptService extends BaseService {
  /**
   * Generate receipt data for a transaction
   */
  async generateReceiptData(transaction, type = "SALES") {
    const populatedTransaction = await this._populateTransaction(transaction);

    // Build items array from Transaction.items
    const items = [];
    if (populatedTransaction.items && populatedTransaction.items.length > 0) {
      for (const itemRef of populatedTransaction.items) {
        if (itemRef._id) {
          const product = itemRef.productId || {};
          items.push({
            id: itemRef._id,
            productId: product._id || itemRef.productId,
            sku: itemRef.sku || product.sku || "",
            name: itemRef.name || product.name || "Item",
            quantity: itemRef.quantity || 0,
            unitCode: itemRef.unitCode || itemRef.pricingSnapshot?.unitCode || "BASE",
            unitName: itemRef.pricingSnapshot?.unitName || itemRef.unitCode || "pcs",
            conversionFactor: itemRef.conversionFactor || itemRef.pricingSnapshot?.conversionFactor || 1,
            variantSku: itemRef.variantSku || "",
            unitPrice: itemRef.unitPrice ?? 0,
            totalPrice: itemRef.totalPrice ?? 0,
            taxRate: itemRef.taxRate ?? product.taxRate ?? 0,
            taxAmount: itemRef.taxAmount ?? 0,
            discountAmount: itemRef.discountAmount ?? 0,
            discountPercentage: itemRef.discountPercentage ?? 0,
            pricingSnapshot: itemRef.pricingSnapshot || null,
            warehouseLocation: itemRef.warehouseLocation || {},
            purchasedQuantity: itemRef.quantity || 0,
            isReleased: Boolean(itemRef.isReleased || (itemRef.releasedQuantity || 0) >= (itemRef.quantity || 0)),
            releasedQuantity: itemRef.releasedQuantity || 0,
            remainingQuantity: Math.max(0, (itemRef.quantity || 0) - (itemRef.releasedQuantity || 0)),
            product: product._id
              ? {
                  name: product.name,
                  sku: product.sku,
                  description: product.description,
                  category: product.category,
                  brand: product.brand,
                }
              : null,
          });
        }
      }
    }

    // Build released items from Transaction.itemsReleased
    const releasedItems = (populatedTransaction.itemsReleased || []).map(
      (item) => {
        const releasedBy = item.releasedBy || {};
        return {
          productId: item.productId?._id || item.productId,
          productName: item.productName || "",
          sku: item.sku || "",
          purchasedQuantity: item.purchasedQuantity || 0,
          quantityReleased: item.quantityReleased || 0,
          totalReleasedQuantity: item.totalReleasedQuantity || item.quantityReleased || 0,
          remainingQuantity: item.remainingQuantity ?? 0,
          releaseBatch: item.releaseBatch || 1,
          unitPrice: item.unitPrice || 0,
          totalPrice: item.totalPrice || 0,
          releasedBy: item.releasedBy?._id || item.releasedBy,
          releasedAt: item.releasedAt,
          releasedByName: releasedBy._id
            ? `${releasedBy.firstName || ""} ${releasedBy.lastName || ""}`.trim()
            : "N/A",
        };
      },
    );

    // Get store & business data with strict per-field Store -> Business fallback
    const { resolveReceiptIdentity, resolveEffectiveReceiptSettings } = require("./receiptFormatSpec");
    const store = populatedTransaction.storeId || {};
    const storeAddress = store.address || {};
    const businessId =
      populatedTransaction.businessId?._id ||
      populatedTransaction.businessId ||
      store.businessId?._id ||
      store.businessId ||
      null;

    let businessDoc =
      populatedTransaction.businessId && typeof populatedTransaction.businessId === "object" && populatedTransaction.businessId.name
        ? populatedTransaction.businessId
        : null;
    if (!businessDoc && businessId) {
      try {
        const Business = require("../models/Business");
        businessDoc = await Business.findById(businessId)
          .select("name logoUrl phone email website address registrationNumber currency settings documentBranding")
          .lean();
      } catch {}
    }

    const identity = resolveReceiptIdentity(businessDoc, store);
    const effectiveSettings = resolveEffectiveReceiptSettings(businessDoc, store);

    const receiptData = {
      receiptType: type,
      generatedAt: new Date().toISOString(),
      version: "2.0",

      business: {
        id: businessId,
        name: identity.business.name,
        logoUrl: identity.business.logoUrl,
        registrationNumber: identity.business.registrationNumber,
        taxId: identity.business.taxId,
      },

      store: {
        id: store._id,
        name: identity.store.name,
        code: identity.store.code,
        businessName: identity.business.name,
        address: identity.store.address,
        city: storeAddress.city || "",
        state: storeAddress.state || "",
        country: storeAddress.country || "",
        zipCode: storeAddress.zipCode || "",
        phone: identity.store.phone,
        email: identity.store.email,
        taxRate: store.taxRate || 0,
        currency: populatedTransaction.currency || store.currency || businessDoc?.currency || "NGN",
        receiptFooter: effectiveSettings.footerText,
      },

      receiptSettings: effectiveSettings,

      pricingSummarySnapshot: populatedTransaction.pricingSummarySnapshot || null,

      transaction: {
        id: populatedTransaction._id,
        number: populatedTransaction.transactionNumber,
        invoiceNumber: populatedTransaction.finalInvoiceNumber || "",
        status: populatedTransaction.status,
        createdAt: populatedTransaction.createdAt,
        updatedAt: populatedTransaction.updatedAt,
        salesTimestamp: populatedTransaction.salesTimestamp,
        paymentTimestamp: populatedTransaction.paymentTimestamp,
        releaseTimestamp: populatedTransaction.releaseTimestamp,
      },

      items: items,
      releasedItems: releasedItems,
      remainingItems: items
        .filter((it) => Number(it.remainingQuantity || 0) > 0)
        .map((it) => ({
          productId: it.productId,
          name: it.name,
          productName: it.name,
          sku: it.sku || "",
          quantityOrdered: Number(it.quantity || 0),
          quantityReleased: Number(it.releasedQuantity || 0),
          quantityRemaining: Number(it.remainingQuantity || 0),
          unitPrice: Number(it.unitPrice || 0),
          totalPrice: Number((Number(it.remainingQuantity || 0) * Number(it.unitPrice || 0)).toFixed(2)),
        })),
      releaseSummary: (() => {
        const totalPurchasedQty = items.reduce((s, it) => s + Math.max(0, Number(it.quantity || 0)), 0);
        const totalReleasedQty = items.reduce((s, it) => s + Math.min(Number(it.quantity || 0), Math.max(0, Number(it.releasedQuantity || 0))), 0);
        const remainingTotalQty = Math.max(0, totalPurchasedQty - totalReleasedQty);
        const remainingTotalValue = Number(
          items
            .reduce(
              (s, it) =>
                s +
                Math.max(0, Number(it.quantity || 0) - Number(it.releasedQuantity || 0)) *
                  Number(it.unitPrice || 0),
              0,
            )
            .toFixed(2),
        );
        const isPartialRelease =
          populatedTransaction.status === "PARTIALLY_RELEASED" ||
          populatedTransaction.warehouseStatus === "PARTIAL" ||
          (totalReleasedQty > 0 && remainingTotalQty > 0);
        return {
          warehouseStatus: populatedTransaction.warehouseStatus || (isPartialRelease ? "PARTIAL" : "PENDING"),
          isPartialRelease,
          releaseCount: populatedTransaction.releaseCount || 0,
          totalPurchasedQty,
          totalReleasedQty,
          remainingTotalQty,
          remainingTotalValue,
        };
      })(),

      summary: {
        subtotal: populatedTransaction.subtotal || 0,
        taxTotal: populatedTransaction.taxTotal || 0,
        discountTotal: populatedTransaction.discountTotal || 0,
        totalAmount: populatedTransaction.totalAmount || 0,
        amountPaid: populatedTransaction.amountPaid || 0,
        changeAmount: populatedTransaction.changeAmount || 0,
        paymentMethod: populatedTransaction.paymentMethod || "N/A",
      },

      staff: {
        salesAttendant: populatedTransaction.salesAttendantId
          ? {
              id: populatedTransaction.salesAttendantId._id,
              name: `${populatedTransaction.salesAttendantId.firstName || ""} ${populatedTransaction.salesAttendantId.lastName || ""}`.trim(),
              email: populatedTransaction.salesAttendantId.email || "",
              phone: populatedTransaction.salesAttendantId.phone || "",
              role: populatedTransaction.salesAttendantId.role || "",
            }
          : null,
        financeAttendant: populatedTransaction.financeAttendantId
          ? {
              id: populatedTransaction.financeAttendantId._id,
              name: `${populatedTransaction.financeAttendantId.firstName || ""} ${populatedTransaction.financeAttendantId.lastName || ""}`.trim(),
              email: populatedTransaction.financeAttendantId.email || "",
              phone: populatedTransaction.financeAttendantId.phone || "",
              role: populatedTransaction.financeAttendantId.role || "",
            }
          : null,
        warehouseStaff: populatedTransaction.warehouseStaffId
          ? {
              id: populatedTransaction.warehouseStaffId._id,
              name: `${populatedTransaction.warehouseStaffId.firstName || ""} ${populatedTransaction.warehouseStaffId.lastName || ""}`.trim(),
              email: populatedTransaction.warehouseStaffId.email || "",
              phone: populatedTransaction.warehouseStaffId.phone || "",
              role: populatedTransaction.warehouseStaffId.role || "",
            }
          : null,
      },

      timeline: {
        created: populatedTransaction.createdAt,
        sales: populatedTransaction.salesTimestamp,
        payment: populatedTransaction.paymentTimestamp,
        release: populatedTransaction.releaseTimestamp,
        updated: populatedTransaction.updatedAt,
      },

      // QR Codes - Store BOTH representations
      qrCodes: {
        // Image (PNG data-URL) for on-screen display
        salesQR: populatedTransaction.salesQR || null,
        paymentQR: populatedTransaction.paymentQR || null,
        releaseQR: populatedTransaction.releaseQR || null,
        invoiceQR: populatedTransaction.invoiceQR || null,
        // Raw signed string for scanning/printing
        salesQRData: populatedTransaction.salesQRData || null,
        paymentQRData: populatedTransaction.paymentQRData || null,
        releaseQRData: populatedTransaction.releaseQRData || null,
        invoiceQRData: populatedTransaction.invoiceQRData || null,
        salesQRGeneratedAt: populatedTransaction.salesQRGeneratedAt || null,
        paymentQRGeneratedAt: populatedTransaction.paymentQRGeneratedAt || null,
        releaseQRGeneratedAt: populatedTransaction.releaseQRGeneratedAt || null,
        invoiceQRGeneratedAt: populatedTransaction.invoiceQRGeneratedAt || null,
      },

      workflow: {
        salesStatus: populatedTransaction.salesStatus || "PENDING",
        paymentStatus: populatedTransaction.paymentStatus || "PENDING",
        warehouseStatus: populatedTransaction.warehouseStatus || "PENDING",
        status: populatedTransaction.status || "PENDING",
      },

      additionalData: {
        salesReceiptPrinted: populatedTransaction.salesReceiptPrinted || false,
        paymentReceiptPrinted:
          populatedTransaction.paymentReceiptPrinted || false,
        finalInvoicePrinted: populatedTransaction.finalInvoicePrinted || false,
      },
    };

    // ------------------------------------------------------------
    // CRITICAL FIX: Get the transaction's canonical QR for this type
    // ------------------------------------------------------------
    const qrFieldByType = {
      SALES: { image: "salesQR", data: "salesQRData" },
      PAYMENT: { image: "paymentQR", data: "paymentQRData" },
      RELEASE: { image: "releaseQR", data: "releaseQRData" },
      INVOICE: { image: "invoiceQR", data: "invoiceQRData" },
      FINAL: { image: "invoiceQR", data: "invoiceQRData" },
    };

    const qrFields = qrFieldByType[type] || qrFieldByType.SALES;
    const qrCodeImage = populatedTransaction[qrFields.image] || null;
    const qrCode = populatedTransaction[qrFields.data] || null;

    if (!qrCode) {
      console.warn(
        `[ReceiptService] No signed QR data found on transaction ${populatedTransaction._id} for type ${type}. ` +
          "The QR-generation step for this stage may not have run yet.",
      );
    }

    // Store the RAW string as qrCode (for printing/scanning)
    // Store the IMAGE as qrCodeImage (for on-screen display)
    receiptData.qrCode = qrCode; // Raw signed string - use this for printing!
    receiptData.qrCodeImage = qrCodeImage; // Rendered PNG - use this for display only!

    // Cache receipt data on transaction
    if (populatedTransaction._id) {
      populatedTransaction.receiptData = receiptData;
      await populatedTransaction.save();
    }

    const receipt = await this.createReceiptRecord(
      populatedTransaction,
      type,
      qrCode,
      qrCodeImage,
      receiptData,
    );

    return {
      receipt,
      receiptData,
    };
  }

  async _populateTransaction(transaction) {
    if (transaction.populated) {
      return transaction;
    }

    await transaction.populate({
      path: "storeId",
      select: "name address phone email taxRate currency receiptFooter",
    });

    await transaction.populate({
      path: "salesAttendantId",
      select: "firstName lastName email phone role",
    });

    await transaction.populate({
      path: "financeAttendantId",
      select: "firstName lastName email phone role",
    });

    await transaction.populate({
      path: "warehouseStaffId",
      select: "firstName lastName email phone role",
    });

    await transaction.populate({
      path: "items",
      populate: {
        path: "productId",
        select: "name sku unitPrice taxRate description category brand",
      },
    });

    await transaction.populate({
      path: "itemsReleased.releasedBy",
      select: "firstName lastName",
    });

    await transaction.populate({
      path: "itemsReleased.productId",
      select: "name sku unitPrice",
    });

    transaction.populated = true;
    return transaction;
  }

  /**
   * Format receipt for printing with enhanced data
   */
  formatReceiptForPrinting(receiptData) {
    const line = "═".repeat(56);
    const thinLine = "─".repeat(56);
    const width = 56;

    let receipt = "";

    receipt += `${line}\n`;
    receipt +=
      this._centerText(receiptData.store.name || "STORE", width) + "\n";
    receipt += this._centerText(receiptData.store.address || "", width) + "\n";
    receipt +=
      this._centerText(`Tel: ${receiptData.store.phone || ""}`, width) + "\n";
    receipt +=
      this._centerText(`Email: ${receiptData.store.email || ""}`, width) + "\n";
    if (receiptData.store.taxId) {
      receipt +=
        this._centerText(`Tax ID: ${receiptData.store.taxId}`, width) + "\n";
    }
    receipt += `${thinLine}\n`;

    receipt +=
      this._centerText(`=== ${receiptData.receiptType} RECEIPT ===`, width) +
      "\n";
    receipt += `${thinLine}\n`;

    receipt += `Transaction: ${receiptData.transaction.number}\n`;
    if (receiptData.transaction.invoiceNumber) {
      receipt += `Invoice: ${receiptData.transaction.invoiceNumber}\n`;
    }
    receipt += `Date: ${new Date(receiptData.transaction.createdAt).toLocaleString()}\n`;
    receipt += `Status: ${receiptData.transaction.status}\n`;
    receipt += `${thinLine}\n`;

    const currency = receiptData.store?.currency || "NGN";
    receipt += this._formatItemsSection(receiptData.items, currency);

    if (receiptData.releasedItems && receiptData.releasedItems.length > 0) {
      receipt += `${thinLine}\n`;
      receipt += this._formatReleasedItemsSection(receiptData.releasedItems, currency);
    }

    receipt += `${thinLine}\n`;
    receipt += this._formatSummarySection(receiptData.summary, currency);

    receipt += `${thinLine}\n`;
    receipt += this._formatStaffSection(receiptData.staff);

    receipt += `${thinLine}\n`;
    receipt += this._formatTimelineSection(receiptData.timeline);

    if (receiptData.additionalData.notes) {
      receipt += `${thinLine}\n`;
      receipt += `Notes: ${receiptData.additionalData.notes}\n`;
    }

    receipt += `${thinLine}\n`;
    receipt +=
      this._centerText(
        receiptData.store.receiptFooter || "Thank you for your business!",
        width,
      ) + "\n";
    receipt +=
      this._centerText("Please keep this receipt for your records", width) +
      "\n";
    receipt += `${line}\n`;

    return receipt;
  }

  _getCurrencySymbol(currency = "NGN") {
    const map = { NGN: "NGN ", USD: "$", EUR: "EUR ", GBP: "GBP ", GHS: "GHS ", KES: "KES ", ZAR: "ZAR " };
    return map[String(currency || "NGN").toUpperCase()] || `${currency} `;
  }

  _formatItemsSection(items, currency = "NGN") {
    if (!items || items.length === 0) {
      return "No items in this receipt\n";
    }

    let section = "ITEMS\n";
    section += "─".repeat(56) + "\n";
    section += `${this._padRight("Item", 22)}${this._padRight("Qty", 6)}${this._padRight("Price", 12)}${this._padRight("Tax", 8)}${"Total"}\n`;
    section += "─".repeat(56) + "\n";

    let totalItems = 0;
    let totalQuantity = 0;

    const cur = this._getCurrencySymbol(currency);
    for (const item of items) {
      const name =
        item.name.length > 22 ? item.name.substring(0, 20) + ".." : item.name;
      const qtyStr = item.unitCode && item.unitCode !== "BASE" ? `${item.quantity}${item.unitCode.slice(0, 3)}` : item.quantity.toString();
      section += `${this._padRight(name, 22)}${this._padRight(qtyStr, 6)}${this._padRight(cur + Number(item.unitPrice || 0).toFixed(2), 12)}${this._padRight(cur + Number(item.taxAmount || 0).toFixed(2), 8)}${cur}${Number(item.totalPrice || 0).toFixed(2)}\n`;

      if (item.sku || item.discountAmount > 0 || item.pricingSnapshot?.priceListName) {
        const parts = [];
        if (item.sku) parts.push(`SKU: ${item.sku}`);
        if (item.pricingSnapshot?.priceListName) parts.push(`List: ${item.pricingSnapshot.priceListName}`);
        if (item.discountAmount > 0) parts.push(`Discount: ${cur}${Number(item.discountAmount).toFixed(2)}`);
        if (
          item.warehouseLocation &&
          (item.warehouseLocation.aisle || item.warehouseLocation.shelf)
        ) {
          parts.push(`Location: ${item.warehouseLocation.aisle || ""}${item.warehouseLocation.shelf ? "-" + item.warehouseLocation.shelf : ""}`);
        }
        if (parts.length > 0) {
          section += `  ${parts.join(" | ")}\n`;
        }
      }

      totalItems++;
      totalQuantity += item.quantity;
    }

    section += "─".repeat(56) + "\n";
    section += `${this._padRight(`Total: ${totalItems} items`, 40)}Qty: ${totalQuantity}\n`;

    return section;
  }

  _formatReleasedItemsSection(releasedItems, currency = "NGN") {
    if (!releasedItems || releasedItems.length === 0) {
      return "";
    }
    const cur = this._getCurrencySymbol(currency);

    let section = "RELEASED ITEMS\n";
    section += "─".repeat(56) + "\n";
    section += `${this._padRight("Item", 22)}${this._padRight("Qty", 6)}${this._padRight("Price", 12)}${"Total"}\n`;
    section += "─".repeat(56) + "\n";

    for (const item of releasedItems) {
      const name = item.productName || "Item";
      const displayName =
        name.length > 22 ? name.substring(0, 20) + ".." : name;
      section += `${this._padRight(displayName, 22)}${this._padRight(item.quantityReleased.toString(), 6)}${this._padRight(cur + Number(item.unitPrice || 0).toFixed(2), 12)}${cur}${Number(item.totalPrice || 0).toFixed(2)}\n`;
      if (item.releasedByName) {
        section += `  Released By: ${item.releasedByName}\n`;
      }
    }

    return section;
  }

  _formatSummarySection(summary, currency = "NGN") {
    const cur = this._getCurrencySymbol(currency);
    let section = "SUMMARY\n";
    section += "─".repeat(56) + "\n";
    section += `Subtotal: ${this._padLeft(cur + Number(summary.subtotal || 0).toFixed(2), 47)}\n`;
    section += `Tax: ${this._padLeft(cur + Number(summary.taxTotal || 0).toFixed(2), 52)}\n`;
    if (Number(summary.discountTotal || 0) > 0) {
      section += `Discount: ${this._padLeft("-" + cur + Number(summary.discountTotal).toFixed(2), 48)}\n`;
    }
    section += "─".repeat(56) + "\n";
    section += `TOTAL: ${this._padLeft(cur + Number(summary.totalAmount || 0).toFixed(2), 50)}\n`;
    section += "─".repeat(56) + "\n";
    section += `Amount Paid: ${this._padLeft(cur + Number(summary.amountPaid || 0).toFixed(2), 44)}\n`;
    section += `Change: ${this._padLeft(cur + Number(summary.changeAmount || 0).toFixed(2), 50)}\n`;
    section += `Payment Method: ${summary.paymentMethod}\n`;
    if (summary.paymentReference) {
      section += `Reference: ${summary.paymentReference}\n`;
    }
    return section;
  }

  _formatStaffSection(staff) {
    let section = "STAFF\n";
    section += "─".repeat(56) + "\n";

    if (staff.salesAttendant) {
      section += `Sales: ${staff.salesAttendant.name}`;
      if (staff.salesAttendant.email) {
        section += ` (${staff.salesAttendant.email})`;
      }
      section += "\n";
    }
    if (staff.financeAttendant) {
      section += `Finance: ${staff.financeAttendant.name}`;
      if (staff.financeAttendant.email) {
        section += ` (${staff.financeAttendant.email})`;
      }
      section += "\n";
    }
    if (staff.warehouseStaff) {
      section += `Warehouse: ${staff.warehouseStaff.name}`;
      if (staff.warehouseStaff.email) {
        section += ` (${staff.warehouseStaff.email})`;
      }
      section += "\n";
    }

    return section;
  }

  _formatTimelineSection(timeline) {
    let section = "TIMELINE\n";
    section += "─".repeat(56) + "\n";

    const formatDate = (date) => {
      if (!date) return "N/A";
      return new Date(date).toLocaleString();
    };

    section += `Created: ${formatDate(timeline.created)}\n`;
    if (timeline.sales) section += `Sales: ${formatDate(timeline.sales)}\n`;
    if (timeline.payment)
      section += `Payment: ${formatDate(timeline.payment)}\n`;
    if (timeline.release)
      section += `Release: ${formatDate(timeline.release)}\n`;
    if (timeline.completed)
      section += `Completed: ${formatDate(timeline.completed)}\n`;

    return section;
  }

  /**
   * @deprecated No longer used - kept for backward compatibility
   */
  async generateReceiptQR(transactionId, storeId, type, step) {
    return await QRService.generateQR({
      type: type,
      transactionId: transactionId,
      storeId: storeId,
      step: step || type,
      metadata: {
        receiptType: type,
        generatedAt: new Date().toISOString(),
      },
    });
  }

  /**
   * Find the highest existing numeric receipt sequence for a given store & year.
   * Ensures counters initialized on databases with pre-existing/test receipts
   * never collide with older records.
   */
  async _getMaxReceiptSeqForStoreYear(storeId, year) {
    const prefix = `RCP-${year}-`;
    const docs = await Receipt.find(
      {
        storeId,
        receiptNumber: { $regex: `^RCP-${year}-\\d+$` },
      },
      { receiptNumber: 1 },
    ).lean();

    let maxSeq = 0;
    for (const doc of docs) {
      const suffix = doc.receiptNumber.slice(prefix.length);
      const num = parseInt(suffix, 10);
      if (Number.isFinite(num) && num > maxSeq) {
        maxSeq = num;
      }
    }
    return maxSeq;
  }

  /**
   * Atomically generate the next per-store, per-year receipt number.
   */
  async _generateNextReceiptNumber(storeId, year = new Date().getFullYear()) {
    const storeIdStr = String(storeId?._id || storeId);
    const key = `receipt:${storeIdStr}:${year}`;
    const seq = await Counter.nextSequence(key, () =>
      this._getMaxReceiptSeqForStoreYear(storeIdStr, year),
    );
    return `RCP-${year}-${String(seq).padStart(6, "0")}`;
  }

  /**
   * Create receipt record.
   *
   * qrCode:      raw signed payload string (QRService.validateQR-compatible)
   * qrCodeImage: rendered PNG data-URL of that same QR, for on-screen display.
   */
  async createReceiptRecord(transaction, type, qrCode, qrCodeImage, receiptData) {
    const storeId = transaction.storeId?._id || transaction.storeId;
    const businessId = transaction.businessId?._id || transaction.businessId;
    const year = new Date().getFullYear();
    const key = `receipt:${String(storeId)}:${year}`;

    const maxAttempts = 5;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const receiptNumber = await this._generateNextReceiptNumber(storeId, year);

      const receipt = new Receipt({
        businessId,
        transactionId: transaction._id,
        storeId,
        type: type,
        receiptNumber,
        // CRITICAL: Store the raw signed string as the canonical qrCode
        qrCode: qrCode || "",
        // Store the PNG image separately for display
        qrCodeImage: qrCodeImage || null,
        // Human-readable snapshot of what's encoded
        qrPayload: qrCode ? QRService.decodePayload(qrCode) || {} : {},
        receiptData: receiptData,
        printed: false,
        printCount: 0,
      });

      try {
        await receipt.save();
        return receipt;
      } catch (err) {
        if (err && err.code === 11000 && attempt < maxAttempts) {
          // Resync counter to the highest existing sequence in this store+year and retry
          const maxSeq = await this._getMaxReceiptSeqForStoreYear(storeId, year);
          await Counter.syncMinimum(key, maxSeq);
          continue;
        }
        throw err;
      }
    }
  }

  /**
   * Generate PDF for receipt
   */
  async generateReceiptPDF(transaction, store, type) {
    const receiptData = await this.generateReceiptData(transaction, type);
    const formattedReceipt = this.formatReceiptForPrinting(receiptData);

    const buffer = await PDFGenerator.generateReceipt(
      {
        ...receiptData,
        formattedText: formattedReceipt,
      },
      { size: type === "INVOICE" ? "A4" : "A6" },
    );

    return buffer;
  }

  /**
   * Save receipt to disk
   */
  async saveReceipt(buffer, filename) {
    const receiptsDir = path.join(__dirname, "../../receipts");
    if (!fs.existsSync(receiptsDir)) {
      fs.mkdirSync(receiptsDir, { recursive: true });
    }
    const filepath = path.join(receiptsDir, filename);
    fs.writeFileSync(filepath, buffer);
    return filepath;
  }

  /**
   * Get receipts by transaction with filtering
   */
  async getReceiptsByTransaction(transactionId, type = null) {
    const query = { transactionId };
    if (type) {
      query.type = type;
    }
    return await Receipt.find(query)
      .populate("printedBy", "firstName lastName")
      .sort({ createdAt: -1 });
  }

  /**
   * Get receipt by ID with access control
   */
 
async getReceiptById(id, user) {
  const { buildCanonicalReceipt } = require("./receiptFormatSpec");
  const receipt = await Receipt.findById(id)
    .populate(
      "businessId",
      "name logoUrl phone email website address registrationNumber currency settings documentBranding",
    )
    .populate("storeId", "name code address phone email receiptFooter receiptSettings currency")
    .populate({
      path: "transactionId",
      populate: [
        { path: "items", select: "sku name quantity unitPrice discountAmount discountPercentage taxRate taxAmount totalPrice releasedQuantity" },
        { path: "salesAttendantId", select: "firstName lastName email" },
        { path: "financeAttendantId", select: "firstName lastName email" },
        { path: "warehouseStaffId", select: "firstName lastName email" },
      ],
    })
    .populate("printedBy", "firstName lastName");

  if (!receipt) {
    throw new AppError("Receipt not found", 404);
  }

  // Enforce fail-closed business + store tenant isolation across all roles
  assertTenantAccess(receipt, user);

  // Attach unified canonical payload with per-field Store -> Business fallback & effective settings
  const obj = receipt.toObject ? receipt.toObject() : { ...receipt };
  obj.canonicalReceipt = buildCanonicalReceipt(obj, {
    business: obj.businessId,
    store: obj.storeId,
  });
  return obj;
}

  /**
   * Mark receipt as printed
   */
  async markAsPrinted(receiptId, userId, expectedBusinessId = null) {
    const receipt = await Receipt.findById(receiptId);
    if (!receipt) {
      throw new AppError("Receipt not found", 404);
    }

    assertSameBusiness(
      receipt,
      expectedBusinessId,
      "Access denied across business boundaries",
    );

    receipt.printed = true;
    receipt.printedAt = new Date();
    receipt.printedBy = userId;
    receipt.printCount = (receipt.printCount || 0) + 1;
    await receipt.save();

    return receipt;
  }

  /**
   * Get receipts with pagination and filters
   */
  async getReceipts(filters = {}) {
    const {
      page = 1,
      limit = 20,
      storeId,
      type,
      startDate,
      endDate,
      search,
      businessId,                                   // ✅ Phase 3
    } = filters;

    const query = { businessId };                   // ✅ Phase 3: caller passes businessId

    if (storeId) {
      query.storeId = storeId;
    }

    if (type) {
      query.type = type;
    }

    if (startDate || endDate) {
      query.createdAt = {};
      if (startDate) query.createdAt.$gte = new Date(startDate);
      if (endDate) query.createdAt.$lte = new Date(endDate);
    }

    if (search) {
      query.$or = [
        { receiptNumber: { $regex: search, $options: "i" } },
        { type: { $regex: search, $options: "i" } },
      ];
    }

    const skip = (page - 1) * limit;

    const [receipts, total] = await Promise.all([
      Receipt.find(query)
        .select("-qrCodeImage -qrPayload -receiptData.qrCodes -receiptData.items -receiptData.releasedItems")
        .populate("transactionId", "transactionNumber totalAmount status")
        .populate("storeId", "name code")
        .populate("printedBy", "firstName lastName")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit))
        .lean(),
      Receipt.countDocuments(query),
    ]);

    return {
      receipts,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    };
  }

  // Utility methods
  _centerText(text, width) {
    const trimmed = text.trim();
    if (trimmed.length >= width) return trimmed;
    const padding = Math.floor((width - trimmed.length) / 2);
    return " ".repeat(padding) + trimmed;
  }

  _padRight(text, width) {
    const str = String(text);
    return str + " ".repeat(Math.max(0, width - str.length));
  }

  _padLeft(text, width) {
    const str = String(text);
    return " ".repeat(Math.max(0, width - str.length)) + str;
  }
}

module.exports = new ReceiptService();