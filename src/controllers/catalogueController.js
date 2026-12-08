const CatalogueService = require('../services/catalogueService');
const CataloguePdfService = require('../services/cataloguePdfService');

exports.getTemplates = async (req, res) => {
  res.json({ success: true, data: CatalogueService.getTemplates() });
};

exports.previewProducts = async (req, res) => {
  try {
    const { filters = {}, options = {} } = req.body || {};
    const data = await CatalogueService.previewProducts({
      businessId: req.businessId,
      filters,
      options,
    });
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.createCatalogue = async (req, res) => {
  try {
    const doc = await CatalogueService.createCatalogue({
      businessId: req.businessId,
      storeId: req.body?.storeId || req.body?.filters?.storeId || req.activeStoreId || req.user?.storeId || null,
      userId: req.user._id,
      payload: req.body || {},
    });
    res.status(201).json({ success: true, data: doc });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.listCatalogues = async (req, res) => {
  try {
    const { items, pagination } = await CatalogueService.listCatalogues({
      businessId: req.businessId,
      storeId: req.query.storeId || null,
      status: req.query.status || null,
      page: req.query.page || 1,
      limit: req.query.limit || 20,
    });
    res.json({ success: true, data: items, pagination });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.getCatalogue = async (req, res) => {
  try {
    const doc = await CatalogueService.getCatalogue({
      businessId: req.businessId,
      catalogueId: req.params.id,
    });
    res.json({ success: true, data: doc });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.updateCatalogue = async (req, res) => {
  try {
    const doc = await CatalogueService.updateCatalogue({
      businessId: req.businessId,
      catalogueId: req.params.id,
      payload: req.body || {},
    });
    res.json({ success: true, data: doc });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.duplicateCatalogue = async (req, res) => {
  try {
    const doc = await CatalogueService.duplicateCatalogue({
      businessId: req.businessId,
      catalogueId: req.params.id,
      userId: req.user._id,
    });
    res.status(201).json({ success: true, data: doc });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.archiveCatalogue = async (req, res) => {
  try {
    const doc = await CatalogueService.archiveCatalogue({
      businessId: req.businessId,
      catalogueId: req.params.id,
    });
    res.json({ success: true, data: doc });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.shareCatalogue = async (req, res) => {
  try {
    const doc = await CatalogueService.enablePublicShare({
      businessId: req.businessId,
      catalogueId: req.params.id,
    });
    res.json({ success: true, data: doc });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.exportPdf = async (req, res) => {
  try {
    const { buffer, filename } = await CataloguePdfService.generatePdfBuffer({
      businessId: req.businessId,
      catalogueId: req.params.id,
      userId: req.user._id,
      templateOverrideId: req.query.templateId || req.body?.templateId || null,
      designOverride: req.body?.designConfiguration || null,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${req.query.inline === 'true' ? 'inline' : 'attachment'}; filename="${filename}"`);
    res.setHeader('Content-Length', String(buffer.length));
    res.send(buffer);
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.getHistory = async (req, res) => {
  try {
    const logs = await CatalogueService.getGenerationHistory({
      businessId: req.businessId,
      catalogueId: req.query.catalogueId || null,
      limit: req.query.limit || 30,
    });
    res.json({ success: true, data: logs });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};
