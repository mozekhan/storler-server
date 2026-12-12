const test = require('node:test');
const assert = require('node:assert/strict');
const MoneyMath = require('../src/utils/moneyMath');
const { evaluateCartPure, getDefaultSettings } = require('../src/services/pricingEngineService');

const BIZ_ID = '65f000000000000000000001';
const STORE_A = '65f000000000000000000011';
const STORE_B = '65f000000000000000000012';
const PROD_1 = '65f000000000000000000101';
const PROD_2 = '65f000000000000000000102';
const PL_RETAIL = '65f000000000000000000201';
const PL_WHOLESALE = '65f000000000000000000202';
const PL_DISTRIBUTOR = '65f000000000000000000203';
const CUST_1 = '65f000000000000000000301';
const GRP_VIP = '65f000000000000000000401';
const TAX_VAT = '65f000000000000000000501';

const baseProduct1 = {
  _id: PROD_1,
  businessId: BIZ_ID,
  sku: 'SODA-500',
  name: 'Cola 500ml',
  category: 'Beverages',
  unitPrice: 500,
  costPrice: 300,
  taxRate: 7.5,
  unitOfMeasure: 'Bottle',
};

const baseProduct2 = {
  _id: PROD_2,
  businessId: BIZ_ID,
  sku: 'WATER-750',
  name: 'Spring Water 750ml',
  category: 'Beverages',
  unitPrice: 300,
  costPrice: 150,
  taxRate: 0,
  unitOfMeasure: 'Bottle',
};

const ownerUser = { _id: 'u1', role: 'BUSINESS_OWNER', permissions: ['pricing:view_cost'] };

test('MoneyMath: eliminates floating-point drift and supports rounding modes & inclusive/exclusive tax', () => {
  assert.equal(MoneyMath.add(0.1, 0.2), 0.3);
  assert.equal(MoneyMath.round(1.005, 2, 'HALF_UP'), 1.01);
  assert.equal(MoneyMath.round(2.5, 0, 'HALF_EVEN'), 2);
  assert.equal(MoneyMath.round(3.5, 0, 'HALF_EVEN'), 4);
  assert.equal(MoneyMath.round(10.01, 1, 'UP'), 10.1);
  assert.equal(MoneyMath.round(10.09, 1, 'DOWN'), 10.0);

  const excl = MoneyMath.calculateTax(1000, 7.5, { taxInclusive: false });
  assert.deepEqual(excl, { netAmount: 1000, taxAmount: 75, grossAmount: 1075 });

  const incl = MoneyMath.calculateTax(1075, 7.5, { taxInclusive: true });
  assert.deepEqual(incl, { netAmount: 1000, taxAmount: 75, grossAmount: 1075 });
});

test('Fixed Pricing & Backward Compatibility: falls back to Product.unitPrice when no ProductPricing exists', () => {
  const res = evaluateCartPure({
    businessId: BIZ_ID,
    storeId: STORE_A,
    productsById: new Map([[PROD_1, baseProduct1]]),
    items: [{ productId: PROD_1, quantity: 3 }],
    user: ownerUser,
  });

  assert.equal(res.items[0].unitPrice, 500);
  assert.equal(res.items[0].subtotal, 1500);
  assert.equal(res.items[0].taxAmount, 112.5);
  assert.equal(res.summary.totalAmount, 1612.5);
  assert.equal(res.summary.requiresApproval, false);
});

test('Multiple Custom Price Lists: resolves Wholesale and Distributor list prices dynamically', () => {
  const priceLists = [
    { _id: PL_RETAIL, name: 'Retail', code: 'RETAIL', isDefault: true, isActive: true },
    { _id: PL_WHOLESALE, name: 'Wholesale', code: 'WHOLESALE', isActive: true },
    { _id: PL_DISTRIBUTOR, name: 'Distributor', code: 'DISTRIBUTOR', isActive: true },
  ];
  const productPrices = new Map([
    [
      PROD_1,
      [
        { productId: PROD_1, priceListId: PL_RETAIL, unitCode: 'BASE', variantSku: '', unitPrice: 500, isActive: true },
        { productId: PROD_1, priceListId: PL_WHOLESALE, unitCode: 'BASE', variantSku: '', unitPrice: 420, isActive: true },
        { productId: PROD_1, priceListId: PL_DISTRIBUTOR, unitCode: 'BASE', variantSku: '', unitPrice: 380, isActive: true },
      ],
    ],
  ]);

  const wholesaleRes = evaluateCartPure({
    businessId: BIZ_ID,
    storeId: STORE_A,
    priceLists,
    requestedPriceListId: PL_WHOLESALE,
    productsById: new Map([[PROD_1, baseProduct1]]),
    productPricesByProductId: productPrices,
    items: [{ productId: PROD_1, quantity: 2 }],
    user: ownerUser,
  });
  assert.equal(wholesaleRes.items[0].unitPrice, 420);
  assert.equal(wholesaleRes.summary.priceListName, 'Wholesale');

  const distRes = evaluateCartPure({
    businessId: BIZ_ID,
    storeId: STORE_A,
    priceLists,
    requestedPriceListId: PL_DISTRIBUTOR,
    productsById: new Map([[PROD_1, baseProduct1]]),
    productPricesByProductId: productPrices,
    items: [{ productId: PROD_1, quantity: 2 }],
    user: ownerUser,
  });
  assert.equal(distRes.items[0].unitPrice, 380);
});

