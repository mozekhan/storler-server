const Transaction = require("../models/Transaction");
const TransactionItem = require("../models/TransactionItem");
const Product = require("../models/Product");
const Store = require("../models/Store");
const Business = require("../models/Business");
const Inventory = require("../models/Inventory");
const BaseService = require("./baseService");
const QRService = require("./qrService");
const InventoryService = require("./inventoryService");
const PaymentService = require("./paymentService");
const ReceiptService = require("./receiptService");
const NotificationService = require("./notificationService");
const PricingEngineService = require("./pricingEngineService");
const PricingManagementService = require("./pricingManagementService");
const MoneyMath = require("../utils/moneyMath");
const { AppError } = require("../middleware/errorHandler");
const { isBusinessOwnerRole } = require("../config/roles");
const {
  assertSameBusiness,
  assertTenantAccess,
  isSameBusiness,
  resolveBusinessId,
} = require("../utils/tenantAssert");

class TransactionService extends BaseService {
  // ============================================================
  // TRANSACTION CREATION
  // ============================================================
  async createTransactionWithItems(userId, storeId, items, ip, userAgent, pricingOptions = {}) {
    if (!storeId) {
      throw new AppError("Store ID is required to create a transaction", 400);
    }

    const store = await Store.findById(storeId);
    if (!store) {
      throw new AppError("Selected store not found", 404);
    }

    const businessId = store.businessId;
    const business = await Business.findById(businessId).select("currency").lean();

    // Central Universal Pricing Engine evaluation (authoritative backend pricing)
    const evaluation = await PricingEngineService.evaluateCart({
      businessId,
      storeId,
      customerId: pricingOptions.customerId || null,
      priceListId: pricingOptions.priceListId || null,
      items,
      documentDiscount: pricingOptions.documentDiscount || null,
      deliveryFee: Number(pricingOptions.deliveryFee || 0),
      additionalCharges: Number(pricingOptions.additionalCharges || 0),
      user: pricingOptions.user || { _id: userId },
      approvalToken: pricingOptions.approvalToken || null,
    });

    if (evaluation.summary.requiresApproval && !pricingOptions.skipApprovalCheck) {
      const err = new AppError(
        evaluation.summary.violations?.[0] || "Manager pricing approval is required for this transaction",
        403,
      );
      err.code = "PRICING_APPROVAL_REQUIRED";
      err.details = {
        violations: evaluation.summary.violations,
        evaluation: evaluation.summary,
      };
      throw err;
    }

    // Generate transaction number
    const count = await Transaction.countDocuments({ storeId });
    const transactionNumber = `STR-${new Date().getFullYear()}-${String(count + 1).padStart(6, "0")}`;

    // Create transaction
    const transaction = new Transaction({
      businessId,
      transactionNumber,
      storeId,
      customerId: pricingOptions.customerId || null,
      priceListId: evaluation.summary.priceListId || null,
      documentDiscountType: pricingOptions.documentDiscount?.type || "NONE",
      documentDiscountValue: Number(pricingOptions.documentDiscount?.value || 0),
      deliveryFee: evaluation.summary.deliveryFee || 0,
      additionalCharges: evaluation.summary.additionalCharges || 0,
      pricingApprovalId: evaluation.summary.approvalId || null,
      pricingSummarySnapshot: evaluation.summary,
      currency: evaluation.summary.currency || business?.currency || store.currency || "NGN",
      salesAttendantId: userId,
      salesTimestamp: new Date(),
      status: "PENDING",
      salesStatus: "PENDING",
      qrStatus: {
        salesQRScanned: false,
        paymentQRScanned: false,
        releaseQRScanned: false,
        invoiceQRScanned: false,
      },
    });

    await transaction.save();

    // Process items with compensating stock rollback if any item fails
    let subtotal = 0;
    let taxTotal = 0;
    let costTotal = 0;
    let addedItems = [];
    const reservedTracker = [];
    try {
      const processed = await this.processTransactionItems(
        transaction,
        evaluation.items,
        storeId,
        reservedTracker,
      );
      subtotal = processed.subtotal;
      taxTotal = processed.taxTotal;
      costTotal = processed.costTotal;
      addedItems = processed.addedItems;
    } catch (itemErr) {
      for (const r of reservedTracker) {
        try {
          if (typeof InventoryService.releaseReservedStock === "function") {
            await InventoryService.releaseReservedStock(r.productId, storeId, r.baseQty);
          } else {
            await Inventory.updateOne(
              { productId: r.productId, storeId },
              { $inc: { reservedQuantity: -r.baseQty } },
            );
          }
        } catch (_) {
          await Inventory.updateOne(
            { productId: r.productId, storeId },
            { $inc: { reservedQuantity: -r.baseQty } },
          ).catch(() => {});
        }
      }
      await TransactionItem.deleteMany({ transactionId: transaction._id }).catch(() => {});
      await Transaction.deleteOne({ _id: transaction._id }).catch(() => {});
      throw itemErr;
    }

    // Update transaction totals from central engine summary (decimal-safe)
    transaction.subtotal = evaluation.summary.subtotal;
    transaction.costTotal = costTotal;
    transaction.taxTotal = evaluation.summary.taxTotal;
    transaction.discountTotal = evaluation.summary.discountTotal;
    transaction.totalAmount = evaluation.summary.totalAmount;
    transaction.balanceDue = transaction.totalAmount;
    await transaction.save();

    // Atomically increment usageCount for any PricingRules applied to this transaction
    const appliedRuleIdSet = new Set();
    for (const line of evaluation.items || []) {
      for (const rid of line.pricingSnapshot?.appliedRuleIds || []) {
        if (rid) appliedRuleIdSet.add(String(rid));
      }
    }
    for (const rid of evaluation.summary?.appliedOrderRuleIds || []) {
      if (rid) appliedRuleIdSet.add(String(rid));
    }
    if (appliedRuleIdSet.size > 0) {
      const PricingRule = require("../models/PricingRule");
      await PricingRule.updateMany(
        { _id: { $in: [...appliedRuleIdSet] }, businessId },
        { $inc: { usageCount: 1 } },
      ).catch(() => {});
    }

    // Consume single-use approval token if applied
    if (pricingOptions.approvalToken) {
      await PricingManagementService.consumeApprovalToken(
        businessId,
        pricingOptions.approvalToken,
        transaction._id,
      ).catch(() => {});
    }

    // Log audit
    await this.auditLog(
      userId,
      "SALES_ATTENDANT",
      "CREATE",
      "Transaction",
      transaction._id,
      storeId,
      businessId,
      {
        after: transaction.toObject(),
        metadata: { ipAddress: ip, userAgent, items: addedItems },
      },
    );

    // Populate transaction
    const populatedTransaction = await this.populateTransaction(
      transaction._id,
    );

    // Generate Sales QR
    const salesQRResult = await this.generateSalesQR(
      populatedTransaction,
      userId,
      ip,
      userAgent,
    );

    return {
      ...populatedTransaction.toObject(),
      salesQR: salesQRResult.salesQR,
      salesQRGeneratedAt: salesQRResult.salesQRGeneratedAt,
      status: salesQRResult.status,
      qrStatus: salesQRResult.qrStatus,
    };
  }

