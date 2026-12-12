const crypto = require('crypto');
const { Resend } = require('resend');
const { getNotificationConfig } = require('../config/notificationConfig');
const EmailDelivery = require('../models/EmailDelivery');
const EmailSuppression = require('../models/EmailSuppression');
const { renderTemplate } = require('./emailTemplateRegistry');

let cachedClient = null;
let cachedApiKey = null;

function getResendClient() {
  const cfg = getNotificationConfig();
  if (!cfg._resendApiKey) return null;
  if (cachedClient && cachedApiKey === cfg._resendApiKey) return cachedClient;
  cachedApiKey = cfg._resendApiKey;
  cachedClient = new Resend(cfg._resendApiKey);
  return cachedClient;
}

/**
 * Generate a tamper-proof HMAC unsubscribe token for marketing emails.
 */
function createUnsubscribeToken(email) {
  const cfg = getNotificationConfig();
  const normalized = String(email || '').trim().toLowerCase();
  const sig = crypto
    .createHmac('sha256', cfg._unsubscribeSecret)
    .update(normalized)
    .digest('hex')
    .slice(0, 32);
  return Buffer.from(`${normalized}|${sig}`, 'utf8').toString('base64url');
}

function verifyUnsubscribeToken(token) {
  try {
    const cfg = getNotificationConfig();
    const decoded = Buffer.from(String(token || ''), 'base64url').toString('utf8');
    const idx = decoded.lastIndexOf('|');
    if (idx <= 0) return null;
    const email = decoded.slice(0, idx).trim().toLowerCase();
    const sig = decoded.slice(idx + 1);
    const expected = crypto
      .createHmac('sha256', cfg._unsubscribeSecret)
      .update(email)
      .digest('hex')
      .slice(0, 32);
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    return email;
  } catch (_) {
    return null;
  }
}

class ResendEmailAdapter {
  /**
   * Check whether an email is suppressed for the requested category.
   * - Scope 'ALL' (HARD_BOUNCE, COMPLAINT, MANUAL_BLOCK) suppresses all emails.
   * - Scope 'MARKETING' (MARKETING_UNSUBSCRIBE) suppresses ONLY marketing/newsletter emails;
   *   mandatory security, verification, and transactional emails are NEVER blocked.
   */
  async isSuppressed(email, { isMarketing = false, isMandatory = false } = {}) {
    const normalized = String(email || '').trim().toLowerCase();
    if (!normalized) return { suppressed: true, reason: 'INVALID_EMAIL' };

    const scopes = isMandatory ? ['ALL'] : isMarketing ? ['ALL', 'MARKETING'] : ['ALL'];
    const doc = await EmailSuppression.findOne({
      email: normalized,
      scope: { $in: scopes },
      isActive: true,
    }).lean();

    if (doc) {
      return { suppressed: true, reason: doc.reason, scope: doc.scope };
    }
    return { suppressed: false };
  }

