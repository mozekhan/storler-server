// src/services/receiptFormatSpec.js
// Canonical Receipt Data Structure & Per-Field Store -> Business Fallback Specification.
// Single source of truth consumed by ReceiptService, ReceiptPdfService, Enterprise Web, and Mobile.

const VALID_PAPER_SIZES = new Set(['58mm', '80mm', 'A4']);

function normalizePaperSize(val, fallback = '80mm') {
  const s = String(val || '').trim();
  if (s.toUpperCase() === 'A4') return 'A4';
  if (s.toLowerCase() === '58mm') return '58mm';
  if (s.toLowerCase() === '80mm') return '80mm';
  return VALID_PAPER_SIZES.has(fallback) ? fallback : '80mm';
}

function formatAddress(addr) {
  if (!addr) return '';
  if (typeof addr === 'string') return addr.trim();
  if (typeof addr === 'object') {
    return [addr.street, addr.city, addr.state, addr.zipCode, addr.country]
      .map((p) => String(p || '').trim())
      .filter(Boolean)
      .join(', ');
  }
  return '';
}

function pickNonEmpty(...vals) {
  for (const v of vals) {
    if (v !== undefined && v !== null) {
      const s = String(v).trim();
      if (s.length > 0) return s;
    }
  }
  return '';
}

/**
 * Resolve effective receipt settings with precedence:
 * explicitOverride -> Store.receiptSettings -> Business.settings.receiptSettings -> defaults.
 */
function resolveEffectiveReceiptSettings(business = null, store = null, override = {}) {
  const bizSettings = business?.settings?.receiptSettings || {};
  const storeSettings = store?.receiptSettings || {};
  const ov = override || {};

  const boolVal = (key, def = true) => {
    if (typeof ov[key] === 'boolean') return ov[key];
    if (typeof storeSettings[key] === 'boolean') return storeSettings[key];
    if (typeof bizSettings[key] === 'boolean') return bizSettings[key];
    return def;
  };

  const paperSize = normalizePaperSize(
    ov.paperSize || storeSettings.paperSize || bizSettings.paperSize,
    '80mm',
  );

  const footerText = pickNonEmpty(
    ov.footerText,
    ov.receiptFooter,
    store?.receiptFooter,
    business?.settings?.receiptFooter,
    'Thank you for your business!',
  );

  return {
    paperSize,
    showLogo: boolVal('showLogo', true),
    showQrCode: boolVal('showQrCode', true),
    showCustomerDetails: boolVal('showCustomerDetails', true),
    showTaxBreakdown: boolVal('showTaxBreakdown', true),
    showDiscounts: boolVal('showDiscounts', true),
    footerText,
  };
}

/**
 * Build canonical Business & Store header hierarchy with strict per-field fallback:
 * - Business heading: Business Name ONLY (never duplicated as a separate business contact block)
 * - Store name: Active store name -> Business name if missing
 * - Store address: Active store address -> Business address
 * - Store phone: Active store phone -> Business phone
 * - Store email: Active store email -> Business email
 */
function resolveReceiptIdentity(business = null, store = null, snapshot = null) {
  const snapBiz = snapshot?.business || {};
  const snapStore = snapshot?.store || {};

  const businessName = pickNonEmpty(
    business?.name,
    snapBiz.name,
    snapStore.businessName,
    'Storler Business',
  );

  const storeName = pickNonEmpty(store?.name, snapStore.name, businessName);
  const storeCode = pickNonEmpty(store?.code, snapStore.code);

  const storeAddr = pickNonEmpty(
    formatAddress(store?.address),
    formatAddress(snapStore.address),
    [snapStore.address, snapStore.city, snapStore.state, snapStore.country]
      .filter((x) => x && typeof x === 'string' && x.trim())
      .join(', '),
    formatAddress(business?.address),
    formatAddress(snapBiz.address),
  );

  const storePhone = pickNonEmpty(
    store?.phone,
    snapStore.phone,
    business?.phone,
    snapBiz.phone,
  );

  const storeEmail = pickNonEmpty(
    store?.email,
    snapStore.email,
    business?.email,
    snapBiz.email,
  );

  return {
    business: {
      id: business?._id ? String(business._id) : snapBiz.id || '',
      name: businessName,
      logoUrl: pickNonEmpty(business?.logoUrl, snapBiz.logoUrl),
      registrationNumber: pickNonEmpty(business?.registrationNumber, snapBiz.registrationNumber),
      taxId: pickNonEmpty(business?.documentBranding?.taxId, business?.taxId, snapBiz.taxId),
    },
    store: {
      id: store?._id ? String(store._id) : snapStore.id || '',
      name: storeName,
      code: storeCode,
      businessName,
      address: storeAddr,
      phone: storePhone,
      email: storeEmail,
    },
  };
}