  /**
   * Process evaluated transaction items (reserves base-unit inventory & persists immutable pricingSnapshot)
   */
  async processTransactionItems(transaction, items, storeId, reservedTracker = []) {
    let subtotal = 0;
    let taxTotal = 0;
    let costTotal = 0;
    const addedItems = [];

    for (const item of items) {
      const { productId, quantity } = item;
      if (!productId || !quantity || quantity <= 0) continue;

      const product = await Product.findById(productId);
      if (!product) {
        throw new AppError(`Product ${productId} not found`, 404);
      }

      const conversionFactor = Number(item.conversionFactor || 1);
      const baseQty = MoneyMath.round(quantity * conversionFactor, 4);

      // Reserve inventory atomically in base units
      await InventoryService.reserveStock(productId, storeId, baseQty);
      reservedTracker.push({ productId, baseQty });

      const effectiveUnitPrice = Number(item.unitPrice ?? product.unitPrice ?? 0);
      const effectiveTaxRate = Number(item.taxRate ?? product.taxRate ?? 0);
      const lineDiscount = Number(item.discountAmount ?? 0);
      const totalPrice = Number(item.subtotal ?? MoneyMath.mul(effectiveUnitPrice, quantity));
      const taxAmount = Number(item.taxAmount ?? 0);
      const unitCost = Number(item.costPrice ?? MoneyMath.mul(product.costPrice || 0, conversionFactor));
      const cogsAmount = MoneyMath.mul(unitCost, quantity);

      const transactionItem = new TransactionItem({
        businessId: transaction.businessId,
        storeId,
        transactionId: transaction._id,
        productId: product._id,
        costPrice: unitCost,
        cogsAmount,

        sku: product.sku,
        variantSku: item.variantSku || "",
        name: product.name,
        description: product.description,
        category: product.category,
        subCategory: product.subCategory,
        brand: product.brand,
        barcode: product.barcode,
        imageUrl: product.imageUrl,
        unitOfMeasure: item.unitName || product.unitOfMeasure,
        unitCode: item.unitCode || "BASE",
        conversionFactor,
        baseUnitQuantity: baseQty,

        quantity,
        unitPrice: effectiveUnitPrice,
        discountAmount: lineDiscount,
        discountPercentage: Number(item.discountPercentage || 0),
        totalPrice,
        taxRate: effectiveTaxRate,
        taxAmount,
        pricingSnapshot: item.pricingSnapshot || null,
        warehouseLocation: product.warehouseLocation,
      });

      await transactionItem.save();
      transaction.items.push(transactionItem._id);

      subtotal = MoneyMath.add(subtotal, totalPrice);
      taxTotal = MoneyMath.add(taxTotal, taxAmount);
      costTotal = MoneyMath.add(costTotal, cogsAmount);
      addedItems.push({
        productId: product._id,
        variantSku: item.variantSku || "",
        unitCode: item.unitCode || "BASE",
        name: product.name,
        quantity,
        totalPrice,
      });
    }

    return { subtotal, taxTotal, costTotal, addedItems };
  }

  /**
   * Generate Sales QR (Step 1)
   * CRITICAL: Stores BOTH the image (for display) and raw data (for scanning)
   */
  async generateSalesQR(transaction, userId, ip, userAgent) {
    if (transaction.items.length === 0) {
      throw new AppError("Transaction has no items", 400);
    }

    // Generate QR with both representations
    const qrResult = await QRService.generateQR({
      type: "SALES",
      transactionId: transaction._id,
      storeId: transaction.storeId,
      metadata: {
        totalAmount: transaction.totalAmount,
        itemCount: transaction.items?.length,
        transactionNumber: transaction.transactionNumber,
      },
    });

    // Store BOTH representations
    transaction.salesQR = qrResult.dataUrl; // PNG image for display
    transaction.salesQRData = qrResult.qrString; // Raw string for scanning
    transaction.salesQRGeneratedAt = new Date();
    transaction.salesReceiptPrinted = true;
    transaction.status = "SALES_QR";
    transaction.salesStatus = "SALES_QR_PRINTED";
    transaction.qrStatus.salesQRScanned = false;
    await transaction.save();

    // Generate receipt data
    // Generate receipt data
    const { receiptData } = await ReceiptService.generateReceiptData(
      transaction,
      "SALES",
    );
    transaction.receiptData = receiptData;
    await transaction.save();

    await this.auditLog(
      userId,
      "SALES_ATTENDANT",
      "PRINT",
      "Transaction",
      transaction._id,
      transaction.storeId,
      transaction.businessId,
      {
        after: { salesQR: qrResult.qrString, status: "SALES_QR" },
        metadata: { ipAddress: ip, userAgent },
      },
    );

    await NotificationService.sendTransactionNotification(
      transaction,
      "sales_qr",
    );

    return {
      transaction,
      salesQR: qrResult.dataUrl,
      salesQRData: qrResult.qrString,
      salesQRGeneratedAt: transaction.salesQRGeneratedAt,
      status: transaction.status,
      qrStatus: transaction.qrStatus,
    };
  }

