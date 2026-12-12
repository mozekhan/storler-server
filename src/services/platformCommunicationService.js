const NotificationCampaign = require('../models/NotificationCampaign');
const NotificationTemplate = require('../models/NotificationTemplate');
const Notification = require('../models/Notification');
const EmailDelivery = require('../models/EmailDelivery');
const EmailSuppression = require('../models/EmailSuppression');
const NotificationEvent = require('../models/NotificationEvent');
const NotificationAuditLog = require('../models/NotificationAuditLog');
const PlatformNotificationSettings = require('../models/PlatformNotificationSettings');
const NotificationPreference = require('../models/NotificationPreference');
const User = require('../models/User');
const Business = require('../models/Business');
const BusinessMembership = require('../models/BusinessMembership');
const Subscription = require('../models/Subscription');
const ResendEmailAdapter = require('./resendEmailAdapter');
const NotificationEngineService = require('./notificationEngineService');
const { getSafeNotificationConfigSummary } = require('../config/notificationConfig');
const { TEMPLATE_KEYS, sanitizeHtml } = require('./emailTemplateRegistry');
const { AppError } = require('../middleware/errorHandler');

const MARKETING_CAMPAIGN_TYPES = new Set(['NEWSLETTER', 'PROMOTION', 'DISCOUNT_OFFER']);

class PlatformCommunicationService {
  /**
   * Resolve targeted audience across all supported platform audience types.
   * Returns deduplicated array of { userId, businessId, email, name }.
   */
  async resolveAudience(audienceRules = {}) {
    const type = audienceRules.audienceType || 'ALL_USERS';
    const map = new Map();

    const addTarget = (t) => {
      const key = t.userId ? `u:${t.userId}` : `e:${(t.email || '').toLowerCase()}`;
      if (!t.email && !t.userId) return;
      if (!map.has(key)) {
        map.set(key, {
          userId: t.userId || null,
          businessId: t.businessId || null,
          email: (t.email || '').trim().toLowerCase(),
          name: t.name || '',
        });
      }
    };

    if (type === 'CUSTOM') {
      for (const raw of audienceRules.customEmails || []) {
        const email = String(raw || '').trim().toLowerCase();
        if (email.includes('@')) addTarget({ email, name: '' });
      }
      return [...map.values()];
    }

    if (type === 'SELECTED_USERS') {
      const users = await User.find({
        _id: { $in: audienceRules.userIds || [] },
        isActive: true,
      })
        .select('_id email firstName lastName currentBusinessId')
        .lean();
      for (const u of users) {
        addTarget({
          userId: u._id,
          businessId: u.currentBusinessId || null,
          email: u.email,
          name: `${u.firstName || ''} ${u.lastName || ''}`.trim(),
        });
      }
      return [...map.values()];
    }

    if (type === 'SELECTED_BUSINESSES' || type === 'ALL_BUSINESSES') {
      const bizFilter = type === 'SELECTED_BUSINESSES' ? { _id: { $in: audienceRules.businessIds || [] } } : { isActive: true };
      const businesses = await Business.find(bizFilter).select('_id ownerId name').lean();
      const bizIds = businesses.map((b) => b._id);
      const memberships = await BusinessMembership.find({
        businessId: { $in: bizIds },
        status: 'ACTIVE',
        ...(Array.isArray(audienceRules.roles) && audienceRules.roles.length > 0
          ? { role: { $in: audienceRules.roles } }
          : { role: { $in: ['OWNER', 'ADMIN'] } }),
      })
        .populate('userId', 'email firstName lastName isActive')
        .lean();

      for (const m of memberships) {
        if (m.userId && m.userId.isActive !== false) {
          addTarget({
            userId: m.userId._id,
            businessId: m.businessId,
            email: m.userId.email,
            name: `${m.userId.firstName || ''} ${m.userId.lastName || ''}`.trim(),
          });
        }
      }
      return [...map.values()];
    }

    if (type === 'BY_PLAN' || type === 'BY_STATUS') {
      const subFilter = {};
      if (type === 'BY_PLAN' && audienceRules.plans?.length) subFilter.planCode = { $in: audienceRules.plans };
      if (type === 'BY_STATUS' && audienceRules.statuses?.length) subFilter.status = { $in: audienceRules.statuses };
      const subs = await Subscription.find(subFilter).select('businessId').lean();
      const bizIds = subs.map((s) => s.businessId);
      const memberships = await BusinessMembership.find({
        businessId: { $in: bizIds },
        status: 'ACTIVE',
        role: { $in: ['OWNER', 'ADMIN'] },
      })
        .populate('userId', 'email firstName lastName isActive')
        .lean();
      for (const m of memberships) {
        if (m.userId && m.userId.isActive !== false) {
          addTarget({
            userId: m.userId._id,
            businessId: m.businessId,
            email: m.userId.email,
            name: `${m.userId.firstName || ''} ${m.userId.lastName || ''}`.trim(),
          });
        }
      }
      return [...map.values()];
    }

    if (type === 'BUSINESS_OWNERS') {
      const users = await User.find({
        role: { $in: ['BUSINESS_OWNER', 'SUPER_ADMIN'] },
        isActive: true,
      })
        .select('_id email firstName lastName currentBusinessId')
        .lean();
      for (const u of users) {
        addTarget({
          userId: u._id,
          businessId: u.currentBusinessId || null,
          email: u.email,
          name: `${u.firstName || ''} ${u.lastName || ''}`.trim(),
        });
      }
      return [...map.values()];
    }

    if (type === 'BY_ROLE') {
      const users = await User.find({
        role: { $in: audienceRules.roles || [] },
        isActive: true,
      })
        .select('_id email firstName lastName currentBusinessId')
        .lean();
      for (const u of users) {
        addTarget({
          userId: u._id,
          businessId: u.currentBusinessId || null,
          email: u.email,
          name: `${u.firstName || ''} ${u.lastName || ''}`.trim(),
        });
      }
      return [...map.values()];
    }

    // ALL_USERS
    const users = await User.find({ isActive: true })
      .select('_id email firstName lastName currentBusinessId')
      .lean();
    for (const u of users) {
      addTarget({
        userId: u._id,
        businessId: u.currentBusinessId || null,
        email: u.email,
        name: `${u.firstName || ''} ${u.lastName || ''}`.trim(),
      });
    }
    return [...map.values()];
  }

