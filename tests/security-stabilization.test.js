require('dotenv').config();
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-stabilization';
process.env.PLATFORM_JWT_SECRET = process.env.PLATFORM_JWT_SECRET || 'test-platform-jwt-secret-stabilization';
process.env.PLATFORM_JWT_REFRESH_SECRET =
  process.env.PLATFORM_JWT_REFRESH_SECRET || 'test-platform-jwt-refresh-secret-stabilization';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const {
  PlatformRoles,
  Roles,
  Permissions,
  isPlatformSuperAdmin,
  normalizePlatformRole,
  isBusinessOwnerRole,
} = require('../src/config/roles');
const rbacMiddleware = require('../src/middleware/rbac');
const { canAssignRole } = rbacMiddleware;
const storeContext = require('../src/middleware/storeContext');
const tenantScope = require('../src/middleware/tenantScope');
const enterpriseGate = require('../src/middleware/enterpriseGate');
const { requirePlatformRole, requirePlatformPermission } = require('../src/middleware/platformAuth');
const responseCache = require('../src/middleware/responseCache');
const Business = require('../src/models/Business');
const BusinessMembership = require('../src/models/BusinessMembership');
const Store = require('../src/models/Store');
const SubscriptionService = require('../src/services/subscriptionService');
const PlatformAdmin = require('../src/models/PlatformAdmin');

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}

test('Two-domain role separation prevents business owners from assigning or holding platform roles', () => {
  assert.equal(PlatformRoles.PLATFORM_SUPER_ADMIN, 'PLATFORM_SUPER_ADMIN');
  assert.equal(PlatformRoles.PLATFORM_ADMIN, 'PLATFORM_ADMIN');
  assert.equal(Roles.BUSINESS_OWNER, 'BUSINESS_OWNER');

  assert.equal(isPlatformSuperAdmin('PLATFORM_SUPER_ADMIN'), true);
  assert.equal(isPlatformSuperAdmin('PLATFORM_ADMIN'), false);
  assert.equal(normalizePlatformRole('SUPER_ADMIN'), 'PLATFORM_SUPER_ADMIN');
  assert.equal(normalizePlatformRole('ADMIN'), 'PLATFORM_ADMIN');
  assert.equal(isBusinessOwnerRole('BUSINESS_OWNER'), true);
  assert.equal(isBusinessOwnerRole('SALES_ATTENDANT'), false);

  assert.equal(canAssignRole('BUSINESS_OWNER', 'ADMIN'), true);
  assert.equal(canAssignRole('BUSINESS_OWNER', 'PLATFORM_SUPER_ADMIN'), false);
  assert.equal(canAssignRole('BUSINESS_OWNER', 'PLATFORM_ADMIN'), false);
  assert.equal(canAssignRole('ADMIN', 'BUSINESS_OWNER'), false);
});

test('Platform authorization isolates PLATFORM_SUPER_ADMIN from restricted PLATFORM_ADMIN', () => {
  const adminDoc = new PlatformAdmin({
    email: 'pa@storler.com',
    password: 'StrongPassword123!',
    firstName: 'Support',
    lastName: 'Agent',
    role: 'PLATFORM_ADMIN',
    permissions: ['businesses:manage'],
  });
  assert.equal(adminDoc.hasPermission('businesses:manage'), true);
  assert.equal(adminDoc.hasPermission('admins:manage'), false);

  const req = { platformAdmin: adminDoc, method: 'POST', originalUrl: '/api/platform/admins' };
  const res = mockRes();
  let nextCalled = false;
  requirePlatformRole('PLATFORM_SUPER_ADMIN')(req, res, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'INVALID_PLATFORM_ROLE');

  const res2 = mockRes();
  let next2 = false;
  requirePlatformPermission('businesses:manage')(req, res2, () => { next2 = true; });
  assert.equal(next2, true);
});

test('rbacMiddleware accepts both array and vararg signatures and emits MISSING_PERMISSION diagnostic', () => {
  const reqAllowed = {
    user: { _id: 'u1', role: 'SALES_MANAGER', permissions: [Permissions.PRODUCT_READ] },
    method: 'GET',
    originalUrl: '/api/v1/catalogues',
  };
  const res1 = mockRes();
  let next1 = false;
  rbacMiddleware(Permissions.PRODUCT_READ)(reqAllowed, res1, () => { next1 = true; });
  assert.equal(next1, true);

  const res2 = mockRes();
  let next2 = false;
  rbacMiddleware([Permissions.QUOTATION_CONVERT])(reqAllowed, res2, () => { next2 = true; });
  assert.equal(next2, false);
  assert.equal(res2.statusCode, 403);
  assert.equal(res2.body.code, 'MISSING_PERMISSION');
});

test('tenantScope blocks cross-business manipulation even for BUSINESS_OWNER or legacy SUPER_ADMIN', async () => {
  const bizId = new mongoose.Types.ObjectId();
  const userId = new mongoose.Types.ObjectId();

  const origBizFindOne = Business.findOne;
  const origMemFindOne = BusinessMembership.findOne;

  Business.findOne = () => ({
    select: async () => ({ _id: bizId, name: 'Foreign Biz', ownerId: new mongoose.Types.ObjectId() }),
  });
  BusinessMembership.findOne = async () => null;

  try {
    const req = {
      user: { _id: userId, role: 'SUPER_ADMIN', permissions: [] },
      query: { businessId: String(bizId) },
      headers: {},
      method: 'GET',
      originalUrl: '/api/enterprise/overview',
    };
    const res = mockRes();
    let nextCalled = false;
    await tenantScope(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, 'BUSINESS_ACCESS_DENIED');
  } finally {
    Business.findOne = origBizFindOne;
    BusinessMembership.findOne = origMemFindOne;
  }
});

