// src/controllers/supportController.js
const SupportService = require('../services/supportService');

// ===== BUSINESS / TENANT ENDPOINTS =====

exports.getChannels = async (req, res) => {
  try {
    const data = await SupportService.getChannelSettings();
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.listBusinessTickets = async (req, res) => {
  try {
    const { items, pagination } = await SupportService.listBusinessTickets({
      businessId: req.businessId,
      userId: req.user._id,
      status: req.query.status || null,
      page: req.query.page || 1,
      limit: req.query.limit || 20,
    });
    res.json({ success: true, data: items, pagination });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.createBusinessTicket = async (req, res) => {
  try {
    const data = await SupportService.createTicket({
      businessId: req.businessId,
      storeId: req.activeStoreId || req.body?.storeId || null,
      user: req.user,
      payload: req.body || {},
    });
    res.status(201).json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.getBusinessTicket = async (req, res) => {
  try {
    const data = await SupportService.getBusinessTicket({
      businessId: req.businessId,
      userId: req.user._id,
      ticketId: req.params.id,
    });
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.replyBusinessTicket = async (req, res) => {
  try {
    const data = await SupportService.addBusinessReply({
      businessId: req.businessId,
      userId: req.user._id,
      ticketId: req.params.id,
      user: req.user,
      body: req.body?.body || req.body?.message,
      attachments: req.body?.attachments || [],
    });
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

// ===== PLATFORM ADMIN ENDPOINTS =====

exports.adminUpdateChannels = async (req, res) => {
  try {
    const { isPlatformSuperAdmin } = require('../config/roles');
    if (!isPlatformSuperAdmin(req.platformAdmin?.role)) {
      return res.status(403).json({
        success: false,
        message: 'Only Platform Super Administrators can modify global support channel settings.',
      });
    }
    const data = await SupportService.updateChannelSettings(
      req.body || {},
      req.platformAdmin?._id,
      req.platformAdmin,
    );
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.adminAssignTicket = async (req, res) => {
  try {
    const data = await SupportService.assignAdminTicket({
      ticketId: req.params.id,
      admin: req.platformAdmin,
      assignedAdminId: req.body?.assignedAdminId || null,
    });
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.adminListTickets = async (req, res) => {
  try {
    const { items, pagination } = await SupportService.listAdminTickets({
      status: req.query.status || null,
      category: req.query.category || null,
      search: req.query.search || '',
      page: req.query.page || 1,
      limit: req.query.limit || 20,
    });
    res.json({ success: true, data: items, pagination });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.adminGetTicket = async (req, res) => {
  try {
    const data = await SupportService.getAdminTicket(req.params.id);
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.adminReplyTicket = async (req, res) => {
  try {
    const data = await SupportService.addAdminReply({
      ticketId: req.params.id,
      admin: req.platformAdmin,
      body: req.body?.body || req.body?.message,
      nextStatus: req.body?.status || null,
    });
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.adminUpdateTicketStatus = async (req, res) => {
  try {
    const data = await SupportService.updateAdminTicketStatus({
      ticketId: req.params.id,
      admin: req.platformAdmin,
      status: req.body?.status,
      priority: req.body?.priority,
    });
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};
