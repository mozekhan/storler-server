// utils/featureCatalog.js
// Canonical metadata for Storler subscription features and usage limits.
// Minimum plans are resolved dynamically from live Plan documents with planDefaults fallback.

const Plan = require('../models/Plan');
const { PLANS_BY_CODE: PLAN_DEFAULTS, mergePlanEntitlements } = require('../config/planDefaults');

const FEATURE_METADATA = {
  warehouseManagement: {
    label: 'Warehouse & Stock Release',
    shortDescription: 'Manage warehouse stock releases, bin locations, and partial dispatch tracking.',
    benefits: [
      'Track partial and full stock releases with QR verification',
      'Organize warehouse aisles, shelves, and bin locations',
    ],
  },
  multiStore: {
    label: 'Multi-Store Operations',
    shortDescription: 'Operate multiple store branches from one unified business account.',
    benefits: [
      'Switch seamlessly between branches in real time',
      'Compare sales and inventory across every location',
    ],
  },
  advancedReports: {
    label: 'Advanced Business Reports & BI',
    shortDescription: 'Unlock 22+ business intelligence reports, AI adviser insights, and PDF/Excel exports.',
    benefits: [
      'Analyze profit margins, top products, and branch performance',
      'Export executive reports to PDF, CSV, and Excel',
    ],
  },
  customProductFields: {
    label: 'Custom Product Fields',
    shortDescription: 'Tailor your product catalogue with industry-specific attributes and fields.',
    benefits: [
      'Add custom attributes like expiry date, batch, size, or serial number',
      'Standardize product data entry across your team',
    ],
  },
  customPricing: {
    label: 'Universal Pricing Engine',
    shortDescription: 'Configure retail/wholesale price lists, quantity tiers, negotiation rules, and customer contracts.',
    benefits: [
      'Automate bulk discounts, promotions, and customer-specific pricing',
      'Control cashier price overrides with manager approvals',
    ],
  },
  aiProductStudio: {
    label: 'AI Product Studio',
    shortDescription: 'Transform ordinary product photos into studio-grade marketing visuals with AI.',
    benefits: [
      'Clean backgrounds, studio lighting, and advert poster styles in seconds',
      'Boost catalogue and storefront conversion with crisp product imagery',
    ],
  },
  enterpriseDashboard: {
    label: 'Enterprise Web Portal',
    shortDescription: 'Access the full desktop Enterprise Web Dashboard for multi-branch oversight.',
    benefits: [
      'Manage businesses, stores, staff, accounting, and BI from any browser',
      'Centralize catalogues, quotations, and audit logs across branches',
    ],
  },
  productCatalogue: {
    label: 'Branded Product Catalogues',
    shortDescription: 'Build and share interactive digital product catalogues with your customers.',
    benefits: [
      'Generate shareable customer links populated with live store pricing',
      'Customize layouts and branding to match your business identity',
    ],
  },
  cataloguePdfExport: {
    label: 'Catalogue PDF Export',
    shortDescription: 'Export print-ready branded PDF catalogues for WhatsApp, email, and offline sales.',
    benefits: [
      'Download high-resolution multi-page PDF catalogues',
      'Share professional price lists with wholesale buyers instantly',
    ],
  },
  quotationManagement: {
    label: 'Quotation Management',
    shortDescription: 'Create, share, track, and convert customer quotations into completed sales.',
    benefits: [
      'Send branded digital quotes with expiry tracking and approval links',
      'Convert accepted quotations directly into sales transactions',
    ],
  },
  quotationPdfExport: {
    label: 'Quotation PDF Export',
    shortDescription: 'Generate downloadable PDF quotations with your business and store branding.',
    benefits: [
      'Deliver formal PDF proposals ready for procurement sign-off',
      'Keep pricing snapshots consistent from quote to invoice',
    ],
  },
  customDocumentTemplates: {
    label: 'Document Design Studio',
    shortDescription: 'Design custom templates for catalogues, quotations, and branded business documents.',
    benefits: [
      'Customize headers, colors, watermarks, and document typography',
      'Reuse approved brand templates across every store',
    ],
  },
  apiAccess: {
    label: 'API Access',
    shortDescription: 'Connect Storler programmatically to external ERP and e-commerce workflows.',
    benefits: ['Enterprise programmatic integration support'],
  },
  dataExport: {
    label: 'Full Business & Store Data Export',
    shortDescription: 'Export complete business or store records in PDF, Excel (.xlsx), and CSV formats.',
    benefits: [
      'Download multi-sheet Excel workbooks, formatted PDFs, and CSV bundles',
      'Export entire business or individual store data with date-range filtering',
    ],
  },
  barcodeConfiguration: {
    label: 'Barcode Configuration & Label Printing',
    shortDescription: 'Configure barcode formats, regenerate product barcodes, and print individual or bulk barcode labels.',
    benefits: [
      'Print custom-sized thermal labels and A4 barcode sticker sheets',
      'Configure Code 128 or QR label formats and batch-print product labels',
    ],
  },
};

