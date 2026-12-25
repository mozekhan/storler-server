// src/config/planDefaults.js
// Single source of truth for canonical plan definitions, feature aliases,
// and entitlement merging when persisted Plan / Subscription snapshots predate newer features.

const PLANS = [
  {
    code: 'FREE',
    name: 'Free',
    description: 'For individual shop owners and startups.',
    priceNGN: 0,
    priceUSD: 0,
    interval: 'MONTHLY',
    trialDays: 0,
    sortOrder: 1,
    features: {
      warehouseManagement: false,
      multiStore: false,
      advancedReports: false,
      customProductFields: false,
      customPricing: false,
      apiAccess: false,
      enterpriseDashboard: false,
      aiProductStudio: false,
      productCatalogue: false,
      cataloguePdfExport: false,
      quotationManagement: false,
      quotationPdfExport: false,
      customDocumentTemplates: false,
      dataExport: false,
      barcodeConfiguration: false,
    },
    limits: {
      businesses: 1,
      stores: 1,
      products: 30,
      categories: 5,
      staff: 1,
      warehouses: 0,
      customers: 30,
      transactionDays: 30,
      aiEnhancementsPerMonth: 0,
      cataloguesPerMonth: 0,
      quotationsPerMonth: 0,
      documentStorageMB: 0,
    },
  },
  {
    code: 'BASIC',
    name: 'Basic — Business',
    description: 'For growing shops.',
    priceNGN: 3500,
    priceUSD: 5,
    interval: 'MONTHLY',
    trialDays: 14,
    sortOrder: 2,
    features: {
      warehouseManagement: false,
      multiStore: false,
      advancedReports: false,
      customProductFields: false,
      customPricing: false,
      apiAccess: false,
      enterpriseDashboard: false,
      aiProductStudio: false,
      productCatalogue: false,
      cataloguePdfExport: false,
      quotationManagement: false,
      quotationPdfExport: false,
      customDocumentTemplates: false,
      dataExport: false,
      barcodeConfiguration: false,
    },
    limits: {
      businesses: 1,
      stores: 1,
      products: 500,
      categories: -1,
      staff: 3,
      warehouses: 1,
      customers: -1,
      transactionDays: -1,
      aiEnhancementsPerMonth: 0,
      cataloguesPerMonth: 0,
      quotationsPerMonth: 0,
      documentStorageMB: 0,
    },
  },
  {
    code: 'PRO',
    name: 'Professional — Business Plus',
    description: 'For multi-branch businesses.',
    priceNGN: 8500,
    priceUSD: 12,
    interval: 'MONTHLY',
    trialDays: 14,
    sortOrder: 3,
    features: {
      warehouseManagement: true,
      multiStore: true,
      advancedReports: true,
      customProductFields: true,
      customPricing: true,
      apiAccess: false,
      enterpriseDashboard: false,
      aiProductStudio: true,
      productCatalogue: false,
      cataloguePdfExport: false,
      quotationManagement: false,
      quotationPdfExport: false,
      customDocumentTemplates: false,
      dataExport: true,
      barcodeConfiguration: true,
    },
    limits: {
      businesses: 1,
      stores: 3,
      products: -1,
      categories: -1,
      staff: 10,
      warehouses: 3,
      customers: -1,
      transactionDays: -1,
      aiEnhancementsPerMonth: 50,
      cataloguesPerMonth: 0,
      quotationsPerMonth: 0,
      documentStorageMB: 500,
    },
  },
  {
    code: 'ENTERPRISE',
    name: 'Enterprise — Business Enterprise',
    description: 'For large organizations. Contact sales for custom terms.',
    priceNGN: 20000,
    priceUSD: 30,
    interval: 'MONTHLY',
    trialDays: 14,
    sortOrder: 4,
    features: {
      warehouseManagement: true,
      multiStore: true,
      advancedReports: true,
      customProductFields: true,
      customPricing: true,
      apiAccess: true,
      enterpriseDashboard: true,
      aiProductStudio: true,
      productCatalogue: true,
      cataloguePdfExport: true,
      quotationManagement: true,
      quotationPdfExport: true,
      customDocumentTemplates: true,
      dataExport: true,
      barcodeConfiguration: true,
    },
    limits: {
      businesses: -1,
      stores: -1,
      products: -1,
      categories: -1,
      staff: -1,
      warehouses: -1,
      customers: -1,
      transactionDays: -1,
      aiEnhancementsPerMonth: 500,
      cataloguesPerMonth: -1,
      quotationsPerMonth: -1,
      documentStorageMB: 5000,
    },
  },
];