  async previewAudience(audienceRules) {
    const recipients = await this.resolveAudience(audienceRules);
    return {
      totalRecipients: recipients.length,
      sample: recipients.slice(0, 10).map((r) => ({ email: r.email, name: r.name })),
    };
  }

  async sendTestEmail({ to, campaignType = 'ANNOUNCEMENT', subject, headline, bodyHtml, ctaLabel, ctaUrl }) {
    const isMarketing = MARKETING_CAMPAIGN_TYPES.has(campaignType);
    const templateKey =
      campaignType === 'MAINTENANCE'
        ? 'maintenance_notice'
        : campaignType === 'NEWSLETTER'
        ? 'newsletter'
        : isMarketing
        ? 'promotional_campaign'
        : 'platform_announcement';

    return ResendEmailAdapter.sendTrackedEmail({
      to,
      templateKey,
      templateData: {
        subject: `[TEST] ${subject || 'Storler Campaign Preview'}`,
        headline: headline || subject,
        bodyHtml: sanitizeHtml(bodyHtml || ''),
        ctaLabel,
        ctaUrl,
      },
      category: isMarketing ? 'MARKETING' : 'PLATFORM',
      isMarketing,
      isMandatory: false,
    });
  }

  async createCampaign(payload, admin, ip) {
    const isScheduled = Boolean(payload.scheduledAt && new Date(payload.scheduledAt) > new Date());
    const campaign = await NotificationCampaign.create({
      campaignType: payload.campaignType || 'ANNOUNCEMENT',
      category: MARKETING_CAMPAIGN_TYPES.has(payload.campaignType) ? 'MARKETING' : 'PLATFORM',
      subject: payload.subject,
      headline: payload.headline || payload.subject,
      bodyHtml: sanitizeHtml(payload.bodyHtml || ''),
      ctaLabel: payload.ctaLabel || '',
      ctaUrl: payload.ctaUrl || '',
      channels: Array.isArray(payload.channels) && payload.channels.length > 0 ? payload.channels : ['EMAIL', 'IN_APP'],
      audienceRules: payload.audienceRules || { audienceType: 'ALL_USERS' },
      requiresAcknowledgement: Boolean(payload.requiresAcknowledgement),
      priority: payload.priority || (payload.campaignType === 'SECURITY' ? 'URGENT' : 'MEDIUM'),
      scheduledAt: isScheduled ? new Date(payload.scheduledAt) : null,
      status: isScheduled ? 'SCHEDULED' : 'SENDING',
      createdBy: admin._id,
      createdByEmail: admin.email,
    });

    await NotificationEngineService.logAudit({
      actorId: admin._id,
      actorType: 'PLATFORM_ADMIN',
      actorEmail: admin.email,
      action: isScheduled ? 'CAMPAIGN_SCHEDULED' : 'CAMPAIGN_CREATED',
      summary: `${isScheduled ? 'Scheduled' : 'Launched'} ${campaign.campaignType} campaign: "${campaign.subject}"`,
      metadata: { campaignId: campaign._id, channels: campaign.channels },
      ipAddress: ip,
    });

    if (!isScheduled) {
      // Async non-blocking dispatch
      setImmediate(() => {
        this.dispatchCampaign(campaign._id).catch((err) => {
          console.error(`[PlatformComm] Campaign ${campaign._id} dispatch error:`, err.message);
        });
      });
    }

    return campaign;
  }