  /**
   * Generate Payment QR (Step 2)
   */
  async generatePaymentQR(transaction, userId, ip, userAgent) {
    const qrResult = await QRService.generateQR({
      type: "PAYMENT",
      transactionId: transaction._id,
      storeId: transaction.storeId,
      metadata: {
        totalAmount: transaction.totalAmount,
        transactionNumber: transaction.transactionNumber,
      },
    });

    // Store BOTH representations
    transaction.paymentQR = qrResult.dataUrl; // PNG image for display
    transaction.paymentQRData = qrResult.qrString; // Raw string for scanning
    transaction.paymentQRGeneratedAt = new Date();
    transaction.paymentReceiptPrinted = true;
    transaction.status = "PAYMENT_QR";
    transaction.qrStatus.paymentQRScanned = false;
    await transaction.save();

    return qrResult;
  }

  /**
   * Generate Release QR (Step 3)
   */
  async generateReleaseQR(transaction, userId, ip, userAgent) {
    const qrResult = await QRService.generateQR({
      type: "RELEASE",
      transactionId: transaction._id,
      storeId: transaction.storeId,
      metadata: {
        totalAmount: transaction.totalAmount,
        transactionNumber: transaction.transactionNumber,
      },
    });

    // Store BOTH representations
    transaction.releaseQR = qrResult.dataUrl; // PNG image for display
    transaction.releaseQRData = qrResult.qrString; // Raw string for scanning
    transaction.releaseQRGeneratedAt = new Date();
    transaction.status = "RELEASE_QR";
    transaction.qrStatus.releaseQRScanned = false;
    await transaction.save();

    return qrResult;
  }

  /**
   * Generate Invoice QR (Step 4)
   */
  async generateInvoiceQR(transaction, userId, ip, userAgent) {
    const qrResult = await QRService.generateQR({
      type: "INVOICE",
      transactionId: transaction._id,
      storeId: transaction.storeId,
      metadata: {
        totalAmount: transaction.totalAmount,
        transactionNumber: transaction.transactionNumber,
        invoiceNumber: transaction.finalInvoiceNumber,
      },
    });

    // Store BOTH representations
    transaction.invoiceQR = qrResult.dataUrl; // PNG image for display
    transaction.invoiceQRData = qrResult.qrString; // Raw string for scanning
    transaction.invoiceQRGeneratedAt = new Date();
    transaction.finalInvoicePrinted = true;
    await transaction.save();

    // Generate final receipt data
    const { receiptData } = await ReceiptService.generateReceiptData(
      transaction,
      "FINAL",
    );
    transaction.receiptData = receiptData;
    await transaction.save();

    await this.auditLog(
      userId,
      "WAREHOUSE_STAFF",
      "PRINT",
      "Transaction",
      transaction._id,
      transaction.storeId,
      transaction.businessId,
      {
        after: { invoiceQR: qrResult.qrString, status: "INVOICE_QR" },
        metadata: { ipAddress: ip, userAgent },
      },
    );

    await NotificationService.sendTransactionNotification(
      transaction,
      "invoice",
    );

    return qrResult;
  }
  // ============================================================
  // QR SCANNING
  // ============================================================

  /**
   * Scan Sales QR - Show transaction details for payment
   */
  async scanSalesQR(qrData, userId, ip, userAgent, tenantContext = null) {
    const expectedBusinessId = resolveBusinessId(tenantContext);
    if (!expectedBusinessId) {
      throw new AppError("Business context is required to scan QR codes", 403);
    }

    const { transaction, qrType } =
      await QRService.validateAndGetTransaction(qrData, expectedBusinessId);

    const ctxUser = tenantContext?.user || (tenantContext?.role ? tenantContext : null);
    if (ctxUser) {
      assertTenantAccess(transaction, ctxUser, expectedBusinessId);
    } else {
      assertSameBusiness(
        transaction,
        expectedBusinessId,
        "Access denied: this QR code belongs to another business",
      );
    }

    if (qrType !== "SALES") {
      throw new AppError("Invalid QR type for sales scan", 400);
    }

    if (transaction.status !== "SALES_QR") {
      throw new AppError(
        `Transaction is not ready for payment. Current status: ${transaction.status}`,
        400,
      );
    }

    // Mark QR as scanned
    transaction.qrStatus.salesQRScanned = true;
    transaction.qrStatus.salesQRScannedAt = new Date();
    transaction.qrStatus.salesQRScannedBy = userId;
    await transaction.save();

    const fullTransaction = await this.populateTransaction(transaction._id);

    const { receiptData } = await ReceiptService.generateReceiptData(
      fullTransaction,
      "SALES",
    );

    return {
      transaction: fullTransaction,
      receiptData,
      qrType,
      nextAction: "PROCEED_TO_PAYMENT",
      isValid: true,
      scannedAt: transaction.qrStatus.salesQRScannedAt,
    };
  }

