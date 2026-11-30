// controllers/expenseController.js
const Expense = require('../models/Expense');
const BaseService = require('../services/baseService');
const { AppError } = require('../middleware/errorHandler');

const auditService = new (class extends BaseService {})();

exports.list = async (req, res) => {
  try {
    const { page = 1, limit = 20, category, storeId, status, startDate, endDate } = req.query;
    const filter = { businessId: req.businessId };
    if (category) filter.category = category;
    if (storeId) filter.storeId = storeId;
    if (status) filter.status = status;
    if (startDate || endDate) {
      filter.date = {};
      if (startDate) filter.date.$gte = new Date(startDate);
      if (endDate) filter.date.$lte = new Date(endDate);
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);
    const [expenses, total] = await Promise.all([
      Expense.find(filter)
        .populate('storeId', 'name code')
        .populate('recordedBy', 'firstName lastName')
        .sort({ date: -1 })
        .skip(skip)
        .limit(parseInt(limit)),
      Expense.countDocuments(filter),
    ]);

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

exports.create = async (req, res) => {
  try {
    const { storeId, category, description, amount, date, paymentMethod, reference, notes } = req.body;
    if (!storeId || !category || !description || !amount || !date) {
      return res.status(400).json({ success: false, message: 'Missing required fields' });
    }

    const expense = await Expense.create({
      businessId: req.businessId,
      storeId,
      category,
      description,
      amount,
      date: new Date(date),
      paymentMethod: paymentMethod || 'CASH',
      reference,
      notes,
      recordedBy: req.user._id,
      status: 'APPROVED',
    });

    await auditService.auditLog(
      req.user._id, req.user.role, 'CREATE', 'Store', expense._id, req.businessId,
      { after: expense.toObject(), metadata: { ipAddress: req.ip, userAgent: req.headers['user-agent'] } },
    );

    res.status(201).json({ success: true, data: expense });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.update = async (req, res) => {
  try {
    const expense = await Expense.findOne({ _id: req.params.id, businessId: req.businessId });
    if (!expense) return res.status(404).json({ success: false, message: 'Expense not found' });

    const allowed = ['category', 'description', 'amount', 'date', 'paymentMethod', 'reference', 'notes', 'status'];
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
    const match = { businessId: req.businessId, status: 'APPROVED' };
    if (storeId) match.storeId = storeId;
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