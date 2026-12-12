const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluateCartPure, getDefaultSettings } = require('../src/services/pricingEngineService');
const {
  PlatformRoles,
  PlatformPermissions,
  Roles,
  Permissions,
  RolePermissions,
} = require('../src/config/roles');

const BIZ_ID = '65f000000000000000000001';
const STORE_A = '65f000000000000000000011';
const STORE_B = '65f000000000000000000012';
const PROD_1 = '65f000000000000000000101';

const sampleProduct = {
  _id: PROD_1,
  businessId: BIZ_ID,
  sku: 'CEMENT-50KG',
  name: 'Portland Cement 50kg',
  category: 'Building Materials',
  unitPrice: 10000,
  costPrice: 8000,
  taxRate: 0,
  unitOfMeasure: 'Bag',
};

const sampleProfile = {
  productId: PROD_1,
  standardPrice: 10000,
  minSellingPrice: 9000,
  negotiationModeOverride: 'INHERIT',
};

test('Negotiation Modes & Unauthorized Override Protection', () => {
  const attendant = { _id: 'u-att', role: Roles.SALES_ATTENDANT, permissions: RolePermissions[Roles.SALES_ATTENDANT] };
  const manager = { _id: 'u-mgr', role: Roles.SALES_MANAGER, permissions: RolePermissions[Roles.SALES_MANAGER] };

  // 1. DISABLED mode blocks any override even by sales attendant
  const disabledSettings = getDefaultSettings(BIZ_ID);
  disabledSettings.negotiation.mode = 'DISABLED';
  const disabledRes = evaluateCartPure({
    businessId: BIZ_ID,
    storeId: STORE_A,
    settings: disabledSettings,
    productsById: new Map([[PROD_1, sampleProduct]]),
    productPricingsByProductId: new Map([[PROD_1, sampleProfile]]),
    items: [{ productId: PROD_1, quantity: 1, requestedUnitPrice: 9800, overrideReason: 'Regular customer' }],
    user: attendant,
  });
  assert.equal(disabledRes.summary.requiresApproval, true);
  assert.ok(disabledRes.items[0].violations.some((v) => v.includes('disabled')));

  // 2. CONTROLLED mode: 4% discount (9600) is within SALES_ATTENDANT's 5% limit -> allowed
  const controlledSettings = getDefaultSettings(BIZ_ID);
  controlledSettings.negotiation.mode = 'CONTROLLED';
  const withinLimit = evaluateCartPure({
    businessId: BIZ_ID,
    storeId: STORE_A,
    settings: controlledSettings,
    productsById: new Map([[PROD_1, sampleProduct]]),
    productPricingsByProductId: new Map([[PROD_1, sampleProfile]]),
    items: [{ productId: PROD_1, quantity: 1, requestedUnitPrice: 9600, overrideReason: 'Small bargain' }],
    user: attendant,
  });
  assert.equal(withinLimit.summary.requiresApproval, false);
  assert.equal(withinLimit.items[0].unitPrice, 9600);

  // 3. CONTROLLED mode: 15% discount (8500) exceeds attendant's 5% limit AND breaches minSellingPrice (9000) -> blocked
  const overLimit = evaluateCartPure({
    businessId: BIZ_ID,
    storeId: STORE_A,
    settings: controlledSettings,
    productsById: new Map([[PROD_1, sampleProduct]]),
    productPricingsByProductId: new Map([[PROD_1, sampleProfile]]),
    items: [{ productId: PROD_1, quantity: 1, requestedUnitPrice: 8500, overrideReason: 'Heavy bargain' }],
    user: attendant,
  });
  assert.equal(overLimit.summary.requiresApproval, true);
  assert.ok(overLimit.items[0].violations.length >= 2);

  // 4. Below cost (7500 < 8000) is blocked even for SALES_MANAGER
  const belowCost = evaluateCartPure({
    businessId: BIZ_ID,
    storeId: STORE_A,
    settings: controlledSettings,
    productsById: new Map([[PROD_1, sampleProduct]]),
    productPricingsByProductId: new Map([[PROD_1, sampleProfile]]),
    items: [{ productId: PROD_1, quantity: 1, requestedUnitPrice: 7500, overrideReason: 'Clearance' }],
    user: manager,
  });
  assert.equal(belowCost.summary.requiresApproval, true);
  assert.equal(belowCost.items[0].pricingSnapshot.belowCost, true);
});

test('Approved PricingApproval Token clears approval requirement for matching line & price', () => {
  const attendant = { _id: 'u-att', role: Roles.SALES_ATTENDANT, permissions: RolePermissions[Roles.SALES_ATTENDANT] };
  const validApproval = {
    _id: 'appr-1',
    status: 'APPROVED',
    reviewedBy: 'u-mgr',
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    items: [
      {
        productId: PROD_1,
        variantSku: '',
        unitCode: 'BASE',
        requestedUnitPrice: 8500,
      },
    ],
  };

  const approvedRes = evaluateCartPure({
    businessId: BIZ_ID,
    storeId: STORE_A,
    productsById: new Map([[PROD_1, sampleProduct]]),
    productPricingsByProductId: new Map([[PROD_1, sampleProfile]]),
    items: [{ productId: PROD_1, quantity: 1, requestedUnitPrice: 8500, overrideReason: 'Manager approved' }],
    user: attendant,
    approval: validApproval,
  });

  assert.equal(approvedRes.summary.requiresApproval, false);
  assert.equal(approvedRes.items[0].pricingSnapshot.approvalId, 'appr-1');
  assert.equal(approvedRes.items[0].pricingSnapshot.approvedBy, 'u-mgr');

  // Expired approval must NOT authorize the override
  const expiredApproval = { ...validApproval, expiresAt: new Date(Date.now() - 1000) };
  const expiredRes = evaluateCartPure({
    businessId: BIZ_ID,
    storeId: STORE_A,
    productsById: new Map([[PROD_1, sampleProduct]]),
    productPricingsByProductId: new Map([[PROD_1, sampleProfile]]),
    items: [{ productId: PROD_1, quantity: 1, requestedUnitPrice: 8500 }],
    user: attendant,
    approval: expiredApproval,
  });
  assert.equal(expiredRes.summary.requiresApproval, true);
});