  /**
   * Scan Payment QR - Show transaction details for warehouse release
   */
  async scanPaymentQR(qrData, userId, ip, userAgent, tenantContext = null) {
    const expectedBusinessId = resolveBusinessId(tenantContext);
    if (!expectedBusinessId) {
      throw new AppError("Business context is required to scan QR codes", 403);
    }

    const { transaction, qrType } =
      await QRService.validateAndGetTransaction(qrData, expectedBusinessId);

    const ctxUser = tenantContext?.user || (tenantContext?.role ? tenantContext : null);
    if (ctxUser) {
      assertTenantAccess(transaction, ctxUser, expectedBusinessId);
    } else {
      assertSameBusiness(
        transaction,
        expectedBusinessId,
        "Access denied: this QR code belongs to another business",
      );
    }

    if (qrType !== "PAYMENT" && !(qrType === "RELEASE" && transaction.status === "PARTIALLY_RELEASED")) {
      throw new AppError("Invalid QR type for warehouse release scan", 400);
    }

    if (!["PAYMENT_QR", "PAID", "PARTIALLY_RELEASED"].includes(transaction.status)) {
      throw new AppError(
        `Transaction is not ready for warehouse release. Current status: ${transaction.status}`,
        400,
      );
    }

    // Mark QR as scanned
    transaction.qrStatus.paymentQRScanned = true;
    transaction.qrStatus.paymentQRScannedAt = new Date();
    transaction.qrStatus.paymentQRScannedBy = userId;
    await transaction.save();

    const fullTransaction = await this.populateTransaction(transaction._id);

    // Get inventory status for each item
    const itemsWithInventory =
      await this.getItemsWithInventory(fullTransaction);

    const { receiptData } = await ReceiptService.generateReceiptData(
      fullTransaction,
      "PAYMENT",
    );

    return {
      transaction: {
        ...fullTransaction.toObject(),
        items: itemsWithInventory,
      },
      receiptData,
      qrType,
      nextAction: "PROCEED_TO_WAREHOUSE",
      isValid: true,
      scannedAt: transaction.qrStatus.paymentQRScannedAt,
    };
  }

  /**
   * Scan Release QR - Show transaction details for invoice
   */
  async scanReleaseQR(qrData, userId, ip, userAgent, tenantContext = null) {
    const expectedBusinessId = resolveBusinessId(tenantContext);
    if (!expectedBusinessId) {
      throw new AppError("Business context is required to scan QR codes", 403);
    }

    const { transaction, qrType } =
      await QRService.validateAndGetTransaction(qrData, expectedBusinessId);

    const ctxUser = tenantContext?.user || (tenantContext?.role ? tenantContext : null);
    if (ctxUser) {
      assertTenantAccess(transaction, ctxUser, expectedBusinessId);
    } else {
      assertSameBusiness(
        transaction,
        expectedBusinessId,
        "Access denied: this QR code belongs to another business",
      );
    }

    if (qrType !== "RELEASE") {
      throw new AppError("Invalid QR type for release scan", 400);
    }

    if (
      transaction.status !== "RELEASE_QR" &&
      transaction.status !== "RELEASED"
    ) {
      throw new AppError(
        `Transaction is not ready for invoice. Current status: ${transaction.status}`,
        400,
      );
    }

    // Mark QR as scanned
    transaction.qrStatus.releaseQRScanned = true;
    transaction.qrStatus.releaseQRScannedAt = new Date();
    transaction.qrStatus.releaseQRScannedBy = userId;
    await transaction.save();

    const fullTransaction = await this.populateTransaction(transaction._id);

    const { receiptData } = await ReceiptService.generateReceiptData(
      fullTransaction,
      "INVOICE",
    );

    // Generate Invoice QR (Step 4)
    const invoiceQR = await this.generateInvoiceQR(
      fullTransaction,
      userId,
      ip,
      userAgent,
    );

    return {
      transaction: fullTransaction,
      receiptData,
      invoiceQR: invoiceQR.dataUrl,
      invoiceQRData: invoiceQR.qrString,
      qrType,
      nextAction: "PROCEED_TO_INVOICE",
      isValid: true,
      scannedAt: transaction.qrStatus.releaseQRScannedAt,
    };
  }

  // ============================================================
  // PAYMENT PROCESSING
  // ============================================================

  /**
   * Process Payment and generate Payment QR (Step 2)
   */
  async processPayment(
    transactionId,
    userId,
    paymentMethod,
    amountPaid,
    paymentDetails,
    ip,
    userAgent,
    expectedBusinessId = null,
  ) {
    const transaction = await Transaction.findById(transactionId)
      .populate("items")
      .populate("storeId");

    if (!transaction) {
      throw new AppError("Transaction not found", 404);
    }

    assertSameBusiness(
      transaction,
      expectedBusinessId,
      "Access denied across business boundaries",
    );

    if (transaction.status !== "SALES_QR") {
      throw new AppError(
        `Transaction not ready for payment. Current status: ${transaction.status}`,
        400,
      );
    }

    const totalAmount = transaction.totalAmount;
    const change = amountPaid - totalAmount;

    if (change < 0) {
      throw new AppError("Insufficient payment amount", 400);
    }

    // Process payment via PaymentService
    const paymentResult = await PaymentService.processPayment(
      transactionId,
      userId,
      {
        method: paymentMethod,
        amountPaid,
        // ✅ Round 19 #8: paymentDetails.reference carries the frontend-supplied
        // reference (card txn id, transfer ref, etc). Dropping it loses data.
        reference: paymentDetails?.reference,
        details: paymentDetails,
        change,
      },
      ip,
      userAgent,
      expectedBusinessId,
    );

    // Update transaction
    transaction.paymentMethod = paymentMethod;
    transaction.paymentAmount = totalAmount;
    transaction.amountPaid = amountPaid;
    transaction.changeAmount = change;
    transaction.paymentTimestamp = new Date();
    transaction.financeAttendantId = userId;
    transaction.paymentStatus = "PAID";
    transaction.status = "PAID";
    await transaction.save();

    // Generate Payment QR
    await this.generatePaymentQR(transaction, userId, ip, userAgent);

    // Generate receipt data
    const { receiptData } = await ReceiptService.generateReceiptData(
      transaction,
      "PAYMENT",
    );
    transaction.receiptData = receiptData;
    await transaction.save();

    await this.auditLog(
      userId,
      "FINANCE_CASHIER",
      "UPDATE",
      "Transaction",
      transaction._id,
      transaction.storeId,
      transaction.businessId,
      {
        after: {
          paymentStatus: "PAID",
          paymentMethod: paymentMethod,
          paymentAmount: totalAmount,
          status: "PAYMENT_QR",
        },
        metadata: { ipAddress: ip, userAgent },
      },
    );

    await NotificationService.sendTransactionNotification(transaction, "paid");

    return {
      transaction,
      payment: paymentResult.payment,
      paymentQR: transaction.paymentQR,
      paymentQRData: transaction.paymentQRData,
      receiptData,
      change,
    };
  }

