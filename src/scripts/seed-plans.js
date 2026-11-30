// scripts/seed-plans.js
//
// Seeds the 4 default subscription plans: FREE, BASIC, PRO, ENTERPRISE.
// Idempotent: skips any plan whose `code` already exists.

require('dotenv').config();
const mongoose = require('mongoose');
const Plan = require('../models/Plan');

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
    },
    limits: {
      businesses: 1, stores: 1, products: 30, categories: 5, staff: 1,
      warehouses: 0, customers: 30, transactionDays: 30,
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
    },
    limits: {
      businesses: 1, stores: 1, products: 500, categories: -1, staff: 3,
      warehouses: 1, customers: -1, transactionDays: -1,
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
    },
    limits: {
      businesses: 1, stores: 3, products: -1, categories: -1, staff: 10,
      warehouses: 3, customers: -1, transactionDays: -1,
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
    },
    limits: {
      businesses: -1, stores: -1, products: -1, categories: -1, staff: -1,
      warehouses: -1, customers: -1, transactionDays: -1,
    },
  },
];

const main = async () => {
  await mongoose.connect(process.env.MONGODB_URI);

  console.log('Seeding plans…');
  let created = 0;
  let skipped = 0;

  for (const plan of PLANS) {
    const existing = await Plan.findOne({ code: plan.code });
    if (existing) {
      skipped++;
      continue;
    }
    await Plan.create({ ...plan, isActive: true, isPublic: true });
    created++;
    console.log(`  ✓ ${plan.code}`);
  }

  console.log(`\nDone: ${created} created, ${skipped} already existed.`);
  await mongoose.disconnect();
};

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});