const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const UnifiedDocumentRenderer = require('../src/services/unifiedDocumentRenderer');

function countPdfPages(buffer) {
  const str = buffer.toString('latin1');
  // PDFKit writes "/Type /Page\n" for each page dictionary (and "/Type /Pages" for the parent tree)
  const matches = str.match(/\/Type\s*\/Page\b(?!s)/g);
  return matches ? matches.length : 0;
}

async function makeSampleLogoDataUri() {
  // Generate a 128x128 gradient-like PNG > 1,500 chars base64 to verify full data URI handling
  const buf = await sharp({
    create: {
      width: 128,
      height: 128,
      channels: 4,
      background: { r: 81, g: 69, b: 205, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
  return `data:image/png;base64,${buf.toString('base64')}`;
}

test('Catalogue PDF: cover + 4 items + closing page renders exact 3 pages with zero trailing blank pages', async () => {
  const logoDataUri = await makeSampleLogoDataUri();
  const catalogue = {
    catalogueNumber: 'CAT-2026-000101',
    documentVersion: 2,
    title: 'Storler Enterprise Official Hardware & Electronics Showcase 2026',
    subtitle: 'Wholesale & Retail Price Catalogue with Branch Details',
    currency: 'NGN',
    itemsSnapshot: [
      { sku: 'PRD-001', name: 'Industrial Barcode Scanner Pro', brand: 'Zebra', category: 'POS Hardware', unitPrice: 145000, unitOfMeasure: 'pcs', stockQty: 24, inStock: true, description: 'High-speed wireless 2D scanner with charging cradle.' },
      { sku: 'PRD-002', name: '80mm Thermal Receipt Printer', brand: 'Epson', category: 'POS Hardware', unitPrice: 98500, unitOfMeasure: 'pcs', stockQty: 12, inStock: true, description: 'USB + Bluetooth thermal POS printer.' },
      { sku: 'PRD-003', name: 'Heavy Duty Cash Drawer 5-Bill', brand: 'Star', category: 'POS Hardware', unitPrice: 42000, unitOfMeasure: 'pcs', stockQty: 0, inStock: false, description: 'Steel cash drawer with RJ11 kick port.' },
      { sku: 'PRD-004', name: 'Enterprise Tablet Stand', brand: 'Storler', category: 'POS Hardware', unitPrice: 31500, unitOfMeasure: 'pcs', stockQty: 18, inStock: true, description: '360-degree swivel aluminum counter mount.' },
    ],
    options: { showPrices: true, showSku: true, showStockQty: true, showDescription: true, showImages: false },
  };

  const branding = {
    name: 'Acme Superstores Ltd',
    tradingName: 'Acme Retail & Wholesale',
    logoUrl: logoDataUri,
    slogan: 'Quality Goods, Unbeatable Value Every Single Day',
    description: 'Serving supermarkets, pharmacies, and commercial buyers across Nigeria with reliable stock and fast delivery.',
    address: 'Plot 42 Victoria Island Commercial Avenue, Lagos State, Nigeria',
    phone: '+234 800 123 4567',
    email: 'sales@acmesuperstores.ng',
    website: 'https://acmesuperstores.ng',
    registrationNumber: 'RC-998877',
    taxId: 'TIN-11223344',
    branchName: 'Ikeja Flagship Branch',
    branchCode: 'IKJ-01',
    branchAddress: '18 Allen Avenue, Ikeja, Lagos',
    branchPhone: '+234 809 555 0101',
    branchEmail: 'ikeja@acmesuperstores.ng',
    socialHandles: { instagram: '@acmesuperstores', whatsapp: '+234 809 555 0101' },
  };

  const design = {
    page: { size: 'A4', orientation: 'PORTRAIT', marginTop: 36, marginBottom: 44, marginLeft: 36, marginRight: 36 },
    layout: {
      type: 'TWO_COLUMN',
      columns: 2,
      headerStyle: 'BANNER',
      footerStyle: 'BRANDED',
      logoPosition: 'RIGHT',
      backgroundPattern: 'SUBTLE_GRID',
      showShadows: true,
    },
    sections: {
      showCoverPage: true,
      showClosingPage: true,
      showTableOfContents: true,
      showQrCode: true,
      showPageNumbers: true,
    },
  };

  const buffer = await UnifiedDocumentRenderer.renderCataloguePdf({
    catalogue,
    designConfiguration: design,
    brandingSnapshot: branding,
    publicShareUrl: 'https://enterprise.storler.app/c/sample-token-123',
  });

  assert.ok(Buffer.isBuffer(buffer) && buffer.length > 4000, 'PDF buffer should be non-empty');
  assert.equal(buffer.subarray(0, 5).toString('ascii'), '%PDF-');
  const pages = countPdfPages(buffer);
  assert.equal(pages, 3, `Expected exactly 3 pages (cover + 1 content + closing), got ${pages}`);
});

test('Catalogue PDF: no cover, no closing, 2 items renders exact 1 page', async () => {
  const logoDataUri = await makeSampleLogoDataUri();
  const buffer = await UnifiedDocumentRenderer.renderCataloguePdf({
    catalogue: {
      catalogueNumber: 'CAT-2026-000102',
      title: 'Compact Price List',
      currency: 'NGN',
      itemsSnapshot: [
        { sku: 'A-1', name: 'Item One', category: 'General', unitPrice: 1250000, unitOfMeasure: 'box', stockQty: 5, inStock: true },
        { sku: 'A-2', name: 'Item Two', category: 'General', unitPrice: 540000, unitOfMeasure: 'ctn', stockQty: 9, inStock: true },
      ],
    },
    designConfiguration: {
      layout: { type: 'TABLE', headerStyle: 'STRIPE', logoPosition: 'LEFT' },
      sections: { showCoverPage: false, showClosingPage: false, showPageNumbers: true },
    },
    brandingSnapshot: {
      name: 'Compact Traders',
      logoUrl: logoDataUri,
      branchName: 'Main Store',
    },
  });

  assert.equal(countPdfPages(buffer), 1, 'Expected exactly 1 page with zero blank trailing pages');
});

test('Quotation PDF: single-page quotation with logo, QR, large NGN amounts renders exact 1 page', async () => {
  const logoDataUri = await makeSampleLogoDataUri();
  const buffer = await UnifiedDocumentRenderer.renderQuotationPdf({
    quotation: {
      quotationNumber: 'QT-2026-000045',
      revisionNumber: 1,
      status: 'SENT',
      title: 'Enterprise POS Rollout Supply Proposal',
      currency: 'NGN',
      issueDate: new Date(),
      expiryDate: new Date(Date.now() + 14 * 86400000),
      customerSnapshot: {
        name: 'Chinedu Okafor',
        companyName: 'Zenith Mart Holdings Ltd',
        email: 'procurement@zenithmart.ng',
        phone: '+234 802 111 2233',
        address: '25 Adeola Odeku Street, Victoria Island, Lagos',
      },
      items: [
        { name: 'Enterprise POS Terminal Bundle', sku: 'POS-900', description: 'Includes dual screen, thermal printer & cash drawer', quantity: 10, unitOfMeasure: 'set', unitPrice: 1250000, lineDiscount: 50000, lineTax: 937500, lineTotal: 13387500 },
        { name: 'Cloud Inventory Setup & Training', sku: 'SRV-100', description: 'On-site staff onboarding across 3 branches', quantity: 1, unitOfMeasure: 'pkg', unitPrice: 450000, lineTax: 33750, lineTotal: 483750 },
      ],
      subtotal: 12950000,
      discountTotal: 50000,
      taxTotal: 971250,
      deliveryFee: 25000,
      totalAmount: 13896250,
      notes: 'Prices are valid for 14 business days.',
      termsAndConditions: '50% mobilization upon LPO, 50% balance on delivery and sign-off.',
    },
    designConfiguration: {
      layout: { headerStyle: 'DARK_LUXURY', logoPosition: 'RIGHT', footerStyle: 'DETAILED' },
      sections: { showCoverPage: false, showQrCode: true, showSignatureBlock: true, showPageNumbers: true },
    },
    brandingSnapshot: {
      name: 'Storler Hardware Systems',
      logoUrl: logoDataUri,
      slogan: 'Powering Modern Commerce',
      branchName: 'Abuja Central Hub',
      branchCode: 'ABJ-01',
      branchAddress: 'Plot 12 Wuse II, Abuja',
      branchPhone: '+234 803 000 9999',
      registrationNumber: 'RC-445566',
      taxId: 'TIN-77889900',
    },
    publicShareUrl: 'https://enterprise.storler.app/q/quote-token-456',
  });

  assert.ok(Buffer.isBuffer(buffer) && buffer.length > 4000);
  assert.equal(buffer.subarray(0, 5).toString('ascii'), '%PDF-');
  assert.equal(countPdfPages(buffer), 1, 'Expected exactly 1 page with zero blank trailing pages');
});
