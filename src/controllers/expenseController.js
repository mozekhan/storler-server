// controllers/expenseController.js
const mongoose = require('mongoose');
const Expense = require('../models/Expense');
const BaseService = require('../services/baseService');
const accountingService = require('../services/accountingService');
const { AppError } = require('../middleware/errorHandler');

const auditService = new (class extends BaseService {})();

exports.list = async (req, res) => {
  try {
    const { page = 1, limit = 20, category, storeId, status, startDate, endDate } = req.query;
    const filter = { businessId: req.businessId };
    if (category) filter.category = category;
    if (storeId && String(storeId).toLowerCase() !== 'all' && mongoose.Types.ObjectId.isValid(storeId)) {
      filter.storeId = storeId;
    }
    if (status) filter.status = status;
    if (startDate || endDate) {
      filter.date = {};
      if (startDate) filter.date.$gte = new Date(startDate);
      if (endDate) filter.date.$lte = new Date(endDate);
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);
    const [rawExpenses, total] = await Promise.all([
      Expense.find(filter)
        .populate('storeId', 'name code')
        .populate('recordedBy', 'firstName lastName')
        .sort({ date: -1 })
        .skip(skip)
        .limit(parseInt(limit))
        .lean(),
      Expense.countDocuments(filter),
    ]);

    // Never ship multi-MB base64 data URIs in list responses (loaded on GET /expenses/:id)
    const expenses = rawExpenses.map((e) => ({
      ...e,
      attachmentUrl: e.attachmentUrl
        ? (String(e.attachmentUrl).startsWith('data:') ? 'attached' : e.attachmentUrl)
        : null,
    }));

    res.json({
      success: true,
      data: {
        expenses,
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total,
          pages: Math.ceil(total / parseInt(limit)),
        },
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getById = async (req, res) => {
  try {
    const expense = await Expense.findOne({ _id: req.params.id, businessId: req.businessId })
      .populate('storeId', 'name code address phone email')
      .populate('recordedBy', 'firstName lastName email')
      .populate('approvedBy', 'firstName lastName email');
    if (!expense) {
      return res.status(404).json({ success: false, message: 'Expense not found' });
    }
    res.json({ success: true, data: expense });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.create = async (req, res) => {
  try {
    const {
      storeId: bodyStoreId,
      category,
      customCategory,
      description,
      amount,
      date,
      paymentMethod,
      evidenceType,
      reference,
      attachmentUrl,
      notes,
    } = req.body;
    const storeId = bodyStoreId || req.activeStoreId;
    if (!storeId || !category || !description || !amount || !date) {
      return res.status(400).json({ success: false, message: 'Store, category, description, amount, and date are required' });
    }

    const expense = await Expense.create({
      businessId: req.businessId,
      storeId,
      category,
      customCategory: customCategory || undefined,
      description,
      amount,
      date: new Date(date),
      paymentMethod: paymentMethod || 'CASH',
      evidenceType: evidenceType || (attachmentUrl ? 'RECEIPT_IMAGE' : (reference ? 'TRANSACTION_ID' : 'NONE')),
      reference,
      attachmentUrl,
      notes,
      recordedBy: req.user._id,
      status: 'APPROVED',
    });

    await auditService.auditLog(
      req.user._id, req.user.role, 'CREATE', 'Expense', expense._id, expense.storeId, req.businessId,
      { after: expense.toObject(), metadata: { ipAddress: req.ip, userAgent: req.headers['user-agent'] } },
    );

    await accountingService.autoPostExpense({
      businessId: req.businessId,
      storeId: expense.storeId,
      expense,
      userId: req.user._id,
    }).catch(() => {});

    res.status(201).json({ success: true, data: expense });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.update = async (req, res) => {
  try {
    const expense = await Expense.findOne({ _id: req.params.id, businessId: req.businessId });
    if (!expense) return res.status(404).json({ success: false, message: 'Expense not found' });

    const allowed = ['storeId', 'category', 'customCategory', 'description', 'amount', 'date', 'paymentMethod', 'evidenceType', 'reference', 'attachmentUrl', 'notes', 'status'];
    for (const field of allowed) {
      if (req.body[field] !== undefined) expense[field] = req.body[field];
    }
    await expense.save();

    res.json({ success: true, data: expense });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.remove = async (req, res) => {
  try {
    const expense = await Expense.findOneAndDelete({ _id: req.params.id, businessId: req.businessId });
    if (!expense) return res.status(404).json({ success: false, message: 'Expense not found' });
    res.json({ success: true, message: 'Expense deleted' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.summary = async (req, res) => {
  try {
    const { startDate, endDate, storeId } = req.query;
    const match = {
      businessId: new mongoose.Types.ObjectId(req.businessId),
      status: 'APPROVED',
    };
    if (storeId && mongoose.Types.ObjectId.isValid(storeId)) {
      match.storeId = new mongoose.Types.ObjectId(storeId);
    }
    if (startDate || endDate) {
      match.date = {};
      if (startDate) match.date.$gte = new Date(startDate);
      if (endDate) match.date.$lte = new Date(endDate);
    }

    const byCategory = await Expense.aggregate([
      { $match: match },
      { $group: { _id: '$category', total: { $sum: '$amount' }, count: { $sum: 1 } } },
      { $sort: { total: -1 } },
    ]);

    const total = byCategory.reduce((sum, c) => sum + c.total, 0);

    res.json({
      success: true,
      data: { byCategory, total },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};