  // ============================================================
  // WAREHOUSE RELEASE
  // ============================================================

  /**
   * Release Stock and generate Release QR (Step 3)
   */
  async releaseStock(transactionId, userId, releasedItems, ip, userAgent, expectedBusinessId = null) {
    const transaction = await Transaction.findById(transactionId)
      .populate("items")
      .populate("storeId");

    if (!transaction) {
      throw new AppError("Transaction not found", 404);
    }

    assertSameBusiness(
      transaction,
      expectedBusinessId,
      "Access denied across business boundaries",
    );

    const eligibleStatuses = ["PAYMENT_QR", "PAID", "PARTIALLY_RELEASED"];
    if (!eligibleStatuses.includes(transaction.status)) {
      throw new AppError(
        `Transaction not ready for release. Current status: ${transaction.status}`,
        400,
      );
    }

    const releaseBatch = (transaction.releaseCount || 0) + 1;

    // Process releases (validates against remaining quantity & updates TransactionItem.releasedQuantity)
    const { releaseResults, releaseErrors } = await this.processReleases(
      transaction,
      releasedItems,
      userId,
      releaseBatch,
    );

    if (releaseResults.length === 0) {
      throw new AppError(
        releaseErrors[0]?.error || "No items were released successfully",
        400,
      );
    }

    // Calculate cumulative release progress across all transaction items
    let totalPurchasedQty = 0;
    let totalReleasedQty = 0;
    for (const item of transaction.items || []) {
      totalPurchasedQty += Number(item.quantity || 0);
      totalReleasedQty += Number(item.releasedQuantity || 0);
    }
    const remainingTotalQty = Math.max(0, totalPurchasedQty - totalReleasedQty);
    const isFullyReleased = remainingTotalQty === 0;

    // Append batch to cumulative itemsReleased history
    transaction.warehouseStaffId = userId;
    transaction.releaseTimestamp = new Date();
    transaction.releaseCount = releaseBatch;
    transaction.itemsReleased = [
      ...(transaction.itemsReleased || []),
      ...releaseResults,
    ];

    let invoiceNumber = transaction.finalInvoiceNumber || "";

    if (isFullyReleased) {
      if (!invoiceNumber) {
        invoiceNumber = `INV-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 1000000)).padStart(6, "0")}`;
      }
      transaction.warehouseStatus = "RELEASED";
      transaction.finalInvoiceNumber = invoiceNumber;
      await transaction.save();

      await this.generateReleaseQR(transaction, userId, ip, userAgent);
      await this.generateInvoiceQR(transaction, userId, ip, userAgent);

      transaction.status = "COMPLETED";
      transaction.completedAt = new Date();
      transaction.completedBy = userId;
      await transaction.save();
    } else {
      transaction.warehouseStatus = "PARTIAL";
      transaction.status = "PARTIALLY_RELEASED";
      await transaction.save();

      // Generate/refresh Release QR while preserving PARTIALLY_RELEASED status
      // so scanning either the Payment QR or this Partial Release QR allows releasing the remaining items
      await this.generateReleaseQR(transaction, userId, ip, userAgent);
      transaction.status = "PARTIALLY_RELEASED";
      transaction.warehouseStatus = "PARTIAL";
      await transaction.save();
    }

    const receiptType = isFullyReleased ? "FINAL" : "RELEASE";
    const { receiptData, receipt } = await ReceiptService.generateReceiptData(
      transaction,
      receiptType,
    );
    transaction.receiptData = receiptData;
    await transaction.save();

    // When fully released, patch ALL existing receipts for this transaction to RELEASED/COMPLETED
    // with 0 remaining items so re-viewing or re-printing any earlier receipt never shows stale partial counts.
    if (isFullyReleased) {
      const Receipt = require("../models/Receipt");
      const existingReceipts = await Receipt.find({ transactionId: transaction._id });
      const completedSummary = {
        warehouseStatus: "RELEASED",
        isPartialRelease: false,
        releaseCount: releaseBatch,
        totalPurchasedQty,
        totalReleasedQty: totalPurchasedQty,
        remainingTotalQty: 0,
        remainingTotalValue: 0,
      };
      for (const rDoc of existingReceipts) {
        const rd = rDoc.receiptData && typeof rDoc.receiptData === "object" ? { ...rDoc.receiptData } : {};
        rd.transaction = {
          ...(rd.transaction || {}),
          status: "COMPLETED",
          invoiceNumber: invoiceNumber || rd.transaction?.invoiceNumber || "",
          releaseTimestamp: transaction.releaseTimestamp,
        };
        rd.releaseSummary = completedSummary;
        rd.remainingItems = [];
        if (Array.isArray(rd.items)) {
          rd.items = rd.items.map((it) => {
            const qty = Math.max(0, Number(it?.quantity ?? it?.purchasedQuantity ?? 0));
            return {
              ...it,
              quantity: qty,
              purchasedQuantity: qty,
              releasedQuantity: qty,
              remainingQuantity: 0,
              isReleased: true,
            };
          });
        }
        rDoc.receiptData = rd;
        rDoc.markModified("receiptData");
        await rDoc.save().catch(() => {});
      }
    }

    await this.auditLog(
      userId,
      "WAREHOUSE_STAFF",
      "UPDATE",
      "Transaction",
      transaction._id,
      transaction.storeId,
      transaction.businessId,
      {
        after: {
          warehouseStatus: transaction.warehouseStatus,
          status: transaction.status,
          releaseBatch,
          isPartialRelease: !isFullyReleased,
          remainingTotalQty,
          invoiceNumber,
          itemsReleased: releaseResults,
        },
        metadata: { ipAddress: ip, userAgent, releasedItems },
      },
    );

    await NotificationService.sendTransactionNotification(
      transaction,
      isFullyReleased ? "completed" : "released",
    );

    return {
      transaction,
      receipt,
      isPartialRelease: !isFullyReleased,
      releaseBatch,
      totalPurchasedQty,
      totalReleasedQty,
      remainingTotalQty,
      invoiceNumber,
      releaseQR: transaction.releaseQR,
      releaseQRData: transaction.releaseQRData,
      invoiceQR: transaction.invoiceQR,
      invoiceQRData: transaction.invoiceQRData,
      releaseResults,
      releaseErrors,
      receiptData,
    };
  }

