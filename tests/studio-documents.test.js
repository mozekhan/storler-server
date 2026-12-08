const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');

const CloudinaryService = require('../src/services/cloudinaryService');
const {
  ENHANCEMENT_STYLES,
  CATEGORY_PROFILES,
  resolveCategoryProfile,
  resolveEffectiveStyle,
} = require('../src/services/aiProductStudioService');
const AIProductStudioService = require('../src/services/aiProductStudioService');
const {
  computeQuotationTotals,
  ALLOWED_TRANSITIONS,
} = require('../src/services/quotationService');
const { PLANS } = require('../src/scripts/seed-plans');
const { Permissions, RolePermissions, Roles } = require('../src/config/roles');
const { renderPdfToBuffer, formatMoney } = require('../src/utils/documentPdfHelpers');

test('CloudinaryService validates tenant ownership, signing, and image dimensions', async () => {
  assert.doesNotThrow(() =>
    CloudinaryService.assertTenantOwnership(
      'storler/tenants/biz123/stores/s1/products/p1/original/abc',
      'biz123',
    ),
  );

  assert.throws(
    () =>
      CloudinaryService.assertTenantOwnership(
        'storler/tenants/biz999/stores/s1/products/p1/original/abc',
        'biz123',
      ),
    /Unauthorized image asset access across tenant boundary/,
  );

  const sig = CloudinaryService.signParams({ folder: 'a', timestamp: 1700000000 }, 'secret');
  assert.equal(typeof sig, 'string');
  assert.equal(sig.length, 40);

  await assert.rejects(
    () => CloudinaryService.validateAndInspectImage(Buffer.alloc(0), 'image/png', 'empty.png'),
    /empty or missing/,
  );

  await assert.rejects(
    () => CloudinaryService.validateAndInspectImage(Buffer.from('abc'), 'application/pdf', 'doc.pdf'),
    /Unsupported image format/,
  );

  const validPng = await sharp({
    create: { width: 450, height: 450, channels: 3, background: { r: 220, g: 120, b: 80 } },
  })
    .png()
    .toBuffer();

  const inspected = await CloudinaryService.validateAndInspectImage(validPng, 'image/png', 'item.png');
  assert.equal(inspected.width, 450);
  assert.equal(inspected.height, 450);
  assert.equal(inspected.format, 'png');
});

test('AIProductStudioService enforces 12 category profiles and regulated lifestyle guardrails', async () => {
  assert.equal(Object.keys(CATEGORY_PROFILES).length, 12);
  assert.equal(ENHANCEMENT_STYLES[0], 'AUTO STUDIO');

  const pharma = resolveCategoryProfile('Pharmaceuticals', 'Paracetamol 500mg Box', '');
  assert.equal(pharma.key, 'PHARMACEUTICALS_HEALTHCARE');
  assert.equal(pharma.lifestyleAllowed, false);

  const styleAttempt = resolveEffectiveStyle('LIFESTYLE', pharma);
  assert.equal(styleAttempt.effectiveStyle, 'CLEAN WHITE');
  assert.equal(styleAttempt.styleOverridden, true);

  const cosmetics = resolveCategoryProfile('Cosmetics', 'Shea Glow Serum', '');
  assert.equal(cosmetics.key, 'COSMETICS_SKINCARE');
  assert.equal(resolveEffectiveStyle('LIFESTYLE', cosmetics).effectiveStyle, 'LIFESTYLE');

  const sampleImg = await sharp({
    create: { width: 500, height: 500, channels: 3, background: { r: 100, g: 160, b: 200 } },
  })
    .png()
    .toBuffer();

  const studioBuf = await AIProductStudioService.buildLocalStudioBuffer(sampleImg, cosmetics, 'PREMIUM STUDIO');
  const outMeta = await sharp(studioBuf).metadata();
  assert.equal(outMeta.width, 1200);
  assert.equal(outMeta.height, 1200);
  assert.equal(outMeta.format, 'png');
});

test('Subscription plans gate AI Product Studio on PRO+ENTERPRISE and Documents on ENTERPRISE only', () => {
  const byCode = Object.fromEntries(PLANS.map((p) => [p.code, p]));
  assert.equal(byCode.FREE.features.aiProductStudio, false);
  assert.equal(byCode.BASIC.features.aiProductStudio, false);
  assert.equal(byCode.PRO.features.aiProductStudio, true);
  assert.equal(byCode.ENTERPRISE.features.aiProductStudio, true);
  assert.ok(byCode.ENTERPRISE.limits.aiEnhancementsPerMonth > byCode.PRO.limits.aiEnhancementsPerMonth);

  for (const lower of ['FREE', 'BASIC', 'PRO']) {
    assert.equal(byCode[lower].features.productCatalogue, false);
    assert.equal(byCode[lower].features.quotationManagement, false);
  }
  assert.equal(byCode.ENTERPRISE.features.productCatalogue, true);
  assert.equal(byCode.ENTERPRISE.features.cataloguePdfExport, true);
  assert.equal(byCode.ENTERPRISE.features.quotationManagement, true);
  assert.equal(byCode.ENTERPRISE.features.quotationPdfExport, true);

  assert.ok(RolePermissions[Roles.ADMIN].includes(Permissions.QUOTATION_CONVERT));
  assert.ok(RolePermissions[Roles.SALES_MANAGER].includes(Permissions.CATALOGUE_CREATE));
});

test('Quotation totals calculator and lifecycle transition rules are deterministic', () => {
  const totals = computeQuotationTotals({
    items: [
      { name: 'LED Lamp', quantity: 2, unitPrice: 10000, discountType: 'PERCENT', discountValue: 10, taxRate: 7.5 },
      { name: 'Surge Protector', quantity: 1, unitPrice: 5000, discountType: 'FIXED', discountValue: 500, taxRate: 0 },
    ],
    discountType: 'FIXED',
    discountValue: 1000,
    deliveryFee: 1500,
    additionalCharges: 250,
  });

  // Item1: sub 20000 - 2000 = 18000, tax 7.5% = 1350 -> 19350
  // Item2: sub 5000 - 500 = 4500, tax 0 -> 4500
  // Subtotal = 25000, itemDiscounts = 2500 + docDiscount 1000 = 3500
  // Tax = 1350, Delivery = 1500, Additional = 250
  // Total = 25000 - 3500 + 1350 + 1500 + 250 = 24600
  assert.equal(totals.subtotal, 25000);
  assert.equal(totals.discountTotal, 3500);
  assert.equal(totals.taxTotal, 1350);
  assert.equal(totals.totalAmount, 24600);

  assert.throws(() => computeQuotationTotals({ items: [] }), /At least one line item/);
  assert.throws(() => computeQuotationTotals({ items: [{ name: 'Bad', quantity: 0, unitPrice: 100 }] }), /Invalid quantity/);

  assert.equal(ALLOWED_TRANSITIONS.CONVERTED.length, 0);
  assert.equal(ALLOWED_TRANSITIONS.CANCELLED.length, 0);
  assert.ok(ALLOWED_TRANSITIONS.ACCEPTED.includes('CONVERTED'));
  assert.equal(ALLOWED_TRANSITIONS.REJECTED.includes('CONVERTED'), false);
});

test('Document PDF helper produces valid %PDF binary buffer', async () => {
  const pdfBuf = await renderPdfToBuffer(async (doc) => {
    doc.fontSize(14).text(`Test PDF Total: ${formatMoney(24600, 'NGN')}`, 50, 50);
  });
  assert.ok(Buffer.isBuffer(pdfBuf));
  assert.ok(pdfBuf.subarray(0, 5).toString('utf8') === '%PDF-');
});
