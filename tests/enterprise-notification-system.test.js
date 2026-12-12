const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { TEMPLATE_KEYS, renderTemplate, sanitizeHtml } = require('../src/services/emailTemplateRegistry');
const { createUnsubscribeToken, verifyUnsubscribeToken } = require('../src/services/resendEmailAdapter');
const { verifyResendWebhookSignature } = require('../src/controllers/resendWebhookController');
const { EVENT_CATALOGUE, resolveChannelDecisionPure } = require('../src/services/notificationEngineService');
const { getSafeNotificationConfigSummary } = require('../src/config/notificationConfig');
const { PlatformPermissions, Permissions, Roles, RolePermissions } = require('../src/config/roles');

test('EmailTemplateRegistry: provides all 23 branded templates, escapes HTML injection, and isolates marketing unsubscribe links', () => {
  assert.equal(TEMPLATE_KEYS.length, 23);

  // Verify every template renders cleanly
  for (const key of TEMPLATE_KEYS) {
    const rendered = renderTemplate(
      key,
      {
        userName: '<script>alert(1)</script>Ada',
        businessName: 'Acme & Co',
        subject: 'Test Subject',
        message: 'Hello world',
        amountFormatted: 'NGN 750,000',
      },
      { unsubscribeUrl: 'https://api.storler.com/api/public/notifications/unsubscribe?token=abc' }
    );
    assert.ok(rendered.subject.length > 0, `Missing subject for ${key}`);
    assert.ok(rendered.html.includes('STORLER'), `Missing Storler branding in ${key}`);
    assert.ok(!rendered.html.includes('<script>alert(1)</script>'), `Unescaped script tag in ${key}`);

    if (rendered.isMarketing) {
      assert.ok(rendered.html.includes('Unsubscribe instantly'), `Marketing template ${key} must include unsubscribe link`);
    } else {
      assert.ok(!rendered.html.includes('Unsubscribe instantly'), `Non-marketing template ${key} must not include marketing unsubscribe link`);
    }
  }

  // Admin HTML sanitizer strips script/iframe/onclick
  const cleaned = sanitizeHtml('<p onclick="evil()">Hi</p><script>steal()</script><iframe src="x"></iframe>');
  assert.ok(!cleaned.includes('<script>'));
  assert.ok(!cleaned.includes('<iframe'));
  assert.ok(!cleaned.includes('onclick'));
});

test('Unsubscribe Token: verifies valid HMAC tokens and rejects tampered tokens', () => {
  const token = createUnsubscribeToken('Merchant@Example.com');
  assert.equal(verifyUnsubscribeToken(token), 'merchant@example.com');
  assert.equal(verifyUnsubscribeToken(`${token}tampered`), null);
  assert.equal(verifyUnsubscribeToken(''), null);
});

