// controllers/productFieldConfigController.js
const ProductFieldConfigService = require('../services/productFieldConfigService');

exports.getProductConfig = async (req, res) => {
  try {
    const config = await ProductFieldConfigService.getConfig(req.businessId, 'product');
    res.json({ success: true, data: config });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

exports.getPricingConfig = async (req, res) => {
  try {
    const config = await ProductFieldConfigService.getConfig(req.businessId, 'pricing');
    res.json({ success: true, data: config });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

exports.updateProductConfig = async (req, res) => {
  try {
    const { fields } = req.body;
    if (!Array.isArray(fields)) {
      return res.status(400).json({ success: false, message: 'fields must be an array' });
    }
    const config = await ProductFieldConfigService.updateConfig(
      req.businessId, 'product', fields,
      req.user._id, req.ip, req.headers['user-agent'],
    );
    res.json({ success: true, data: config });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

exports.updatePricingConfig = async (req, res) => {
  try {
    const { fields } = req.body;
    if (!Array.isArray(fields)) {
      return res.status(400).json({ success: false, message: 'fields must be an array' });
    }
    const config = await ProductFieldConfigService.updateConfig(
      req.businessId, 'pricing', fields,
      req.user._id, req.ip, req.headers['user-agent'],
    );
    res.json({ success: true, data: config });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};