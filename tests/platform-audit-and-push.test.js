const test = require('node:test');
const assert = require('node:assert/strict');
const protect = require('../src/middleware/auth');
const { isValidExpoPushToken, sanitizePushText } = require('../src/services/expoPushAdapter');
const SubscriptionService = require('../src/services/subscriptionService');

test('Auth middleware exports both default protect and named protect.protect (fixes studio/document routes)', () => {
  assert.equal(typeof protect, 'function');
  assert.equal(typeof protect.protect, 'function');
  assert.equal(protect, protect.protect);

  // Confirm all 4 previously broken route modules load cleanly without undefined middleware
  for (const mod of [
    '../src/routes/catalogueRoutes',
    '../src/routes/documentDesignRoutes',
    '../src/routes/productStudioRoutes',
    '../src/routes/quotationRoutes',
  ]) {
    const router = require(mod);
    assert.equal(typeof router, 'function', `${mod} should export a valid Express router`);
  }
});

test('ExpoPushAdapter: validates Expo push token formats and strips sensitive secrets from lock-screen text', () => {
  assert.equal(isValidExpoPushToken('ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]'), true);
  assert.equal(isValidExpoPushToken('ExpoPushToken[abc123-xyz]'), true);
  assert.equal(isValidExpoPushToken('invalid-token'), false);
  assert.equal(isValidExpoPushToken(''), false);

  const sanitized = sanitizePushText(
    'Alert: Bearer eyJhbGciOiJIUzI1NiJ9.abc.def password=Secret123! whsec_abc123== re_live_999'
  );
  assert.ok(!sanitized.includes('eyJhbGciOiJIUzI1NiJ9'));
  assert.ok(!sanitized.includes('Secret123!'));
  assert.ok(!sanitized.includes('whsec_abc123'));
  assert.ok(!sanitized.includes('re_live_999'));
  assert.ok(sanitized.includes('[redacted]'));
});

test('SubscriptionService: staff limit maps to BusinessMembership (not User) and warehouses maps to Store', () => {
  const staffModel = SubscriptionService._modelForLimit('staff');
  assert.equal(staffModel.modelName, 'BusinessMembership');

  const warehouseModel = SubscriptionService._modelForLimit('warehouses');
  assert.equal(warehouseModel.modelName, 'Store');
});
