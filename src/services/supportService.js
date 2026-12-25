// src/services/supportService.js
const mongoose = require('mongoose');
const SupportTicket = require('../models/SupportTicket');
const SupportChannelSettings = require('../models/SupportChannelSettings');
const PlatformNotificationSettings = require('../models/PlatformNotificationSettings');
const AuditLog = require('../models/AuditLog');
const Store = require('../models/Store');
const Counter = require('../models/Counter');
const resendEmailAdapter = require('./resendEmailAdapter');
const { getNotificationConfig } = require('../config/notificationConfig');
const { isPlatformSuperAdmin } = require('../config/roles');
const { AppError } = require('../middleware/errorHandler');

const VALID_CATEGORIES = new Set(['TECHNICAL', 'BILLING', 'ACCOUNT', 'FEATURE_REQUEST', 'GENERAL']);
const VALID_PRIORITIES = new Set(['LOW', 'MEDIUM', 'HIGH', 'URGENT']);
const VALID_STATUSES = new Set([
  'OPEN',
  'IN_PROGRESS',
  'AWAITING_BUSINESS_RESPONSE',
  'RESOLVED',
  'CLOSED',
]);

/**
 * Only permit safe HTTPS attachment URLs to prevent javascript:/data: XSS or SSRF.
 */
function sanitizeAttachments(attachments) {
  if (!Array.isArray(attachments)) return [];
  const clean = [];
  for (const a of attachments.slice(0, 5)) {
    if (!a || !a.url) continue;
    const rawUrl = String(a.url).trim();
    if (!/^https:\/\/[^\s]+$/i.test(rawUrl)) continue;
    clean.push({
      name: String(a.name || 'Attachment').trim().slice(0, 160),
      url: rawUrl.slice(0, 2000),
      mimeType: String(a.mimeType || '').trim().slice(0, 100),
    });
  }
  return clean;
}

class SupportService {
  async _nextTicketNumber() {
    const year = new Date().getFullYear();
    const seq = await Counter.nextSequence(`support_ticket:${year}`);
    return `SUP-${year}-${String(seq).padStart(5, '0')}`;
  }

  _emitSupportEvent(event, { ticketId, ownerUserId, payload }) {
    try {
      const io = global.__storlerIO;
      if (!io) return;
      // Deliver strictly to the private ticket room, the ticket owner's personal room,
      // and the permission-verified platform-support room — NEVER to business-* or store-* rooms.
      if (ticketId) {
        io.to(`support:ticket:${String(ticketId)}`).emit(event, payload);
      }
      if (ownerUserId) {
        io.to(`user-${String(ownerUserId)}`).emit(event, payload);
      }
      io.to('platform-support').emit(event, payload);
    } catch (_) {}
  }

  async _logPlatformAudit(admin, action, targetId, details = {}) {
    try {
      if (!admin || !(admin._id || admin.id)) return;
      await AuditLog.create({
        actorId: admin._id || admin.id,
        actorRole: admin.role || 'PLATFORM_ADMIN',
        action: 'UPDATE',
        resourceType: 'SupportTicket',
        resourceId: targetId || null,
        details: {
          after: { supportAction: action, ...details },
          metadata: { adminEmail: admin.email || '', source: 'platform_support' },
        },
      });
    } catch (_) {}
  }

  async getChannelSettings() {
    const cfg = getNotificationConfig();
    let doc = await SupportChannelSettings.findOne({ key: 'default' }).lean();
    if (!doc) {
      doc = {
        key: 'default',
        supportEmail: cfg.emailReplyTo || 'support@storler.com',
        supportPhone: '',
        whatsappNumber: '',
        liveChatUrl: '',
        supportHours: 'Mon – Sat, 8:00 AM – 6:00 PM WAT',
        responseSla: 'Usually responds within 2–4 business hours',
        enableInAppTickets: true,
        enableEmail: true,
        enableWhatsapp: false,
        enablePhone: false,
      };
    }
    return doc;
  }

