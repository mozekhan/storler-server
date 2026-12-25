const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const {
  resolveReceiptIdentity,
  resolveEffectiveReceiptSettings,
} = require('../src/services/receiptFormatSpec');
const ReceiptPdfService = require('../src/services/receiptPdfService');
const { renderQuotationPdf } = require('../src/services/unifiedDocumentRenderer');
const PaymentService = require('../src/services/paymentService');
const Payment = require('../src/models/Payment');
const SupportService = require('../src/services/supportService');
const SupportTicket = require('../src/models/SupportTicket');
const authController = require('../src/controllers/authController');

// ---------------------------------------------------------------------------
// 1. Unified Receipt Identity & Per-Field Store -> Business Fallback (Phase 2)
// ---------------------------------------------------------------------------
test('resolveReceiptIdentity uses Business name as primary heading and per-field Store -> Business fallback', () => {
  const business = {
    name: 'Acme Global Ventures Ltd',
    tradingName: 'Acme Retail',
    address: '10 HQ Avenue, Abuja',
    phone: '+234-800-000-0001',
    email: 'hq@acme.com',
  };
  const store = {
    name: 'Victoria Island Branch',
    code: 'VI-01',
    phone: '+234-800-999-8888',
    address: '', // Missing on store -> must fall back to Business address
    email: '',   // Missing on store -> must fall back to Business email
  };

  const identity = resolveReceiptIdentity(business, store);

  assert.equal(identity.business.name, 'Acme Global Ventures Ltd');
  assert.equal(identity.store.name, 'Victoria Island Branch');
  assert.equal(identity.store.phone, '+234-800-999-8888');
  assert.equal(identity.store.address, '10 HQ Avenue, Abuja');
  assert.equal(identity.store.email, 'hq@acme.com');
});

test('resolveEffectiveReceiptSettings prioritizes Store receiptSettings over Business settings', () => {
  const settings = resolveEffectiveReceiptSettings(
    { settings: { receiptSettings: { paperSize: '80mm', showQrCode: true, showLogo: true } } },
    { receiptSettings: { paperSize: '58mm', showQrCode: false } },
  );

  assert.equal(settings.paperSize, '58mm');
  assert.equal(settings.showQrCode, false);
  assert.equal(settings.showLogo, true);
});

// ---------------------------------------------------------------------------
// 2. Real PDFKit Receipt Generation in 58mm, 80mm, and A4 (Phase 2)
// ---------------------------------------------------------------------------
test('ReceiptPdfService generates valid PDF buffers for 58mm, 80mm, and A4', async () => {
  const receipt = {
    receiptNumber: 'RCP-2026-0001',
    type: 'SALES',
    createdAt: new Date('2026-12-19T12:00:00Z'),
    receiptData: {
      releaseStatus: 'PARTIALLY_RELEASED',
      customer: { name: 'Ada Lovelace', phone: '+234-801-234-5678' },
      payment: {
        method: 'TRANSFER',
        amountPaid: 45000,
        change: 0,
      },
      items: [
        {
          name: 'Premium Inverter Battery 200Ah Tubular',
          quantity: 2,
          releasedQuantity: 1,
          remainingQuantity: 1,
          unitPrice: 22500,
          total: 45000,
        },
      ],
      totals: {
        subtotal: 45000,
        discount: 0,
        tax: 0,
        total: 45000,
      },
    },
  };
  const business = {
    name: 'Storler Energy Ltd',
    currency: 'NGN',
    address: '15 Marina Road, Lagos',
    phone: '+234-800-111-2222',
  };
  const store = {
    name: 'Ikeja Warehouse',
    code: 'IKJ-02',
  };

  for (const size of ['58mm', '80mm', 'A4']) {
    const result = await ReceiptPdfService.generatePdfBuffer(receipt, {
      business,
      store,
      paperSize: size,
    });
    assert.equal(result.paperSize, size);
    assert.ok(Buffer.isBuffer(result.buffer), `${size} should return a Buffer`);
    assert.ok(result.buffer.length > 500, `${size} PDF should be non-trivial size`);
    assert.equal(result.buffer.subarray(0, 5).toString('ascii'), '%PDF-', `${size} must start with %PDF-`);
  }
});

