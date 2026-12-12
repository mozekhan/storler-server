const { getNotificationConfig } = require('../config/notificationConfig');

function escapeHtml(val) {
  if (val == null) return '';
  return String(val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Basic HTML sanitizer for admin rich-text campaign bodies (strips scripts/event handlers).
 */
function sanitizeHtml(html = '') {
  return String(html || '')
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe[\s\S]*?>[\s\S]*?<\/iframe>/gi, '')
    .replace(/\son\w+\s*=\s*(['"]).*?\1/gi, '')
    .replace(/javascript:/gi, '');
}

const CATEGORY_ACCENTS = {
  ONBOARDING: { badge: 'Welcome to Storler', color: '#4F46E5', bg: '#EEF2FF' },
  OPERATIONS: { badge: 'Business Operations', color: '#0284C7', bg: '#E0F2FE' },
  SECURITY: { badge: 'Security Alert', color: '#DC2626', bg: '#FEE2E2' },
  BILLING: { badge: 'Subscription & Billing', color: '#059669', bg: '#D1FAE5' },
  STAFF: { badge: 'Team Update', color: '#7C3AED', bg: '#F3E8FF' },
  PLATFORM: { badge: 'Platform Notice', color: '#2563EB', bg: '#DBEAFE' },
  MARKETING: { badge: 'Storler Updates', color: '#EA580C', bg: '#FFEDD5' },
  SYSTEM_ALERT: { badge: 'Infrastructure Alert', color: '#B91C1C', bg: '#FEE2E2' },
};

function renderBrandedShell({
  category = 'PLATFORM',
  headline = '',
  preheader = '',
  bodyHtml = '',
  facts = [],
  ctaLabel = '',
  ctaUrl = '',
  unsubscribeUrl = '',
  footerNote = '',
}) {
  const cfg = getNotificationConfig();
  const accent = CATEGORY_ACCENTS[category] || CATEGORY_ACCENTS.PLATFORM;

  const factsHtml =
    Array.isArray(facts) && facts.length > 0
      ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:18px 0;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;padding:14px;">
          ${facts
            .map(
              ([k, v]) => `<tr>
                <td style="padding:6px 10px;font-size:13px;color:#64748B;width:40%;vertical-align:top;">${escapeHtml(k)}</td>
                <td style="padding:6px 10px;font-size:13px;color:#0F172A;font-weight:600;vertical-align:top;">${escapeHtml(v)}</td>
              </tr>`
            )
            .join('')}
        </table>`
      : '';

  const ctaHtml =
    ctaLabel && ctaUrl
      ? `<div style="margin:24px 0 8px;">
          <a href="${escapeHtml(ctaUrl)}" target="_blank" rel="noopener noreferrer"
             style="display:inline-block;background:${accent.color};color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:12px 24px;border-radius:10px;">
            ${escapeHtml(ctaLabel)}
          </a>
        </div>`
      : '';

  const unsubHtml = unsubscribeUrl
    ? `<p style="margin:10px 0 0;font-size:11px;color:#94A3B8;">
        Don&rsquo;t want to receive marketing emails? <a href="${escapeHtml(unsubscribeUrl)}" style="color:#64748B;text-decoration:underline;">Unsubscribe instantly</a>. Essential security and account notices are unaffected.
      </p>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${escapeHtml(headline)}</title>
</head>
<body style="margin:0;padding:0;background:#F1F5F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0F172A;">
  <div style="display:none;max-height:0;overflow:hidden;">${escapeHtml(preheader || headline)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:28px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid #E2E8F0;box-shadow:0 4px 20px rgba(15,23,42,0.05);">
          <tr>
            <td style="background:linear-gradient(135deg,#0F172A 0%,#1E1B4B 100%);padding:22px 28px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="vertical-align:middle;">
                    <img src="${escapeHtml(cfg.appPublicUrl)}/storler-brand-assets/png/storler-icon-64.png" alt="Storler" width="32" height="32" style="vertical-align:middle;border-radius:7px;margin-right:10px;display:inline-block;" />
                    <span style="font-size:20px;font-weight:800;color:#FFFFFF;letter-spacing:0.4px;vertical-align:middle;">STORLER</span>
                  </td>
                  <td align="right" style="vertical-align:middle;">
                    <span style="display:inline-block;background:${accent.bg};color:${accent.color};font-size:11px;font-weight:700;padding:4px 10px;border-radius:999px;text-transform:uppercase;">
                      ${escapeHtml(accent.badge)}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <h1 style="margin:0 0 14px;font-size:21px;line-height:1.3;color:#0F172A;">${escapeHtml(headline)}</h1>
              <div style="font-size:14px;line-height:1.65;color:#334155;">${bodyHtml}</div>
              ${factsHtml}
              ${ctaHtml}
            </td>
          </tr>
          <tr>
            <td style="background:#F8FAFC;border-top:1px solid #E2E8F0;padding:18px 28px;font-size:12px;color:#64748B;">
              <p style="margin:0;">${escapeHtml(footerNote || 'Sent by Storler Enterprise Commerce Platform.')}</p>
              <p style="margin:6px 0 0;">Need help? Reply to <a href="mailto:${escapeHtml(cfg.emailReplyTo)}" style="color:#4F46E5;text-decoration:none;">${escapeHtml(cfg.emailReplyTo)}</a> · <a href="${escapeHtml(cfg.appPublicUrl)}" style="color:#4F46E5;text-decoration:none;">${escapeHtml(cfg.appPublicUrl)}</a></p>
              ${unsubHtml}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function htmlToPlainText(html = '') {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * 23 Official Branded Storler Email Templates.
 */
const TEMPLATES = {
  welcome: (d, cfg) => ({
    category: 'ONBOARDING',
    isMarketing: false,
    subject: `Welcome to Storler, ${d.userName || 'there'}!`,
    headline: `Welcome aboard, ${d.userName || 'Friend'}!`,
    bodyHtml: `<p>Your Storler account has been created successfully. You can now manage your stores, inventory, POS sales, pricing, and financial reports from web or mobile.</p>`,
    facts: [
      ['Account Email', d.email || '—'],
      ['Workspace', d.businessName || 'Ready to set up'],
    ],
    ctaLabel: 'Open Storler',
    ctaUrl: d.actionUrl || cfg.appPublicUrl,
  }),

  business_registration: (d, cfg) => ({
    category: 'ONBOARDING',
    isMarketing: false,
    subject: `Your business "${d.businessName || 'Workspace'}" is live on Storler`,
    headline: `Business Registration Confirmed`,
    bodyHtml: `<p>Congratulations ${escapeHtml(d.userName || '')}! Your business <strong>${escapeHtml(d.businessName || '')}</strong> is now registered on Storler.</p><p>Next steps: add your first store branch, configure your pricing model, invite your staff, and start recording sales.</p>`,
    facts: [
      ['Business Name', d.businessName || '—'],
      ['Currency', d.currency || 'NGN'],
      ['Plan', d.planName || 'Active Trial / Starter'],
      ['Registered On', d.date || new Date().toLocaleDateString()],
    ],
    ctaLabel: 'Launch Business Portal',
    ctaUrl: d.actionUrl || cfg.enterpriseWebUrl,
  }),

  email_verification: (d, cfg) => ({
    category: 'SECURITY',
    isMarketing: false,
    subject: 'Verify your Storler email address',
    headline: 'Confirm Your Email Address',
    bodyHtml: `<p>Hi ${escapeHtml(d.userName || 'there')}, please verify your email address to activate full account security and notifications. This link expires in ${escapeHtml(d.expiresIn || '24 hours')}.</p>`,
    ctaLabel: 'Verify Email Address',
    ctaUrl: d.verifyUrl || cfg.appPublicUrl,
  }),

  staff_invitation: (d, cfg) => ({
    category: 'STAFF',
    isMarketing: false,
    subject: `You've been invited to join ${d.businessName || 'a Storler workspace'}`,
    headline: `Join ${d.businessName || 'Your Team'} on Storler`,
    bodyHtml: `<p>Hi ${escapeHtml(d.userName || 'there')}, <strong>${escapeHtml(d.invitedBy || 'your administrator')}</strong> added you to <strong>${escapeHtml(d.businessName || '')}</strong> as <strong>${escapeHtml((d.role || 'Staff').replace(/_/g, ' '))}</strong>.</p><p>Sign in with your email address to access your assigned store. For security, please change your temporary password on first login.</p>`,
    facts: [
      ['Business', d.businessName || '—'],
      ['Role', (d.role || 'Staff').replace(/_/g, ' ')],
      ['Assigned Store', d.storeName || 'All Stores'],
    ],
    ctaLabel: 'Sign In to Storler',
    ctaUrl: d.actionUrl || cfg.appPublicUrl,
  }),

  password_reset: (d, cfg) => ({
    category: 'SECURITY',
    isMarketing: false,
    subject: 'Reset your Storler password',
    headline: 'Password Reset Request',
    bodyHtml: `<p>We received a request to reset the password for your Storler account. If you did not request this, you can safely ignore this email — your password will remain unchanged.</p><p>This secure link expires in ${escapeHtml(d.expiresIn || '30 minutes')}.</p>`,
    ctaLabel: 'Reset Password',
    ctaUrl: d.resetUrl || `${cfg.appPublicUrl}/reset-password`,
  }),

  password_changed: (d, cfg) => ({
    category: 'SECURITY',
    isMarketing: false,
    subject: 'Your Storler password was changed',
    headline: 'Password Changed Successfully',
    bodyHtml: `<p>Hi ${escapeHtml(d.userName || 'there')}, your Storler password was recently updated. If you did not make this change, contact support immediately and secure your account.</p>`,
    facts: [
      ['Time', d.timestamp || new Date().toISOString()],
      ['IP Address', d.ipAddress || 'Unknown'],
    ],
    ctaLabel: 'Review Security',
    ctaUrl: d.actionUrl || cfg.enterpriseWebUrl,
  }),

  new_device_login: (d, cfg) => ({
    category: 'SECURITY',
    isMarketing: false,
    subject: 'New device sign-in detected on your Storler account',
    headline: 'New Device Sign-In Detected',
    bodyHtml: `<p>Hi ${escapeHtml(d.userName || 'there')}, we noticed a sign-in to your Storler account from a new device or browser.</p>`,
    facts: [
      ['Device / Browser', d.userAgent || 'Unknown'],
      ['IP Address', d.ipAddress || 'Unknown'],
      ['Time', d.timestamp || new Date().toISOString()],
    ],
    ctaLabel: 'Secure My Account',
    ctaUrl: d.actionUrl || cfg.enterpriseWebUrl,
  }),

  suspicious_login: (d, cfg) => ({
    category: 'SECURITY',
    isMarketing: false,
    subject: 'Urgent: Suspicious sign-in activity detected',
    headline: 'Suspicious Account Activity Detected',
    bodyHtml: `<p>We detected suspected unauthorized sign-in attempts on your Storler account. No sensitive credentials are shown here. Please review your account immediately and update your password.</p>`,
    facts: [
      ['Status', d.confirmed ? 'Confirmed Incident' : 'Suspected Activity'],
      ['Details', d.details || 'Multiple failed attempts / unfamiliar location'],
      ['IP Address', d.ipAddress || 'Unknown'],
    ],
    ctaLabel: 'Secure Account Now',
    ctaUrl: d.actionUrl || cfg.enterpriseWebUrl,
  }),

  business_security_alert: (d, cfg) => ({
    category: 'SECURITY',
    isMarketing: false,
    subject: `Security Alert for ${d.businessName || 'your business'}`,
    headline: d.title || 'Business Account Security Alert',
    bodyHtml: `<p>${escapeHtml(d.message || 'A security-sensitive action occurred on your business account.')}</p>`,
    facts: [
      ['Business', d.businessName || '—'],
      ['Event', d.eventLabel || 'Security Event'],
      ['Actor', d.actorName || 'System'],
      ['Time', d.timestamp || new Date().toISOString()],
    ],
    ctaLabel: 'Inspect Audit Log',
    ctaUrl: d.actionUrl || `${cfg.enterpriseWebUrl}/notifications`,
  }),

  large_transaction_alert: (d, cfg) => ({
    category: 'OPERATIONS',
    isMarketing: false,
    subject: `Large Sale Alert: ${d.amountFormatted || d.amount || ''} at ${d.storeName || d.businessName || ''}`,
    headline: 'Large Transaction Recorded',
    bodyHtml: `<p>A transaction exceeding your configured alert threshold was recorded.</p>`,
    facts: [
      ['Transaction #', d.transactionNumber || '—'],
      ['Store', d.storeName || '—'],
      ['Amount', d.amountFormatted || String(d.amount || 0)],
      ['Attendant', d.attendantName || '—'],
    ],
    ctaLabel: 'View Transaction',
    ctaUrl: d.actionUrl || `${cfg.enterpriseWebUrl}/transactions`,
  }),

  discount_approval: (d, cfg) => ({
    category: 'OPERATIONS',
    isMarketing: false,
    subject: d.decision
      ? `Price Override ${d.decision}: ${d.businessName || 'Storler'}`
      : `Price Override Approval Needed — ${d.storeName || d.businessName || 'Storler'}`,
    headline: d.decision ? `Price Override ${d.decision}` : 'Price Override Approval Requested',
    bodyHtml: `<p>${escapeHtml(d.message || 'A staff member requested a price override exceeding their configured discount limit.')}</p>`,
    facts: [
      ['Requested By', d.requestedBy || '—'],
      ['Discount Amount', d.discountFormatted || '—'],
      ['Reason', d.reason || '—'],
      ['Status', d.decision || 'PENDING'],
    ],
    ctaLabel: 'Open Pricing Approvals',
    ctaUrl: d.actionUrl || `${cfg.enterpriseWebUrl}/pricing`,
  }),

  inventory_alert: (d, cfg) => ({
    category: 'OPERATIONS',
    isMarketing: false,
    subject: `Inventory Alert: ${d.productName || 'Low Stock'} (${d.storeName || ''})`,
    headline: d.title || 'Low Stock / Inventory Alert',
    bodyHtml: `<p>${escapeHtml(d.message || 'An inventory item requires restocking attention.')}</p>`,
    facts: [
      ['Product', d.productName || '—'],
      ['SKU', d.sku || '—'],
      ['Store', d.storeName || '—'],
      ['Current Qty', String(d.quantity ?? '—')],
    ],
    ctaLabel: 'Manage Inventory',
    ctaUrl: d.actionUrl || `${cfg.enterpriseWebUrl}/inventory`,
  }),

  subscription_activated: (d, cfg) => ({
    category: 'BILLING',
    isMarketing: false,
    subject: `Subscription Activated: ${d.planName || 'Storler Plan'}`,
    headline: 'Your Subscription Is Active',
    bodyHtml: `<p>Your subscription for <strong>${escapeHtml(d.businessName || '')}</strong> is now active. Thank you for choosing Storler.</p>`,
    facts: [
      ['Plan', d.planName || '—'],
      ['Next Renewal', d.renewalDate || '—'],
    ],
    ctaLabel: 'Manage Subscription',
    ctaUrl: d.actionUrl || `${cfg.enterpriseWebUrl}/subscription`,
  }),

  payment_successful: (d, cfg) => ({
    category: 'BILLING',
    isMarketing: false,
    subject: `Payment Receipt — ${d.amountFormatted || ''}`,
    headline: 'Payment Received',
    bodyHtml: `<p>Thank you! We received your subscription payment for <strong>${escapeHtml(d.businessName || '')}</strong>.</p>`,
    facts: [
      ['Amount Paid', d.amountFormatted || '—'],
      ['Plan', d.planName || '—'],
      ['Reference', d.reference || '—'],
    ],
    ctaLabel: 'View Billing',
    ctaUrl: d.actionUrl || `${cfg.enterpriseWebUrl}/subscription`,
  }),

  payment_failed: (d, cfg) => ({
    category: 'BILLING',
    isMarketing: false,
    subject: 'Action Required: Subscription payment failed',
    headline: 'Subscription Payment Failed',
    bodyHtml: `<p>We could not process your recent subscription payment for <strong>${escapeHtml(d.businessName || '')}</strong>. Please update your payment method to avoid service interruption.</p>`,
    facts: [
      ['Plan', d.planName || '—'],
      ['Reason', d.reason || 'Payment declined'],
    ],
    ctaLabel: 'Update Payment Method',
    ctaUrl: d.actionUrl || `${cfg.enterpriseWebUrl}/subscription`,
  }),

  subscription_renewal: (d, cfg) => ({
    category: 'BILLING',
    isMarketing: false,
    subject: `Renewal Reminder: Your Storler plan renews in ${d.daysRemaining || 'a few'} days`,
    headline: 'Upcoming Subscription Renewal',
    bodyHtml: `<p>Your <strong>${escapeHtml(d.planName || 'Storler')}</strong> plan for <strong>${escapeHtml(d.businessName || '')}</strong> expires on <strong>${escapeHtml(d.expiryDate || '')}</strong>.</p>`,
    ctaLabel: 'Renew Subscription',
    ctaUrl: d.actionUrl || `${cfg.enterpriseWebUrl}/subscription`,
  }),

  subscription_expiration: (d, cfg) => ({
    category: 'BILLING',
    isMarketing: false,
    subject: `Your Storler subscription for ${d.businessName || ''} has expired`,
    headline: 'Subscription Expired — Read-Only Mode',
    bodyHtml: `<p>Your subscription has expired. Your data remains safely preserved in read-only mode until you renew.</p>`,
    ctaLabel: 'Renew Now',
    ctaUrl: d.actionUrl || `${cfg.enterpriseWebUrl}/subscription`,
  }),

  maintenance_notice: (d, cfg) => ({
    category: 'PLATFORM',
    isMarketing: false,
    subject: d.subject || 'Scheduled Maintenance Notice — Storler',
    headline: d.headline || 'Scheduled Platform Maintenance',
    bodyHtml: sanitizeHtml(d.bodyHtml || `<p>${escapeHtml(d.message || 'Storler will undergo scheduled maintenance.')}</p>`),
    ctaLabel: d.ctaLabel || 'Status & Details',
    ctaUrl: d.ctaUrl || cfg.appPublicUrl,
  }),

  platform_announcement: (d, cfg) => ({
    category: 'PLATFORM',
    isMarketing: false,
    subject: d.subject || 'Storler Platform Announcement',
    headline: d.headline || d.subject || 'Platform Announcement',
    bodyHtml: sanitizeHtml(d.bodyHtml || `<p>${escapeHtml(d.message || '')}</p>`),
    ctaLabel: d.ctaLabel || '',
    ctaUrl: d.ctaUrl || '',
  }),

  security_incident: (d, cfg) => ({
    category: 'SYSTEM_ALERT',
    isMarketing: false,
    subject: `[${d.severity || 'CRITICAL'}] Storler Alert: ${d.title || 'Security / System Incident'}`,
    headline: d.title || 'Platform Security / Infrastructure Alert',
    bodyHtml: `<p>${escapeHtml(d.message || 'An alert requires immediate platform administrator attention.')}</p>`,
    facts: [
      ['Severity', d.severity || 'CRITICAL'],
      ['Classification', d.confirmed ? 'Confirmed Incident' : 'Suspected Activity'],
      ['Source', d.source || 'Storler API'],
      ['Time', d.timestamp || new Date().toISOString()],
    ],
    ctaLabel: 'Open Platform Admin',
    ctaUrl: d.actionUrl || `${cfg.adminPortalUrl}/notifications`,
  }),

  newsletter: (d, cfg) => ({
    category: 'MARKETING',
    isMarketing: true,
    subject: d.subject || 'Storler Monthly Newsletter',
    headline: d.headline || 'Storler Insights & Product Updates',
    bodyHtml: sanitizeHtml(d.bodyHtml || `<p>${escapeHtml(d.message || '')}</p>`),
    ctaLabel: d.ctaLabel || 'Explore Storler',
    ctaUrl: d.ctaUrl || cfg.appPublicUrl,
  }),

  promotional_campaign: (d, cfg) => ({
    category: 'MARKETING',
    isMarketing: true,
    subject: d.subject || 'Special Offer from Storler',
    headline: d.headline || 'Exclusive Offer for Your Business',
    bodyHtml: sanitizeHtml(d.bodyHtml || `<p>${escapeHtml(d.message || '')}</p>`),
    ctaLabel: d.ctaLabel || 'Claim Offer',
    ctaUrl: d.ctaUrl || cfg.appPublicUrl,
  }),

  support_response: (d, cfg) => ({
    category: 'PLATFORM',
    isMarketing: false,
    subject: d.subject || 'Update from Storler Support',
    headline: d.headline || 'Storler Support Response',
    bodyHtml: sanitizeHtml(d.bodyHtml || `<p>${escapeHtml(d.message || '')}</p>`),
    ctaLabel: d.ctaLabel || 'Open Storler',
    ctaUrl: d.ctaUrl || cfg.appPublicUrl,
  }),
};

function renderTemplate(templateKey, data = {}, { unsubscribeUrl = '' } = {}) {
  const cfg = getNotificationConfig();
  const builder = TEMPLATES[templateKey] || TEMPLATES.platform_announcement;
  const spec = builder(data, cfg);
  const html = renderBrandedShell({
    category: spec.category,
    headline: spec.headline,
    preheader: data.preheader || spec.headline,
    bodyHtml: spec.bodyHtml,
    facts: spec.facts || [],
    ctaLabel: spec.ctaLabel,
    ctaUrl: spec.ctaUrl,
    unsubscribeUrl: spec.isMarketing ? unsubscribeUrl : '',
    footerNote: data.footerNote || '',
  });
  return {
    templateKey,
    category: spec.category,
    isMarketing: Boolean(spec.isMarketing),
    subject: data.subjectOverride || spec.subject,
    html,
    text: htmlToPlainText(`${spec.headline}\n\n${spec.bodyHtml}`),
  };
}

module.exports = {
  TEMPLATES,
  TEMPLATE_KEYS: Object.keys(TEMPLATES),
  escapeHtml,
  sanitizeHtml,
  renderBrandedShell,
  renderTemplate,
};