test('Cost & Margin Confidentiality: stripped for roles without pricing:view_cost', () => {
  const attendant = { _id: 'u-att', role: Roles.SALES_ATTENDANT, permissions: RolePermissions[Roles.SALES_ATTENDANT] };
  const financeMgr = { _id: 'u-fin', role: Roles.FINANCE_MANAGER, permissions: RolePermissions[Roles.FINANCE_MANAGER] };

  const attRes = evaluateCartPure({
    businessId: BIZ_ID,
    productsById: new Map([[PROD_1, sampleProduct]]),
    items: [{ productId: PROD_1, quantity: 2 }],
    user: attendant,
  });
  assert.equal(attRes.items[0].costPrice, undefined);
  assert.equal(attRes.items[0].marginAmount, undefined);
  assert.equal(attRes.summary.costTotal, undefined);
  assert.equal(attRes.summary.canViewCost, false);

  const finRes = evaluateCartPure({
    businessId: BIZ_ID,
    productsById: new Map([[PROD_1, sampleProduct]]),
    items: [{ productId: PROD_1, quantity: 2 }],
    user: financeMgr,
  });
  assert.equal(finRes.items[0].costPrice, 8000);
  assert.equal(finRes.items[0].marginAmount, 4000);
  assert.equal(finRes.summary.costTotal, 16000);
  assert.equal(finRes.summary.canViewCost, true);
});

test('Store Isolation: store-scoped price list only applies to its assigned store', () => {
  const storeAList = {
    _id: 'pl-store-a',
    name: 'Branch A Special',
    code: 'BRANCH_A',
    storeIds: [STORE_A],
    isDefault: true,
    isActive: true,
  };
  const productPrices = new Map([
    [
      PROD_1,
      [{ productId: PROD_1, priceListId: 'pl-store-a', storeId: STORE_A, variantSku: '', unitCode: 'BASE', unitPrice: 9200, isActive: true }],
    ],
  ]);

  const resA = evaluateCartPure({
    businessId: BIZ_ID,
    storeId: STORE_A,
    priceLists: [storeAList],
    productsById: new Map([[PROD_1, sampleProduct]]),
    productPricesByProductId: productPrices,
    items: [{ productId: PROD_1, quantity: 1 }],
  });
  assert.equal(resA.items[0].unitPrice, 9200);

  const resB = evaluateCartPure({
    businessId: BIZ_ID,
    storeId: STORE_B,
    priceLists: [storeAList],
    productsById: new Map([[PROD_1, sampleProduct]]),
    productPricesByProductId: productPrices,
    items: [{ productId: PROD_1, quantity: 1 }],
  });
  assert.equal(resB.items[0].unitPrice, 10000); // Store B does NOT receive Store A's list
});

test('Historical Pricing Snapshot Immutability: later product price update does not alter captured snapshot', () => {
  const liveProduct = { ...sampleProduct };
  const res = evaluateCartPure({
    businessId: BIZ_ID,
    productsById: new Map([[PROD_1, liveProduct]]),
    items: [{ productId: PROD_1, quantity: 2 }],
  });
  const frozenSnapshot = JSON.parse(JSON.stringify(res.items[0].pricingSnapshot));

  // Mutate product price afterwards
  liveProduct.unitPrice = 15000;
  assert.equal(frozenSnapshot.finalUnitPrice, 10000);
  assert.equal(frozenSnapshot.standardUnitPrice, 10000);
});

test('RBAC & Platform Admin Isolation: PlatformPermissions never include business pricing permissions', () => {
  const platformPerms = Object.values(PlatformPermissions);
  for (const p of platformPerms) {
    assert.ok(!p.startsWith('pricing:'), `PlatformPermissions must not contain ${p}`);
  }
  assert.ok(!RolePermissions[PlatformRoles.PLATFORM_ADMIN]);
  assert.ok(!RolePermissions[PlatformRoles.PLATFORM_SUPER_ADMIN]);

  // Verify granular business role assignments
  assert.ok(RolePermissions[Roles.BUSINESS_OWNER].includes(Permissions.PRICING_APPROVE));
  assert.ok(RolePermissions[Roles.SALES_MANAGER].includes(Permissions.PRICING_APPROVE));
  assert.ok(!RolePermissions[Roles.SALES_ATTENDANT].includes(Permissions.PRICING_APPROVE));
  assert.ok(!RolePermissions[Roles.SALES_ATTENDANT].includes(Permissions.PRICING_VIEW_COST));
  assert.ok(RolePermissions[Roles.FINANCE_MANAGER].includes(Permissions.PRICING_VIEW_COST));
});