  async dispatchCampaign(campaignId) {
    const campaign = await NotificationCampaign.findById(campaignId);
    if (!campaign || ['CANCELLED', 'SENT'].includes(campaign.status)) return campaign;

    campaign.status = 'SENDING';
    await campaign.save();

    const recipients = await this.resolveAudience(campaign.audienceRules);
    const isMarketing = MARKETING_CAMPAIGN_TYPES.has(campaign.campaignType);
    const isMandatory = ['SECURITY', 'MAINTENANCE'].includes(campaign.campaignType);
    const templateKey =
      campaign.campaignType === 'MAINTENANCE'
        ? 'maintenance_notice'
        : campaign.campaignType === 'NEWSLETTER'
        ? 'newsletter'
        : isMarketing
        ? 'promotional_campaign'
        : 'platform_announcement';

    let emailSent = 0;
    let emailFailed = 0;
    let emailSuppressed = 0;
    let dryRunCount = 0;
    let inAppCreated = 0;

    const sendEmail = campaign.channels.includes('EMAIL');
    const sendInApp = campaign.channels.includes('IN_APP');

    for (const rec of recipients) {
      // Respect marketing consent for marketing campaigns
      if (isMarketing && rec.userId) {
        const pref = await NotificationPreference.findOne({ userId: rec.userId }).lean();
        if (pref && pref.marketingConsent && pref.marketingConsent.granted === false) {
          emailSuppressed += 1;
          continue;
        }
      }

      if (sendInApp && rec.userId) {
        await Notification.create({
          businessId: rec.businessId || null,
          userId: rec.userId,
          recipientEmail: rec.email,
          type: isMarketing ? 'MARKETING' : 'ANNOUNCEMENT',
          category: isMarketing ? 'MARKETING' : 'PLATFORM',
          eventType: campaign.campaignType,
          title: campaign.headline || campaign.subject,
          message: campaign.subject,
          priority: campaign.priority || 'MEDIUM',
          channels: campaign.channels,
          actionUrl: campaign.ctaUrl || null,
          campaignId: campaign._id,
          requiresAcknowledgement: Boolean(campaign.requiresAcknowledgement),
          metadata: { campaignType: campaign.campaignType },
        });
        inAppCreated += 1;
      }

      if (sendEmail && rec.email) {
        const res = await ResendEmailAdapter.sendTrackedEmail({
          to: rec.email,
          templateKey,
          templateData: {
            subject: campaign.subject,
            headline: campaign.headline || campaign.subject,
            bodyHtml: campaign.bodyHtml,
            ctaLabel: campaign.ctaLabel,
            ctaUrl: campaign.ctaUrl,
            userName: rec.name || 'there',
          },
          category: isMarketing ? 'MARKETING' : 'PLATFORM',
          isMarketing,
          isMandatory,
          businessId: rec.businessId || null,
          campaignId: campaign._id,
          recipientUserId: rec.userId || null,
          idempotencyKey: `camp:${campaign._id}:${rec.email}`,
        });

        if (res.status === 'SENT' || res.status === 'DELIVERED') emailSent += 1;
        else if (res.status === 'DRY_RUN') dryRunCount += 1;
        else if (res.status === 'SUPPRESSED') emailSuppressed += 1;
        else emailFailed += 1;
      }
    }

    campaign.deliveryStatistics = {
      totalRecipients: recipients.length,
      emailSent,
      emailDelivered: campaign.deliveryStatistics?.emailDelivered || 0,
      emailFailed,
      emailSuppressed,
      inAppCreated,
      acknowledgedCount: campaign.deliveryStatistics?.acknowledgedCount || 0,
    };
    campaign.sentAt = new Date();
    campaign.status =
      dryRunCount > 0 && emailSent === 0
        ? 'DRY_RUN'
        : emailFailed > 0 && emailSent === 0 && inAppCreated === 0
        ? 'FAILED'
        : emailFailed > 0
        ? 'PARTIAL'
        : 'SENT';
    await campaign.save();
    return campaign;
  }

