const mongoose = require('mongoose');
const Customer = require('../models/Customer');
const CreditLedger = require('../models/CreditLedger');
const Business = require('../models/Business');
const BaseService = require('../services/baseService');

const auditService = new (class extends BaseService {})();

exports.listCustomers = async (req, res) => {
  try {
    const { page = 1, limit = 50, search, group, hasBalance } = req.query;
    const filter = { businessId: req.businessId, isActive: true };
    if (group) filter.customerGroup = group;
    if (hasBalance === 'true') filter.currentBalance = { $gt: 0 };
    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: 'i' } },
        { phone: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } },
      ];
    }
    const skip = (Number(page) - 1) * Number(limit);
    const [customers, total] = await Promise.all([
      Customer.find(filter)
        .populate('customerGroupId', 'name code defaultPriceListId defaultDiscountPercent')
        .populate('assignedPriceListId', 'name code currency')
        .sort({ updatedAt: -1 })
        .skip(skip)
        .limit(Number(limit))
        .lean(),
      Customer.countDocuments(filter),
    ]);
    res.json({
      success: true,
      data: {
        customers,
        pagination: {
          page: Number(page),
          limit: Number(limit),
          total,
          pages: Math.ceil(total / Number(limit)),
        },
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.getCustomerById = async (req, res) => {
  try {
    const customer = await Customer.findOne({ _id: req.params.id, businessId: req.businessId })
      .populate('customerGroupId', 'name code defaultPriceListId defaultDiscountPercent')
      .populate('assignedPriceListId', 'name code currency')
      .lean();
    if (!customer) return res.status(404).json({ success: false, message: 'Customer not found' });
    res.json({ success: true, data: customer });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.createCustomer = async (req, res) => {
  try {
    const {
      name,
      phone,
      email,
      location,
      customerGroup,
      customerGroupId,
      assignedPriceListId,
      defaultDiscountPercent,
      creditLimit,
      storeId,
      notes,
    } = req.body;
    if (!name) return res.status(400).json({ success: false, message: 'Customer name is required' });
    const customer = await Customer.create({
      businessId: req.businessId,
      storeId: storeId || req.activeStoreId || null,
      name,
      phone,
      email,
      location,
      customerGroup: customerGroup || 'RETAIL',
      customerGroupId: customerGroupId || null,
      assignedPriceListId: assignedPriceListId || null,
      defaultDiscountPercent: Number(defaultDiscountPercent || 0),
      creditLimit: Number(creditLimit || 0),
      notes,
      createdBy: req.user._id,
    });
    await auditService.auditLog(
      req.user._id,
      req.user.role,
      'CREATE',
      'Customer',
      customer._id,
      customer.storeId,
      req.businessId,
      { after: customer.toObject() },
    );
    res.status(201).json({ success: true, data: customer });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

exports.updateCustomer = async (req, res) => {
  try {
    const customer = await Customer.findOne({ _id: req.params.id, businessId: req.businessId });
    if (!customer) return res.status(404).json({ success: false, message: 'Customer not found' });
    const allowed = [
      'name',
      'phone',
      'email',
      'location',
      'customerGroup',
      'customerGroupId',
      'assignedPriceListId',
      'defaultDiscountPercent',
      'creditLimit',
      'notes',
      'isActive',
    ];
    for (const k of allowed) {
      if (req.body[k] !== undefined) customer[k] = req.body[k];
    }
    await customer.save();
    res.json({ success: true, data: customer });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

exports.listCreditLedger = async (req, res) => {
  try {
    const { page = 1, limit = 50, status, customerId } = req.query;
    const filter = { businessId: req.businessId };
    if (status) filter.status = status;
    if (customerId) filter.customerId = customerId;
    if (req.activeStoreId && req.query.storeId !== 'all') {
      filter.storeId = req.activeStoreId;
    }
    const skip = (Number(page) - 1) * Number(limit);
    const [entries, total] = await Promise.all([
      CreditLedger.find(filter)
        .populate('customerId', 'name phone customerGroup creditLimit')
        .populate('storeId', 'name code')
        .sort({ dueDate: 1 })
        .skip(skip)
        .limit(Number(limit))
        .lean(),
      CreditLedger.countDocuments(filter),
    ]);
    res.json({
      success: true,
      data: {
        entries,
        pagination: {
          page: Number(page),
          limit: Number(limit),
          total,
          pages: Math.ceil(total / Number(limit)),
        },
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.createCreditEntry = async (req, res) => {
  try {
    const { customerId, storeId, transactionId, invoiceNumber, originalAmount, dueDate, notes } = req.body;
    const targetStoreId = storeId || req.activeStoreId;
    if (!customerId || !targetStoreId || !originalAmount || Number(originalAmount) <= 0) {
      return res.status(400).json({ success: false, message: 'customerId, storeId, and positive originalAmount are required' });
    }
    const customer = await Customer.findOne({ _id: customerId, businessId: req.businessId });
    if (!customer) return res.status(404).json({ success: false, message: 'Customer not found' });

    const amt = Number(originalAmount);
    if (customer.creditLimit > 0 && customer.currentBalance + amt > customer.creditLimit) {
      return res.status(400).json({
        success: false,
        message: `Credit limit exceeded. Limit: ${customer.creditLimit}, Current Balance: ${customer.currentBalance}`,
      });
    }

    const biz = await Business.findById(req.businessId).select('currency').lean();
    const entry = await CreditLedger.create({
      businessId: req.businessId,
      storeId: targetStoreId,
      customerId,
      transactionId: transactionId || undefined,
      invoiceNumber: invoiceNumber || `CRD-${Date.now()}`,
      currency: biz?.currency || 'NGN',
      originalAmount: amt,
      amountPaid: 0,
      balanceDue: amt,
      dueDate: dueDate ? new Date(dueDate) : new Date(Date.now() + 30 * 86400000),
      status: 'OPEN',
      issuedBy: req.user._id,
      notes,
    });

    customer.currentBalance += amt;
    await customer.save();

    res.status(201).json({ success: true, data: entry });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

exports.repayCredit = async (req, res) => {
  try {
    const { amount, method = 'CASH', reference, notes } = req.body;
    const payAmount = Number(amount);
    if (!payAmount || payAmount <= 0) {
      return res.status(400).json({ success: false, message: 'Positive payment amount is required' });
    }
    const entry = await CreditLedger.findOne({ _id: req.params.id, businessId: req.businessId });
    if (!entry) return res.status(404).json({ success: false, message: 'Credit record not found' });
    if (entry.status === 'PAID' || entry.balanceDue <= 0) {
      return res.status(400).json({ success: false, message: 'Credit balance is already settled' });
    }

    const applied = Math.min(payAmount, entry.balanceDue);
    entry.payments.push({
      amount: applied,
      method,
      reference,
      paidAt: new Date(),
      recordedBy: req.user._id,
      notes,
    });
    entry.amountPaid += applied;
    entry.balanceDue = Math.max(0, entry.originalAmount - entry.amountPaid);
    entry.status = entry.balanceDue <= 0 ? 'PAID' : 'PARTIAL';
    await entry.save();

    await Customer.updateOne(
      { _id: entry.customerId, businessId: req.businessId },
      { $inc: { currentBalance: -applied } },
    );

    res.json({ success: true, data: entry });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};
