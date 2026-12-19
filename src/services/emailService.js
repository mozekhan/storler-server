// services/emailService.js
// Centralized transactional & bulk email service powered by Resend via ResendEmailAdapter.
// Ensures every email receives EmailSuppression checks, EmailDelivery tracking,
// unified notificationConfig env vars, and branded Storler templates.

const { getNotificationConfig } = require('../config/notificationConfig');
const resendEmailAdapter = require('./resendEmailAdapter');

const CATEGORY_META = {
  PROMOTION: { label: 'Promotion', badgeBg: '#EEF2FF', badgeColor: '#4338CA', accent: '#4F46E5' },
  NEWSLETTER: { label: 'Newsletter', badgeBg: '#F0FDF4', badgeColor: '#15803D', accent: '#16A34A' },
  DISCOUNT_OFFER: { label: 'Special Offer', badgeBg: '#FEF3C7', badgeColor: '#B45309', accent: '#D97706' },
  SECURITY: { label: 'Security Alert', badgeBg: '#FEE2E2', badgeColor: '#B91C1C', accent: '#DC2626' },
  INFORMATION: { label: 'Announcement', badgeBg: '#E0F2FE', badgeColor: '#0369A1', accent: '#0284C7' },
  MAINTENANCE: { label: 'Scheduled Maintenance', badgeBg: '#F3E8FF', badgeColor: '#7E22CE', accent: '#9333EA' },
  TRANSACTIONAL: { label: 'Storler Update', badgeBg: '#EEF2FF', badgeColor: '#4338CA', accent: '#4F46E5' },
};

const MARKETING_CATEGORIES = new Set(['PROMOTION', 'NEWSLETTER', 'DISCOUNT_OFFER', 'MARKETING']);