  async listCampaigns({ page = 1, limit = 20 } = {}) {
    const skip = (Math.max(1, Number(page)) - 1) * Number(limit);
    const [campaigns, total] = await Promise.all([
      NotificationCampaign.find({}).sort({ createdAt: -1 }).skip(skip).limit(Number(limit)).lean(),
      NotificationCampaign.countDocuments({}),
    ]);
    return {
      campaigns,
      pagination: { page: Number(page), limit: Number(limit), total, pages: Math.max(1, Math.ceil(total / Number(limit))) },
    };
  }

  async cancelCampaign(campaignId, admin, ip) {
    const c = await NotificationCampaign.findById(campaignId);
    if (!c) throw new AppError('Campaign not found', 404);
    if (!['DRAFT', 'SCHEDULED'].includes(c.status)) {
      throw new AppError(`Cannot cancel campaign in status ${c.status}`, 400);
    }
    c.status = 'CANCELLED';
    await c.save();
    await NotificationEngineService.logAudit({
      actorId: admin._id,
      actorType: 'PLATFORM_ADMIN',
      actorEmail: admin.email,
      action: 'CAMPAIGN_CANCELLED',
      summary: `Cancelled scheduled campaign "${c.subject}"`,
      metadata: { campaignId: c._id },
      ipAddress: ip,
    });
    return c;
  }

  // ==================== ANALYTICS & DELIVERY LOGS ====================

