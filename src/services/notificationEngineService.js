const crypto = require('crypto');
const Notification = require('../models/Notification');
const NotificationEvent = require('../models/NotificationEvent');
const NotificationPreference = require('../models/NotificationPreference');
const BusinessNotificationSettings = require('../models/BusinessNotificationSettings');
const PlatformNotificationSettings = require('../models/PlatformNotificationSettings');
const NotificationAuditLog = require('../models/NotificationAuditLog');
const BusinessMembership = require('../models/BusinessMembership');
const User = require('../models/User');
const PlatformAdmin = require('../models/PlatformAdmin');
const ResendEmailAdapter = require('./resendEmailAdapter');
const ExpoPushAdapter = require('./expoPushAdapter');

/**
 * Central Event Registry across all 8 notification categories (A-H).
 */
const EVENT_CATALOGUE = {
  // A. Registration & Onboarding
  USER_REGISTERED: { category: 'ONBOARDING', templateKey: 'welcome', prefKey: 'accountUpdates', isMandatory: true, defaultType: 'ONBOARDING', priority: 'MEDIUM' },
  BUSINESS_REGISTERED: { category: 'ONBOARDING', templateKey: 'business_registration', prefKey: 'accountUpdates', isMandatory: true, defaultType: 'ONBOARDING', priority: 'MEDIUM' },
  EMAIL_VERIFICATION: { category: 'SECURITY', templateKey: 'email_verification', prefKey: 'MANDATORY', isMandatory: true, defaultType: 'SECURITY', priority: 'HIGH' },
  STAFF_INVITED: { category: 'STAFF', templateKey: 'staff_invitation', prefKey: 'staffActivities', isMandatory: true, defaultType: 'STAFF', priority: 'MEDIUM' },
  BUSINESS_SUSPENDED: { category: 'ONBOARDING', templateKey: 'business_security_alert', prefKey: 'MANDATORY', isMandatory: true, defaultType: 'SECURITY', priority: 'URGENT' },
  BUSINESS_REACTIVATED: { category: 'ONBOARDING', templateKey: 'business_security_alert', prefKey: 'accountUpdates', isMandatory: true, defaultType: 'SYSTEM', priority: 'HIGH' },

  // B. Business Operations
  LARGE_TRANSACTION: { category: 'OPERATIONS', templateKey: 'large_transaction_alert', prefKey: 'businessActivities', isMandatory: false, defaultType: 'TRANSACTION', priority: 'HIGH' },
  UNUSUAL_DISCOUNT: { category: 'OPERATIONS', templateKey: 'discount_approval', prefKey: 'businessActivities', isMandatory: false, defaultType: 'APPROVAL', priority: 'HIGH' },
  PRICE_OVERRIDE_REQUESTED: { category: 'OPERATIONS', templateKey: 'discount_approval', prefKey: 'staffActivities', isMandatory: false, defaultType: 'APPROVAL', priority: 'HIGH' },
  PRICE_OVERRIDE_DECIDED: { category: 'STAFF', templateKey: 'discount_approval', prefKey: 'staffActivities', isMandatory: false, defaultType: 'APPROVAL', priority: 'MEDIUM' },
  BELOW_MARGIN_SALE: { category: 'OPERATIONS', templateKey: 'large_transaction_alert', prefKey: 'businessActivities', isMandatory: false, defaultType: 'TRANSACTION', priority: 'HIGH' },
  REFUND_PROCESSED: { category: 'OPERATIONS', templateKey: 'large_transaction_alert', prefKey: 'businessActivities', isMandatory: false, defaultType: 'PAYMENT', priority: 'HIGH' },
  LOW_STOCK_ALERT: { category: 'OPERATIONS', templateKey: 'inventory_alert', prefKey: 'inventory', isMandatory: false, defaultType: 'INVENTORY', priority: 'HIGH' },
  PRODUCT_DELETED: { category: 'OPERATIONS', templateKey: 'inventory_alert', prefKey: 'inventory', isMandatory: false, defaultType: 'INVENTORY', priority: 'MEDIUM' },

  // C. Account Security (ALWAYS MANDATORY)
  NEW_DEVICE_LOGIN: { category: 'SECURITY', templateKey: 'new_device_login', prefKey: 'MANDATORY', isMandatory: true, defaultType: 'SECURITY', priority: 'HIGH' },
  SUSPICIOUS_LOGIN: { category: 'SECURITY', templateKey: 'suspicious_login', prefKey: 'MANDATORY', isMandatory: true, defaultType: 'SECURITY', priority: 'URGENT' },
  PASSWORD_RESET_REQUESTED: { category: 'SECURITY', templateKey: 'password_reset', prefKey: 'MANDATORY', isMandatory: true, defaultType: 'SECURITY', priority: 'URGENT' },
  PASSWORD_CHANGED: { category: 'SECURITY', templateKey: 'password_changed', prefKey: 'MANDATORY', isMandatory: true, defaultType: 'SECURITY', priority: 'HIGH' },
  MFA_CHANGED: { category: 'SECURITY', templateKey: 'business_security_alert', prefKey: 'MANDATORY', isMandatory: true, defaultType: 'SECURITY', priority: 'HIGH' },
  PERMISSION_CHANGED: { category: 'SECURITY', templateKey: 'business_security_alert', prefKey: 'MANDATORY', isMandatory: true, defaultType: 'SECURITY', priority: 'HIGH' },
  SECURITY_ALERT: { category: 'SECURITY', templateKey: 'business_security_alert', prefKey: 'MANDATORY', isMandatory: true, defaultType: 'SECURITY', priority: 'URGENT' },

  // D. Subscription & Billing
  SUBSCRIPTION_ACTIVATED: { category: 'BILLING', templateKey: 'subscription_activated', prefKey: 'billing', isMandatory: true, defaultType: 'BILLING', priority: 'MEDIUM' },
  PAYMENT_SUCCEEDED: { category: 'BILLING', templateKey: 'payment_successful', prefKey: 'billing', isMandatory: true, defaultType: 'BILLING', priority: 'MEDIUM' },
  PAYMENT_FAILED: { category: 'BILLING', templateKey: 'payment_failed', prefKey: 'billing', isMandatory: true, defaultType: 'BILLING', priority: 'URGENT' },
  RENEWAL_REMINDER: { category: 'BILLING', templateKey: 'subscription_renewal', prefKey: 'billing', isMandatory: false, defaultType: 'BILLING', priority: 'HIGH' },
  SUBSCRIPTION_EXPIRED: { category: 'BILLING', templateKey: 'subscription_expiration', prefKey: 'billing', isMandatory: true, defaultType: 'BILLING', priority: 'URGENT' },

  // E. Staff
  ROLE_CHANGED: { category: 'STAFF', templateKey: 'business_security_alert', prefKey: 'staffActivities', isMandatory: true, defaultType: 'STAFF', priority: 'MEDIUM' },
  STAFF_DEACTIVATED: { category: 'STAFF', templateKey: 'business_security_alert', prefKey: 'MANDATORY', isMandatory: true, defaultType: 'STAFF', priority: 'HIGH' },

  // F. Platform Announcements
  PLATFORM_ANNOUNCEMENT: { category: 'PLATFORM', templateKey: 'platform_announcement', prefKey: 'platformAnnouncements', isMandatory: false, defaultType: 'ANNOUNCEMENT', priority: 'MEDIUM' },
  PLANNED_MAINTENANCE: { category: 'PLATFORM', templateKey: 'maintenance_notice', prefKey: 'platformAnnouncements', isMandatory: true, defaultType: 'ANNOUNCEMENT', priority: 'HIGH' },

  // G. Marketing & Newsletters
  NEWSLETTER: { category: 'MARKETING', templateKey: 'newsletter', prefKey: 'newsletters', isMandatory: false, isMarketing: true, defaultType: 'MARKETING', priority: 'LOW' },
  PROMOTIONAL_CAMPAIGN: { category: 'MARKETING', templateKey: 'promotional_campaign', prefKey: 'promotions', isMandatory: false, isMarketing: true, defaultType: 'MARKETING', priority: 'LOW' },

  // H. Platform Admin & Infrastructure Alerts
  PLATFORM_SECURITY_INCIDENT: { category: 'SYSTEM_ALERT', templateKey: 'security_incident', prefKey: 'MANDATORY', isMandatory: true, isPlatformAlert: true, defaultType: 'SECURITY', priority: 'URGENT' },
  PLATFORM_INFRA_ALERT: { category: 'SYSTEM_ALERT', templateKey: 'security_incident', prefKey: 'MANDATORY', isMandatory: true, isPlatformAlert: true, defaultType: 'SYSTEM', priority: 'URGENT' },
};

