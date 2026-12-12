const crypto = require('crypto');
const { getNotificationConfig } = require('../config/notificationConfig');
const EmailDelivery = require('../models/EmailDelivery');
const EmailSuppression = require('../models/EmailSuppression');
const NotificationPreference = require('../models/NotificationPreference');
const NotificationCampaign = require('../models/NotificationCampaign');
const User = require('../models/User');
const { verifyUnsubscribeToken } = require('../services/resendEmailAdapter');

/**
 * Cryptographically verifies Resend (Svix) webhook signatures:
 *   signed_content = `${svixId}.${svixTimestamp}.${rawBody}`
 *   expected = base64(HMAC-SHA256(secretBytes, signed_content))
 * Rejects missing, expired (>5 min), or invalid signatures.
 */
function verifyResendWebhookSignature({ rawBody, headers, secret, toleranceSeconds = 300 }) {
  if (!secret) {
    return { valid: false, reason: 'RESEND_WEBHOOK_SECRET is not configured' };
  }
  const svixId = headers['svix-id'] || headers['webhook-id'];
  const svixTimestamp = headers['svix-timestamp'] || headers['webhook-timestamp'];
  const svixSignature = headers['svix-signature'] || headers['webhook-signature'];

  if (!svixId || !svixTimestamp || !svixSignature) {
    return { valid: false, reason: 'Missing required webhook signature headers' };
  }

  const tsNum = Number(svixTimestamp);
  if (!Number.isFinite(tsNum)) {
    return { valid: false, reason: 'Invalid webhook timestamp' };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsNum) > toleranceSeconds) {
    return { valid: false, reason: 'Webhook timestamp outside replay tolerance window' };
  }

  const rawSecret = secret.startsWith('whsec_') ? secret.slice(6) : secret;
  const secretBytes = Buffer.from(rawSecret, 'base64');
  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
  const signedContent = `${svixId}.${svixTimestamp}.${bodyStr}`;
  const expectedSig = crypto.createHmac('sha256', secretBytes).update(signedContent).digest('base64');

  // Header may contain multiple space-separated signatures like "v1,abc= v1,def="
  const candidates = String(svixSignature)
    .split(/\s+/)
    .map((part) => {
      const [ver, sig] = part.split(',');
      return { ver, sig };
    })
    .filter((p) => p.ver === 'v1' && p.sig);

  const expectedBuf = Buffer.from(expectedSig);
  const matched = candidates.some(({ sig }) => {
    const actualBuf = Buffer.from(sig);
    return actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(actualBuf, expectedBuf);
  });

  if (!matched) {
    return { valid: false, reason: 'Webhook signature mismatch' };
  }
  return { valid: true, svixId };
}

/**
 * Process a verified Resend webhook event payload.
 * Idempotent per svixId, updates EmailDelivery & EmailSuppression.
 */