  /**
   * Process individual releases with strict remaining-quantity validation
   */
  async processReleases(transaction, releasedItems, userId, releaseBatch = 1) {
    const releaseResults = [];
    const releaseErrors = [];
    const targetStoreId = transaction.storeId?._id || transaction.storeId;

    // Aggregate duplicate line entries in the same batch (keyed by transactionItemId or productId + variantSku + unitCode)
    const aggregatedMap = new Map();
    for (const release of releasedItems || []) {
      const txItemId = String(release?.transactionItemId || "").trim();
      const pid = String(release?.productId || "").trim();
      const vSku = String(release?.variantSku || "").trim();
      const uCode = String(release?.unitCode || "").trim().toUpperCase();
      const qty = Number(release?.quantity || 0);
      if ((!pid && !txItemId) || !Number.isFinite(qty) || qty <= 0) {
        releaseErrors.push({ productId: pid || null, error: "Quantity must be a positive number" });
        continue;
      }
      const key = txItemId ? `item:${txItemId}` : `prod:${pid}|${vSku}|${uCode}`;
      const prev = aggregatedMap.get(key);
      aggregatedMap.set(key, {
        txItemId,
        productId: pid,
        variantSku: vSku,
        unitCode: uCode,
        qty: (prev?.qty || 0) + qty,
      });
    }

    for (const entry of aggregatedMap.values()) {
      const { txItemId, variantSku, unitCode, qty } = entry;
      const item = (transaction.items || []).find((i) => {
        if (txItemId && String(i._id) === txItemId) return true;
        const pid = i.productId?._id?.toString() || i.productId?.toString();
        if (pid !== entry.productId) return false;
        if (variantSku && String(i.variantSku || "") !== variantSku) return false;
        if (unitCode && String(i.unitCode || "BASE").toUpperCase() !== unitCode) return false;
        return true;
      });
      const productId = entry.productId || item?.productId?._id?.toString() || item?.productId?.toString() || "";

      if (!item) {
        releaseErrors.push({
          productId,
          error: "Product not found in transaction",
        });
        continue;
      }

      const purchasedQty = Math.max(0, Number(item.quantity || 0));
      const alreadyReleased = Math.max(0, Number(item.releasedQuantity || 0));
      const remainingBefore = Math.max(0, purchasedQty - alreadyReleased);

      if (remainingBefore <= 0) {
        releaseErrors.push({
          productId,
          error: `${item.name || "Product"} has already been fully released`,
        });
        continue;
      }

      if (qty > remainingBefore) {
        releaseErrors.push({
          productId,
          error: `Cannot release ${qty} of ${item.name || "Product"}; only ${remainingBefore} remaining`,
        });
        continue;
      }

      try {
        const releaseBaseQty = MoneyMath.round(qty * Number(item.conversionFactor || 1), 4);
        const result = await InventoryService.releaseStock(
          productId,
          targetStoreId,
          releaseBaseQty,
        );

        const newTotalReleased = Math.min(purchasedQty, alreadyReleased + qty);
        const remainingAfter = Math.max(0, purchasedQty - newTotalReleased);

        item.releasedQuantity = newTotalReleased;
        item.isReleased = remainingAfter === 0;
        await item.save();

        releaseResults.push({
          productId,
          productName: item.name || "Product",
          sku: item.sku || "",
          purchasedQuantity: purchasedQty,
          quantityReleased: qty,
          totalReleasedQuantity: newTotalReleased,
          remainingQuantity: remainingAfter,
          releaseBatch,
          unitPrice: Number(item.unitPrice || 0),
          totalPrice: Number((Number(item.unitPrice || 0) * qty).toFixed(2)),
          releasedBy: userId,
          releasedAt: new Date(),
          inventoryId: result._id || result.inventoryId,
        });
      } catch (error) {
        releaseErrors.push({ productId, error: error.message });
      }
    }

    return { releaseResults, releaseErrors };
  }

