const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PricingEngineService = require('../src/services/pricingEngineService');
const PricingSettings = require('../src/models/PricingSettings');
const InventoryService = require('../src/services/inventoryService');

const BIZ_ID = '507f1f77bcf86cd799439011';
const STORE_A = '507f1f77bcf86cd799439012';
const STORE_B = '507f1f77bcf86cd799439013';
const PROD_1 = '507f1f77bcf86cd799439021';
const LIST_W = '507f1f77bcf86cd799439031';

const baseProduct = {
  _id: PROD_1,
  businessId: BIZ_ID,
  name: 'Bottled Water',
  sku: 'WAT-001',
  category: 'Beverages',
  unitPrice: 500,
  costPrice: 300,
  taxRate: 7.5,
};

const salesAttendant = {
  _id: '507f1f77bcf86cd799439099',
  role: 'SALES_ATTENDANT',
  effectiveBusinessRole: 'SALES_ATTENDANT',
};

test('PricingSettings schema defines monotonic configVersion field', () => {
  const pathDef = PricingSettings.schema.path('configVersion');
  assert.ok(pathDef, 'configVersion path must exist on PricingSettings schema');
  assert.equal(pathDef.options.default, 1);
});

test('Engine enforces ProductPricing.pricingMode = FIXED (ignores lists, tiers & promos)', () => {
  const settings = {
    ...PricingEngineService.getDefaultSettings(BIZ_ID),
    configVersion: 4,
  };
  const res = PricingEngineService.evaluateCartPure({
    settings,
    store: { _id: STORE_A, currency: 'NGN' },
    productsById: new Map([[PROD_1, baseProduct]]),
    productPricingsByProductId: new Map([
      [
        PROD_1,
        {
          productId: PROD_1,
          pricingMode: 'FIXED',
          standardPrice: 500,
          promotionalPrice: { isActive: true, price: 400, label: 'Flash' },
        },
      ],
    ]),
    productPricesByProductId: new Map([
      [
        PROD_1,
        [
          {
            productId: PROD_1,
            priceListId: LIST_W,
            unitCode: 'BASE',
            unitPrice: 420,
            quantityTiers: [{ minQty: 5, unitPrice: 380 }],
          },
        ],
      ],
    ]),
    priceLists: [{ _id: LIST_W, name: 'Wholesale', isActive: true }],
    pricingRules: [],
    customerAgreements: [],
    taxRulesById: new Map(),
    priceListId: LIST_W,
    items: [{ productId: PROD_1, quantity: 10 }],
    user: salesAttendant,
  });

  assert.equal(res.items[0].unitPrice, 500);
  assert.equal(res.items[0].pricingSnapshot.configVersion, 4);
  assert.equal(res.summary.configVersion, 4);
});

test('Engine enforces allowPriceIncrease = false as approval violation', () => {
  const settings = {
    ...PricingEngineService.getDefaultSettings(BIZ_ID),
    negotiation: {
      mode: 'CONTROLLED',
      allowPriceIncrease: false,
      roleLimits: PricingSettings.DEFAULT_ROLE_LIMITS,
    },
  };
  const res = PricingEngineService.evaluateCartPure({
    settings,
    store: { _id: STORE_A, currency: 'NGN' },
    productsById: new Map([[PROD_1, baseProduct]]),
    productPricingsByProductId: new Map(),
    productPricesByProductId: new Map(),
    priceLists: [],
    pricingRules: [],
    customerAgreements: [],
    taxRulesById: new Map(),
    items: [{ productId: PROD_1, quantity: 1, requestedUnitPrice: 650, overrideReason: 'Markup' }],
    user: salesAttendant,
  });

  assert.equal(res.items[0].requiresApproval, true);
  assert.equal(res.summary.requiresApproval, true);
  assert.ok(res.items[0].violations.some((v) => /Increasing price/i.test(v)));
});

test('PricingRule with storeIds restriction does NOT apply when storeId is null or mismatched', () => {
  const settings = PricingEngineService.getDefaultSettings(BIZ_ID);
  const storeRule = {
    _id: '507f1f77bcf86cd799439051',
    name: 'Store A Only 20%',
    ruleType: 'PROMOTION',
    isActive: true,
    storeIds: [STORE_A],
    action: { discountType: 'PERCENT', value: 20 },
  };

  const resNullStore = PricingEngineService.evaluateCartPure({
    settings,
    store: null,
    productsById: new Map([[PROD_1, baseProduct]]),
    productPricingsByProductId: new Map(),
    productPricesByProductId: new Map(),
    priceLists: [],
    pricingRules: [storeRule],
    customerAgreements: [],
    taxRulesById: new Map(),
    items: [{ productId: PROD_1, quantity: 1 }],
    user: salesAttendant,
  });
  assert.equal(resNullStore.items[0].unitPrice, 500);

  const resStoreB = PricingEngineService.evaluateCartPure({
    settings,
    store: { _id: STORE_B, currency: 'NGN' },
    productsById: new Map([[PROD_1, baseProduct]]),
    productPricingsByProductId: new Map(),
    productPricesByProductId: new Map(),
    priceLists: [],
    pricingRules: [storeRule],
    customerAgreements: [],
    taxRulesById: new Map(),
    items: [{ productId: PROD_1, quantity: 1 }],
    user: salesAttendant,
  });
  assert.equal(resStoreB.items[0].unitPrice, 500);
});