test('Resend Webhook Signature Verification: accepts valid Svix HMAC-SHA256 and rejects forged/expired payloads', () => {
  const rawSecretBytes = crypto.randomBytes(24);
  const webhookSecret = `whsec_${rawSecretBytes.toString('base64')}`;
  const svixId = 'msg_test_12345';
  const svixTimestamp = String(Math.floor(Date.now() / 1000));
  const rawBody = Buffer.from(JSON.stringify({ type: 'email.delivered', data: { email_id: 're_abc123' } }), 'utf8');
  const signedContent = `${svixId}.${svixTimestamp}.${rawBody.toString('utf8')}`;
  const validSig = crypto.createHmac('sha256', rawSecretBytes).update(signedContent).digest('base64');

  const ok = verifyResendWebhookSignature({
    rawBody,
    secret: webhookSecret,
    headers: {
      'svix-id': svixId,
      'svix-timestamp': svixTimestamp,
      'svix-signature': `v1,${validSig}`,
    },
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.svixId, svixId);

  // Unsigned payload rejected
  const unsigned = verifyResendWebhookSignature({ rawBody, secret: webhookSecret, headers: {} });
  assert.equal(unsigned.valid, false);

  // Tampered body rejected
  const tampered = verifyResendWebhookSignature({
    rawBody: Buffer.from('{"type":"email.bounced"}'),
    secret: webhookSecret,
    headers: {
      'svix-id': svixId,
      'svix-timestamp': svixTimestamp,
      'svix-signature': `v1,${validSig}`,
    },
  });
  assert.equal(tampered.valid, false);

  // Expired timestamp (>5 min old) rejected
  const oldTs = String(Math.floor(Date.now() / 1000) - 600);
  const oldSig = crypto
    .createHmac('sha256', rawSecretBytes)
    .update(`${svixId}.${oldTs}.${rawBody.toString('utf8')}`)
    .digest('base64');
  const replayed = verifyResendWebhookSignature({
    rawBody,
    secret: webhookSecret,
    headers: {
      'svix-id': svixId,
      'svix-timestamp': oldTs,
      'svix-signature': `v1,${oldSig}`,
    },
  });
  assert.equal(replayed.valid, false);
});

test('3-Level Notification Policy: mandatory security cannot be disabled; marketing opt-out is strictly respected', () => {
  const optOutUserPref = {
    channelPreferences: { emailEnabled: false, inAppEnabled: false, pushEnabled: false },
    categoryPreferences: {
      businessActivities: { email: false, inApp: false, push: false },
      promotions: { email: true, inApp: true, push: true },
    },
    marketingConsent: { granted: false },
  };

  // Mandatory security alert overrides all user opt-outs
  const secDecision = resolveChannelDecisionPure({
    eventSpec: { ...EVENT_CATALOGUE.PASSWORD_CHANGED, eventType: 'PASSWORD_CHANGED' },
    userPreference: optOutUserPref,
  });
  assert.equal(secDecision.email, true);
  assert.equal(secDecision.inApp, true);
  assert.equal(secDecision.reason, 'MANDATORY_OVERRIDE');

  // Marketing campaign blocked when marketingConsent.granted is false
  const mktBlocked = resolveChannelDecisionPure({
    eventSpec: { ...EVENT_CATALOGUE.PROMOTIONAL_CAMPAIGN, eventType: 'PROMOTIONAL_CAMPAIGN' },
    userPreference: optOutUserPref,
  });
  assert.equal(mktBlocked.email, false);

  // Marketing campaign allowed only when explicitly consented
  const mktAllowed = resolveChannelDecisionPure({
    eventSpec: { ...EVENT_CATALOGUE.PROMOTIONAL_CAMPAIGN, eventType: 'PROMOTIONAL_CAMPAIGN' },
    userPreference: {
      channelPreferences: { emailEnabled: true, inAppEnabled: true, pushEnabled: true },
      categoryPreferences: { promotions: { email: true, inApp: true, push: false } },
      marketingConsent: { granted: true },
    },
  });
  assert.equal(mktAllowed.email, true);

  // Operational alert respects business routing rule disabling email
  const bizDisabledEmail = resolveChannelDecisionPure({
    eventSpec: { ...EVENT_CATALOGUE.LARGE_TRANSACTION, eventType: 'LARGE_TRANSACTION' },
    businessSettings: {
      channels: { emailEnabled: true, inAppEnabled: true },
      eventRoutingRules: [{ eventType: 'LARGE_TRANSACTION', emailEnabled: false, inAppEnabled: true }],
    },
    userPreference: {
      channelPreferences: { emailEnabled: true, inAppEnabled: true },
      categoryPreferences: { businessActivities: { email: true, inApp: true } },
    },
  });
  assert.equal(bizDisabledEmail.email, false);
  assert.equal(bizDisabledEmail.inApp, true);
});

test('Notification Config & RBAC Security: never exposes API secrets and enforces Platform vs Business separation', () => {
  const safeCfg = getSafeNotificationConfigSummary();
  assert.equal(safeCfg._resendApiKey, undefined);
  assert.equal(safeCfg._resendWebhookSecret, undefined);
  assert.equal(safeCfg._unsubscribeSecret, undefined);

  // Business roles
  assert.ok(RolePermissions[Roles.BUSINESS_OWNER].includes(Permissions.NOTIFICATION_MANAGE_BUSINESS_SETTINGS));
  assert.ok(RolePermissions[Roles.ADMIN].includes(Permissions.NOTIFICATION_MANAGE_BUSINESS_SETTINGS));
  assert.ok(!RolePermissions[Roles.SALES_ATTENDANT].includes(Permissions.NOTIFICATION_MANAGE_BUSINESS_SETTINGS));
  assert.ok(RolePermissions[Roles.SALES_ATTENDANT].includes(Permissions.NOTIFICATION_MANAGE_PREFERENCES));

  // Platform permissions
  assert.ok(Object.values(PlatformPermissions).includes('notification:send_campaign'));
  assert.ok(Object.values(PlatformPermissions).includes('notification:manage_platform_alerts'));
  assert.ok(!Object.values(Permissions).includes('notification:manage_platform_alerts'));
});