/**
 * Pure 3-Level Policy Resolver:
 *   Level 1: Platform defaults & mandatory security/verification override
 *   Level 2: Business-level routing & channel configuration
 *   Level 3: Individual user preferences & marketing consent
 */
function resolveChannelDecisionPure({ eventSpec, businessSettings = null, userPreference = null }) {
  const isMandatory = Boolean(eventSpec?.isMandatory);
  const isMarketing = Boolean(eventSpec?.isMarketing);

  // Level 1: Mandatory security / verification notifications can NEVER be disabled
  if (isMandatory) {
    return { email: true, inApp: true, push: true, reason: 'MANDATORY_OVERRIDE' };
  }

  // Level 2: Business-level policy
  let bizEmail = businessSettings?.channels?.emailEnabled !== false;
  let bizInApp = businessSettings?.channels?.inAppEnabled !== false;

  if (businessSettings?.eventRoutingRules && eventSpec?.eventType) {
    const rule = businessSettings.eventRoutingRules.find((r) => r.eventType === eventSpec.eventType);
    if (rule) {
      bizEmail = bizEmail && rule.emailEnabled !== false;
      bizInApp = bizInApp && rule.inAppEnabled !== false;
    }
  }

  // Level 3: Individual user preferences
  const userEmailMaster = userPreference?.channelPreferences?.emailEnabled !== false;
  const userInAppMaster = userPreference?.channelPreferences?.inAppEnabled !== false;
  const userPushMaster = userPreference?.channelPreferences?.pushEnabled !== false;

  const prefKey = eventSpec?.prefKey;
  const catPref = prefKey && userPreference?.categoryPreferences?.[prefKey];

  let email = bizEmail && userEmailMaster && (catPref ? catPref.email !== false : !isMarketing);
  let inApp = bizInApp && userInAppMaster && (catPref ? catPref.inApp !== false : !isMarketing);
  let push = userPushMaster && (catPref ? catPref.push !== false : !isMarketing);

  // Marketing requires explicit consent
  if (isMarketing) {
    const consented = Boolean(userPreference?.marketingConsent?.granted);
    if (!consented) {
      email = false;
      inApp = false;
      push = false;
    }
  }

  return { email, inApp, push, reason: 'POLICY_RESOLVED' };
}