  // ============================================================
  // QR VALIDATION
  // ============================================================
  /**
   * Validate any QR and determine next action
   * FIXED: Properly handles Super Admin store validation
   */
  async validateQRAndGetAction(qrData, user) {
    const userBusinessId = resolveBusinessId(user);
    if (!userBusinessId) {
      return {
        isValid: false,
        error: "Business context is required to validate QR codes",
      };
    }

    let result;

    try {
      result = await QRService.validateAndGetTransaction(qrData, userBusinessId);
    } catch (err) {
      console.error("[validateQRAndGetAction] QR validation error:", err);
      return {
        isValid: false,
        error: err.message || "Invalid QR code",
      };
    }

    // If QR validation failed, return early
    if (!result || !result.transaction) {
      return {
        isValid: false,
        error: "Invalid QR code data",
      };
    }

    const { transaction, qrType } = result;

    // Strict fail-closed multi-tenant boundary check BEFORE any role or store checks
    if (!isSameBusiness(transaction, userBusinessId)) {
      return {
        isValid: false,
        error: "Access denied: this QR code belongs to another business",
      };
    }

    // ✅ FIX: Safe store ID extraction with fallbacks
    let transactionStoreId = null;
    try {
      transactionStoreId =
        transaction.storeId?._id?.toString() ||
        transaction.storeId?.toString() ||
        transaction.storeId;
    } catch (err) {
      console.error("[validateQRAndGetAction] Error extracting store ID:", err);
    }

    // ✅ Business Owners (same authority as Super Admin) bypass single-store mismatch within their OWN business.
    // ADMIN and Managers are scoped strictly to their assigned / active store(s).
    const effectiveRole = user.effectiveBusinessRole || user.role;
    if (isBusinessOwnerRole(effectiveRole)) {
      console.log(
        "[validateQRAndGetAction] Business Owner accessing transaction:",
        transaction._id,
      );
    } else {
      const allowedStores = new Set();
      const addStore = (s) => {
        if (!s) return;
        allowedStores.add(String(s._id || s));
      };
      addStore(user.activeStoreId);
      addStore(user.storeId);
      for (const s of user.assignedStores || []) addStore(s);

      if (!transactionStoreId || !allowedStores.has(String(transactionStoreId))) {
        return {
          isValid: false,
          error: "Access denied to this transaction",
        };
      }
    }

    // Determine next action based on QR type and transaction status
    let nextAction = null;
    let nextStep = null;

    // Normalize status for comparison
    const status = transaction.status || "UNKNOWN";

    switch (qrType) {
      case "SALES":
        if (status === "SALES_QR" || status === "PENDING") {
          nextAction = "PROCEED_TO_PAYMENT";
          nextStep = "PAYMENT";
        } else if (status === "PAID" || status === "PAYMENT_QR" || status === "PARTIALLY_RELEASED") {
          nextAction = "PROCEED_TO_WAREHOUSE";
          nextStep = "RELEASE";
        } else if (status === "COMPLETED") {
          nextAction = "VIEW_DETAILS";
          nextStep = "VIEW";
        }
        break;

      case "PAYMENT":
        if (status === "PAYMENT_QR" || status === "PAID" || status === "PARTIALLY_RELEASED") {
          nextAction = "PROCEED_TO_WAREHOUSE";
          nextStep = "RELEASE";
        } else if (status === "RELEASE_QR" || status === "COMPLETED") {
          nextAction = "VIEW_DETAILS";
          nextStep = "VIEW";
        }
        break;

      case "RELEASE":
        if (status === "PARTIALLY_RELEASED") {
          nextAction = "PROCEED_TO_WAREHOUSE";
          nextStep = "RELEASE";
        } else if (status === "RELEASE_QR" || status === "COMPLETED") {
          nextAction = "PROCEED_TO_INVOICE";
          nextStep = "INVOICE";
        } else if (status === "INVOICE_QR") {
          nextAction = "COMPLETE_TRANSACTION";
          nextStep = "COMPLETE";
        }
        break;

      case "INVOICE":
        if (status === "INVOICE_QR" || status === "COMPLETED") {
          nextAction = "COMPLETE_TRANSACTION";
          nextStep = "COMPLETE";
        }
        break;

      default:
        // Unknown QR type - still return transaction info
        nextAction = "VIEW_DETAILS";
        nextStep = "VIEW";
    }

    // If no next action is determined, default to view details
    if (!nextAction) {
      nextAction = "VIEW_DETAILS";
      nextStep = "VIEW";
    }

    try {
      // Get full transaction with populated data
      const fullTransaction = await this.populateTransaction(transaction._id);

      if (!fullTransaction) {
        return {
          isValid: false,
          error: "Transaction not found",
        };
      }

      return {
        transaction: fullTransaction,
        qrType,
        nextAction,
        nextStep,
        receiptData: fullTransaction.receiptData || null,
        isValid: true,
        status: fullTransaction.status || status,
        qrStatus: fullTransaction.qrStatus || transaction.qrStatus || {},
      };
    } catch (error) {
      console.error(
        "[validateQRAndGetAction] Error populating transaction:",
        error,
      );
      return {
        isValid: false,
        error: "Error loading transaction details",
      };
    }
  }
  // ============================================================
  // QUERY METHODS
  // ============================================================

  /**
   * Get all QR codes for a transaction
   */
  async getTransactionQRs(transactionId, user) {
    const transaction = await this.getTransactionById(transactionId, user);

    return {
      salesQR: transaction.salesQR,
      salesQRData: transaction.salesQRData,
      paymentQR: transaction.paymentQR,
      paymentQRData: transaction.paymentQRData,
      releaseQR: transaction.releaseQR,
      releaseQRData: transaction.releaseQRData,
      invoiceQR: transaction.invoiceQR,
      invoiceQRData: transaction.invoiceQRData,
      salesQRGeneratedAt: transaction.salesQRGeneratedAt,
      paymentQRGeneratedAt: transaction.paymentQRGeneratedAt,
      releaseQRGeneratedAt: transaction.releaseQRGeneratedAt,
      invoiceQRGeneratedAt: transaction.invoiceQRGeneratedAt,
      qrStatus: transaction.qrStatus,
      status: transaction.status,
    };
  }

  /**
   * Get transaction by ID with full details
   */
  async getTransactionById(id, user) {
    const transaction = await this.populateTransaction(id);

    if (!transaction) {
      throw new AppError("Transaction not found", 404);
    }

    // Strict fail-closed tenant + store boundary check across all roles (including BUSINESS_OWNER)
    assertTenantAccess(transaction, user);

    return transaction;
  }