// ---------------------------------------------------------------------------
// 3. Payment Service Filtering: method, inclusive endDate, escaped search (Phase 1)
// ---------------------------------------------------------------------------
test('PaymentService.getPayments applies method filter, inclusive endDate, and escaped regex search', async () => {
  const originalFind = Payment.find;
  const originalCount = Payment.countDocuments;
  let capturedFilter = null;

  Payment.find = (filter) => {
    capturedFilter = filter;
    return {
      populate() { return this; },
      sort() { return this; },
      skip() { return this; },
      limit() { return this; },
      lean: async () => [],
    };
  };
  Payment.countDocuments = async () => 0;

  try {
    await PaymentService.getPayments({
      businessId: new mongoose.Types.ObjectId().toString(),
      method: 'transfer',
      status: 'completed',
      search: 'PAY-(100)+',
      startDate: '2026-12-01',
      endDate: '2026-12-19',
      page: 1,
      limit: 20,
    });

    assert.equal(capturedFilter.method, 'TRANSFER');
    assert.equal(capturedFilter.status, 'COMPLETED');
    assert.ok(capturedFilter.processedAt.$gte instanceof Date);
    assert.ok(capturedFilter.processedAt.$lte instanceof Date);
    assert.equal(capturedFilter.processedAt.$lte.getUTCHours(), 23);
    assert.equal(capturedFilter.processedAt.$lte.getUTCMinutes(), 59);
    assert.ok(Array.isArray(capturedFilter.$or));
    assert.equal(capturedFilter.$or[0].paymentNumber.$regex, 'PAY-\\(100\\)\\+');
  } finally {
    Payment.find = originalFind;
    Payment.countDocuments = originalCount;
  }
});

// ---------------------------------------------------------------------------
// 4. Quotation PDF with Multiple Terms & Optional Payment Account Details (Phase 3)
// ---------------------------------------------------------------------------
test('renderQuotationPdf renders multiple termsList and optional paymentAccountDetails', async () => {
  const pdf = await renderQuotationPdf({
    business: {
      name: 'Storler Supplies',
      currency: 'NGN',
      address: '22 Broad Street, Lagos',
      phone: '+234-800-222-3333',
      email: 'sales@storler.com',
    },
    store: { name: 'Main Branch' },
    quotation: {
      quotationNumber: 'QT-2026-0099',
      title: 'Office Equipment Supply',
      status: 'SENT',
      createdAt: new Date('2026-12-19T00:00:00Z'),
      validUntil: new Date('2026-12-30T00:00:00Z'),
      customer: { name: 'Apex Corp', phone: '+234-802-000-0000' },
      items: [
        { name: 'Thermal Printer 80mm', quantity: 3, unitPrice: 55000, lineTotal: 165000 },
      ],
      subtotal: 165000,
      discountTotal: 0,
      taxTotal: 0,
      grandTotal: 165000,
      notes: 'Delivery within 48 hours of confirmation.',
      termsList: [
        '50% upfront payment required before dispatch.',
        'Balance payable upon delivery and inspection.',
        'Prices remain valid for 10 business days.',
      ],
      paymentAccountDetails: {
        bankName: 'GTBank',
        accountName: 'Storler Supplies Ltd',
        accountNumber: '0123456789',
        paymentNote: 'Use quotation number as transfer narration.',
      },
    },
  });

  assert.ok(Buffer.isBuffer(pdf));
  assert.equal(pdf.subarray(0, 5).toString('ascii'), '%PDF-');
  assert.ok(pdf.length > 1000);
});

// ---------------------------------------------------------------------------
// 5. Support Ticket Tenant Isolation (Phase 5)
// ---------------------------------------------------------------------------
test('SupportService.getBusinessTicket strictly scopes query by businessId', async () => {
  const originalFindOne = SupportTicket.findOne;
  let capturedQuery = null;

  SupportTicket.findOne = (query) => {
    capturedQuery = query;
    return {
      populate() { return this; },
      lean: async () => null,
    };
  };

  try {
    const bizA = new mongoose.Types.ObjectId().toString();
    const userA = new mongoose.Types.ObjectId().toString();
    const ticketId = new mongoose.Types.ObjectId().toString();
    await assert.rejects(
      () => SupportService.getBusinessTicket({ businessId: bizA, userId: userA, ticketId }),
      (err) => err.statusCode === 404,
    );
    assert.equal(String(capturedQuery.businessId), bizA);
    assert.equal(String(capturedQuery.createdBy), userA);
    assert.equal(String(capturedQuery._id), ticketId);
  } finally {
    SupportTicket.findOne = originalFindOne;
  }
});

// ---------------------------------------------------------------------------
// 6. Email Verification Token Hashing Security (Phase 6)
// ---------------------------------------------------------------------------
test('Email verification token hash is deterministic SHA-256 and never matches raw token', () => {
  const raw = 'a'.repeat(64);
  const hash1 = authController._hashVerificationToken(raw);
  const hash2 = authController._hashVerificationToken(raw);

  assert.equal(hash1.length, 64);
  assert.equal(hash1, hash2);
  assert.notEqual(hash1, raw);
});
