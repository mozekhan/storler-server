// scripts/seed-plans.js
//
// Seeds the 4 default subscription plans: FREE, BASIC, PRO, ENTERPRISE.
// Idempotent: skips any plan whose `code` already exists.

require('dotenv').config();
const mongoose = require('mongoose');
const Plan = require('../models/Plan');
const { PLANS } = require('../config/planDefaults');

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

if (require.main === module) {
  main().catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  });
}

module.exports = { PLANS };