  async updateChannelSettings(payload = {}, adminId = null, admin = null) {
    const allowed = {};
    const strFields = [
      'supportEmail',
      'supportPhone',
      'whatsappNumber',
      'liveChatUrl',
      'supportHours',
      'responseSla',
    ];
    for (const k of strFields) {
      if (payload[k] !== undefined) allowed[k] = String(payload[k] || '').trim().slice(0, 300);
    }
    const boolFields = ['enableInAppTickets', 'enableEmail', 'enableWhatsapp', 'enablePhone'];
    for (const k of boolFields) {
      if (typeof payload[k] === 'boolean') allowed[k] = payload[k];
    }
    if (adminId) allowed.updatedBy = adminId;

    const doc = await SupportChannelSettings.findOneAndUpdate(
      { key: 'default' },
      { $set: { key: 'default', ...allowed } },
      { upsert: true, new: true },
    ).lean();

    await this._logPlatformAudit(admin, 'SUPPORT_CHANNELS_UPDATED', doc?._id, { updatedFields: Object.keys(allowed) });
    return doc;
  }

  async _notifySupportTeamNewTicket(ticket, businessName = '') {
    try {
      const cfg = getNotificationConfig();
      const settings = await PlatformNotificationSettings.findOne({ key: 'default' }).lean().catch(() => null);
      const teamEmails = (settings?.supportTeamRecipients || [])
        .filter((r) => r.enabled !== false && r.email)
        .map((r) => r.email.trim().toLowerCase());
      const recipients = teamEmails.length > 0 ? teamEmails : [cfg.emailReplyTo].filter(Boolean);

      for (const to of recipients) {
        await resendEmailAdapter
          .sendTrackedEmail({
            to,
            templateKey: 'support_response',
            templateData: {
              subject: `[${ticket.ticketNumber}] New Support Ticket: ${ticket.subject}`,
              headline: `New Support Ticket (${ticket.ticketNumber})`,
              message: `Business: ${businessName || ticket.businessId}\nCategory: ${ticket.category} | Priority: ${ticket.priority}\n\n${ticket.description}`,
              ctaLabel: 'Open Support Portal',
              ctaUrl: `${cfg.adminPortalUrl}/support`,
            },
            category: 'PLATFORM',
            // Keep businessId null so private staff support notifications never leak into business delivery logs
            businessId: null,
          })
          .catch(() => {});
      }
    } catch {}
  }

  async _notifyBusinessReply(ticket, replyBody, recipientEmail) {
    if (!recipientEmail) return;
    try {
      const cfg = getNotificationConfig();
      await resendEmailAdapter
        .sendTrackedEmail({
          to: recipientEmail,
          templateKey: 'support_response',
          templateData: {
            subject: `Re: [${ticket.ticketNumber}] ${ticket.subject}`,
            headline: `Storler Support replied to ${ticket.ticketNumber}`,
            message: replyBody,
            ctaLabel: 'View Ticket',
            ctaUrl: `${cfg.enterpriseWebUrl}/support`,
          },
          category: 'PLATFORM',
          // Keep businessId null so private staff replies never leak into business-wide delivery logs
          businessId: null,
          recipientUserId: ticket.createdBy?._id || ticket.createdBy || null,
        })
        .catch(() => {});
    } catch {}
  }

  async createTicket({ businessId, storeId = null, user, payload = {} }) {
    const channelSettings = await this.getChannelSettings();
    if (channelSettings?.enableInAppTickets === false) {
      throw new AppError('In-app support tickets are currently disabled. Please use an alternate support channel.', 403);
    }

    const subject = String(payload.subject || '').trim();
    const description = String(payload.description || '').trim();
    if (!subject) throw new AppError('Subject is required', 400);
    if (!description) throw new AppError('Please describe your issue or request', 400);

    // Strictly validate that storeId belongs to req.businessId (prevents cross-tenant store injection)
    let verifiedStoreId = null;
    if (storeId && mongoose.Types.ObjectId.isValid(storeId)) {
      const store = await Store.findOne({ _id: storeId, businessId }).select('_id').lean();
      if (store) verifiedStoreId = store._id;
    }

    const category = VALID_CATEGORIES.has(String(payload.category || '').toUpperCase())
      ? String(payload.category).toUpperCase()
      : 'GENERAL';
    const priority = VALID_PRIORITIES.has(String(payload.priority || '').toUpperCase())
      ? String(payload.priority).toUpperCase()
      : 'MEDIUM';

    const attachments = sanitizeAttachments(payload.attachments);
    const senderName = [user?.firstName, user?.lastName].filter(Boolean).join(' ') || user?.email || 'Business User';
    const ticketNumber = await this._nextTicketNumber();

    const ticket = await SupportTicket.create({
      ticketNumber,
      businessId,
      storeId: verifiedStoreId,
      createdBy: user._id,
      visibility: 'PRIVATE',
      category,
      priority,
      subject: subject.slice(0, 200),
      description: description.slice(0, 4000),
      status: 'OPEN',
      attachments,
      messages: [
        {
          senderType: 'BUSINESS',
          senderId: user._id,
          senderName,
          senderEmail: user?.email || '',
          body: description.slice(0, 4000),
          attachments,
        },
      ],
      lastMessageAt: new Date(),
    });

    const plain = ticket.toObject();
    this._notifySupportTeamNewTicket(ticket).catch(() => {});
    this._emitSupportEvent('support:new-ticket', {
      ticketId: plain._id,
      ownerUserId: user._id,
      payload: { ticketId: String(plain._id), ticketNumber: plain.ticketNumber, status: plain.status },
    });
    return plain;
  }