const LIMIT_METADATA = {
  businesses: {
    label: 'Businesses',
    singular: 'business',
    plural: 'businesses',
    upgradeHint: 'Upgrade to manage multiple independent businesses under one account.',
  },
  stores: {
    label: 'Stores',
    singular: 'store',
    plural: 'stores',
    upgradeHint: 'Manage multiple business locations from one account by upgrading your plan.',
  },
  products: {
    label: 'Products',
    singular: 'product',
    plural: 'products',
    upgradeHint: 'Upgrade your plan to expand your product catalogue without limits.',
  },
  categories: {
    label: 'Categories',
    singular: 'category',
    plural: 'categories',
    upgradeHint: 'Upgrade to organize your inventory with unlimited product categories.',
  },
  staff: {
    label: 'Staff Members',
    singular: 'staff member',
    plural: 'staff members',
    upgradeHint: 'Bring more of your team onto Storler with a plan that supports additional staff.',
  },
  warehouses: {
    label: 'Warehouses',
    singular: 'warehouse',
    plural: 'warehouses',
    upgradeHint: 'Upgrade to unlock dedicated warehouse locations and stock release workflows.',
  },
  customers: {
    label: 'Customers',
    singular: 'customer',
    plural: 'customers',
    upgradeHint: 'Upgrade to grow your customer directory and track unlimited credit accounts.',
  },
  transactionDays: {
    label: 'Transaction History (Days)',
    singular: 'day of history',
    plural: 'days of history',
    upgradeHint: 'Upgrade to access unlimited historical transaction records.',
  },
  aiEnhancementsPerMonth: {
    label: 'Monthly AI Enhancements',
    singular: 'AI enhancement',
    plural: 'AI enhancements',
    upgradeHint: 'Upgrade for higher monthly AI Product Studio image enhancement quotas.',
  },
  cataloguesPerMonth: {
    label: 'Monthly Catalogues',
    singular: 'catalogue',
    plural: 'catalogues',
    upgradeHint: 'Upgrade to Enterprise for unlimited branded product catalogues.',
  },
  quotationsPerMonth: {
    label: 'Monthly Quotations',
    singular: 'quotation',
    plural: 'quotations',
    upgradeHint: 'Upgrade to Enterprise for unlimited customer quotations.',
  },
  documentStorageMB: {
    label: 'Document Storage (MB)',
    singular: 'MB',
    plural: 'MB',
    upgradeHint: 'Upgrade to increase cloud storage for catalogues, quotes, and receipts.',
  },
};

function toPlainMap(val) {
  if (!val) return {};
  if (val instanceof Map) return Object.fromEntries(val.entries());
  if (typeof val.toObject === 'function') return val.toObject();
  return { ...val };
}

/**
 * Fetch active public plans merged with canonical defaults, ordered by sortOrder / priceNGN.
 */