/**
 * Normalize a receipt + populated relations into the unified cross-platform receipt payload.
 */
function buildCanonicalReceipt(receipt = {}, { business = null, store = null, settingsOverride = {} } = {}) {
  const rd = receipt?.receiptData || {};
  const tx = receipt?.transactionId && typeof receipt.transactionId === 'object' ? receipt.transactionId : {};
  const resolvedBiz = business || (receipt?.businessId && typeof receipt.businessId === 'object' ? receipt.businessId : null);
  const resolvedStore = store || (receipt?.storeId && typeof receipt.storeId === 'object' ? receipt.storeId : null);

  const identity = resolveReceiptIdentity(resolvedBiz, resolvedStore, rd);
  const settings = resolveEffectiveReceiptSettings(resolvedBiz, resolvedStore, {
    receiptFooter: rd?.store?.receiptFooter,
    ...(settingsOverride || {}),
  });

  const currency = pickNonEmpty(
    rd.currency,
    resolvedStore?.currency,
    resolvedBiz?.currency,
    'NGN',
  );

  const rawItems = Array.isArray(rd.items) && rd.items.length > 0
    ? rd.items
    : Array.isArray(tx.items)
      ? tx.items
      : [];

  const items = rawItems.map((it) => {
    const qty = Number(it.quantity ?? 1);
    const unitPrice = Number(it.unitPrice ?? it.price ?? 0);
    const total = Number(it.total ?? it.subtotal ?? qty * unitPrice);
    const releasedQty = it.releasedQuantity != null ? Number(it.releasedQuantity) : undefined;
    const remainingQty = it.remainingQuantity != null ? Number(it.remainingQuantity) : undefined;
    return {
      name: it.productName || it.name || it.productId?.name || 'Item',
      sku: it.sku || it.productId?.sku || '',
      quantity: qty,
      unitPrice,
      discount: Number(it.discount ?? 0),
      total,
      ...(releasedQty !== undefined ? { releasedQuantity: releasedQty } : {}),
      ...(remainingQty !== undefined ? { remainingQuantity: remainingQty } : {}),
      ...(it.releasedNow !== undefined ? { releasedNow: Number(it.releasedNow) } : {}),
    };
  });

  const remainingItems = Array.isArray(rd.remainingItems) ? rd.remainingItems : [];
  const totals = {
    subtotal: Number(rd.totals?.subtotal ?? tx.subtotal ?? items.reduce((s, i) => s + i.total, 0)),
    discount: Number(rd.totals?.discount ?? tx.discountTotal ?? 0),
    tax: Number(rd.totals?.tax ?? tx.taxTotal ?? 0),
    total: Number(rd.totals?.total ?? tx.totalAmount ?? 0),
    amountPaid: Number(rd.totals?.amountPaid ?? rd.payment?.amountPaid ?? tx.amountPaid ?? tx.paymentAmount ?? 0),
    change: Number(rd.totals?.change ?? rd.payment?.change ?? tx.changeAmount ?? 0),
  };

  const payment = {
    method: rd.payment?.method || tx.paymentMethod || '',
    status: rd.payment?.status || tx.paymentStatus || '',
    amountPaid: totals.amountPaid,
    change: totals.change,
    reference: rd.payment?.reference || '',
  };

  const customer = rd.customer || (tx.customerInfo ? {
    name: tx.customerInfo.name || '',
    phone: tx.customerInfo.phone || '',
    email: tx.customerInfo.email || '',
  } : null);

  return {
    receiptId: receipt?._id ? String(receipt._id) : '',
    receiptNumber: receipt?.receiptNumber || rd.receiptNumber || '',
    type: String(receipt?.type || rd.type || 'PAYMENT').toUpperCase(),
    transactionNumber: rd.transactionNumber || tx.transactionNumber || '',
    transactionStatus: tx.status || rd.status || '',
    date: rd.date || receipt?.createdAt || tx.createdAt || new Date().toISOString(),
    currency,
    business: identity.business,
    store: {
      ...identity.store,
      receiptFooter: settings.footerText,
    },
    settings,
    cashier: rd.cashier || rd.salesPerson || '',
    customer,
    items,
    remainingItems,
    releaseStatus: rd.releaseStatus || tx.warehouseStatus || '',
    totals,
    payment,
    qrCode: receipt?.qrCode || rd.qrCode || '',
    qrCodeImage: receipt?.qrCodeImage || rd.qrCodeImage || '',
    printed: Boolean(receipt?.printed),
    printCount: Number(receipt?.printCount || 0),
  };
}

module.exports = {
  VALID_PAPER_SIZES,
  normalizePaperSize,
  formatAddress,
  resolveEffectiveReceiptSettings,
  resolveReceiptIdentity,
  buildCanonicalReceipt,
};