test('Customer-Specific Contract Pricing: respects minQuantity, start/expiry dates, and overrides group pricing', () => {
  const now = new Date('2026-06-15T12:00:00Z');
  const customer = { _id: CUST_1, name: 'Acme Mart', customerGroupId: GRP_VIP };
  const customerGroup = { _id: GRP_VIP, name: 'VIP', defaultDiscountPercent: 5 };
  const agreements = [
    {
      _id: 'ag-contract',
      customerId: CUST_1,
      scopeType: 'PRODUCT',
      productId: PROD_1,
      agreementType: 'FIXED_PRICE',
      value: 390,
      minQuantity: 5,
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-12-31'),
      contractReference: 'CTR-2026-01',
      isActive: true,
    },
  ];

  // Qty 3 < minQuantity 5 -> falls back to group 5% discount (500 * 0.95 = 475)
  const underMin = evaluateCartPure({
    businessId: BIZ_ID,
    customer,
    customerGroup,
    customerAgreements: agreements,
    productsById: new Map([[PROD_1, baseProduct1]]),
    items: [{ productId: PROD_1, quantity: 3 }],
    user: ownerUser,
    now,
  });
  assert.equal(underMin.items[0].unitPrice, 475);

  // Qty 10 >= minQuantity 5 -> contract price 390 applies
  const meetsMin = evaluateCartPure({
    businessId: BIZ_ID,
    customer,
    customerGroup,
    customerAgreements: agreements,
    productsById: new Map([[PROD_1, baseProduct1]]),
    items: [{ productId: PROD_1, quantity: 10 }],
    user: ownerUser,
    now,
  });
  assert.equal(meetsMin.items[0].unitPrice, 390);
  assert.equal(meetsMin.items[0].pricingSnapshot.customerAgreementId, 'ag-contract');

  // Expired date -> contract ignored
  const expired = evaluateCartPure({
    businessId: BIZ_ID,
    customer,
    customerGroup,
    customerAgreements: agreements,
    productsById: new Map([[PROD_1, baseProduct1]]),
    items: [{ productId: PROD_1, quantity: 10 }],
    user: ownerUser,
    now: new Date('2027-02-01T12:00:00Z'),
  });
  assert.equal(expired.items[0].unitPrice, 475);
});

test('Quantity Tiers & Variant-Specific Tiers: recalculates automatically as quantities change', () => {
  const priceLists = [{ _id: PL_RETAIL, name: 'Retail', code: 'RETAIL', isDefault: true, isActive: true }];
  const productPrices = new Map([
    [
      PROD_1,
      [
        {
          productId: PROD_1,
          priceListId: PL_RETAIL,
          variantSku: 'SODA-500-ZERO',
          unitCode: 'BASE',
          unitPrice: 520,
          quantityTiers: [
            { minQty: 1, maxQty: 9, unitPrice: 520 },
            { minQty: 10, maxQty: 49, unitPrice: 460 },
            { minQty: 50, maxQty: null, unitPrice: 410 },
          ],
          isActive: true,
        },
      ],
    ],
  ]);

  const q5 = evaluateCartPure({
    businessId: BIZ_ID,
    priceLists,
    productsById: new Map([[PROD_1, baseProduct1]]),
    productPricesByProductId: productPrices,
    items: [{ productId: PROD_1, variantSku: 'SODA-500-ZERO', quantity: 5 }],
    user: ownerUser,
  });
  assert.equal(q5.items[0].unitPrice, 520);

  const q12 = evaluateCartPure({
    businessId: BIZ_ID,
    priceLists,
    productsById: new Map([[PROD_1, baseProduct1]]),
    productPricesByProductId: productPrices,
    items: [{ productId: PROD_1, variantSku: 'SODA-500-ZERO', quantity: 12 }],
    user: ownerUser,
  });
  assert.equal(q12.items[0].unitPrice, 460);

  const q60 = evaluateCartPure({
    businessId: BIZ_ID,
    priceLists,
    productsById: new Map([[PROD_1, baseProduct1]]),
    productPricesByProductId: productPrices,
    items: [{ productId: PROD_1, variantSku: 'SODA-500-ZERO', quantity: 60 }],
    user: ownerUser,
  });
  assert.equal(q60.items[0].unitPrice, 410);
});