  /**
   * Strictly lists ONLY the authenticated user's own private tickets inside the active business.
   * Colleagues, store managers, and business owners cannot see each other's tickets.
   */
  async listBusinessTickets({ businessId, userId, status = null, page = 1, limit = 20 }) {
    if (!userId) {
      throw new AppError('Authentication required to view support tickets', 401);
    }
    const query = { businessId, createdBy: userId };
    if (status && VALID_STATUSES.has(String(status).toUpperCase())) {
      query.status = String(status).toUpperCase();
    }
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));
    const skip = (safePage - 1) * safeLimit;

    const [items, total] = await Promise.all([
      SupportTicket.find(query)
        .populate('storeId', 'name code')
        .populate('createdBy', 'firstName lastName email')
        .sort({ lastMessageAt: -1 })
        .skip(skip)
        .limit(safeLimit)
        .lean(),
      SupportTicket.countDocuments(query),
    ]);

    return {
      items,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        pages: Math.max(1, Math.ceil(total / safeLimit)),
      },
    };
  }

  /**
   * Strictly retrieves a ticket ONLY if it belongs to BOTH the active business AND the authenticated user.
   * Returns 404 (never 403) so unauthorized callers cannot probe whether another user's ticket exists.
   */
  async getBusinessTicket({ businessId, userId, ticketId }) {
    if (!userId) {
      throw new AppError('Authentication required', 401);
    }
    if (!mongoose.Types.ObjectId.isValid(ticketId)) {
      throw new AppError('Support ticket not found', 404);
    }
    const ticket = await SupportTicket.findOne({ _id: ticketId, businessId, createdBy: userId })
      .populate('storeId', 'name code')
      .populate('createdBy', 'firstName lastName email')
      .lean();
    if (!ticket) throw new AppError('Support ticket not found', 404);
    return ticket;
  }

  /**
   * Strictly allows replies ONLY from the ticket's owner (createdBy === userId) in the same business.
   */
  async addBusinessReply({ businessId, userId, ticketId, user, body, attachments = [] }) {
    const effectiveUserId = userId || user?._id;
    if (!effectiveUserId) {
      throw new AppError('Authentication required', 401);
    }
    const cleanBody = String(body || '').trim();
    if (!cleanBody) throw new AppError('Reply message cannot be empty', 400);
    if (!mongoose.Types.ObjectId.isValid(ticketId)) {
      throw new AppError('Support ticket not found', 404);
    }

    const ticket = await SupportTicket.findOne({
      _id: ticketId,
      businessId,
      createdBy: effectiveUserId,
    });
    if (!ticket) throw new AppError('Support ticket not found', 404);
    if (ticket.status === 'CLOSED') {
      throw new AppError('This ticket is closed. Please open a new support ticket.', 400);
    }

    const senderName = [user?.firstName, user?.lastName].filter(Boolean).join(' ') || user?.email || 'Business User';
    const messageDoc = {
      senderType: 'BUSINESS',
      senderId: effectiveUserId,
      senderName,
      senderEmail: user?.email || '',
      body: cleanBody.slice(0, 4000),
      attachments: sanitizeAttachments(attachments),
      createdAt: new Date(),
    };

    ticket.messages.push(messageDoc);
    if (ticket.status === 'AWAITING_BUSINESS_RESPONSE' || ticket.status === 'RESOLVED') {
      ticket.status = 'OPEN';
    }
    ticket.lastMessageAt = new Date();
    ticket.lastReadByUserAt = new Date();
    await ticket.save();

    const plain = ticket.toObject();
    const lastMsg = plain.messages[plain.messages.length - 1];
    this._emitSupportEvent('support:message', {
      ticketId: plain._id,
      ownerUserId: effectiveUserId,
      payload: {
        ticketId: String(plain._id),
        ticketNumber: plain.ticketNumber,
        status: plain.status,
        message: lastMsg,
      },
    });
    return plain;
  }

  // ===== PLATFORM ADMIN METHODS =====

  async listAdminTickets({ status = null, category = null, search = '', page = 1, limit = 20 }) {
    const query = {};
    if (status && VALID_STATUSES.has(String(status).toUpperCase())) {
      query.status = String(status).toUpperCase();
    }
    if (category && VALID_CATEGORIES.has(String(category).toUpperCase())) {
      query.category = String(category).toUpperCase();
    }
    if (search && String(search).trim()) {
      const rx = new RegExp(String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      query.$or = [{ ticketNumber: rx }, { subject: rx }, { description: rx }];
    }

    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));
    const skip = (safePage - 1) * safeLimit;

    const [items, total] = await Promise.all([
      SupportTicket.find(query)
        .populate('businessId', 'name email phone')
        .populate('storeId', 'name code')
        .populate('createdBy', 'firstName lastName email')
        .populate('assignedAdminId', 'firstName lastName email')
        .sort({ lastMessageAt: -1 })
        .skip(skip)
        .limit(safeLimit)
        .lean(),
      SupportTicket.countDocuments(query),
    ]);

    return {
      items,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        pages: Math.max(1, Math.ceil(total / safeLimit)),
      },
    };
  }

  async getAdminTicket(ticketId) {
    if (!mongoose.Types.ObjectId.isValid(ticketId)) {
      throw new AppError('Support ticket not found', 404);
    }
    const ticket = await SupportTicket.findById(ticketId)
      .populate('businessId', 'name email phone')
      .populate('storeId', 'name code')
      .populate('createdBy', 'firstName lastName email')
      .populate('assignedAdminId', 'firstName lastName email')
      .lean();
    if (!ticket) throw new AppError('Support ticket not found', 404);
    return ticket;
  }

  async assignAdminTicket({ ticketId, admin, assignedAdminId = null }) {
    if (!mongoose.Types.ObjectId.isValid(ticketId)) {
      throw new AppError('Support ticket not found', 404);
    }
    const ticket = await SupportTicket.findById(ticketId);
    if (!ticket) throw new AppError('Support ticket not found', 404);

    const callerId = String(admin?._id || admin?.id || '');
    const targetAdminId = assignedAdminId ? String(assignedAdminId) : callerId;
    if (!mongoose.Types.ObjectId.isValid(targetAdminId)) {
      throw new AppError('Invalid assignedAdminId', 400);
    }

    // Only Platform Super Admins can reassign a ticket that is already owned by another admin
    if (
      ticket.assignedAdminId &&
      String(ticket.assignedAdminId) !== callerId &&
      !isPlatformSuperAdmin(admin?.role)
    ) {
      throw new AppError('This ticket is already assigned to another support administrator.', 403);
    }

    ticket.assignedAdminId = targetAdminId;
    ticket.assignedAt = new Date();
    ticket.assignedBy = callerId || null;
    await ticket.save();

    await this._logPlatformAudit(admin, 'SUPPORT_TICKET_ASSIGNED', ticket._id, {
      ticketNumber: ticket.ticketNumber,
      assignedAdminId: targetAdminId,
    });
    return ticket.toObject();
  }

  async addAdminReply({ ticketId, admin, body, nextStatus = null }) {
    const cleanBody = String(body || '').trim();
    if (!cleanBody) throw new AppError('Reply message cannot be empty', 400);
    if (!mongoose.Types.ObjectId.isValid(ticketId)) {
      throw new AppError('Support ticket not found', 404);
    }

    const ticket = await SupportTicket.findById(ticketId).populate('createdBy', 'email firstName lastName');
    if (!ticket) throw new AppError('Support ticket not found', 404);

    const adminId = String(admin?._id || admin?.id || '');
    if (
      ticket.assignedAdminId &&
      String(ticket.assignedAdminId) !== adminId &&
      !isPlatformSuperAdmin(admin?.role)
    ) {
      throw new AppError('This ticket is assigned to another support administrator.', 403);
    }

    const adminName =
      [admin?.firstName, admin?.lastName].filter(Boolean).join(' ') || admin?.email || 'Storler Support';

    ticket.messages.push({
      senderType: 'ADMIN',
      senderId: admin._id || admin.id,
      senderName: adminName,
      senderEmail: admin?.email || '',
      body: cleanBody.slice(0, 4000),
      createdAt: new Date(),
    });

    if (nextStatus && VALID_STATUSES.has(String(nextStatus).toUpperCase())) {
      ticket.status = String(nextStatus).toUpperCase();
    } else if (ticket.status === 'OPEN') {
      ticket.status = 'AWAITING_BUSINESS_RESPONSE';
    }
    if (ticket.status === 'RESOLVED' && !ticket.resolvedAt) ticket.resolvedAt = new Date();
    if (ticket.status === 'CLOSED' && !ticket.closedAt) ticket.closedAt = new Date();
    if (!ticket.assignedAdminId) {
      ticket.assignedAdminId = admin._id || admin.id;
      ticket.assignedAt = new Date();
      ticket.assignedBy = admin._id || admin.id;
    }
    ticket.lastMessageAt = new Date();
    ticket.lastReadByAdminAt = new Date();
    await ticket.save();

    const plain = ticket.toObject();
    const lastMsg = plain.messages[plain.messages.length - 1];
    const ownerUserId = ticket.createdBy?._id || ticket.createdBy;

    this._notifyBusinessReply(ticket, cleanBody, ticket.createdBy?.email).catch(() => {});
    this._emitSupportEvent('support:message', {
      ticketId: plain._id,
      ownerUserId,
      payload: {
        ticketId: String(plain._id),
        ticketNumber: plain.ticketNumber,
        status: plain.status,
        message: lastMsg,
      },
    });
    await this._logPlatformAudit(admin, 'SUPPORT_TICKET_REPLIED', ticket._id, {
      ticketNumber: ticket.ticketNumber,
      status: ticket.status,
    });
    return plain;
  }

  async updateAdminTicketStatus({ ticketId, admin, status, priority = null }) {
    if (!mongoose.Types.ObjectId.isValid(ticketId)) {
      throw new AppError('Support ticket not found', 404);
    }
    const ticket = await SupportTicket.findById(ticketId);
    if (!ticket) throw new AppError('Support ticket not found', 404);

    const adminId = String(admin?._id || admin?.id || '');
    if (
      ticket.assignedAdminId &&
      String(ticket.assignedAdminId) !== adminId &&
      !isPlatformSuperAdmin(admin?.role)
    ) {
      throw new AppError('This ticket is assigned to another support administrator.', 403);
    }

    if (status) {
      const upper = String(status).toUpperCase();
      if (!VALID_STATUSES.has(upper)) throw new AppError('Invalid ticket status', 400);
      ticket.status = upper;
      if (upper === 'RESOLVED') ticket.resolvedAt = new Date();
      if (upper === 'CLOSED') ticket.closedAt = new Date();
    }
    if (priority) {
      const upperP = String(priority).toUpperCase();
      if (VALID_PRIORITIES.has(upperP)) ticket.priority = upperP;
    }
    if (!ticket.assignedAdminId) {
      ticket.assignedAdminId = admin._id || admin.id;
      ticket.assignedAt = new Date();
      ticket.assignedBy = admin._id || admin.id;
    }
    await ticket.save();

    const plain = ticket.toObject();
    this._emitSupportEvent('support:status', {
      ticketId: plain._id,
      ownerUserId: plain.createdBy,
      payload: {
        ticketId: String(plain._id),
        ticketNumber: plain.ticketNumber,
        status: plain.status,
        priority: plain.priority,
      },
    });
    await this._logPlatformAudit(admin, 'SUPPORT_TICKET_STATUS_UPDATED', ticket._id, {
      ticketNumber: ticket.ticketNumber,
      status: ticket.status,
      priority: ticket.priority,
    });
    return plain;
  }
}

module.exports = new SupportService();
