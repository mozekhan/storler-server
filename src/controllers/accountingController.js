const FinancialAccount = require('../models/FinancialAccount');
const JournalEntry = require('../models/JournalEntry');
const FinancialPeriod = require('../models/FinancialPeriod');
const BusinessBudget = require('../models/BusinessBudget');
const TaxRule = require('../models/TaxRule');
const StockTransfer = require('../models/StockTransfer');
const Inventory = require('../models/Inventory');
const Product = require('../models/Product');
const StockMovement = require('../models/StockMovement');
const Business = require('../models/Business');
const accountingService = require('../services/accountingService');
const BaseService = require('../services/baseService');

const auditService = new (class extends BaseService {})();

// ============================================================
// CHART OF ACCOUNTS & JOURNAL ENTRIES
// ============================================================
exports.getAccounts = async (req, res) => {
  try {
    const accounts = await accountingService.ensureDefaultChartOfAccounts(req.businessId);
    res.json({ success: true, data: { accounts } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.listJournalEntries = async (req, res) => {
  try {
    const { page = 1, limit = 50, sourceType, status, startDate, endDate } = req.query;
    const filter = { businessId: req.businessId };
    if (sourceType) filter.sourceType = sourceType;
    if (status) filter.status = status;
    if (startDate || endDate) {
      filter.transactionDate = {};
      if (startDate) filter.transactionDate.$gte = new Date(startDate);
      if (endDate) filter.transactionDate.$lte = new Date(endDate);
    }
    const skip = (Number(page) - 1) * Number(limit);
    const [entries, total] = await Promise.all([
      JournalEntry.find(filter).sort({ transactionDate: -1 }).skip(skip).limit(Number(limit)).lean(),
      JournalEntry.countDocuments(filter),
    ]);
    res.json({
      success: true,
      data: {
        entries,
        pagination: { page: Number(page), limit: Number(limit), total, pages: Math.ceil(total / Number(limit)) },
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.postJournalEntry = async (req, res) => {
  try {
    const entry = await accountingService.postJournalEntry({
      businessId: req.businessId,
      storeId: req.body.storeId || req.activeStoreId || null,
      transactionDate: req.body.transactionDate || new Date(),
      description: req.body.description,
      sourceType: req.body.sourceType || 'ADJUSTMENT',
      sourceId: req.body.sourceId || null,
      reference: req.body.reference || null,
      lines: req.body.lines,
      createdBy: req.user._id,
    });
    await auditService.auditLog(
      req.user._id,
      req.user.role,
      'CREATE',
      'JournalEntry',
      entry._id,
      entry.storeId,
      req.businessId,
      { after: { entryNumber: entry.entryNumber, totalDebit: entry.totalDebit } },
    );
    res.status(201).json({ success: true, data: entry });
  } catch (err) {
    res.status(err.statusCode || 400).json({ success: false, message: err.message });
  }
};

exports.recordTreasuryAction = async (req, res) => {
  try {
    const {
      actionType, // CAPITAL_CONTRIBUTION | OWNER_WITHDRAWAL | LOAN_PROCEEDS | LOAN_REPAYMENT | ASSET_PURCHASE
      amount,
      interestAmount = 0,
      accountSubType = 'BANK', // CASH | BANK
      description,
      transactionDate,
      reference,
    } = req.body;
    const amt = Number(amount || 0);
    const intAmt = Number(interestAmount || 0);
    if (!actionType || amt <= 0) {
      return res.status(400).json({ success: false, message: 'actionType and positive amount are required' });
    }
    const storeId = req.body.storeId || req.activeStoreId || null;
    const cashOrBank = accountSubType === 'CASH' ? 'CASH' : 'BANK';
    let lines = [];

    switch (actionType) {
      case 'CAPITAL_CONTRIBUTION':
        lines = [
          { subType: cashOrBank, debit: amt, memo: 'Owner capital contribution' },
          { subType: 'OWNER_CAPITAL', credit: amt, memo: 'Owner capital credited' },
        ];
        break;
      case 'OWNER_WITHDRAWAL':
        lines = [
          { subType: 'OWNER_WITHDRAWAL', debit: amt, memo: 'Owner drawing/withdrawal' },
          { subType: cashOrBank, credit: amt, memo: 'Cash/Bank disbursed to owner' },
        ];
        break;
      case 'LOAN_PROCEEDS':
        lines = [
          { subType: cashOrBank, debit: amt, memo: 'Loan proceeds received' },
          { subType: 'LOAN', credit: amt, memo: 'Loan liability recorded' },
        ];
        break;
      case 'LOAN_REPAYMENT':
        lines = [
          { subType: 'LOAN', debit: amt, memo: 'Loan principal repaid' },
          ...(intAmt > 0 ? [{ subType: 'FINANCE_COST', debit: intAmt, memo: 'Loan interest expense' }] : []),
          { subType: cashOrBank, credit: amt + intAmt, memo: 'Loan repayment outflow' },
        ];
        break;
      case 'ASSET_PURCHASE':
        lines = [
          { subType: 'FIXED_ASSET', debit: amt, memo: 'Fixed asset acquired' },
          { subType: cashOrBank, credit: amt, memo: 'Asset purchase payment' },
        ];
        break;
      default:
        return res.status(400).json({ success: false, message: `Unsupported treasury actionType: ${actionType}` });
    }

    const entry = await accountingService.postJournalEntry({
      businessId: req.businessId,
      storeId,
      transactionDate: transactionDate || new Date(),
      description: description || `${actionType.replace(/_/g, ' ')}`,
      sourceType: actionType,
      reference,
      lines,
      createdBy: req.user._id,
    });
    res.status(201).json({ success: true, data: entry });
  } catch (err) {
    res.status(err.statusCode || 400).json({ success: false, message: err.message });
  }
};

exports.reverseJournalEntry = async (req, res) => {
  try {
    const result = await accountingService.reverseJournalEntry(
      req.businessId,
      req.params.id,
      req.user._id,
      req.body?.reason || 'Manual reversal',
    );
    res.json({ success: true, data: result });
  } catch (err) {
    res.status(err.statusCode || 400).json({ success: false, message: err.message });
  }
};

// ============================================================
// FINANCIAL PERIODS
// ============================================================
exports.listPeriods = async (req, res) => {
  try {
    const periods = await FinancialPeriod.find({ businessId: req.businessId })
      .sort({ periodStart: -1 })
      .lean();
    res.json({ success: true, data: { periods } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.closePeriod = async (req, res) => {
  try {
    const { name, periodStart, periodEnd, reason } = req.body;
    if (!name || !periodStart || !periodEnd) {
      return res.status(400).json({ success: false, message: 'name, periodStart, and periodEnd are required' });
    }
    const period = await FinancialPeriod.create({
      businessId: req.businessId,
      name,
      periodStart: new Date(periodStart),
      periodEnd: new Date(periodEnd),
      status: 'CLOSED',
      closedBy: req.user._id,
      closedAt: new Date(),
      auditHistory: [{ action: 'CLOSED', actorId: req.user._id, reason: reason || 'Period closed' }],
    });
    res.status(201).json({ success: true, data: period });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

exports.reopenPeriod = async (req, res) => {
  try {
    const period = await FinancialPeriod.findOne({ _id: req.params.id, businessId: req.businessId });
    if (!period) return res.status(404).json({ success: false, message: 'Financial period not found' });
    period.status = 'OPEN';
    period.auditHistory.push({
      action: 'REOPENED',
      actorId: req.user._id,
      reason: req.body?.reason || 'Authorised reopen',
    });
    await period.save();
    res.json({ success: true, data: period });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

// ============================================================
// BUDGETS & TAX RULES
// ============================================================
exports.listBudgets = async (req, res) => {
  try {
    const budgets = await BusinessBudget.find({ businessId: req.businessId, status: 'ACTIVE' })
      .populate('storeId', 'name code')
      .sort({ periodStart: -1 })
      .lean();
    res.json({ success: true, data: { budgets } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.createBudget = async (req, res) => {
  try {
    const { budgetName, budgetType, category, storeId, periodStart, periodEnd, amount, notes } = req.body;
    if (!budgetName || !budgetType || !periodStart || !periodEnd || amount === undefined) {
      return res.status(400).json({ success: false, message: 'budgetName, budgetType, periodStart, periodEnd, and amount are required' });
    }
    const biz = await Business.findById(req.businessId).select('currency').lean();
    const budget = await BusinessBudget.create({
      businessId: req.businessId,
      storeId: storeId || null,
      budgetName,
      budgetType,
      category: category || 'ALL',
      periodStart: new Date(periodStart),
      periodEnd: new Date(periodEnd),
      amount: Number(amount),
      currency: biz?.currency || 'NGN',
      notes,
      createdBy: req.user._id,
    });
    res.status(201).json({ success: true, data: budget });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

exports.listTaxRules = async (req, res) => {
  try {
    const rules = await TaxRule.find({ businessId: req.businessId, isActive: true }).sort({ name: 1 }).lean();
    res.json({ success: true, data: { taxRules: rules } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.createTaxRule = async (req, res) => {
  try {
    const { name, jurisdiction, taxType, rate, isDefault } = req.body;
    if (!name || !taxType || rate === undefined) {
      return res.status(400).json({ success: false, message: 'name, taxType, and rate are required' });
    }
    const rule = await TaxRule.create({
      businessId: req.businessId,
      name,
      jurisdiction: jurisdiction || 'NG',
      taxType,
      rate: Number(rate),
      isDefault: Boolean(isDefault),
    });
    res.status(201).json({ success: true, data: rule });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

// ============================================================
// INTER-STORE STOCK TRANSFERS (never counted as revenue!)
// ============================================================
exports.listTransfers = async (req, res) => {
  try {
    const transfers = await StockTransfer.find({ businessId: req.businessId })
      .populate('fromStoreId', 'name code')
      .populate('toStoreId', 'name code')
      .sort({ dispatchedAt: -1 })
      .limit(100)
      .lean();
    res.json({ success: true, data: { transfers } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.createTransfer = async (req, res) => {
  try {
    const { fromStoreId, toStoreId, items = [], transferCost = 0, notes } = req.body;
    if (!fromStoreId || !toStoreId || String(fromStoreId) === String(toStoreId) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'Distinct fromStoreId, toStoreId, and items are required' });
    }
    const normalized = [];
    for (const item of items) {
      const qty = Number(item.quantity || 0);
      const inv = await Inventory.findOne({ productId: item.productId, storeId: fromStoreId, businessId: req.businessId }).populate('productId');
      if (!inv || inv.quantity - inv.reservedQuantity < qty) {
        return res.status(400).json({ success: false, message: `Insufficient available stock for product ${item.productId}` });
      }
      const beforeQty = inv.quantity;
      inv.quantity -= qty;
      await inv.save();
      const unitCost = inv.averageCost || inv.productId?.costPrice || 0;
      await StockMovement.create({
        businessId: req.businessId,
        storeId: fromStoreId,
        productId: item.productId,
        inventoryId: inv._id,
        type: 'TRANSFER_OUT',
        quantityDelta: -qty,
        beforeQuantity: beforeQty,
        afterQuantity: inv.quantity,
        unitCost,
        totalCost: -(unitCost * qty),
        referenceType: 'StockTransfer',
        reason: `Transfer to store ${toStoreId}`,
        performedBy: req.user._id,
      });
      normalized.push({
        productId: item.productId,
        sku: inv.productId?.sku,
        name: inv.productId?.name,
        quantity: qty,
        unitCost,
      });
    }

    const count = await StockTransfer.countDocuments({ businessId: req.businessId });
    const transfer = await StockTransfer.create({
      businessId: req.businessId,
      transferNumber: `TRF-${new Date().getFullYear()}-${String(count + 1).padStart(5, '0')}`,
      fromStoreId,
      toStoreId,
      items: normalized,
      transferCost: Number(transferCost || 0),
      status: 'IN_TRANSIT',
      createdBy: req.user._id,
      notes,
    });
    res.status(201).json({ success: true, data: transfer });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

exports.receiveTransfer = async (req, res) => {
  try {
    const transfer = await StockTransfer.findOne({ _id: req.params.id, businessId: req.businessId });
    if (!transfer) return res.status(404).json({ success: false, message: 'Transfer not found' });
    if (transfer.status !== 'IN_TRANSIT') {
      return res.status(400).json({ success: false, message: `Transfer status is ${transfer.status}` });
    }
    for (const item of transfer.items) {
      let destInv = await Inventory.findOne({ productId: item.productId, storeId: transfer.toStoreId, businessId: req.businessId });
      if (!destInv) {
        destInv = new Inventory({
          businessId: req.businessId,
          productId: item.productId,
          storeId: transfer.toStoreId,
          quantity: 0,
          reservedQuantity: 0,
          averageCost: item.unitCost || 0,
        });
      }
      const beforeQty = destInv.quantity;
      destInv.quantity += item.quantity;
      destInv.lastRestockedAt = new Date();
      await destInv.save();
      await StockMovement.create({
        businessId: req.businessId,
        storeId: transfer.toStoreId,
        productId: item.productId,
        inventoryId: destInv._id,
        type: 'TRANSFER_IN',
        quantityDelta: item.quantity,
        beforeQuantity: beforeQty,
        afterQuantity: destInv.quantity,
        unitCost: item.unitCost || 0,
        totalCost: (item.unitCost || 0) * item.quantity,
        referenceType: 'StockTransfer',
        referenceId: transfer._id,
        reason: `Received ${transfer.transferNumber}`,
        performedBy: req.user._id,
      });
    }
    transfer.status = 'RECEIVED';
    transfer.receivedAt = new Date();
    transfer.receivedBy = req.user._id;
    await transfer.save();
    res.json({ success: true, data: transfer });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};