async function processResendEvent(event, svixId = null) {
  const type = event?.type;
  const data = event?.data || {};
  const emailId = data.email_id || data.id || null;
  const recipient = (Array.isArray(data.to) ? data.to[0] : data.to || '').trim().toLowerCase();

  if (!type || !emailId) {
    return { ignored: true, reason: 'Missing type or email_id' };
  }

  const delivery = await EmailDelivery.findOne({ providerMessageId: emailId });
  if (delivery && svixId && Array.isArray(delivery.webhookEventIds) && delivery.webhookEventIds.includes(svixId)) {
    return { duplicate: true, deliveryId: delivery._id };
  }

  const now = new Date();
  let statusUpdate = null;

  switch (type) {
    case 'email.sent':
      statusUpdate = { status: 'SENT', sentAt: delivery?.sentAt || now };
      break;
    case 'email.delivered':
      statusUpdate = { status: 'DELIVERED', deliveredAt: now };
      break;
    case 'email.delivery_delayed':
      statusUpdate = { status: 'DELAYED', lastError: data.reason || 'Delivery delayed by recipient server' };
      break;
    case 'email.bounced':
      statusUpdate = {
        status: 'BOUNCED',
        bouncedAt: now,
        lastError: data.bounce?.message || data.reason || 'Hard bounce',
      };
      if (recipient) {
        await EmailSuppression.findOneAndUpdate(
          { email: recipient, scope: 'ALL' },
          {
            $set: {
              email: recipient,
              scope: 'ALL',
              reason: 'HARD_BOUNCE',
              source: 'resend_webhook',
              providerEventId: svixId || emailId,
              isActive: true,
            },
          },
          { upsert: true }
        );
      }
      break;
    case 'email.complained':
      statusUpdate = {
        status: 'COMPLAINED',
        complainedAt: now,
        lastError: 'Recipient marked email as spam',
      };
      if (recipient) {
        await EmailSuppression.findOneAndUpdate(
          { email: recipient, scope: 'ALL' },
          {
            $set: {
              email: recipient,
              scope: 'ALL',
              reason: 'COMPLAINT',
              source: 'resend_webhook',
              providerEventId: svixId || emailId,
              isActive: true,
            },
          },
          { upsert: true }
        );
      }
      break;
    case 'email.failed':
      statusUpdate = { status: 'FAILED', lastError: data.reason || 'Provider delivery failure' };
      break;
    case 'email.suppressed':
      statusUpdate = { status: 'SUPPRESSED', lastError: 'Suppressed by Resend' };
      break;
    case 'email.opened':
      if (delivery) {
        delivery.engagement = {
          ...(delivery.engagement || {}),
          openedAt: delivery.engagement?.openedAt || now,
          openCount: (delivery.engagement?.openCount || 0) + 1,
        };
      }
      break;
    case 'email.clicked':
      if (delivery) {
        delivery.engagement = {
          ...(delivery.engagement || {}),
          clickedAt: delivery.engagement?.clickedAt || now,
          clickCount: (delivery.engagement?.clickCount || 0) + 1,
        };
      }
      break;
    default:
      return { ignored: true, reason: `Unhandled event type ${type}` };
  }

  if (delivery) {
    if (statusUpdate) {
      Object.assign(delivery, statusUpdate);
    }
    if (svixId) {
      delivery.webhookEventIds = [...(delivery.webhookEventIds || []), svixId];
    }
    await delivery.save();

    if (delivery.campaignId && type === 'email.delivered') {
      await NotificationCampaign.updateOne(
        { _id: delivery.campaignId },
        { $inc: { 'deliveryStatistics.emailDelivered': 1 } }
      ).catch(() => {});
    }
  }

  return { processed: true, type, emailId, deliveryId: delivery?._id || null };
}

exports.handleResendWebhook = async (req, res) => {
  try {
    const cfg = getNotificationConfig();
    const rawBody = req.rawBody
      ? req.rawBody
      : Buffer.isBuffer(req.body)
      ? req.body
      : Buffer.from(JSON.stringify(req.body || {}));
    const check = verifyResendWebhookSignature({
      rawBody,
      headers: req.headers,
      secret: cfg._resendWebhookSecret,
    });

    if (!check.valid) {
      return res.status(401).json({ success: false, message: check.reason });
    }

    const parsed = Buffer.isBuffer(req.body) ? JSON.parse(req.body.toString('utf8')) : req.body;
    const outcome = await processResendEvent(parsed, check.svixId);
    return res.status(200).json({ success: true, data: outcome });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
};

exports.handleMarketingUnsubscribe = async (req, res) => {
  try {
    const token = req.query.token || req.body?.token;
    const email = verifyUnsubscribeToken(token);
    if (!email) {
      if (req.method === 'GET') {
        return res.status(400).send('<h2>Invalid or expired unsubscribe link.</h2>');
      }
      return res.status(400).json({ success: false, message: 'Invalid unsubscribe token' });
    }

    await EmailSuppression.findOneAndUpdate(
      { email, scope: 'MARKETING' },
      {
        $set: {
          email,
          scope: 'MARKETING',
          reason: 'MARKETING_UNSUBSCRIBE',
          source: 'one_click_unsubscribe',
          isActive: true,
        },
      },
      { upsert: true }
    );

    const user = await User.findOne({ email }).select('_id').lean();
    if (user) {
      await NotificationPreference.updateMany(
        { userId: user._id },
        {
          $set: {
            'categoryPreferences.promotions.email': false,
            'categoryPreferences.newsletters.email': false,
            'marketingConsent.granted': false,
            'marketingConsent.revokedAt': new Date(),
          },
        }
      );
    }

    if (req.method === 'GET') {
      return res
        .status(200)
        .send(
          `<!DOCTYPE html><html><body style="font-family:sans-serif;max-width:520px;margin:60px auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
            <h2 style="color:#1e1b4b;">You have been unsubscribed</h2>
            <p style="color:#475569;"><strong>${email}</strong> will no longer receive Storler marketing or newsletter emails.</p>
            <p style="color:#64748b;font-size:13px;">Essential security, account verification, and billing notices remain active to protect your account.</p>
          </body></html>`
        );
    }
    return res.json({ success: true, message: 'Unsubscribed from marketing emails' });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

exports.verifyResendWebhookSignature = verifyResendWebhookSignature;
exports.processResendEvent = processResendEvent;