  async getAnalytics() {
    const [statusCounts, categoryCounts, totalNotifications, pendingEvents, deadLetterEvents, suppressedCount, recentCampaigns, recentAlerts] =
      await Promise.all([
        EmailDelivery.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
        Notification.aggregate([{ $group: { _id: '$category', count: { $sum: 1 } } }]),
        Notification.countDocuments({}),
        NotificationEvent.countDocuments({ processingStatus: { $in: ['PENDING', 'FAILED'] } }),
        NotificationEvent.countDocuments({ processingStatus: 'DEAD_LETTER' }),
        EmailSuppression.countDocuments({ isActive: true }),
        NotificationCampaign.find({}).sort({ createdAt: -1 }).limit(5).lean(),
        Notification.find({ category: { $in: ['SECURITY', 'SYSTEM_ALERT'] } }).sort({ createdAt: -1 }).limit(10).lean(),
      ]);

    const byStatus = Object.fromEntries(statusCounts.map((s) => [s._id, s.count]));
    const sent = (byStatus.SENT || 0) + (byStatus.DELIVERED || 0);
    const delivered = byStatus.DELIVERED || 0;
    const failed = byStatus.FAILED || 0;
    const bounced = byStatus.BOUNCED || 0;
    const complained = byStatus.COMPLAINED || 0;
    const totalAttempted = sent + failed + bounced;
    const deliverySuccessRate = totalAttempted > 0 ? Number(((sent / totalAttempted) * 100).toFixed(1)) : 100;

    return {
      config: getSafeNotificationConfigSummary(),
      totals: {
        totalNotifications,
        emailsSent: sent,
        emailsDelivered: delivered,
        emailsFailed: failed,
        emailsBounced: bounced,
        emailsComplained: complained,
        emailsSuppressed: (byStatus.SUPPRESSED || 0) + suppressedCount,
        emailsDryRun: byStatus.DRY_RUN || 0,
        pendingQueue: pendingEvents,
        deadLetterQueue: deadLetterEvents,
        deliverySuccessRate,
      },
      byCategory: Object.fromEntries(categoryCounts.map((c) => [c._id || 'OTHER', c.count])),
      recentCampaigns,
      recentAlerts,
    };
  }

  async listDeliveries({ status, category, search, page = 1, limit = 25 } = {}) {
    const query = {};
    if (status) query.status = status;
    if (category) query.category = category;
    if (search) {
      query.$or = [
        { recipient: { $regex: search, $options: 'i' } },
        { subject: { $regex: search, $options: 'i' } },
      ];
    }
    const skip = (Math.max(1, Number(page)) - 1) * Number(limit);
    const [deliveries, total] = await Promise.all([
      EmailDelivery.find(query).sort({ createdAt: -1 }).skip(skip).limit(Number(limit)).lean(),
      EmailDelivery.countDocuments(query),
    ]);
    return {
      deliveries,
      pagination: { page: Number(page), limit: Number(limit), total, pages: Math.max(1, Math.ceil(total / Number(limit))) },
    };
  }

  async retryDelivery(deliveryId, admin, ip) {
    const delivery = await EmailDelivery.findById(deliveryId);
    if (!delivery) throw new AppError('Delivery record not found', 404);
    if (!['FAILED', 'DELAYED', 'DRY_RUN'].includes(delivery.status)) {
      throw new AppError(`Cannot retry delivery with status ${delivery.status}`, 400);
    }

    // Never allow arbitrary resend of marketing emails to unsubscribed/suppressed recipients
    const supp = await ResendEmailAdapter.isSuppressed(delivery.recipient, {
      isMarketing: delivery.isMarketing,
      isMandatory: !delivery.isMarketing && delivery.category === 'SECURITY',
    });
    if (supp.suppressed) {
      throw new AppError(`Cannot retry: recipient is suppressed (${supp.reason})`, 400);
    }

    const rp = delivery.retryPayload || {};
    const res = await ResendEmailAdapter.sendTrackedEmail({
      to: delivery.recipient,
      templateKey: rp.templateKey || delivery.templateKey || 'platform_announcement',
      templateData: rp.templateData || { subject: delivery.subject, message: delivery.subject },
      category: delivery.category,
      isMarketing: delivery.isMarketing,
      isMandatory: Boolean(rp.isMandatory),
      businessId: delivery.businessId,
      recipientUserId: delivery.recipientUserId,
    });

    delivery.retryCount += 1;
    await delivery.save();

    await NotificationEngineService.logAudit({
      actorId: admin._id,
      actorType: 'PLATFORM_ADMIN',
      actorEmail: admin.email,
      action: 'EMAIL_DELIVERY_RETRIED',
      summary: `Retried email delivery to ${delivery.recipient} -> ${res.status}`,
      metadata: { deliveryId: delivery._id, newStatus: res.status },
      ipAddress: ip,
    });

    return res;
  }