async function getNormalizedPublicPlans() {
  let dbPlans = [];
  try {
    dbPlans = await Plan.find({ isActive: true, isPublic: true })
      .sort({ sortOrder: 1, priceNGN: 1 })
      .lean();
  } catch {
    dbPlans = [];
  }

  if (!dbPlans.length) {
    return Object.entries(PLAN_DEFAULTS)
      .map(([code, def]) => ({
        code,
        name: def.name,
        description: def.description,
        priceNGN: def.priceNGN,
        priceUSD: def.priceUSD,
        interval: 'MONTHLY',
        trialDays: def.trialDays,
        sortOrder: def.sortOrder,
        isHighlighted: code === 'PRO',
        features: { ...def.features },
        limits: { ...def.limits },
      }))
      .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
  }

  return dbPlans.map((p) => {
    const code = String(p.code || '').toUpperCase();
    const def = PLAN_DEFAULTS[code];
    const merged = mergePlanEntitlements(
      code,
      {},
      toPlainMap(p.features),
      {},
      toPlainMap(p.limits),
    );

    // Strictly whitelist canonical feature & limit keys so MongoDB fields (_id, code, name, etc.) can never leak
    const cleanFeatures = {};
    for (const key of Object.keys(FEATURE_METADATA)) {
      cleanFeatures[key] = merged.features?.[key] === true;
    }

    const cleanLimits = {};
    for (const key of Object.keys(LIMIT_METADATA)) {
      const val = merged.limits?.[key];
      cleanLimits[key] = typeof val === 'number' && Number.isFinite(val) ? val : 0;
    }

    return {
      _id: p._id,
      code,
      name: p.name || def?.name || code,
      description: p.description || def?.description || '',
      tagline: p.tagline || '',
      ctaLabel: p.ctaLabel || '',
      priceNGN: Number(p.priceNGN ?? def?.priceNGN ?? 0),
      priceUSD: Number(p.priceUSD ?? def?.priceUSD ?? 0),
      interval: p.interval || def?.interval || 'MONTHLY',
      trialDays: Number(p.trialDays ?? def?.trialDays ?? 0),
      sortOrder: Number(p.sortOrder ?? def?.sortOrder ?? 0),
      isHighlighted: typeof p.isHighlighted === 'boolean' ? p.isHighlighted : code === 'PRO',
      features: cleanFeatures,
      limits: cleanLimits,
    };
  });
}

const PLAN_TIER_ORDER = { FREE: 1, BASIC: 2, PRO: 3, ENTERPRISE: 4 };

function sortPlansAscending(list = []) {
  return [...list].sort((a, b) => {
    const ao = PLAN_TIER_ORDER[String(a.code || '').toUpperCase()] || a.sortOrder || 99;
    const bo = PLAN_TIER_ORDER[String(b.code || '').toUpperCase()] || b.sortOrder || 99;
    if (ao !== bo) return ao - bo;
    return Number(a.priceNGN || 0) - Number(b.priceNGN || 0);
  });
}

/**
 * Determine the lowest-tier plan that includes a given featureKey.
 */
function resolveRequiredPlanForFeature(featureKey, normalizedPlans) {
  for (const p of sortPlansAscending(normalizedPlans || [])) {
    const feats = toPlainMap(p.features);
    if (feats[featureKey] === true) {
      return p.code;
    }
  }
  // Fallback to canonical defaults sorted strictly by tier hierarchy
  for (const def of sortPlansAscending(Object.values(PLAN_DEFAULTS))) {
    if (def.features?.[featureKey] === true) {
      return def.code;
    }
  }
  return 'PRO';
}

/**
 * Determine the lowest-tier plan that offers a higher limit than currentLimit (or unlimited = -1).
 */
function resolveUpgradePlanForLimit(limitKey, currentLimit, normalizedPlans) {
  for (const p of sortPlansAscending(normalizedPlans || [])) {
    const lims = toPlainMap(p.limits);
    const val = lims[limitKey];
    if (val === -1 || (typeof val === 'number' && val > (currentLimit ?? 0))) {
      return p.code;
    }
  }
  for (const def of sortPlansAscending(Object.values(PLAN_DEFAULTS))) {
    const val = def.limits?.[limitKey];
    if (val === -1 || (typeof val === 'number' && val > (currentLimit ?? 0))) {
      return def.code;
    }
  }
  return 'PRO';
}

/**
 * Build a map of featureKey -> minimum required planCode across all known features.
 */
function buildFeatureRequirementsMap(normalizedPlans) {
  const map = {};
  for (const featureKey of Object.keys(FEATURE_METADATA)) {
    map[featureKey] = resolveRequiredPlanForFeature(featureKey, normalizedPlans);
  }
  return map;
}

/**
 * Compute status & remaining capacity for a usage counter.
 */
function computeUsageStatus(current, limit) {
  if (limit === -1 || limit === null || limit === undefined) {
    return { current, limit: -1, remaining: null, percent: 0, status: 'unlimited' };
  }
  if (limit === 0) {
    return { current, limit: 0, remaining: 0, percent: 100, status: 'restricted' };
  }
  const remaining = Math.max(0, limit - current);
  const percent = Math.min(100, Math.round((current / limit) * 100));
  let status = 'normal';
  if (current >= limit) status = 'reached';
  else if (percent >= 80) status = 'approaching';
  return { current, limit, remaining, percent, status };
}

module.exports = {
  FEATURE_METADATA,
  LIMIT_METADATA,
  getNormalizedPublicPlans,
  resolveRequiredPlanForFeature,
  resolveUpgradePlanForLimit,
  buildFeatureRequirementsMap,
  computeUsageStatus,
};
