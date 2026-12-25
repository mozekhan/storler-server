const Notification = require('../models/Notification');
const NotificationPreference = require('../models/NotificationPreference');
const BusinessNotificationSettings = require('../models/BusinessNotificationSettings');
const EmailDelivery = require('../models/EmailDelivery');
const EmailSuppression = require('../models/EmailSuppression');
const NotificationCampaign = require('../models/NotificationCampaign');
const NotificationEngineService = require('../services/notificationEngineService');
const PlatformCommunicationService = require('../services/platformCommunicationService');
const ExpoPushAdapter = require('../services/expoPushAdapter');

const getIp = (req) =>
  req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip || null;

// ==================== USER PREFERENCES ====================

exports.getUserPreferences = async (req, res, next) => {
  try {
    let pref = await NotificationPreference.findOne({
      userId: req.user._id,
      businessId: req.businessId || null,
    }).lean();

    if (!pref) {
      pref = (
        await NotificationPreference.create({
          userId: req.user._id,
          businessId: req.businessId || null,
        })
      ).toObject();
    }

    res.json({
      success: true,
      data: {
        ...pref,
        mandatorySecurityNotice:
          'Security, account verification, and legally required notifications are always active and cannot be disabled.',
      },
    });
  } catch (err) {
    next(err);
  }
};

exports.updateUserPreferences = async (req, res, next) => {
  try {
    const { categoryPreferences, channelPreferences, marketingConsent } = req.body || {};
    let pref = await NotificationPreference.findOne({
      userId: req.user._id,
      businessId: req.businessId || null,
    });
    if (!pref) {
      pref = new NotificationPreference({
        userId: req.user._id,
        businessId: req.businessId || null,
      });
    }

    if (categoryPreferences && typeof categoryPreferences === 'object') {
      pref.categoryPreferences = {
        ...(pref.categoryPreferences?.toObject ? pref.categoryPreferences.toObject() : pref.categoryPreferences || {}),
        ...categoryPreferences,
      };
    }
    if (channelPreferences && typeof channelPreferences === 'object') {
      pref.channelPreferences = {
        ...(pref.channelPreferences?.toObject ? pref.channelPreferences.toObject() : pref.channelPreferences || {}),
        ...channelPreferences,
      };
    }
    if (marketingConsent && typeof marketingConsent.granted === 'boolean') {
      const now = new Date();
      pref.marketingConsent = {
        granted: marketingConsent.granted,
        grantedAt: marketingConsent.granted ? now : pref.marketingConsent?.grantedAt || null,
        revokedAt: marketingConsent.granted ? null : now,
        source: 'user_preferences_ui',
        ipAddress: getIp(req),
      };

      // Sync marketing suppression list cleanly
      if (req.user.email) {
        if (marketingConsent.granted) {
          await EmailSuppression.updateOne(
            { email: req.user.email.toLowerCase(), scope: 'MARKETING' },
            { $set: { isActive: false } }
          );
        } else {
          await EmailSuppression.findOneAndUpdate(
            { email: req.user.email.toLowerCase(), scope: 'MARKETING' },
            {
              $set: {
                email: req.user.email.toLowerCase(),
                scope: 'MARKETING',
                reason: 'MARKETING_UNSUBSCRIBE',
                source: 'user_preferences_ui',
                isActive: true,
              },
            },
            { upsert: true }
          );
        }
      }
    }

    await pref.save();
    res.json({ success: true, data: pref });
  } catch (err) {
    next(err);
  }
};

// ==================== BUSINESS NOTIFICATION SETTINGS ====================

exports.getBusinessSettings = async (req, res, next) => {
  try {
    let settings = await BusinessNotificationSettings.findOne({ businessId: req.businessId }).lean();
    if (!settings) {
      settings = (
        await BusinessNotificationSettings.create({
          businessId: req.businessId,
          officialEmail: req.business?.email || req.user?.email || '',
        })
      ).toObject();
    }
    res.json({ success: true, data: settings });
  } catch (err) {
    next(err);
  }
};

exports.updateBusinessSettings = async (req, res, next) => {
  try {
    const update = {
      ...req.body,
      businessId: req.businessId,
      updatedBy: req.user._id,
    };
    delete update._id;

    const settings = await BusinessNotificationSettings.findOneAndUpdate(
      { businessId: req.businessId },
      { $set: update },
      { new: true, upsert: true, runValidators: true }
    );

    await NotificationEngineService.logAudit({
      actorId: req.user._id,
      actorType: 'USER',
      actorEmail: req.user.email,
      businessId: req.businessId,
      action: 'BUSINESS_NOTIFICATION_SETTINGS_UPDATED',
      summary: `Updated business notification settings (officialEmail: ${settings.officialEmail || 'none'})`,
      ipAddress: getIp(req),
    });

    res.json({ success: true, data: settings });
  } catch (err) {
    next(err);
  }
};