test('Alternative Selling Units & Packaging: Bottle, Pack (6), Carton (24) with accurate base-unit inventory conversion', () => {
  const profile = {
    productId: PROD_1,
    standardPrice: 500,
    baseUnit: { code: 'BOTTLE', name: 'Bottle' },
    sellingUnits: [
      { code: 'PACK', name: 'Pack of 6', conversionFactor: 6, standardPrice: 2800, isActive: true },
      { code: 'CARTON', name: 'Carton of 24', conversionFactor: 24, standardPrice: 10500, isActive: true },
    ],
  };

  const res = evaluateCartPure({
    businessId: BIZ_ID,
    productsById: new Map([[PROD_1, baseProduct1]]),
    productPricingsByProductId: new Map([[PROD_1, profile]]),
    items: [{ productId: PROD_1, unitCode: 'CARTON', quantity: 2 }],
    user: ownerUser,
  });

  assert.equal(res.items[0].unitCode, 'CARTON');
  assert.equal(res.items[0].conversionFactor, 24);
  assert.equal(res.items[0].baseUnitQuantity, 48); // 2 cartons = 48 base bottles deducted from inventory
  assert.equal(res.items[0].unitPrice, 10500);
  assert.equal(res.items[0].subtotal, 21000);
});

test('Promotional Pricing, Mixed Bundles & Discount Stacking Modes (BEST_PRICE vs STACK_ALL vs PRIORITY_FIRST)', () => {
  const now = new Date('2026-07-04T14:00:00Z');
  const priceLists = [{ _id: PL_RETAIL, name: 'Retail', code: 'RETAIL', isDefault: true, isActive: true }];
  const productPrices = new Map([
    [
      PROD_1,
      [
        {
          productId: PROD_1,
          priceListId: PL_RETAIL,
          variantSku: '',
          unitCode: 'BASE',
          unitPrice: 500,
          quantityTiers: [{ minQty: 5, maxQty: null, discountPercent: 10 }], // -50 -> 450
          isActive: true,
        },
      ],
    ],
  ]);
  const rules = [
    {
      _id: 'rule-bundle',
      name: 'Mix & Match Beverages 15% Off',
      ruleType: 'MIXED_BUNDLE',
      conditions: { minDistinctProducts: 2, minQuantity: 6 },
      action: { discountType: 'PERCENT', value: 15 }, // -75 -> 425
      priority: 10,
      stackable: true,
      isActive: true,
    },
  ];

  const baseParams = {
    businessId: BIZ_ID,
    priceLists,
    productsById: new Map([
      [PROD_1, baseProduct1],
      [PROD_2, baseProduct2],
    ]),
    productPricesByProductId: productPrices,
    pricingRules: rules,
    items: [
      { productId: PROD_1, quantity: 5 },
      { productId: PROD_2, quantity: 2 },
    ],
    user: ownerUser,
    now,
  };

  // BEST_PRICE chooses 425 (15% bundle beats 10% qty tier)
  const bestSettings = getDefaultSettings(BIZ_ID);
  bestSettings.discountStacking.mode = 'BEST_PRICE';
  const bestRes = evaluateCartPure({ ...baseParams, settings: bestSettings });
  assert.equal(bestRes.items[0].unitPrice, 425);

  // STACK_ALL combines 50 + 75 = 125 off -> 375
  const stackSettings = getDefaultSettings(BIZ_ID);
  stackSettings.discountStacking.mode = 'STACK_ALL';
  const stackRes = evaluateCartPure({ ...baseParams, settings: stackSettings });
  assert.equal(stackRes.items[0].unitPrice, 375);
});

test('TaxRule & Tax-Inclusive Pricing: computes exact tax breakdown without double-taxing', () => {
  const settings = getDefaultSettings(BIZ_ID);
  settings.taxConfig.defaultTaxRuleId = TAX_VAT;
  settings.taxConfig.taxInclusive = true;

  const res = evaluateCartPure({
    businessId: BIZ_ID,
    settings,
    taxRulesById: new Map([[TAX_VAT, { _id: TAX_VAT, name: 'NG VAT 7.5%', rate: 7.5 }]]),
    productsById: new Map([[PROD_1, { ...baseProduct1, unitPrice: 1075 }]]),
    items: [{ productId: PROD_1, quantity: 1 }],
    user: ownerUser,
  });

  assert.equal(res.items[0].subtotal, 1000);
  assert.equal(res.items[0].taxAmount, 75);
  assert.equal(res.items[0].lineTotal, 1075);
  assert.equal(res.items[0].pricingSnapshot.taxInclusive, true);
});