const PLANS_BY_CODE = Object.fromEntries(PLANS.map((p) => [p.code, p]));

const ENTERPRISE_GUARANTEED_FEATURES = [
  'enterpriseDashboard',
  'productCatalogue',
  'cataloguePdfExport',
  'quotationManagement',
  'quotationPdfExport',
  'customDocumentTemplates',
  'aiProductStudio',
  'dataExport',
  'barcodeConfiguration',
];

const ENTERPRISE_GUARANTEED_UNLIMITED_LIMITS = [
  'cataloguesPerMonth',
  'quotationsPerMonth',
];

function normalizePlanCode(code) {
  const upper = String(code || '').trim().toUpperCase();
  if (!upper) return 'FREE';
  if (PLANS_BY_CODE[upper]) return upper;
  if (upper.startsWith('ENTERPRISE')) return 'ENTERPRISE';
  if (upper.startsWith('PRO')) return 'PRO';
  if (upper.startsWith('BASIC')) return 'BASIC';
  if (upper.startsWith('FREE')) return 'FREE';
  return upper;
}

function getCanonicalPlanDef(code) {
  return PLANS_BY_CODE[normalizePlanCode(code)] || null;
}

/**
 * Merge persisted snapshot + live Plan maps with canonical plan defaults.
 * Ensures legacy Enterprise / Pro DB documents that predate newly added
 * features (like Product Catalogue, Quotation Management, AI Product Studio)
 * still expose full entitled features and limits.
 */
function mergePlanEntitlements(planCode, snapFeatures = {}, planFeatures = {}, snapLimits = {}, planLimits = {}) {
  const canonical = getCanonicalPlanDef(planCode);
  const normCode = normalizePlanCode(planCode);

  const features = {
    ...(canonical?.features || {}),
    ...snapFeatures,
    ...planFeatures,
  };

  if (normCode === 'ENTERPRISE') {
    for (const key of ENTERPRISE_GUARANTEED_FEATURES) {
      if (planFeatures[key] !== false) {
        features[key] = true;
      }
    }
  } else if (normCode === 'PRO') {
    for (const key of ['aiProductStudio', 'dataExport', 'barcodeConfiguration', 'customPricing', 'customProductFields', 'advancedReports', 'multiStore']) {
      if (planFeatures[key] !== false) {
        features[key] = true;
      }
    }
  }

  const limits = {
    ...(canonical?.limits || {}),
    ...snapLimits,
    ...planLimits,
  };

  if (normCode === 'ENTERPRISE') {
    for (const key of ENTERPRISE_GUARANTEED_UNLIMITED_LIMITS) {
      if (limits[key] === undefined || limits[key] === null || limits[key] === 0) {
        limits[key] = -1;
      }
    }
    if (!limits.aiEnhancementsPerMonth || limits.aiEnhancementsPerMonth === 0) {
      limits.aiEnhancementsPerMonth = 500;
    }
    if (!limits.documentStorageMB || limits.documentStorageMB === 0) {
      limits.documentStorageMB = 5000;
    }
  } else if (normCode === 'PRO') {
    if (!limits.aiEnhancementsPerMonth || limits.aiEnhancementsPerMonth === 0) {
      limits.aiEnhancementsPerMonth = 50;
    }
  }

  return { features, limits, normalizedCode: normCode };
}

module.exports = {
  PLANS,
  PLANS_BY_CODE,
  normalizePlanCode,
  getCanonicalPlanDef,
  mergePlanEntitlements,
};
