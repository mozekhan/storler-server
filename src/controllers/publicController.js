// controllers/publicController.js
const Plan = require('../models/Plan');
const logger = require('../utils/logger');

/**
 * GET /api/public/plans
 * Publicly list active & public subscription plans for the marketing website.
 */
exports.getPublicPlans = async (req, res) => {
  try {
    const plans = await Plan.find({ isActive: true, isPublic: true })
      .sort({ sortOrder: 1, priceNGN: 1 })
      .lean();

    res.json({
      success: true,
      data: plans,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * POST /api/public/contact
 * Accept public website contact / sales / demo inquiries.
 */
exports.submitContact = async (req, res) => {
  try {
    const { name, email, subject, message, plan, company } = req.body || {};

    if (!name || !String(name).trim()) {
      return res.status(400).json({ success: false, message: 'Name is required' });
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) {
      return res.status(400).json({ success: false, message: 'Valid email is required' });
    }
    if (!message || !String(message).trim()) {
      return res.status(400).json({ success: false, message: 'Message is required' });
    }

    logger.info('Public contact inquiry received', {
      name: String(name).trim(),
      email: String(email).trim(),
      company: company ? String(company).trim() : undefined,
      plan: plan ? String(plan).trim() : undefined,
      subject: subject ? String(subject).trim() : 'General Inquiry',
      ip: req.ip,
    });

    res.status(201).json({
      success: true,
      message: 'Thank you! Your message has been received and our team will respond shortly.',
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