  /**
   * Send a single tracked email via Resend (or log DRY_RUN if RESEND_API_KEY is unset).
   * Persists an EmailDelivery document for full observability, webhook matching, and safe retry.
   */
  async sendTrackedEmail({
    to,
    cc = undefined,
    bcc = undefined,
    templateKey = 'platform_announcement',
    templateData = {},
    subject: explicitSubject = null,
    html: explicitHtml = null,
    text: explicitText = null,
    category = 'PLATFORM',
    isMarketing = false,
    isMandatory = false,
    attachments = undefined,
    businessId = null,
    notificationId = null,
    eventId = null,
    campaignId = null,
    recipientUserId = null,
    idempotencyKey = undefined,
  }) {
    const cfg = getNotificationConfig();
    const recipient = String(Array.isArray(to) ? to[0] : to || '').trim().toLowerCase();
    if (!recipient) {
      return { status: 'FAILED', error: 'Recipient email is required' };
    }

    // Idempotency guard: prevent duplicate sends for the same key
    if (idempotencyKey) {
      const existing = await EmailDelivery.findOne({ idempotencyKey }).lean();
      if (existing && ['SENT', 'DELIVERED', 'DRY_RUN'].includes(existing.status)) {
        return { status: existing.status, deliveryId: existing._id, providerMessageId: existing.providerMessageId, duplicateSkipped: true };
      }
    }

    const unsubscribeUrl = isMarketing
      ? `${cfg.publicApiUrl}/api/public/notifications/unsubscribe?token=${encodeURIComponent(createUnsubscribeToken(recipient))}`
      : '';

    const rendered =
      explicitHtml && explicitSubject
        ? { subject: explicitSubject, html: explicitHtml, text: explicitText || '', category, isMarketing }
        : renderTemplate(templateKey, templateData, { unsubscribeUrl });

    const finalIsMarketing = Boolean(isMarketing || rendered.isMarketing);

    // Suppression check
    const suppression = await this.isSuppressed(recipient, {
      isMarketing: finalIsMarketing,
      isMandatory,
    });
    if (suppression.suppressed) {
      const delivery = await EmailDelivery.create({
        notificationId,
        eventId,
        campaignId,
        businessId,
        recipient,
        recipientUserId,
        provider: 'RESEND',
        templateKey,
        category: rendered.category || category,
        subject: rendered.subject,
        isMarketing: finalIsMarketing,
        status: 'SUPPRESSED',
        lastError: `Suppressed (${suppression.reason})`,
        idempotencyKey,
      });
      return { status: 'SUPPRESSED', deliveryId: delivery._id, reason: suppression.reason };
    }

    const client = getResendClient();
    if (!client) {
      // Honest DRY_RUN — never pretends to be SENT
      const delivery = await EmailDelivery.create({
        notificationId,
        eventId,
        campaignId,
        businessId,
        recipient,
        recipientUserId,
        provider: 'RESEND',
        templateKey,
        category: rendered.category || category,
        subject: rendered.subject,
        isMarketing: finalIsMarketing,
        status: 'DRY_RUN',
        lastError: 'RESEND_API_KEY not configured',
        idempotencyKey,
        retryPayload: { templateKey, templateData, category, isMarketing: finalIsMarketing, isMandatory },
      });
      return { status: 'DRY_RUN', deliveryId: delivery._id };
    }

    const headers = {};
    if (finalIsMarketing && unsubscribeUrl) {
      headers['List-Unsubscribe'] = `<${unsubscribeUrl}>`;
      headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
    }

    const sendPayload = {
      from: cfg.emailFrom,
      to: Array.isArray(to) ? to : [recipient],
      replyTo: cfg.emailReplyTo,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text || undefined,
      ...(cc ? { cc } : {}),
      ...(bcc ? { bcc } : {}),
      ...(attachments && attachments.length > 0 ? { attachments } : {}),
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
    };

    try {
      const options = idempotencyKey ? { idempotencyKey } : undefined;
      const result = await client.emails.send(sendPayload, options);
      if (result?.error) {
        const errMsg = result.error.message || JSON.stringify(result.error);
        const delivery = await EmailDelivery.create({
          notificationId,
          eventId,
          campaignId,
          businessId,
          recipient,
          recipientUserId,
          provider: 'RESEND',
          templateKey,
          category: rendered.category || category,
          subject: rendered.subject,
          isMarketing: finalIsMarketing,
          status: 'FAILED',
          lastError: errMsg,
          idempotencyKey,
          retryPayload: { templateKey, templateData, category, isMarketing: finalIsMarketing, isMandatory },
        });
        return { status: 'FAILED', deliveryId: delivery._id, error: errMsg };
      }

      const providerMessageId = result?.data?.id || result?.id || null;
      const delivery = await EmailDelivery.create({
        notificationId,
        eventId,
        campaignId,
        businessId,
        recipient,
        recipientUserId,
        provider: 'RESEND',
        providerMessageId,
        templateKey,
        category: rendered.category || category,
        subject: rendered.subject,
        isMarketing: finalIsMarketing,
        status: 'SENT',
        sentAt: new Date(),
        idempotencyKey,
      });

      return { status: 'SENT', deliveryId: delivery._id, providerMessageId };
    } catch (err) {
      const delivery = await EmailDelivery.create({
        notificationId,
        eventId,
        campaignId,
        businessId,
        recipient,
        recipientUserId,
        provider: 'RESEND',
        templateKey,
        category: rendered.category || category,
        subject: rendered.subject,
        isMarketing: finalIsMarketing,
        status: 'FAILED',
        lastError: err.message,
        idempotencyKey,
        retryPayload: { templateKey, templateData, category, isMarketing: finalIsMarketing, isMandatory },
      });
      return { status: 'FAILED', deliveryId: delivery._id, error: err.message };
    }
  }
}

module.exports = new ResendEmailAdapter();
module.exports.ResendEmailAdapter = ResendEmailAdapter;
module.exports.createUnsubscribeToken = createUnsubscribeToken;
module.exports.verifyUnsubscribeToken = verifyUnsubscribeToken;
