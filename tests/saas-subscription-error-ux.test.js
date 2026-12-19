const test = require('node:test');
const assert = require('node:assert/strict');

const requestIdMiddleware = require('../src/middleware/requestId');
const { AppError, errorHandler } = require('../src/middleware/errorHandler');
const { AUTH_DENIAL_CODES, denyWithDiagnostic } = require('../src/utils/authDiagnostics');
const {
  computeUsageStatus,
  resolveRequiredPlanForFeature,
  resolveUpgradePlanForLimit,
  buildFeatureRequirementsMap,
} = require('../src/utils/featureCatalog');

function createMockRes() {
  const headers = {};
  return {
    statusCode: 200,
    body: null,
    headers,
    setHeader(k, v) {
      headers[k.toLowerCase()] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

test('requestIdMiddleware generates X-Request-Id and propagates valid incoming IDs', () => {
  const req1 = { headers: {} };
  const res1 = createMockRes();
  let called = false;
  requestIdMiddleware(req1, res1, () => {
    called = true;
  });
  assert.equal(called, true);
  assert.match(req1.requestId, /^req_[a-f0-9]{16}$/);
  assert.equal(res1.headers['x-request-id'], req1.requestId);

  const req2 = { headers: { 'x-request-id': 'trace-abc-123' } };
  const res2 = createMockRes();
  requestIdMiddleware(req2, res2, () => {});
  assert.equal(req2.requestId, 'trace-abc-123');
  assert.equal(res2.headers['x-request-id'], 'trace-abc-123');
});

test('errorHandler sanitizes Mongoose CastError, E11000 (even without keyPattern), ValidationError, and masks 500s', () => {
  const req = { path: '/api/products', method: 'POST', ip: '127.0.0.1', requestId: 'req_test123' };

  // CastError
  const resCast = createMockRes();
  errorHandler({ name: 'CastError', path: '_id', value: 'bad-id', message: 'Cast to ObjectId failed' }, req, resCast, () => {});
  assert.equal(resCast.statusCode, 400);
  assert.equal(resCast.body.code, 'INVALID_IDENTIFIER');
  assert.equal(resCast.body.category, 'VALIDATION');
  assert.equal(resCast.body.requestId, 'req_test123');
  assert.doesNotMatch(resCast.body.message, /Cast to ObjectId/);

  // E11000 without keyPattern
  const resDup = createMockRes();
  errorHandler({ code: 11000, keyValue: { sku: 'ABC-1' }, message: 'E11000 duplicate key error' }, req, resDup, () => {});
  assert.equal(resDup.statusCode, 409);
  assert.equal(resDup.body.code, 'DUPLICATE_ENTRY');
  assert.match(resDup.body.message, /already exists/i);
  assert.doesNotMatch(resDup.body.message, /E11000/);

  // ValidationError with fieldErrors
  const resVal = createMockRes();
  errorHandler(
    { name: 'ValidationError', errors: { email: { message: 'Email is invalid' } }, message: 'ValidationError' },
    req,
    resVal,
    () => {},
  );
  assert.equal(resVal.statusCode, 400);
  assert.equal(resVal.body.fieldErrors.email, 'Email is invalid');

  // Operational AppError with subscription details
  const resApp = createMockRes();
  const appErr = new AppError(
    "You've reached your Free plan limit of 30 products.",
    403,
    'LIMIT_EXCEEDED',
    { limitKey: 'products', currentUsage: 30, limit: 30, requiredPlan: 'BASIC', upgradeRequired: true },
    'SUBSCRIPTION',
  );
  errorHandler(appErr, req, resApp, () => {});
  assert.equal(resApp.statusCode, 403);
  assert.equal(resApp.body.category, 'SUBSCRIPTION');
  assert.equal(resApp.body.code, 'LIMIT_EXCEEDED');
  assert.equal(resApp.body.details.requiredPlan, 'BASIC');
  assert.equal(resApp.body.details.currentUsage, 30);

  // Unknown 500 error masks internal DB message
  const res500 = createMockRes();
  errorHandler(new Error('MongoServerError: topology destroyed'), req, res500, () => {});
  assert.equal(res500.statusCode, 500);
  assert.equal(res500.body.category, 'SYSTEM');
  assert.doesNotMatch(res500.body.message, /MongoServerError/);
  assert.equal(res500.body.requestId, 'req_test123');
});

test('denyWithDiagnostic separates SUBSCRIPTION (with safe publicDetails) from AUTHORIZATION (no internal leaks)', () => {
  const req = { method: 'POST', originalUrl: '/api/products', requestId: 'req_sub1' };

  const resSub = createMockRes();
  denyWithDiagnostic(resSub, {
    status: 403,
    code: AUTH_DENIAL_CODES.FEATURE_NOT_INCLUDED,
    message: 'AI Product Studio is available on the PRO plan.',
    req,
    details: { internalSecret: 'do-not-expose' },
    publicDetails: { featureKey: 'aiProductStudio', requiredPlan: 'PRO', upgradeRequired: true },
  });
  assert.equal(resSub.statusCode, 403);
  assert.equal(resSub.body.category, 'SUBSCRIPTION');
  assert.equal(resSub.body.details.requiredPlan, 'PRO');
  assert.equal(resSub.body.details.internalSecret, undefined);

  const resRbac = createMockRes();
  denyWithDiagnostic(resRbac, {
    status: 403,
    code: AUTH_DENIAL_CODES.MISSING_PERMISSION,
    message: 'You do not have permission to perform this action.',
    req,
    details: { requiredPerm: 'product:delete', role: 'SALES_ATTENDANT' },
  });
  assert.equal(resRbac.statusCode, 403);
  assert.equal(resRbac.body.category, 'AUTHORIZATION');
  assert.equal(resRbac.body.details, undefined);
});

test('featureCatalog resolves usage statuses and minimum required plans dynamically', () => {
  assert.equal(computeUsageStatus(10, 30).status, 'normal');
  assert.equal(computeUsageStatus(25, 30).status, 'approaching');
  assert.equal(computeUsageStatus(30, 30).status, 'reached');
  assert.equal(computeUsageStatus(5, -1).status, 'unlimited');
  assert.equal(computeUsageStatus(0, 0).status, 'restricted');

  const samplePlans = [
    { code: 'FREE', features: { aiProductStudio: false, productCatalogue: false }, limits: { products: 30, stores: 1 } },
    { code: 'BASIC', features: { aiProductStudio: false, productCatalogue: false }, limits: { products: 500, stores: 1 } },
    { code: 'PRO', features: { aiProductStudio: true, productCatalogue: false }, limits: { products: -1, stores: 3 } },
    { code: 'ENTERPRISE', features: { aiProductStudio: true, productCatalogue: true }, limits: { products: -1, stores: -1 } },
  ];

  assert.equal(resolveRequiredPlanForFeature('aiProductStudio', samplePlans), 'PRO');
  assert.equal(resolveRequiredPlanForFeature('productCatalogue', samplePlans), 'ENTERPRISE');
  assert.equal(resolveUpgradePlanForLimit('products', 30, samplePlans), 'BASIC');
  assert.equal(resolveUpgradePlanForLimit('stores', 1, samplePlans), 'PRO');

  const reqMap = buildFeatureRequirementsMap(samplePlans);
  assert.equal(reqMap.aiProductStudio, 'PRO');
  assert.equal(reqMap.productCatalogue, 'ENTERPRISE');
});

test('getNormalizedPublicPlans never leaks MongoDB fields (_id, code, name, etc.) into features or limits', async () => {
  const Plan = require('../src/models/Plan');
  const { getNormalizedPublicPlans, FEATURE_METADATA, LIMIT_METADATA } = require('../src/utils/featureCatalog');
  const origFind = Plan.find;

  Plan.find = () => ({
    sort: () => ({
      lean: async () => [
        {
          _id: '65f000000000000000000001',
          code: 'FREE',
          name: 'Free',
          description: 'Starter tier',
          priceNGN: 0,
          priceUSD: 0,
          interval: 'MONTHLY',
          isActive: true,
          isPublic: true,
          sortOrder: 1,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          __v: 0,
          features: { warehouseManagement: false },
          limits: { products: 40 },
        },
        {
          _id: '65f000000000000000000002',
          code: 'PRO',
          name: 'Professional',
          priceNGN: 8500,
          isActive: true,
          isPublic: true,
          sortOrder: 3,
          features: { advancedReports: true, aiProductStudio: true },
          limits: { stores: 5 },
        },
      ],
    }),
  });

  try {
    const plans = await getNormalizedPublicPlans();
    assert.equal(plans.length, 2);

    const allowedFeatureKeys = new Set(Object.keys(FEATURE_METADATA));
    const allowedLimitKeys = new Set(Object.keys(LIMIT_METADATA));

    for (const p of plans) {
      for (const [k, v] of Object.entries(p.features)) {
        assert.ok(allowedFeatureKeys.has(k), `Unexpected non-feature key leaked into plan.features: ${k}`);
        assert.equal(typeof v, 'boolean', `Feature ${k} must be boolean`);
      }
      for (const [k, v] of Object.entries(p.limits)) {
        assert.ok(allowedLimitKeys.has(k), `Unexpected non-limit key leaked into plan.limits: ${k}`);
        assert.equal(typeof v, 'number', `Limit ${k} must be number`);
      }
      assert.equal(p.features._id, undefined);
      assert.equal(p.features.code, undefined);
      assert.equal(p.features.name, undefined);
    }

    // Verify DB limit overrides are preserved
    assert.equal(plans[0].limits.products, 40);
    assert.equal(plans[1].limits.stores, 5);
  } finally {
    Plan.find = origFind;
  }
});
