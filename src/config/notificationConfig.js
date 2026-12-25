/**
 * Centralized Notification & Resend Email Configuration.
 * Supports both new standard env var names (EMAIL_FROM, APP_PUBLIC_URL, etc.)
 * and legacy Storler env var names (RESEND_FROM_EMAIL, PUBLIC_WEB_URL, etc.).
 * Never exposes secret keys to clients.
 */

function getNotificationConfig() {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  const webhookSecret = (process.env.RESEND_WEBHOOK_SECRET || '').trim();
  const emailFrom = (
    process.env.EMAIL_FROM ||
    process.env.RESEND_FROM_EMAIL ||
    'Storler <no-reply@storler.com>'
  ).trim();
  const emailReplyTo = (
    process.env.EMAIL_REPLY_TO ||
    process.env.RESEND_REPLY_TO ||
    'support@storler.com'
  ).trim();
  const appPublicUrl = (
    process.env.APP_PUBLIC_URL ||
    process.env.PUBLIC_WEB_URL ||
    'https://storler.com'
  ).replace(/\/+$/, '');
  const enterpriseWebUrl = (
    process.env.ENTERPRISE_WEB_URL ||
    `${appPublicUrl}`
  ).replace(/\/+$/, '');
  const adminPortalUrl = (
    process.env.ADMIN_PORTAL_URL ||
    'https://admin.storler.com'
  ).replace(/\/+$/, '');
  const publicApiUrl = (
    process.env.PUBLIC_API_URL ||
    process.env.API_BASE_URL ||
    'http://localhost:5000'
  ).replace(/\/+$/, '');
  const mobileAppScheme = (process.env.MOBILE_APP_SCHEME || 'storler://').trim();
  const expoAccessToken = (process.env.EXPO_ACCESS_TOKEN || '').trim();
  const unsubscribeSecret = (
    process.env.EMAIL_UNSUBSCRIBE_SECRET ||
    process.env.JWT_SECRET ||
    'storler-unsubscribe-fallback-secret'
  ).trim();

  const missing = [];
  if (!apiKey) missing.push('RESEND_API_KEY');
  if (!webhookSecret) missing.push('RESEND_WEBHOOK_SECRET');

  return {
    env: process.env.NODE_ENV || 'development',
    resendConfigured: Boolean(apiKey),
    webhookConfigured: Boolean(webhookSecret),
    missingEnvVars: missing,
    // Secrets kept strictly internal
    _resendApiKey: apiKey,
    _resendWebhookSecret: webhookSecret,
    _unsubscribeSecret: unsubscribeSecret,
    emailFrom,
    emailReplyTo,
    appPublicUrl,
    enterpriseWebUrl,
    adminPortalUrl,
    publicApiUrl,
    mobileAppScheme,
  };
}

/**
 * Safe public/admin metadata view (zero secrets).
 */
function getSafeNotificationConfigSummary() {
  const cfg = getNotificationConfig();
  return {
    env: cfg.env,
    resendConfigured: cfg.resendConfigured,
    webhookConfigured: cfg.webhookConfigured,
    missingEnvVars: cfg.missingEnvVars,
    emailFrom: cfg.emailFrom,
    emailReplyTo: cfg.emailReplyTo,
    appPublicUrl: cfg.appPublicUrl,
    enterpriseWebUrl: cfg.enterpriseWebUrl,
    adminPortalUrl: cfg.adminPortalUrl,
    mobileAppScheme: cfg.mobileAppScheme,
  };
}

module.exports = {
  getNotificationConfig,
  getSafeNotificationConfigSummary,
};