  // ==================== PLATFORM SETTINGS & TEMPLATES ====================

  async getPlatformSettings() {
    let doc = await PlatformNotificationSettings.findOne({ singletonKey: 'PLATFORM_DEFAULT' }).lean();
    if (!doc) {
      doc = (await PlatformNotificationSettings.create({ singletonKey: 'PLATFORM_DEFAULT' })).toObject();
    }
    return doc;
  }

  async updatePlatformSettings(payload, admin, ip) {
    const update = { ...payload, singletonKey: 'PLATFORM_DEFAULT', updatedBy: admin._id };
    delete update._id;
    const doc = await PlatformNotificationSettings.findOneAndUpdate(
      { singletonKey: 'PLATFORM_DEFAULT' },
      { $set: update },
      { new: true, upsert: true, runValidators: true }
    );
    await NotificationEngineService.logAudit({
      actorId: admin._id,
      actorType: 'PLATFORM_ADMIN',
      actorEmail: admin.email,
      action: 'PLATFORM_NOTIFICATION_SETTINGS_UPDATED',
      summary: 'Updated platform notification team recipients and alert routing rules',
      ipAddress: ip,
    });
    return doc;
  }

  async listTemplates() {
    const custom = await NotificationTemplate.find({ active: true }).sort({ templateKey: 1, version: -1 }).lean();
    return { systemTemplateKeys: TEMPLATE_KEYS, customTemplates: custom };
  }

  async saveTemplate(payload, admin, ip) {
    const key = String(payload.templateKey || '').trim().toLowerCase();
    if (!key) throw new AppError('templateKey is required', 400);
    const latest = await NotificationTemplate.findOne({ templateKey: key }).sort({ version: -1 }).lean();
    const nextVersion = (latest?.version || 0) + 1;
    const tpl = await NotificationTemplate.create({
      templateKey: key,
      name: payload.name || key,
      category: payload.category || 'PLATFORM',
      subject: payload.subject,
      headline: payload.headline || '',
      content: sanitizeHtml(payload.content || ''),
      ctaLabel: payload.ctaLabel || '',
      ctaUrl: payload.ctaUrl || '',
      variables: Array.isArray(payload.variables) ? payload.variables : [],
      active: payload.active !== false,
      version: nextVersion,
      updatedBy: admin._id,
    });
    await NotificationEngineService.logAudit({
      actorId: admin._id,
      actorType: 'PLATFORM_ADMIN',
      actorEmail: admin.email,
      action: 'TEMPLATE_SAVED',
      summary: `Saved notification template "${key}" v${nextVersion}`,
      ipAddress: ip,
    });
    return tpl;
  }

  async listAuditLogs({ page = 1, limit = 30 } = {}) {
    const skip = (Math.max(1, Number(page)) - 1) * Number(limit);
    const [logs, total] = await Promise.all([
      NotificationAuditLog.find({}).sort({ createdAt: -1 }).skip(skip).limit(Number(limit)).lean(),
      NotificationAuditLog.countDocuments({}),
    ]);
    return { logs, pagination: { page: Number(page), limit: Number(limit), total, pages: Math.max(1, Math.ceil(total / Number(limit))) } };
  }
}

module.exports = new PlatformCommunicationService();
