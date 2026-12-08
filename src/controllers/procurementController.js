const Supplier = require('../models/Supplier');
const PurchaseOrder = require('../models/PurchaseOrder');
const Return = require('../models/Return');
const Product = require('../models/Product');
const Inventory = require('../models/Inventory');
const StockMovement = require('../models/StockMovement');
const Transaction = require('../models/Transaction');
const TransactionItem = require('../models/TransactionItem');
const Business = require('../models/Business');
const BaseService = require('../services/baseService');
const accountingService = require('../services/accountingService');

const auditService = new (class extends BaseService {})();

// ============================================================
// SUPPLIERS
// ============================================================
exports.listSuppliers = async (req, res) => {
  try {
    const { page = 1, limit = 50, search } = req.query;
    const filter = { businessId: req.businessId, isActive: true };
    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: 'i' } },
        { contactName: { $regex: search, $options: 'i' } },
      ];
    }
    const skip = (Number(page) - 1) * Number(limit);
    const [suppliers, total] = await Promise.all([
      Supplier.find(filter).sort({ name: 1 }).skip(skip).limit(Number(limit)).lean(),
      Supplier.countDocuments(filter),
    ]);
    res.json({
      success: true,
      data: {
        suppliers,
        pagination: { page: Number(page), limit: Number(limit), total, pages: Math.ceil(total / Number(limit)) },
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.createSupplier = async (req, res) => {
  try {
    const { name, contactName, phone, email, address, taxId, paymentTermsDays, averageLeadTimeDays, notes } = req.body;
    if (!name) return res.status(400).json({ success: false, message: 'Supplier name is required' });
    const supplier = await Supplier.create({
      businessId: req.businessId,
      name,
      contactName,
      phone,
      email,
      address,
      taxId,
      paymentTermsDays: Number(paymentTermsDays ?? 30),
      averageLeadTimeDays: Number(averageLeadTimeDays ?? 7),
      notes,
    });
    res.status(201).json({ success: true, data: supplier });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

exports.updateSupplier = async (req, res) => {
  try {
    const supplier = await Supplier.findOne({ _id: req.params.id, businessId: req.businessId });
    if (!supplier) return res.status(404).json({ success: false, message: 'Supplier not found' });
    const allowed = ['name', 'contactName', 'phone', 'email', 'address', 'taxId', 'paymentTermsDays', 'averageLeadTimeDays', 'notes', 'isActive'];
    for (const k of allowed) {
      if (req.body[k] !== undefined) supplier[k] = req.body[k];
    }
    await supplier.save();
    res.json({ success: true, data: supplier });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

// ============================================================
// PURCHASE ORDERS
// ============================================================
exports.listPurchases = async (req, res) => {
  try {
    const { page = 1, limit = 50, status, supplierId, storeId } = req.query;
    const filter = { businessId: req.businessId };
    if (status) filter.status = status;
    if (supplierId) filter.supplierId = supplierId;
    if (storeId && storeId !== 'all') filter.storeId = storeId;
    else if (req.activeStoreId && req.query.storeId !== 'all') filter.storeId = req.activeStoreId;

    const skip = (Number(page) - 1) * Number(limit);
    const [purchases, total] = await Promise.all([
      PurchaseOrder.find(filter)
        .populate('supplierId', 'name phone')
        .populate('storeId', 'name code')
        .sort({ orderedAt: -1 })
        .skip(skip)
        .limit(Number(limit))
        .lean(),
      PurchaseOrder.countDocuments(filter),
    ]);
    res.json({
      success: true,
      data: {
        purchases,
        pagination: { page: Number(page), limit: Number(limit), total, pages: Math.ceil(total / Number(limit)) },
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.createPurchase = async (req, res) => {
  try {
    const { supplierId, storeId, items = [], discountTotal = 0, expectedAt, dueDate, receiveImmediately = false, notes } = req.body;
    const targetStoreId = storeId || req.activeStoreId;
    if (!supplierId || !targetStoreId || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'supplierId, storeId, and items are required' });
    }
    const supplier = await Supplier.findOne({ _id: supplierId, businessId: req.businessId });
    if (!supplier) return res.status(404).json({ success: false, message: 'Supplier not found' });

    const biz = await Business.findById(req.businessId).select('currency').lean();
    let subtotal = 0;
    let taxTotal = 0;
    const normalizedItems = [];

    for (const item of items) {
      const product = await Product.findOne({ _id: item.productId, businessId: req.businessId });
      if (!product) return res.status(404).json({ success: false, message: `Product ${item.productId} not found` });
      const qty = Number(item.quantityOrdered || item.quantity || 0);
      const unitCost = Number(item.unitCost ?? product.costPrice ?? 0);
      const taxRate = Number(item.taxRate ?? 0);
      if (qty <= 0 || unitCost < 0) {
        return res.status(400).json({ success: false, message: 'Invalid purchase item quantity or cost' });
      }
      const lineSub = qty * unitCost;
      const taxAmount = (lineSub * taxRate) / 100;
      const lineTotal = lineSub + taxAmount;
      subtotal += lineSub;
      taxTotal += taxAmount;
      normalizedItems.push({
        productId: product._id,
        sku: product.sku,
        name: product.name,
        quantityOrdered: qty,
        quantityReceived: 0,
        unitCost,
        taxRate,
        taxAmount,
        lineTotal,
      });
    }

    const totalAmount = Math.max(0, subtotal + taxTotal - Number(discountTotal || 0));
    const count = await PurchaseOrder.countDocuments({ businessId: req.businessId });
    const poNumber = `PO-${new Date().getFullYear()}-${String(count + 1).padStart(5, '0')}`;

    const po = await PurchaseOrder.create({
      businessId: req.businessId,
      storeId: targetStoreId,
      supplierId,
      poNumber,
      currency: biz?.currency || 'NGN',
      status: 'ORDERED',
      items: normalizedItems,
      subtotal,
      taxTotal,
      discountTotal: Number(discountTotal || 0),
      totalAmount,
      amountPaid: 0,
      balanceDue: totalAmount,
      expectedAt: expectedAt ? new Date(expectedAt) : undefined,
      dueDate: dueDate ? new Date(dueDate) : new Date(Date.now() + (supplier.paymentTermsDays || 30) * 86400000),
      createdBy: req.user._id,
      notes,
    });

    if (receiveImmediately) {
      req.params.id = po._id;
      return exports.receivePurchase(req, res);
    }

    res.status(201).json({ success: true, data: po });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

exports.receivePurchase = async (req, res) => {
  try {
    const po = await PurchaseOrder.findOne({ _id: req.params.id, businessId: req.businessId });
    if (!po) return res.status(404).json({ success: false, message: 'Purchase order not found' });
    if (po.status === 'RECEIVED' || po.status === 'CANCELLED') {
      return res.status(400).json({ success: false, message: `Purchase order is already ${po.status}` });
    }

    const receivedMap = new Map();
    if (Array.isArray(req.body?.items)) {
      for (const r of req.body.items) {
        receivedMap.set(String(r.productId), Number(r.quantityReceived || 0));
      }
    }

    let allReceived = true;
    for (const item of po.items) {
      const remaining = Math.max(0, item.quantityOrdered - item.quantityReceived);
      const qtyNow = receivedMap.size > 0 ? Math.min(remaining, receivedMap.get(String(item.productId)) || 0) : remaining;
      if (qtyNow > 0) {
        let inv = await Inventory.findOne({ productId: item.productId, storeId: po.storeId, businessId: po.businessId });
        if (!inv) {
          inv = new Inventory({
            businessId: po.businessId,
            productId: item.productId,
            storeId: po.storeId,
            quantity: 0,
            reservedQuantity: 0,
            averageCost: item.unitCost,
          });
        }
        const beforeQty = inv.quantity;
        const oldAvg = inv.averageCost || item.unitCost;
        const newQty = beforeQty + qtyNow;
        inv.averageCost = newQty > 0 ? ((beforeQty * oldAvg) + (qtyNow * item.unitCost)) / newQty : item.unitCost;
        inv.quantity = newQty;
        inv.lastRestockedAt = new Date();
        await inv.save();

        // Sync product costPrice cleanly with latest weighted average or unitCost
        await Product.updateOne({ _id: item.productId, businessId: po.businessId }, { $set: { costPrice: item.unitCost } });

        await StockMovement.create({
          businessId: po.businessId,
          storeId: po.storeId,
          productId: item.productId,
          inventoryId: inv._id,
          type: 'PURCHASE_RECEIPT',
          quantityDelta: qtyNow,
          beforeQuantity: beforeQty,
          afterQuantity: newQty,
          unitCost: item.unitCost,
          totalCost: item.unitCost * qtyNow,
          referenceType: 'PurchaseOrder',
          referenceId: po._id,
          reason: `Received ${po.poNumber}`,
          performedBy: req.user._id,
        });

        item.quantityReceived += qtyNow;
      }
      if (item.quantityReceived < item.quantityOrdered) {
        allReceived = false;
      }
    }

    const wasAlreadyBooked = po.status === 'PARTIAL' || po.status === 'RECEIVED';
    po.status = allReceived ? 'RECEIVED' : 'PARTIAL';
    if (allReceived) po.receivedAt = new Date();
    po.receivedBy = req.user._id;
    await po.save();

    if (!wasAlreadyBooked) {
      await Supplier.updateOne(
        { _id: po.supplierId, businessId: po.businessId },
        { $inc: { currentBalance: po.balanceDue, totalPurchased: po.totalAmount } },
      );
      await accountingService.autoPostPurchaseReceipt({
        businessId: po.businessId,
        storeId: po.storeId,
        po,
        userId: req.user._id,
      }).catch(() => {});
    }

    await auditService.auditLog(
      req.user._id,
      req.user.role,
      'UPDATE',
      'PurchaseOrder',
      po._id,
      po.storeId,
      po.businessId,
      { after: { status: po.status, poNumber: po.poNumber } },
    );

    res.json({ success: true, data: po });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

exports.payPurchase = async (req, res) => {
  try {
    const { amount, method = 'TRANSFER', reference } = req.body;
    const payAmt = Number(amount);
    if (!payAmt || payAmt <= 0) return res.status(400).json({ success: false, message: 'Positive payment amount is required' });
    const po = await PurchaseOrder.findOne({ _id: req.params.id, businessId: req.businessId });
    if (!po) return res.status(404).json({ success: false, message: 'Purchase order not found' });

    const applied = Math.min(payAmt, po.balanceDue);
    po.payments.push({
      amount: applied,
      method,
      reference,
      paidAt: new Date(),
      recordedBy: req.user._id,
    });
    po.amountPaid += applied;
    po.balanceDue = Math.max(0, po.totalAmount - po.amountPaid);
    po.paymentStatus = po.balanceDue <= 0 ? 'PAID' : 'PARTIAL';
    await po.save();

    await Supplier.updateOne(
      { _id: po.supplierId, businessId: po.businessId },
      { $inc: { currentBalance: -applied } },
    );

    res.json({ success: true, data: po });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

// ============================================================
// RETURNS & REFUNDS
// ============================================================
exports.listReturns = async (req, res) => {
  try {
    const { page = 1, limit = 50, returnType, storeId } = req.query;
    const filter = { businessId: req.businessId };
    if (returnType) filter.returnType = returnType;
    if (storeId && storeId !== 'all') filter.storeId = storeId;
    else if (req.activeStoreId && req.query.storeId !== 'all') filter.storeId = req.activeStoreId;

    const skip = (Number(page) - 1) * Number(limit);
    const [returns, total] = await Promise.all([
      Return.find(filter)
        .populate('customerId', 'name')
        .populate('supplierId', 'name')
        .populate('storeId', 'name code')
        .sort({ processedAt: -1 })
        .skip(skip)
        .limit(Number(limit))
        .lean(),
      Return.countDocuments(filter),
    ]);
    res.json({
      success: true,
      data: {
        returns,
        pagination: { page: Number(page), limit: Number(limit), total, pages: Math.ceil(total / Number(limit)) },
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.createReturn = async (req, res) => {
  try {
    const {
      returnType = 'CUSTOMER_RETURN',
      storeId,
      transactionId,
      purchaseOrderId,
      customerId,
      supplierId,
      items = [],
      refundMethod = 'CASH',
      reason,
      notes,
    } = req.body;
    const targetStoreId = storeId || req.activeStoreId;
    if (!targetStoreId || !reason || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'storeId, reason, and items are required' });
    }

    let totalRefundAmount = 0;
    let totalTaxReversed = 0;
    const normalizedItems = [];

    for (const item of items) {
      const product = await Product.findOne({ _id: item.productId, businessId: req.businessId });
      if (!product) return res.status(404).json({ success: false, message: `Product ${item.productId} not found` });
      const qty = Number(item.quantity || 0);
      if (qty <= 0) return res.status(400).json({ success: false, message: 'Return quantity must be positive' });

      const unitPrice = Number(item.unitPrice ?? product.unitPrice ?? 0);
      const unitCost = Number(item.unitCost ?? product.costPrice ?? 0);
      const refundAmount = Number(item.refundAmount ?? unitPrice * qty);
      const taxAmount = Number(item.taxAmount ?? (refundAmount * (product.taxRate || 0)) / 100);
      const restocked = item.restocked !== false;
      const condition = item.condition || 'GOOD';

      totalRefundAmount += refundAmount;
      totalTaxReversed += taxAmount;
      normalizedItems.push({
        productId: product._id,
        sku: product.sku,
        name: product.name,
        category: product.category,
        quantity: qty,
        unitPrice,
        unitCost,
        refundAmount,
        taxAmount,
        restocked,
        condition,
      });

      const inv = await Inventory.findOne({ productId: product._id, storeId: targetStoreId, businessId: req.businessId });
      if (inv) {
        const beforeQty = inv.quantity;
        if (returnType === 'SUPPLIER_RETURN') {
          const newQty = Math.max(0, beforeQty - qty);
          inv.quantity = newQty;
          await inv.save();
          await StockMovement.create({
            businessId: req.businessId,
            storeId: targetStoreId,
            productId: product._id,
            inventoryId: inv._id,
            type: 'SUPPLIER_RETURN',
            quantityDelta: -qty,
            beforeQuantity: beforeQty,
            afterQuantity: newQty,
            unitCost,
            totalCost: -(unitCost * qty),
            referenceType: 'Return',
            reason,
            performedBy: req.user._id,
          });
        } else if (restocked && condition === 'GOOD') {
          inv.quantity = beforeQty + qty;
          await inv.save();
          await StockMovement.create({
            businessId: req.businessId,
            storeId: targetStoreId,
            productId: product._id,
            inventoryId: inv._id,
            type: 'CUSTOMER_RETURN',
            quantityDelta: qty,
            beforeQuantity: beforeQty,
            afterQuantity: inv.quantity,
            unitCost,
            totalCost: unitCost * qty,
            referenceType: 'Return',
            reason,
            performedBy: req.user._id,
          });
        } else if (condition === 'DAMAGED' || condition === 'DEFECTIVE') {
          inv.damagedQuantity = (inv.damagedQuantity || 0) + qty;
          await inv.save();
        } else if (condition === 'EXPIRED') {
          inv.expiredQuantity = (inv.expiredQuantity || 0) + qty;
          await inv.save();
        }
      }

      if (transactionId && returnType !== 'SUPPLIER_RETURN') {
        await TransactionItem.updateOne(
          { transactionId, productId: product._id, businessId: req.businessId },
          { $inc: { returnedQuantity: qty } },
        );
      }
    }

    const count = await Return.countDocuments({ businessId: req.businessId });
    const returnNumber = `RET-${new Date().getFullYear()}-${String(count + 1).padStart(5, '0')}`;

    const ret = await Return.create({
      businessId: req.businessId,
      storeId: targetStoreId,
      returnNumber,
      returnType,
      transactionId: transactionId || undefined,
      purchaseOrderId: purchaseOrderId || undefined,
      customerId: customerId || undefined,
      supplierId: supplierId || undefined,
      items: normalizedItems,
      totalRefundAmount,
      totalTaxReversed,
      refundMethod,
      reason,
      status: 'COMPLETED',
      processedBy: req.user._id,
      processedAt: new Date(),
      notes,
    });

    await auditService.auditLog(
      req.user._id,
      req.user.role,
      'CREATE',
      'Return',
      ret._id,
      targetStoreId,
      req.businessId,
      { after: { returnNumber: ret.returnNumber, totalRefundAmount, returnType } },
      'WARNING',
    );

    res.status(201).json({ success: true, data: ret });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};