function getSocketIo() {
  try {
    const serverPath = require.resolve('../server');
    const serverModule = require.cache[serverPath]?.exports;
    return serverModule?.io || null;
  } catch (_) {
    return null;
  }
}

class NotificationEngineService {
  /**
   * Primary entry point for all Storler modules.
   * Persists an idempotent NotificationEvent into the transactional outbox
   * and triggers async delivery so business operations are never blocked.
   */
  async emitEvent({
    eventId = null,
    eventType,
    businessId = null,
    storeId = null,
    entityType = '',
    entityId = null,
    severity = 'MEDIUM',
    dedupeKey = null,
    dedupeWindowMinutes = 0,
    payload = {},
    processImmediately = true,
  }) {
    const spec = EVENT_CATALOGUE[eventType];
    if (!spec) {
      throw new Error(`Unknown notification eventType: ${eventType}`);
    }

    // Deduplication guard to prevent alert storms
    if (dedupeKey && dedupeWindowMinutes > 0) {
      const since = new Date(Date.now() - dedupeWindowMinutes * 60 * 1000);
      const recent = await NotificationEvent.findOne({
        dedupeKey,
        createdAt: { $gte: since },
      }).lean();
      if (recent) {
        return { deduplicated: true, eventId: recent.eventId };
      }
    }

    const finalEventId = eventId || `${eventType}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;

    // Idempotency guard
    const existing = await NotificationEvent.findOne({ eventId: finalEventId }).lean();
    if (existing) {
      return { duplicate: true, eventId: finalEventId };
    }

    const evt = await NotificationEvent.create({
      eventId: finalEventId,
      eventType,
      category: spec.category,
      severity,
      businessId: businessId || null,
      storeId: storeId || null,
      entityType,
      entityId: entityId || null,
      dedupeKey,
      eventPayload: payload,
      processingStatus: 'PENDING',
      nextAttemptAt: new Date(),
    });

    if (processImmediately) {
      // Non-blocking dispatch so caller HTTP response is never slowed or failed
      setImmediate(() => {
        this.processEvent(evt._id).catch((err) => {
          console.error(`[NotificationEngine] Async processEvent error (${finalEventId}):`, err.message);
        });
      });
    }

    return { queued: true, eventId: finalEventId, _id: evt._id };
  }

  /**
   * Process a single NotificationEvent outbox record (called by immediate dispatch or worker).
   */
  async processEvent(eventDocOrId) {
    const evt =
      typeof eventDocOrId === 'string' || eventDocOrId?._bsontype
        ? await NotificationEvent.findById(eventDocOrId)
        : eventDocOrId;

    if (!evt) return null;
    if (['COMPLETED', 'DEAD_LETTER'].includes(evt.processingStatus)) return evt;

    const spec = { ...EVENT_CATALOGUE[evt.eventType], eventType: evt.eventType };
    if (!spec) {
      evt.processingStatus = 'DEAD_LETTER';
      evt.lastError = `Unregistered eventType: ${evt.eventType}`;
      await evt.save();
      return evt;
    }

    evt.processingStatus = 'PROCESSING';
    evt.attempts += 1;
    await evt.save();

    try {
      const payload = evt.eventPayload || {};
      const recipients = await this.resolveRecipients(evt, spec);

      let emailsSent = 0;
      let emailsFailed = 0;
      let inAppCreated = 0;
      const io = getSocketIo();

      const bizSettings = evt.businessId
        ? await BusinessNotificationSettings.findOne({ businessId: evt.businessId }).lean()
        : null;

      for (const rec of recipients) {
        const userPref = rec.userId
          ? await NotificationPreference.findOne({
              userId: rec.userId,
              $or: [{ businessId: evt.businessId }, { businessId: null }],
            }).lean()
          : null;

        const decision = resolveChannelDecisionPure({
          eventSpec: spec,
          businessSettings: bizSettings,
          userPreference: userPref,
        });

        let notifDoc = null;
        if (decision.inApp && (rec.userId || rec.adminId)) {
          notifDoc = await Notification.create({
            businessId: evt.businessId || null,
            storeId: evt.storeId || null,
            userId: rec.userId || null,
            recipientAdminId: rec.adminId || null,
            recipientEmail: rec.email || null,
            type: spec.defaultType || 'SYSTEM',
            category: spec.category,
            eventType: evt.eventType,
            title: payload.title || spec.eventType.replace(/_/g, ' '),
            message: payload.message || payload.headline || '',
            priority: spec.priority || 'MEDIUM',
            channels: [
              ...(decision.inApp ? ['IN_APP'] : []),
              ...(decision.email ? ['EMAIL'] : []),
              ...(decision.push ? ['PUSH'] : []),
            ],
            actionUrl: payload.actionUrl || null,
            requiresAcknowledgement: Boolean(payload.requiresAcknowledgement),
            data: payload.data || {},
            metadata: { eventId: evt.eventId },
          });
          inAppCreated += 1;

          // Real-time Socket.IO delivery enhancement
          if (io) {
            if (rec.userId) {
              io.to(`user-${rec.userId}`).emit('notification', notifDoc);
            }
            if (rec.adminId) {
              io.to('platform-admins').emit('platform-alert', notifDoc);
            }
          }
        }

        if (decision.push && rec.userId) {
          const channelId =
            spec.category === 'SECURITY' || spec.category === 'SYSTEM_ALERT'
              ? 'alerts'
              : evt.eventType.includes('APPROVAL') || evt.eventType.includes('OVERRIDE')
              ? 'approvals'
              : spec.category === 'OPERATIONS'
              ? 'sales'
              : 'default';

          ExpoPushAdapter.sendPushToUsers({
            userIds: [rec.userId],
            businessId: evt.businessId || null,
            title: payload.title || spec.eventType.replace(/_/g, ' '),
            body: payload.message || payload.headline || 'Open Storler to view details.',
            channelId,
            priority: spec.priority || 'MEDIUM',
            data: {
              eventType: evt.eventType,
              category: spec.category,
              notificationId: notifDoc?._id ? String(notifDoc._id) : undefined,
              entityType: evt.entityType || undefined,
              entityId: evt.entityId ? String(evt.entityId) : undefined,
              actionUrl: payload.actionUrl || undefined,
            },
          })
            .then(async (pushRes) => {
              if (notifDoc && pushRes.sent > 0) {
                notifDoc.pushSent = true;
                notifDoc.pushSentAt = new Date();
                await notifDoc.save().catch(() => {});
              }
            })
            .catch(() => {});
        }

        if (decision.email && rec.email) {
          const idempotencyKey = `${evt.eventId}:${rec.email}`;
          const sendRes = await ResendEmailAdapter.sendTrackedEmail({
            to: rec.email,
            templateKey: payload.templateKey || spec.templateKey,
            templateData: {
              ...payload,
              userName: rec.name || payload.userName || 'there',
              email: rec.email,
            },
            category: spec.category,
            isMarketing: Boolean(spec.isMarketing),
            isMandatory: Boolean(spec.isMandatory),
            attachments: payload.attachments,
            businessId: evt.businessId || null,
            notificationId: notifDoc?._id || null,
            eventId: evt.eventId,
            recipientUserId: rec.userId || null,
            idempotencyKey,
          });

          if (['SENT', 'DELIVERED', 'DRY_RUN'].includes(sendRes.status)) {
            emailsSent += 1;
            if (notifDoc) {
              notifDoc.emailSent = sendRes.status === 'SENT' || sendRes.status === 'DELIVERED';
              notifDoc.emailSentAt = new Date();
              await notifDoc.save();
            }
          } else if (sendRes.status === 'FAILED') {
            emailsFailed += 1;
          }
        }
      }

      evt.stats = {
        recipientsResolved: recipients.length,
        emailsSent,
        emailsFailed,
        inAppCreated,
      };
      evt.processedAt = new Date();

      if (emailsFailed > 0 && emailsSent === 0 && evt.attempts < evt.maxAttempts) {
        // Exponential backoff: 30s, 2m, 10m, 30m
        const backoffSec = [30, 120, 600, 1800][Math.min(evt.attempts - 1, 3)];
        evt.processingStatus = 'FAILED';
        evt.nextAttemptAt = new Date(Date.now() + backoffSec * 1000);
        evt.lastError = `${emailsFailed} email delivery attempt(s) failed`;
      } else if (emailsFailed > 0 && evt.attempts >= evt.maxAttempts) {
        evt.processingStatus = 'DEAD_LETTER';
        evt.lastError = `Exhausted ${evt.maxAttempts} retries (${emailsFailed} failed)`;
      } else {
        evt.processingStatus = emailsFailed > 0 ? 'PARTIAL' : 'COMPLETED';
      }

      await evt.save();
      return evt;
    } catch (err) {
      const backoffSec = [30, 120, 600, 1800][Math.min(evt.attempts - 1, 3)];
      evt.lastError = err.message;
      evt.processingStatus = evt.attempts >= evt.maxAttempts ? 'DEAD_LETTER' : 'FAILED';
      evt.nextAttemptAt = new Date(Date.now() + backoffSec * 1000);
      await evt.save();
      return evt;
    }
  }

  /**
   * Resolve recipients cleanly based on event type, business routing rules, or platform teams.
   */
  async resolveRecipients(evt, spec) {
    const payload = evt.eventPayload || {};
    const byKey = new Map();

    const addRec = (rec) => {
      const key = rec.userId ? `u:${rec.userId}` : rec.adminId ? `a:${rec.adminId}` : `e:${(rec.email || '').toLowerCase()}`;
      if (!byKey.has(key)) byKey.set(key, rec);
    };

    // Explicit direct recipients in payload (e.g. welcome, password reset, staff invite)
    if (Array.isArray(payload.directRecipients) && payload.directRecipients.length > 0) {
      for (const r of payload.directRecipients) {
        addRec({
          userId: r.userId || null,
          adminId: r.adminId || null,
          email: (r.email || '').trim().toLowerCase(),
          name: r.name || '',
        });
      }
      return [...byKey.values()];
    }

    // Platform Admin & Infrastructure alerts -> PlatformNotificationSettings teams
    if (spec.isPlatformAlert) {
      const pSettings = await PlatformNotificationSettings.findOne({ singletonKey: 'PLATFORM_DEFAULT' }).lean();
      const sevRule = pSettings?.severityRouting?.[evt.severity || 'HIGH'];
      const teams = sevRule?.teams || ['platform', 'security', 'techOps'];
      const teamFieldMap = {
        platform: 'platformRecipients',
        security: 'securityTeamRecipients',
        techOps: 'techOpsRecipients',
        billing: 'billingTeamRecipients',
        support: 'supportTeamRecipients',
      };
      for (const t of teams) {
        const list = pSettings?.[teamFieldMap[t]] || [];
        for (const r of list) {
          if (r.isActive !== false && r.email) addRec({ email: r.email, name: r.name || 'Platform Team' });
        }
      }
      // Also notify active PlatformAdmins in-app
      const admins = await PlatformAdmin.find({ isActive: true }).select('_id email firstName lastName').lean();
      for (const a of admins) {
        addRec({
          adminId: a._id,
          email: a.email,
          name: `${a.firstName || ''} ${a.lastName || ''}`.trim() || a.email,
        });
      }
      return [...byKey.values()];
    }

    // Business-scoped event routing
    if (evt.businessId) {
      const bizSettings = await BusinessNotificationSettings.findOne({ businessId: evt.businessId }).lean();
      const rule = bizSettings?.eventRoutingRules?.find((r) => r.eventType === evt.eventType);
      const targetRoles = rule?.roles || payload.targetRoles || ['BUSINESS_OWNER', 'ADMIN'];

      const memberships = await BusinessMembership.find({
        businessId: evt.businessId,
        status: 'ACTIVE',
      })
        .populate('userId', 'firstName lastName email role isActive')
        .lean();

      for (const m of memberships) {
        const u = m.userId;
        if (!u || u.isActive === false) continue;
        const effectiveRole = m.role === 'OWNER' ? 'BUSINESS_OWNER' : m.legacyRole || u.role || m.role;
        if (targetRoles.includes(effectiveRole) || targetRoles.includes(m.role)) {
          addRec({
            userId: u._id,
            email: u.email,
            name: `${u.firstName || ''} ${u.lastName || ''}`.trim(),
          });
        }
      }

      // Business official email & rule extra emails
      if (bizSettings?.officialEmail && ['OPERATIONS', 'SECURITY', 'BILLING', 'ONBOARDING'].includes(spec.category)) {
        addRec({ email: bizSettings.officialEmail, name: payload.businessName || 'Business Admin' });
      }
      for (const extraEmail of rule?.extraEmails || []) {
        if (extraEmail) addRec({ email: extraEmail, name: 'Authorized Recipient' });
      }
      for (const addR of bizSettings?.additionalRecipients || []) {
        if (addR.isActive !== false && addR.email && (addR.categories || []).includes(spec.category)) {
          addRec({ email: addR.email, name: addR.name || 'Business Recipient' });
        }
      }
    }

    return [...byKey.values()];
  }

  async logAudit({ actorId, actorType = 'USER', actorEmail = '', businessId = null, action, summary = '', affectedRecipients = 0, metadata = {}, ipAddress = null }) {
    try {
      await NotificationAuditLog.create({
        actorId,
        actorType,
        actorEmail,
        businessId,
        action,
        summary,
        affectedRecipients,
        metadata,
        ipAddress,
      });
    } catch (_) {}
  }
}

module.exports = new NotificationEngineService();
module.exports.NotificationEngineService = NotificationEngineService;
module.exports.EVENT_CATALOGUE = EVENT_CATALOGUE;
module.exports.resolveChannelDecisionPure = resolveChannelDecisionPure;