test('storeContext resolves consolidated storeId=all cleanly without CastError or 403', async () => {
  const origStoreFindOne = Store.findOne;
  Store.findOne = () => {
    throw new Error('Should not query Mongo with _id="all"');
  };

  try {
    const req = {
      user: { _id: 'u1', role: 'BUSINESS_OWNER', currentStoreId: new mongoose.Types.ObjectId() },
      businessId: new mongoose.Types.ObjectId(),
      query: { storeId: 'all' },
      headers: { 'x-store-id': String(new mongoose.Types.ObjectId()) },
    };
    const res = mockRes();
    let nextCalled = false;
    await storeContext(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
    assert.equal(req.activeStoreId, null);
    assert.equal(req.consolidatedStoreRequested, true);
  } finally {
    Store.findOne = origStoreFindOne;
  }
});

test('enterpriseGate honors manually granted Enterprise subscription and rejects lower plans cleanly', async () => {
  const origResolve = SubscriptionService.resolveBusinessEntitlements;
  const bizId = new mongoose.Types.ObjectId();

  try {
    SubscriptionService.resolveBusinessEntitlements = async () => ({
      isActive: true,
      planCode: 'ENTERPRISE',
      provider: 'MANUAL',
      isManualGrant: true,
      hasFeature: (k) => k === 'enterpriseDashboard',
      getLimit: () => -1,
    });

    const reqPass = {
      businessId: bizId,
      businessMembership: { role: 'OWNER' },
      user: { _id: 'u1', role: 'BUSINESS_OWNER' },
      method: 'GET',
      originalUrl: '/api/enterprise/staff',
    };
    const resPass = mockRes();
    let nextPass = false;
    await enterpriseGate(reqPass, resPass, () => { nextPass = true; });
    assert.equal(nextPass, true);

    SubscriptionService.resolveBusinessEntitlements = async () => ({
      isActive: true,
      planCode: 'FREE',
      provider: 'MANUAL',
      hasFeature: () => false,
    });
    const resFail = mockRes();
    let nextFail = false;
    await enterpriseGate(reqPass, resFail, () => { nextFail = true; });
    assert.equal(nextFail, false);
    assert.equal(resFail.statusCode, 403);
    assert.equal(resFail.body.code, 'FEATURE_NOT_INCLUDED');
  } finally {
    SubscriptionService.resolveBusinessEntitlements = origResolve;
  }
});

test('responseCache isolates cache keys across businesses', () => {
  responseCache.clearAll();
  const mw = responseCache(60);

  const reqA = { method: 'GET', originalUrl: '/api/enterprise/overview', businessId: 'bizA', user: { _id: 'u1', role: 'BUSINESS_OWNER' } };
  const resA = mockRes();
  mw(reqA, resA, () => resA.json({ success: true, data: { biz: 'A' } }));

  const reqB = { method: 'GET', originalUrl: '/api/enterprise/overview', businessId: 'bizB', user: { _id: 'u1', role: 'BUSINESS_OWNER' } };
  const resB = mockRes();
  let nextB = false;
  mw(reqB, resB, () => { nextB = true; });
  assert.equal(nextB, true, 'Tenant B must not hit Tenant A cached response');
});

test('mergePlanEntitlements guarantees Enterprise catalogue/quotation features and unlimited limits on legacy DB plans', () => {
  const { mergePlanEntitlements } = require('../src/config/planDefaults');
  // Simulate legacy ENTERPRISE Plan doc seeded before catalogues/quotations existed
  const legacyPlanFeatures = {
    enterpriseDashboard: true,
    multiStore: true,
    warehouseManagement: true,
  };
  const legacyPlanLimits = {
    stores: -1,
    products: -1,
  };

  const merged = mergePlanEntitlements(
    'ENTERPRISE',
    legacyPlanFeatures,
    legacyPlanFeatures,
    legacyPlanLimits,
    legacyPlanLimits,
  );

  assert.equal(merged.normalizedCode, 'ENTERPRISE');
  assert.equal(merged.features.productCatalogue, true);
  assert.equal(merged.features.cataloguePdfExport, true);
  assert.equal(merged.features.quotationManagement, true);
  assert.equal(merged.features.quotationPdfExport, true);
  assert.equal(merged.features.aiProductStudio, true);
  assert.equal(merged.limits.cataloguesPerMonth, -1);
  assert.equal(merged.limits.quotationsPerMonth, -1);

  // Non-Enterprise FREE plan must still be denied
  const freeMerged = mergePlanEntitlements('FREE', {}, {}, {}, {});
  assert.equal(freeMerged.features.productCatalogue, false);
  assert.equal(freeMerged.features.quotationManagement, false);
  assert.equal(freeMerged.limits.cataloguesPerMonth, 0);
});