  /**
   * Get transactions with filters
   */
  async getTransactions(query, user) {
    const {
      page = 1,
      limit = 20,
      status,
      startDate,
      endDate,
      storeId,
      sort,
      search,
    } = query;

   const filter = { businessId: user.businessId };   // ✅ Phase 3

    if (search && String(search).trim()) {
      const escaped = String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const rx = new RegExp(escaped, "i");
      filter.$or = [{ transactionNumber: rx }, { finalInvoiceNumber: rx }];
    }

    // Only BUSINESS_OWNER (and legacy SUPER_ADMIN) can query across all stores in their business.
    // ADMIN is a Store Administrator scoped strictly to their active/assigned store.
    const canSelectAnyStore = isBusinessOwnerRole(user.effectiveBusinessRole || user.role);

    if (canSelectAnyStore) {
      if (storeId && String(storeId).toLowerCase() !== "all") {
        filter.storeId = storeId;
      } else if (!storeId && user.activeStoreId) {
        filter.storeId = user.activeStoreId;
      }
    } else {
      // Everyone else is restricted to their own store
      const userStoreId = user.activeStoreId || user.storeId?._id || user.storeId;
      if (userStoreId) {
        filter.storeId = userStoreId;
      } else {
        // If user has no storeId and is not super admin, return empty
        return {
          transactions: [],
          pagination: {
            page: Number(page),
            limit: Number(limit),
            total: 0,
            pages: 0,
          },
        };
      }

      // Role-based filtering:
      // - SALES_ATTENDANT holds `transaction:read:own` -> scoped to own sales only.
      // - FINANCE_CASHIER & WAREHOUSE_STAFF hold `transaction:read:all` (store-scoped)
      //   so they can see unpaid SALES_QR orders awaiting payment and paid PAYMENT_QR /
      //   PARTIALLY_RELEASED orders awaiting release in their assigned store.
      const effectiveRole = user.effectiveBusinessRole || user.role;
      if (effectiveRole === "SALES_ATTENDANT") {
        filter.salesAttendantId = user._id;
      }
    }

    // ✅ Round 19 #3: status may arrive comma-joined from the frontend
    // (transactions/index.jsx sends selectedStatus.join(","))
    if (status) {
      const statuses = String(status)
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      filter.status = statuses.length > 1 ? { $in: statuses } : statuses[0];
    }

    if (startDate || endDate) {
      filter.createdAt = {};
      if (startDate) filter.createdAt.$gte = new Date(startDate);
      if (endDate) filter.createdAt.$lte = new Date(endDate);
    }

    // ✅ Round 19 #4: parse `sort` like "totalAmount_desc" into { totalAmount: -1 }
    const SORTABLE = new Set([
      "createdAt",
      "totalAmount",
      "salesTimestamp",
      "status",
    ]);
    let sortQuery = { createdAt: -1 };
    if (sort) {
      const [field, dir] = String(sort).split("_");
      if (SORTABLE.has(field)) {
        sortQuery = { [field]: dir === "asc" ? 1 : -1 };
      }
    }

    const skip = (Number(page) - 1) * Number(limit);

    const [transactions, total] = await Promise.all([
      Transaction.find(filter)
        .select("-salesQR -paymentQR -releaseQR -invoiceQR -receiptData -auditTrail")
        .populate({
          path: "items",
          select: "productId name sku quantity releasedQuantity isReleased unitPrice totalPrice taxAmount discountAmount",
          populate: {
            path: "productId",
            select: "name sku unitPrice",
          },
        })
        .populate("storeId", "name code")
        .populate("salesAttendantId", "firstName lastName")
        .populate("financeAttendantId", "firstName lastName")
        .populate("warehouseStaffId", "firstName lastName")
        .sort(sortQuery)
        .skip(skip)
        .limit(Number(limit))
        .lean(),
      Transaction.countDocuments(filter),
    ]);

    return {
      transactions,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        pages: Math.ceil(total / limit),
      },
    };
  }
  /**
   * Get transaction by QR code (for scanning)
   */
  async getTransactionByQR(qrData) {
    const validation = await QRService.validateQR(qrData);

    if (!validation.valid) {
      throw new AppError(validation.error || "Invalid QR code", 400);
    }

    const transaction = await this.populateTransaction(
      validation.data.transactionId,
    );

    if (!transaction) {
      throw new AppError("Transaction not found", 404);
    }

    return {
      transaction,
      qrType: validation.data.type,
      step: validation.data.step,
      metadata: validation.data.metadata,
    };
  }

  // ============================================================
  // HELPER METHODS
  // ============================================================

  /**
   * Populate transaction with all related data
   */
  async populateTransaction(id) {
    return await Transaction.findById(id)
      .populate({
        path: "items",
        populate: {
          path: "productId",
          select: "name sku unitPrice taxRate description category brand",
        },
      })
      .populate("itemsReleased.productId")
      .populate("itemsReleased.releasedBy", "firstName lastName")
      .populate("storeId")
      .populate("salesAttendantId", "firstName lastName email")
      .populate("financeAttendantId", "firstName lastName email")
      .populate("warehouseStaffId", "firstName lastName email");
  }

  /**
   * Get items with inventory status
   */
  async getItemsWithInventory(transaction) {
    console.log(
      JSON.stringify(
        transaction.items.map((item) => ({
          id: item._id,
          productId: item.productId,
          name: item.name,
        })),
        null,
        2,
      ),
    );
    return await Promise.all(
      transaction.items.map(async (item) => {
        const inventory = await Inventory.findOne({
          productId: item.productId._id,
          storeId: transaction.storeId,
        });

        return {
          ...item.toObject(),
          inventory: inventory
            ? {
                available: inventory.quantity,
                reserved: inventory.reservedQuantity,
                reorderPoint: inventory.reorderPoint,
              }
            : {
                available: 0,
                reserved: 0,
                reorderPoint: 0,
              },
        };
      }),
    );
  }
}

module.exports = new TransactionService();