function mapToDeliveryCategory(category = 'TRANSACTIONAL') {
  const c = String(category || 'TRANSACTIONAL').toUpperCase();
  if (c === 'SECURITY') return 'SECURITY';
  if (MARKETING_CATEGORIES.has(c)) return 'MARKETING';
  if (c === 'BILLING') return 'BILLING';
  if (c === 'ONBOARDING') return 'ONBOARDING';
  if (c === 'OPERATIONS') return 'OPERATIONS';
  return 'PLATFORM';
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderStorlerEmailTemplate({
  category = 'TRANSACTIONAL',
  headline,
  preheader = '',
  bodyHtml,
  ctaLabel = '',
  ctaUrl = '',
  footerNote = '',
  unsubscribeUrl = '',
}) {
  const cfg = getNotificationConfig();
  const meta = CATEGORY_META[category] || CATEGORY_META.TRANSACTIONAL;
  const appUrl = cfg.appPublicUrl || 'https://storler.com';
  const replyTo = cfg.emailReplyTo || 'support@storler.com';
  const year = new Date().getFullYear();

  const ctaBlock =
    ctaLabel && ctaUrl
      ? `<div style="margin: 28px 0 12px;">
           <a href="${escapeHtml(ctaUrl)}"
              target="_blank"
              rel="noopener noreferrer"
              style="display:inline-block;background:${meta.accent};color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 24px;border-radius:10px;">
             ${escapeHtml(ctaLabel)}
           </a>
         </div>`
      : '';

  const unsubBlock = unsubscribeUrl
    ? `<p style="margin:8px 0 0;font-size:11px;color:#9CA3AF;">
         Prefer not to receive marketing emails?
         <a href="${escapeHtml(unsubscribeUrl)}" style="color:#6B7280;text-decoration:underline;">Unsubscribe instantly</a>.
         Essential security and account notices are unaffected.
       </p>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(headline || 'Storler')}</title>
</head>
<body style="margin:0;padding:0;background-color:#F4F5FB;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#172033;">
  ${preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader)}</div>` : ''}
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#F4F5FB;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #E5E7EB;box-shadow:0 4px 20px rgba(23,32,51,0.06);">
          <tr>
            <td style="background:linear-gradient(135deg,#0F172A 0%,#1E1B4B 100%);padding:22px 28px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="vertical-align:middle;">
                    <img src="${escapeHtml(appUrl)}/storler-brand-assets/png/storler-icon-64.png" alt="Storler" width="30" height="30" style="vertical-align:middle;border-radius:7px;margin-right:10px;display:inline-block;" />
                    <span style="font-size:20px;font-weight:800;letter-spacing:0.3px;color:#ffffff;vertical-align:middle;">STORLER</span>
                  </td>
                  <td align="right" style="vertical-align:middle;">
                    <span style="display:inline-block;background:${meta.badgeBg};color:${meta.badgeColor};font-size:11px;font-weight:700;padding:4px 10px;border-radius:999px;text-transform:uppercase;letter-spacing:0.5px;">
                      ${escapeHtml(meta.label)}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:30px 28px 24px;">
              ${headline ? `<h1 style="margin:0 0 14px;font-size:22px;line-height:1.3;font-weight:800;color:#111827;">${escapeHtml(headline)}</h1>` : ''}
              <div style="font-size:14px;line-height:1.65;color:#374151;">
                ${bodyHtml}
              </div>
              ${ctaBlock}
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px;background:#F9FAFB;border-top:1px solid #E5E7EB;font-size:12px;color:#6B7280;line-height:1.5;">
              ${footerNote ? `<p style="margin:0 0 6px;">${escapeHtml(footerNote)}</p>` : ''}
              <p style="margin:0;">
                &copy; ${year} Storler. All rights reserved. &middot;
                <a href="mailto:${escapeHtml(replyTo)}" style="color:#4F46E5;text-decoration:none;">${escapeHtml(replyTo)}</a> &middot;
                <a href="${escapeHtml(appUrl)}" style="color:#4F46E5;text-decoration:none;">Visit Storler</a>
              </p>
              ${unsubBlock}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

class EmailService {
  getFromAddress() {
    return getNotificationConfig().emailFrom;
  }

  isConfigured() {
    return getNotificationConfig().resendConfigured;
  }

  async sendEmail({
    to,
    subject,
    html,
    text,
    category = 'TRANSACTIONAL',
    isMarketing = false,
    isMandatory = false,
    templateKey = 'transactional_email',
    businessId = null,
    idempotencyKey = undefined,
  }) {
    if (!to) return { skipped: true, reason: 'No recipient' };
    const recipients = (Array.isArray(to) ? to : [to])
      .map((r) => String(r || '').trim().toLowerCase())
      .filter(Boolean);
    if (recipients.length === 0) return { skipped: true, reason: 'Empty recipients' };

    const deliveryCategory = mapToDeliveryCategory(category);
    const results = [];

    for (const recipient of recipients) {
      const res = await resendEmailAdapter.sendTrackedEmail({
        to: recipient,
        subject,
        html,
        text,
        templateKey,
        category: deliveryCategory,
        isMarketing: Boolean(isMarketing || MARKETING_CATEGORIES.has(String(category).toUpperCase())),
        isMandatory: Boolean(isMandatory || deliveryCategory === 'SECURITY'),
        businessId,
        idempotencyKey: idempotencyKey ? `${idempotencyKey}:${recipient}` : undefined,
      });

      if (res.status === 'FAILED') {
        throw new Error(res.error || 'Failed to send email via Resend');
      }
      results.push(res);
    }

    const first = results[0] || {};
    if (first.status === 'DRY_RUN') {
      return { dryRun: true, sent: results.length, deliveryId: first.deliveryId };
    }
    if (first.status === 'SUPPRESSED') {
      return { suppressed: true, sent: 0, reason: first.reason, deliveryId: first.deliveryId };
    }
    return {
      id: first.providerMessageId || null,
      sent: results.filter((r) => r.status === 'SENT').length,
      deliveryId: first.deliveryId,
    };
  }

  // ---- Transactional Emails ----

  async sendWelcomeEmail({ to, name }) {
    const { appPublicUrl } = getNotificationConfig();
    const html = renderStorlerEmailTemplate({
      category: 'TRANSACTIONAL',
      headline: `Welcome to Storler, ${name || 'there'}!`,
      preheader: 'Your Storler account is ready.',
      bodyHtml: `
        <p>Hi ${escapeHtml(name || 'there')},</p>
        <p>Thank you for joining <strong>Storler</strong> — your all-in-one platform for multi-store POS, QR-verified warehouse release, inventory management, and business intelligence.</p>
        <p>Next steps to get started:</p>
        <ul style="padding-left:18px;">
          <li>Set up your business profile and first store</li>
          <li>Add products and invite your team with role-based permissions</li>
          <li>Download the Storler Mobile App or upgrade to Enterprise for the full Web Portal</li>
        </ul>
      `,
      ctaLabel: 'Open Storler',
      ctaUrl: `${appPublicUrl}/login`,
    });
    return this.sendEmail({
      to,
      subject: 'Welcome to Storler — Your Account is Ready',
      html,
      category: 'ONBOARDING',
      templateKey: 'welcome_user',
    });
  }

  async sendLoginAlertEmail({ to, name, ipAddress, userAgent, timestamp = new Date() }) {
    const html = renderStorlerEmailTemplate({
      category: 'SECURITY',
      headline: 'New sign-in to your Storler account',
      bodyHtml: `
        <p>Hi ${escapeHtml(name || 'there')},</p>
        <p>We noticed a new sign-in to your Storler account:</p>
        <table style="width:100%;border-collapse:collapse;margin:14px 0;font-size:13px;">
          <tr><td style="padding:6px 0;color:#6B7280;width:120px;">Time</td><td style="padding:6px 0;font-weight:600;">${escapeHtml(new Date(timestamp).toUTCString())}</td></tr>
          ${ipAddress ? `<tr><td style="padding:6px 0;color:#6B7280;">IP Address</td><td style="padding:6px 0;font-weight:600;">${escapeHtml(ipAddress)}</td></tr>` : ''}
          ${userAgent ? `<tr><td style="padding:6px 0;color:#6B7280;">Device</td><td style="padding:6px 0;font-weight:600;">${escapeHtml(String(userAgent).slice(0, 120))}</td></tr>` : ''}
        </table>
        <p>If this was you, no action is needed. If you do not recognize this sign-in, please change your password immediately.</p>
      `,
    });
    return this.sendEmail({
      to,
      subject: 'Security Notice: New Sign-In to Your Storler Account',
      html,
      category: 'SECURITY',
      isMandatory: true,
      templateKey: 'security_login_alert',
    });
  }

  async sendPasswordChangedEmail({ to, name }) {
    const html = renderStorlerEmailTemplate({
      category: 'SECURITY',
      headline: 'Your password was changed',
      bodyHtml: `
        <p>Hi ${escapeHtml(name || 'there')},</p>
        <p>Your Storler account password was recently updated. If you made this change, you can safely ignore this email.</p>
        <p>If you did not request a password change, please contact support immediately.</p>
      `,
    });
    return this.sendEmail({
      to,
      subject: 'Security Alert: Your Storler Password Was Changed',
      html,
      category: 'SECURITY',
      isMandatory: true,
      templateKey: 'security_password_changed',
    });
  }

  async sendStaffWelcomeEmail({ to, name, businessName, role, tempPassword }) {
    const { appPublicUrl } = getNotificationConfig();
    const html = renderStorlerEmailTemplate({
      category: 'TRANSACTIONAL',
      headline: `You've been added to ${businessName || 'a Storler workspace'}`,
      bodyHtml: `
        <p>Hi ${escapeHtml(name || 'there')},</p>
        <p>You have been added as <strong>${escapeHtml(String(role || 'Staff').replace(/_/g, ' '))}</strong> for <strong>${escapeHtml(businessName || 'your business')}</strong> on Storler.</p>
        <div style="background:#F3F4F6;border-radius:10px;padding:14px 16px;margin:16px 0;font-size:13px;">
          <div><strong>Email:</strong> ${escapeHtml(to)}</div>
          ${tempPassword ? `<div style="margin-top:6px;"><strong>Temporary Password:</strong> <code>${escapeHtml(tempPassword)}</code></div>` : ''}
        </div>
        <p>Please sign in and update your password right away.</p>
      `,
      ctaLabel: 'Sign In to Storler',
      ctaUrl: `${appPublicUrl}/login`,
    });
    return this.sendEmail({
      to,
      subject: `Invitation to join ${businessName || 'Storler'}`,
      html,
      category: 'ONBOARDING',
      templateKey: 'staff_invitation',
    });
  }

  async sendSubscriptionActivatedEmail({ to, ownerName, businessName, planName, currentPeriodEnd }) {
    const { enterpriseWebUrl } = getNotificationConfig();
    const expiryText = currentPeriodEnd ? new Date(currentPeriodEnd).toDateString() : 'Active';
    const html = renderStorlerEmailTemplate({
      category: 'TRANSACTIONAL',
      headline: `Your ${planName} subscription is active!`,
      bodyHtml: `
        <p>Hi ${escapeHtml(ownerName || 'there')},</p>
        <p>Your subscription for <strong>${escapeHtml(businessName || 'your business')}</strong> is now active on the <strong>${escapeHtml(planName)}</strong> plan.</p>
        <p><strong>Current billing period ends:</strong> ${escapeHtml(expiryText)}</p>
        <p>All features included in your plan have been unlocked immediately.</p>
      `,
      ctaLabel: 'Go to Dashboard',
      ctaUrl: enterpriseWebUrl,
    });
    return this.sendEmail({
      to,
      subject: `Storler Subscription Activated — ${planName}`,
      html,
      category: 'BILLING',
      isMandatory: true,
      templateKey: 'subscription_activated',
    });
  }

  async sendSubscriptionExpiringSoonEmail({ to, ownerName, businessName, planName, daysLeft, expiresAt }) {
    const { appPublicUrl } = getNotificationConfig();
    const html = renderStorlerEmailTemplate({
      category: 'INFORMATION',
      headline: `Your ${planName} plan expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`,
      bodyHtml: `
        <p>Hi ${escapeHtml(ownerName || 'there')},</p>
        <p>This is a friendly reminder that your <strong>${escapeHtml(planName)}</strong> subscription for <strong>${escapeHtml(businessName || 'your business')}</strong> expires on <strong>${escapeHtml(new Date(expiresAt).toDateString())}</strong>.</p>
        <p>Renew before expiry to avoid interruption to your POS, warehouse, reporting, and enterprise features. All your data always remains safe.</p>
      `,
      ctaLabel: 'Renew Subscription',
      ctaUrl: `${appPublicUrl}/login`,
    });
    return this.sendEmail({
      to,
      subject: `Action Needed: Your Storler ${planName} plan expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`,
      html,
      category: 'BILLING',
      isMandatory: true,
      templateKey: 'subscription_expiring_soon',
    });
  }

  async sendSubscriptionGracePeriodEmail({ to, ownerName, businessName, planName, gracePeriodEnd }) {
    const { appPublicUrl } = getNotificationConfig();
    const html = renderStorlerEmailTemplate({
      category: 'SECURITY',
      headline: 'Subscription Past Due — Grace Period Active',
      bodyHtml: `
        <p>Hi ${escapeHtml(ownerName || 'there')},</p>
        <p>Your <strong>${escapeHtml(planName)}</strong> subscription for <strong>${escapeHtml(businessName || 'your business')}</strong> is now past due.</p>
        <p>We have activated a grace period until <strong>${escapeHtml(new Date(gracePeriodEnd).toDateString())}</strong> so your team can continue working uninterrupted.</p>
        <p>After the grace period ends, your workspace will switch to <strong>read-only mode</strong> until renewed (no data will be deleted).</p>
      `,
      ctaLabel: 'Renew Now',
      ctaUrl: `${appPublicUrl}/login`,
    });
    return this.sendEmail({
      to,
      subject: `Grace Period Active: Renew ${businessName || 'Your Storler Subscription'}`,
      html,
      category: 'BILLING',
      isMandatory: true,
      templateKey: 'subscription_grace_period',
    });
  }

  async sendSubscriptionExpiredEmail({ to, ownerName, businessName, planName }) {
    const { appPublicUrl } = getNotificationConfig();
    const html = renderStorlerEmailTemplate({
      category: 'SECURITY',
      headline: 'Your Subscription Has Expired (Read-Only Mode)',
      bodyHtml: `
        <p>Hi ${escapeHtml(ownerName || 'there')},</p>
        <p>Your <strong>${escapeHtml(planName)}</strong> subscription for <strong>${escapeHtml(businessName || 'your business')}</strong> has expired.</p>
        <p><strong>What this means:</strong></p>
        <ul style="padding-left:18px;">
          <li>All of your business, product, customer, and transaction data is safely preserved.</li>
          <li>Your workspace is currently in <strong>Read-Only Mode</strong> — you can view and export your records, but creating or editing records is paused.</li>
          <li>Renewing your plan immediately restores full access.</li>
        </ul>
      `,
      ctaLabel: 'Renew Subscription',
      ctaUrl: `${appPublicUrl}/login`,
    });
    return this.sendEmail({
      to,
      subject: `Subscription Expired: ${businessName || 'Your Storler Workspace'} is in Read-Only Mode`,
      html,
      category: 'BILLING',
      isMandatory: true,
      templateKey: 'subscription_expired',
    });
  }

  async sendQuotationNotificationEmail({ to, customerName, businessName, quotationNumber, totalAmount, currency = 'NGN', shareUrl, status = 'SENT' }) {
    const html = renderStorlerEmailTemplate({
      category: 'TRANSACTIONAL',
      headline: `Quotation ${quotationNumber} from ${businessName || 'Storler'}`,
      bodyHtml: `
        <p>Hello ${escapeHtml(customerName || 'Customer')},</p>
        <p><strong>${escapeHtml(businessName || 'A Storler merchant')}</strong> has shared quotation <strong>${escapeHtml(quotationNumber)}</strong> with you.</p>
        <p><strong>Total Amount:</strong> ${escapeHtml(currency)} ${Number(totalAmount || 0).toLocaleString()}</p>
        <p><strong>Status:</strong> ${escapeHtml(status)}</p>
      `,
      ctaLabel: shareUrl ? 'View Quotation' : '',
      ctaUrl: shareUrl || '',
    });
    return this.sendEmail({
      to,
      subject: `Quotation ${quotationNumber} from ${businessName || 'Storler'}`,
      html,
      category: 'OPERATIONS',
      templateKey: 'quotation_shared',
    });
  }

  async sendLowStockAlertEmail({ to, ownerName, businessName, storeName, productName, currentStock, minStock }) {
    const html = renderStorlerEmailTemplate({
      category: 'INFORMATION',
      headline: `Low Stock Alert: ${productName}`,
      bodyHtml: `
        <p>Hi ${escapeHtml(ownerName || 'there')},</p>
        <p><strong>${escapeHtml(productName)}</strong> in <strong>${escapeHtml(storeName || businessName || 'your store')}</strong> is running low on stock.</p>
        <p><strong>Current Quantity:</strong> ${Number(currentStock || 0)} &nbsp;|&nbsp; <strong>Reorder Threshold:</strong> ${Number(minStock || 0)}</p>
      `,
    });
    return this.sendEmail({
      to,
      subject: `Low Stock Alert: ${productName}`,
      html,
      category: 'OPERATIONS',
      templateKey: 'low_stock_alert',
    });
  }

  // ---- Admin Bulk Email (tracked, suppression-aware, RFC-8058 unsubscribe) ----

  async sendBulkEmail({
    recipients = [],
    category = 'INFORMATION',
    subject,
    headline,
    bodyHtml,
    ctaLabel = '',
    ctaUrl = '',
  }) {
    const uniqueEmails = Array.from(
      new Set(
        recipients
          .map((r) => (typeof r === 'string' ? r : r?.email))
          .filter((e) => typeof e === 'string' && e.includes('@'))
          .map((e) => e.trim().toLowerCase()),
      ),
    );

    if (uniqueEmails.length === 0) {
      return { totalRecipients: 0, sentCount: 0, failedCount: 0, suppressedCount: 0, status: 'FAILED', errorSummary: 'No valid recipients found' };
    }

    const cfg = getNotificationConfig();
    const isMarketing = MARKETING_CATEGORIES.has(String(category || '').toUpperCase());
    const isMandatory = String(category || '').toUpperCase() === 'SECURITY';
    const deliveryCategory = mapToDeliveryCategory(category);

    let sentCount = 0;
    let failedCount = 0;
    let suppressedCount = 0;
    let dryRunCount = 0;
    const errors = [];
    const CONCURRENCY = 10;

    for (let i = 0; i < uniqueEmails.length; i += CONCURRENCY) {
      const slice = uniqueEmails.slice(i, i + CONCURRENCY);
      const batchResults = await Promise.allSettled(
        slice.map((email) => {
          const unsubscribeUrl = isMarketing
            ? `${cfg.publicApiUrl}/api/public/notifications/unsubscribe?token=${encodeURIComponent(
                resendEmailAdapter.createUnsubscribeToken(email),
              )}`
            : '';
          const html = renderStorlerEmailTemplate({
            category,
            headline: headline || subject,
            bodyHtml,
            ctaLabel,
            ctaUrl,
            footerNote: 'You are receiving this email as a registered Storler user.',
            unsubscribeUrl,
          });
          return resendEmailAdapter.sendTrackedEmail({
            to: email,
            subject,
            html,
            templateKey: 'bulk_announcement',
            category: deliveryCategory,
            isMarketing,
            isMandatory,
          });
        }),
      );

      for (const r of batchResults) {
        if (r.status === 'fulfilled') {
          const st = r.value?.status;
          if (st === 'SENT') sentCount += 1;
          else if (st === 'DRY_RUN') dryRunCount += 1;
          else if (st === 'SUPPRESSED') suppressedCount += 1;
          else {
            failedCount += 1;
            if (r.value?.error) errors.push(r.value.error);
          }
        } else {
          failedCount += 1;
          errors.push(r.reason?.message || 'Send failed');
        }
      }
    }

    if (dryRunCount > 0 && sentCount === 0 && failedCount === 0) {
      return {
        totalRecipients: uniqueEmails.length,
        sentCount: dryRunCount,
        failedCount: 0,
        suppressedCount,
        status: 'DRY_RUN',
        errorSummary: 'RESEND_API_KEY not configured — logged as dry run.',
      };
    }

    const status =
      failedCount === 0 ? 'SENT' : sentCount > 0 ? 'PARTIAL' : 'FAILED';

    return {
      totalRecipients: uniqueEmails.length,
      sentCount,
      failedCount,
      suppressedCount,
      status,
      errorSummary: errors.slice(0, 5).join('; '),
    };
  }
}

module.exports = new EmailService();
module.exports.CATEGORY_META = CATEGORY_META;
module.exports.renderStorlerEmailTemplate = renderStorlerEmailTemplate;
