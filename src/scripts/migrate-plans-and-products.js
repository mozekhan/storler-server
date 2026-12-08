// src/scripts/migrate-plans-and-products.js
//
// Idempotent migration script:
// 1. Merges AI Product Studio & Enterprise Document feature flags/limits into existing Plans
//    (adding missing keys without overwriting custom admin-edited values).
// 2. Backfills Product Studio compatibility fields on existing Products with imageUrl.

require('dotenv').config();
const mongoose = require('mongoose');
const Plan = require('../models/Plan');
const Product = require('../models/Product');
const { PLANS } = require('./seed-plans');

async function migratePlans() {
  let updatedPlans = 0;
  for (const def of PLANS) {
    const plan = await Plan.findOne({ code: def.code });
    if (!plan) {
      await Plan.create({ ...def, isActive: true, isPublic: true });
      updatedPlans++;
      continue;
    }
    let changed = false;
    for (const [k, v] of Object.entries(def.features || {})) {
      if (!plan.features.has(k)) {
        plan.features.set(k, v);
        changed = true;
      }
    }
    for (const [k, v] of Object.entries(def.limits || {})) {
      if (!plan.limits.has(k)) {
        plan.limits.set(k, v);
        changed = true;
      }
    }
    if (changed) {
      await plan.save();
      updatedPlans++;
    }
  }
  return updatedPlans;
}

async function backfillProducts() {
  const res = await Product.updateMany(
    {
      imageUrl: { $exists: true, $nin: ['', null] },
      $or: [
        { activeImageVersion: { $exists: false } },
        { activeImageVersion: 'NONE' },
      ],
    },
    [
      {
        $set: {
          originalImageUrl: { $ifNull: ['$originalImageUrl', '$imageUrl'] },
          activeImageVersion: 'ORIGINAL',
          processingStatus: { $ifNull: ['$processingStatus', 'NONE'] },
          enhancementStyle: { $ifNull: ['$enhancementStyle', 'AUTO STUDIO'] },
        },
      },
    ],
  );
  return res.modifiedCount || 0;
}

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  const plans = await migratePlans();
  const products = await backfillProducts();
  console.log(`Migration complete: ${plans} plans updated, ${products} products backfilled.`);
  await mongoose.disconnect();
}

if (require.main === module) {
  run().catch((err) => {
    console.error('Migration failed:', err);
    process.exit(1);
  });
}

module.exports = { migratePlans, backfillProducts };