// ==================== ACKNOWLEDGE & BUSINESS DELIVERY LOGS ====================

exports.acknowledgeNotification = async (req, res, next) => {
  try {
    const notif = await Notification.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id },
      { $set: { acknowledgedAt: new Date(), read: true, readAt: new Date() } },
      { new: true }
    );
    if (!notif) {
      return res.status(404).json({ success: false, message: 'Notification not found' });
    }
    if (notif.campaignId) {
      await NotificationCampaign.updateOne(
        { _id: notif.campaignId },
        { $inc: { 'deliveryStatistics.acknowledgedCount': 1 } }
      ).catch(() => {});
    }
    res.json({ success: true, data: notif });
  } catch (err) {
    next(err);
  }
};

exports.listBusinessDeliveries = async (req, res, next) => {
  try {
    const { page = 1, limit = 25, status } = req.query;
    // Never expose private staff support ticket emails or raw retry payloads in business logs
    const query = {
      businessId: req.businessId,
      templateKey: { $ne: 'support_response' },
    };
    if (status) query.status = status;
    const skip = (Math.max(1, Number(page)) - 1) * Number(limit);
    const [deliveries, total] = await Promise.all([
      EmailDelivery.find(query)
        .select('-retryPayload')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit))
        .lean(),
      EmailDelivery.countDocuments(query),
    ]);
    res.json({
      success: true,
      data: {
        deliveries,
        pagination: { page: Number(page), limit: Number(limit), total, pages: Math.max(1, Math.ceil(total / Number(limit))) },
      },
    });
  } catch (err) {
    next(err);
  }
};

// ==================== PLATFORM ADMIN COMMUNICATION & ANALYTICS ====================

exports.getPlatformAnalytics = async (req, res, next) => {
  try {
    const data = await PlatformCommunicationService.getAnalytics();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

exports.listPlatformDeliveries = async (req, res, next) => {
  try {
    const data = await PlatformCommunicationService.listDeliveries(req.query);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

exports.retryPlatformDelivery = async (req, res, next) => {
  try {
    const data = await PlatformCommunicationService.retryDelivery(req.params.id, req.platformAdmin, getIp(req));
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

exports.getPlatformSettings = async (req, res, next) => {
  try {
    const data = await PlatformCommunicationService.getPlatformSettings();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

exports.updatePlatformSettings = async (req, res, next) => {
  try {
    const data = await PlatformCommunicationService.updatePlatformSettings(req.body, req.platformAdmin, getIp(req));
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

exports.previewCampaignAudience = async (req, res, next) => {
  try {
    const data = await PlatformCommunicationService.previewAudience(req.body?.audienceRules || req.body);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

exports.sendCampaignTestEmail = async (req, res, next) => {
  try {
    const to = req.body.to || req.platformAdmin.email;
    const data = await PlatformCommunicationService.sendTestEmail({ ...req.body, to });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

exports.createCampaign = async (req, res, next) => {
  try {
    const data = await PlatformCommunicationService.createCampaign(req.body, req.platformAdmin, getIp(req));
    res.status(201).json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

exports.listCampaigns = async (req, res, next) => {
  try {
    const data = await PlatformCommunicationService.listCampaigns(req.query);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

exports.cancelCampaign = async (req, res, next) => {
  try {
    const data = await PlatformCommunicationService.cancelCampaign(req.params.id, req.platformAdmin, getIp(req));
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

exports.listTemplates = async (req, res, next) => {
  try {
    const data = await PlatformCommunicationService.listTemplates();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

exports.saveTemplate = async (req, res, next) => {
  try {
    const data = await PlatformCommunicationService.saveTemplate(req.body, req.platformAdmin, getIp(req));
    res.status(201).json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

exports.listPlatformAuditLogs = async (req, res, next) => {
  try {
    const data = await PlatformCommunicationService.listAuditLogs(req.query);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

// ==================== MOBILE PUSH DEVICE REGISTRATION ====================

exports.registerPushDevice = async (req, res, next) => {
  try {
    const { expoPushToken, platform, deviceName, appVersion } = req.body || {};
    const device = await ExpoPushAdapter.registerDevice({
      userId: req.user._id,
      businessId: req.businessId || null,
      storeId: req.activeStoreId || null,
      expoPushToken,
      platform,
      deviceName,
      appVersion,
    });
    res.status(201).json({ success: true, data: device });
  } catch (err) {
    next(err);
  }
};

exports.unregisterPushDevice = async (req, res, next) => {
  try {
    const { expoPushToken } = req.body || {};
    const result = await ExpoPushAdapter.unregisterDevice({
      userId: req.user._id,
      expoPushToken,
    });
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
};

exports.listPushDevices = async (req, res, next) => {
  try {
    const devices = await ExpoPushAdapter.listUserDevices(req.user._id);
    res.json({ success: true, data: { devices } });
  } catch (err) {
    next(err);
  }
};
