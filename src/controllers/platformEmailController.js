// controllers/platformEmailController.js
const User = require('../models/User');
const Business = require('../models/Business');
const Subscription = require('../models/Subscription');
const EmailCampaignLog = require('../models/EmailCampaignLog');
const emailService = require('../services/emailService');

const BULK_EMAIL_CATEGORIES = [
  { key: 'PROMOTION', label: 'Promotions', description: 'Product launches, campaigns, and feature spotlights' },
  { key: 'NEWSLETTER', label: 'Newsletters', description: 'Monthly updates, tips, and business growth guides' },
  { key: 'DISCOUNT_OFFER', label: 'Discount Offers', description: 'Promo codes, seasonal discounts, and upgrade deals' },
  { key: 'SECURITY', label: 'Security Alerts', description: 'Important security advisories and account safety notices' },
  { key: 'INFORMATION', label: 'Information / Announcements', description: 'Policy updates, general news, and company announcements' },
  { key: 'MAINTENANCE', label: 'Maintenance Notices', description: 'Planned downtime, upgrades, and system maintenance schedules' },
];

async function resolveAudienceEmails({ audienceType, planCode, subscriptionStatus, customEmails }) {
  if (audienceType === 'CUSTOM') {
    const raw = Array.isArray(customEmails)
      ? customEmails
      : String(customEmails || '')
          .split(/[\n,;]+/)
          .map((s) => s.trim())
          .filter(Boolean);
    return Array.from(new Set(raw.filter((e) => e.includes('@')).map((e) => e.toLowerCase())));
  }

  if (audienceType === 'ALL_USERS') {
    const users = await User.find({ isActive: { $ne: false }, email: { $exists: true, $ne: '' } })
      .select('email')
      .lean();
    return Array.from(new Set(users.map((u) => u.email.toLowerCase())));
  }

  if (audienceType === 'BUSINESS_OWNERS') {
    const businesses = await Business.find({ isActive: true }).select('ownerId').lean();
    const ownerIds = Array.from(new Set(businesses.map((b) => String(b.ownerId)).filter(Boolean)));
    const owners = await User.find({ _id: { $in: ownerIds }, email: { $exists: true, $ne: '' } })
      .select('email')
      .lean();
    return Array.from(new Set(owners.map((u) => u.email.toLowerCase())));
  }

  if (audienceType === 'BY_PLAN' || audienceType === 'BY_STATUS') {
    const subQuery = {};
    if (audienceType === 'BY_PLAN' && planCode) {
      subQuery.planCode = String(planCode).toUpperCase();
    }
    if (audienceType === 'BY_STATUS' && subscriptionStatus) {
      subQuery.status = String(subscriptionStatus).toUpperCase();
    }
    const subs = await Subscription.find(subQuery).select('businessId').lean();
    const businessIds = Array.from(new Set(subs.map((s) => String(s.businessId)).filter(Boolean)));
    if (businessIds.length === 0) return [];

    const businesses = await Business.find({ _id: { $in: businessIds } }).select('ownerId').lean();
    const ownerIds = Array.from(new Set(businesses.map((b) => String(b.ownerId)).filter(Boolean)));
    const owners = await User.find({ _id: { $in: ownerIds }, email: { $exists: true, $ne: '' } })
      .select('email')
      .lean();
    return Array.from(new Set(owners.map((u) => u.email.toLowerCase())));
  }

  return [];
}

exports.getMeta = async (req, res) => {
  res.json({
    success: true,
    data: {
      categories: BULK_EMAIL_CATEGORIES,
      configured: emailService.isConfigured(),
      fromAddress: emailService.getFromAddress(),
    },
  });
};

exports.previewAudience = async (req, res) => {
  try {
    const { audienceType = 'ALL_USERS', planCode, subscriptionStatus, customEmails } = req.body || {};
    const emails = await resolveAudienceEmails({
      audienceType,
      planCode,
      subscriptionStatus,
      customEmails,
    });
    res.json({
      success: true,
      data: {
        count: emails.length,
        sample: emails.slice(0, 10),
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.sendBulk = async (req, res) => {
  try {
    const {
      category = 'INFORMATION',
      subject,
      headline,
      bodyHtml,
      ctaLabel = '',
      ctaUrl = '',
      audienceType = 'ALL_USERS',
      planCode,
      subscriptionStatus,
      customEmails,
    } = req.body || {};

    if (!subject || !String(subject).trim()) {
      return res.status(400).json({ success: false, message: 'Email subject is required' });
    }
    if (!bodyHtml || !String(bodyHtml).trim()) {
      return res.status(400).json({ success: false, message: 'Email body content is required' });
    }

    const recipients = await resolveAudienceEmails({
      audienceType,
      planCode,
      subscriptionStatus,
      customEmails,
    });

    if (recipients.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No matching recipients found for the selected audience.',
      });
    }

    const result = await emailService.sendBulkEmail({
      recipients,
      category,
      subject: String(subject).trim(),
      headline: headline ? String(headline).trim() : String(subject).trim(),
      bodyHtml,
      ctaLabel: String(ctaLabel || '').trim(),
      ctaUrl: String(ctaUrl || '').trim(),
    });

    const log = await EmailCampaignLog.create({
      category,
      subject: String(subject).trim(),
      headline: headline ? String(headline).trim() : String(subject).trim(),
      bodyHtml,
      ctaLabel: String(ctaLabel || '').trim(),
      ctaUrl: String(ctaUrl || '').trim(),
      audienceType,
      audienceFilter: { planCode, subscriptionStatus },
      totalRecipients: result.totalRecipients,
      sentCount: result.sentCount,
      failedCount: result.failedCount,
      status: result.status,
      errorSummary: result.errorSummary || '',
      sentBy: req.platformAdmin._id,
      sentByEmail: req.platformAdmin.email || '',
    });

    const AuditLog = require('../models/AuditLog');
    AuditLog.create({
      actorId: req.platformAdmin._id,
      actorRole: req.platformAdmin.role,
      action: 'CREATE',
      resourceType: 'EmailCampaign',
      resourceId: log._id,
      severity: category === 'SECURITY' ? 'WARNING' : 'INFO',
      details: {
        after: {
          category,
          subject: log.subject,
          audienceType,
          totalRecipients: result.totalRecipients,
          sentCount: result.sentCount,
          status: result.status,
        },
        metadata: {
          scope: 'platform',
          action: 'send_bulk_email',
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        },
      },
    }).catch(() => {});

    res.json({
      success: true,
      message:
        result.status === 'DRY_RUN'
          ? `Dry run completed for ${result.totalRecipients} recipient(s). Set RESEND_API_KEY in server .env to send live emails.`
          : `Bulk email sent to ${result.sentCount}/${result.totalRecipients} recipient(s).`,
      data: { campaign: log, result },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.listHistory = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 15));
    const filter = {};
    if (req.query.category) filter.category = String(req.query.category).toUpperCase();

    const [items, total] = await Promise.all([
      EmailCampaignLog.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      EmailCampaignLog.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: {
        items,
        pagination: {
          page,
          limit,
          total,
          pages: Math.max(1, Math.ceil(total / limit)),
        },
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};