test('Quantity tier fallback on BASE unit scales fixed tier unitPrice by conversionFactor for CARTON', () => {
  const settings = PricingEngineService.getDefaultSettings(BIZ_ID);
  const res = PricingEngineService.evaluateCartPure({
    settings,
    store: { _id: STORE_A, currency: 'NGN' },
    productsById: new Map([[PROD_1, baseProduct]]),
    productPricingsByProductId: new Map([
      [
        PROD_1,
        {
          productId: PROD_1,
          pricingMode: 'HYBRID',
          standardPrice: 500,
          sellingUnits: [{ code: 'CARTON', name: 'Carton', conversionFactor: 24, standardPrice: 12000 }],
        },
      ],
    ]),
    productPricesByProductId: new Map([
      [
        PROD_1,
        [
          {
            productId: PROD_1,
            priceListId: null,
            unitCode: 'BASE',
            unitPrice: 500,
            quantityTiers: [{ minQty: 5, unitPrice: 450 }],
          },
        ],
      ],
    ]),
    priceLists: [],
    pricingRules: [],
    customerAgreements: [],
    taxRulesById: new Map(),
    items: [{ productId: PROD_1, unitCode: 'CARTON', quantity: 5 }],
    user: salesAttendant,
  });

  // 450 * 24 = 10800 per carton (not unscaled 450!)
  assert.equal(res.items[0].unitPrice, 10800);
  assert.equal(res.items[0].baseUnitQuantity, 120);
});

test('InventoryService exposes atomic releaseReservedStock for transaction rollback and uses updatePipeline: true', () => {
  assert.equal(typeof InventoryService.reserveStock, 'function');
  assert.equal(typeof InventoryService.releaseReservedStock, 'function');
  assert.equal(typeof InventoryService.releaseStock, 'function');
  const invSrc = fs.readFileSync(
    path.join(__dirname, '../src/services/inventoryService.js'),
    'utf8',
  );
  const matches = invSrc.match(/updatePipeline:\s*true/g) || [];
  assert.equal(matches.length, 2, 'Both pipeline findOneAndUpdate calls must pass updatePipeline: true');
  const Inventory = require('../src/models/Inventory');
  const q = Inventory.findOneAndUpdate(
    { productId: '507f1f77bcf86cd799439011', storeId: '507f1f77bcf86cd799439012', quantity: { $gte: 1 } },
    [{ $set: { quantity: { $subtract: ['$quantity', 1] } } }],
    { new: true, updatePipeline: true },
  );
  assert.equal(Array.isArray(q.getUpdate()), true);
});

test('Pricing routes enforce requireFeature(customPricing) on advanced pricing management endpoints', () => {
  const routesSrc = fs.readFileSync(
    path.join(__dirname, '../src/routes/pricingRoutes.js'),
    'utf8',
  );
  assert.match(routesSrc, /requireFeature\('customPricing'\)/);
  assert.match(routesSrc, /router\.post\('\/price-lists',\s*requireFeature\('customPricing'\)/);
  assert.match(routesSrc, /router\.post\('\/rules',\s*requireFeature\('customPricing'\)/);
  assert.match(routesSrc, /router\.post\(\s*'\/customer-agreements',\s*requireFeature\('customPricing'\)/);
});

test('Generated Storler User Manual PDF exists and has valid PDF header', () => {
  const pdfPath = path.resolve(
    __dirname,
    '../../../storler-public-web/storler-public-web/public/docs/Storler-User-Manual.pdf',
  );
  assert.ok(fs.existsSync(pdfPath), `Expected PDF at ${pdfPath}`);
  const buf = fs.readFileSync(pdfPath);
  assert.ok(buf.length > 50000, `Expected non-trivial illustrated PDF (>50KB), got ${buf.length} bytes`);
  assert.equal(buf.subarray(0, 5).toString('ascii'), '%PDF-');
});
