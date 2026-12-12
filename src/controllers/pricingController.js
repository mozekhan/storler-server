const PricingEngineService = require('../services/pricingEngineService');
const PricingManagementService = require('../services/pricingManagementService');

const getIp = (req) =>
  req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip || null;

// ==================== LIVE PRICING EVALUATION ====================

exports.evaluateCart = async (req, res, next) => {
  try {
    const result = await PricingEngineService.evaluateCart({
      businessId: req.businessId,
      storeId: req.body.storeId || req.activeStoreId || null,
      customerId: req.body.customerId || null,
      priceListId: req.body.priceListId || null,
      items: req.body.items || [],
      documentDiscount: req.body.documentDiscount || null,
      deliveryFee: req.body.deliveryFee || 0,
      additionalCharges: req.body.additionalCharges || 0,
      user: req.user,
      approvalToken: req.body.approvalToken || null,
    });
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
};

// ==================== PRICING SETTINGS ====================

exports.getSettings = async (req, res, next) => {
  try {
    const storeId = req.query.storeId && req.query.storeId !== 'all' ? req.query.storeId : null;
    const settings = await PricingManagementService.getSettings(req.businessId, storeId);
    res.json({ success: true, data: settings });
  } catch (err) {
    next(err);
  }
};

exports.updateSettings = async (req, res, next) => {
  try {
    const storeId = req.body.storeId && req.body.storeId !== 'all' ? req.body.storeId : null;
    const settings = await PricingManagementService.updateSettings(
      req.businessId,
      storeId,
      req.body,
      req.user,
      getIp(req)
    );
    res.json({ success: true, data: settings });
  } catch (err) {
    next(err);
  }
};

// ==================== PRICE LISTS ====================

exports.listPriceLists = async (req, res, next) => {
  try {
    const lists = await PricingManagementService.listPriceLists(req.businessId, {
      includeInactive: req.query.includeInactive === 'true',
    });
    res.json({ success: true, data: { priceLists: lists } });
  } catch (err) {
    next(err);
  }
};

exports.createPriceList = async (req, res, next) => {
  try {
    const pl = await PricingManagementService.createPriceList(
      req.businessId,
      req.body,
      req.user,
      getIp(req)
    );
    res.status(201).json({ success: true, data: pl });
  } catch (err) {
    next(err);
  }
};

exports.updatePriceList = async (req, res, next) => {
  try {
    const pl = await PricingManagementService.updatePriceList(
      req.businessId,
      req.params.id,
      req.body,
      req.user,
      getIp(req)
    );
    res.json({ success: true, data: pl });
  } catch (err) {
    next(err);
  }
};

exports.togglePriceList = async (req, res, next) => {
  try {
    const pl = await PricingManagementService.togglePriceList(
      req.businessId,
      req.params.id,
      req.user,
      getIp(req)
    );
    res.json({ success: true, data: pl });
  } catch (err) {
    next(err);
  }
};

exports.deletePriceList = async (req, res, next) => {
  try {
    const result = await PricingManagementService.deletePriceList(
      req.businessId,
      req.params.id,
      req.user,
      getIp(req)
    );
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
};

// ==================== PRODUCT PRICING ====================

exports.getProductPricing = async (req, res, next) => {
  try {
    const storeId = req.query.storeId && req.query.storeId !== 'all' ? req.query.storeId : null;
    const data = await PricingManagementService.getProductPricing(
      req.businessId,
      req.params.productId,
      storeId
    );
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

exports.saveProductPricing = async (req, res, next) => {
  try {
    const data = await PricingManagementService.saveProductPricing(
      req.businessId,
      req.params.productId,
      req.body,
      req.user,
      getIp(req)
    );
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

// ==================== PRICING RULES ====================

exports.listRules = async (req, res, next) => {
  try {
    const rules = await PricingManagementService.listRules(req.businessId, {
      includeInactive: req.query.includeInactive === 'true',
    });
    res.json({ success: true, data: { rules } });
  } catch (err) {
    next(err);
  }
};

exports.createRule = async (req, res, next) => {
  try {
    const rule = await PricingManagementService.createRule(
      req.businessId,
      req.body,
      req.user,
      getIp(req)
    );
    res.status(201).json({ success: true, data: rule });
  } catch (err) {
    next(err);
  }
};

exports.updateRule = async (req, res, next) => {
  try {
    const rule = await PricingManagementService.updateRule(
      req.businessId,
      req.params.id,
      req.body,
      req.user,
      getIp(req)
    );
    res.json({ success: true, data: rule });
  } catch (err) {
    next(err);
  }
};

exports.deleteRule = async (req, res, next) => {
  try {
    const result = await PricingManagementService.deleteRule(
      req.businessId,
      req.params.id,
      req.user,
      getIp(req)
    );
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
};

// ==================== CUSTOMER GROUPS & AGREEMENTS ====================

exports.listCustomerGroups = async (req, res, next) => {
  try {
    const groups = await PricingManagementService.listCustomerGroups(req.businessId);
    res.json({ success: true, data: { customerGroups: groups } });
  } catch (err) {
    next(err);
  }
};

exports.createCustomerGroup = async (req, res, next) => {
  try {
    const group = await PricingManagementService.createCustomerGroup(
      req.businessId,
      req.body,
      req.user,
      getIp(req)
    );
    res.status(201).json({ success: true, data: group });
  } catch (err) {
    next(err);
  }
};

exports.updateCustomerGroup = async (req, res, next) => {
  try {
    const group = await PricingManagementService.updateCustomerGroup(
      req.businessId,
      req.params.id,
      req.body,
      req.user,
      getIp(req)
    );
    res.json({ success: true, data: group });
  } catch (err) {
    next(err);
  }
};

exports.deleteCustomerGroup = async (req, res, next) => {
  try {
    const result = await PricingManagementService.deleteCustomerGroup(
      req.businessId,
      req.params.id,
      req.user,
      getIp(req)
    );
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
};

exports.listCustomerAgreements = async (req, res, next) => {
  try {
    const agreements = await PricingManagementService.listCustomerAgreements(req.businessId, {
      customerId: req.query.customerId,
      customerGroupId: req.query.customerGroupId,
      productId: req.query.productId,
    });
    res.json({ success: true, data: { agreements } });
  } catch (err) {
    next(err);
  }
};

exports.createCustomerAgreement = async (req, res, next) => {
  try {
    const agreement = await PricingManagementService.createCustomerAgreement(
      req.businessId,
      req.body,
      req.user,
      getIp(req)
    );
    res.status(201).json({ success: true, data: agreement });
  } catch (err) {
    next(err);
  }
};

exports.updateCustomerAgreement = async (req, res, next) => {
  try {
    const agreement = await PricingManagementService.updateCustomerAgreement(
      req.businessId,
      req.params.id,
      req.body,
      req.user,
      getIp(req)
    );
    res.json({ success: true, data: agreement });
  } catch (err) {
    next(err);
  }
};

exports.deleteCustomerAgreement = async (req, res, next) => {
  try {
    const result = await PricingManagementService.deleteCustomerAgreement(
      req.businessId,
      req.params.id,
      req.user,
      getIp(req)
    );
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
};

// ==================== APPROVAL WORKFLOW ====================

exports.requestApproval = async (req, res, next) => {
  try {
    const storeId = req.body.storeId || req.activeStoreId;
    const approval = await PricingManagementService.requestApproval({
      businessId: req.businessId,
      storeId,
      payload: req.body,
      user: req.user,
      ip: getIp(req),
    });
    res.status(201).json({ success: true, data: approval });
  } catch (err) {
    next(err);
  }
};

exports.listApprovals = async (req, res, next) => {
  try {
    const data = await PricingManagementService.listApprovals(req.businessId, {
      storeId: req.query.storeId || req.activeStoreId,
      status: req.query.status,
      page: req.query.page,
      limit: req.query.limit,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

exports.approveRequest = async (req, res, next) => {
  try {
    const approval = await PricingManagementService.approveRequest(
      req.businessId,
      req.params.id,
      req.body || {},
      req.user,
      getIp(req)
    );
    res.json({ success: true, data: approval });
  } catch (err) {
    next(err);
  }
};

exports.rejectRequest = async (req, res, next) => {
  try {
    const approval = await PricingManagementService.rejectRequest(
      req.businessId,
      req.params.id,
      req.body || {},
      req.user,
      getIp(req)
    );
    res.json({ success: true, data: approval });
  } catch (err) {
    next(err);
  }
};

// ==================== AUDIT LOGS ====================

exports.listAuditLogs = async (req, res, next) => {
  try {
    const data = await PricingManagementService.listAuditLogs(req.businessId, {
      entityType: req.query.entityType,
      action: req.query.action,
      page: req.query.page,
      limit: req.query.limit,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};
