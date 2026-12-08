// src/scripts/migrate-roles-and-memberships.js
//
// Safe, idempotent migration separating Platform roles from Business roles:
//   - PlatformAdmin: SUPER_ADMIN -> PLATFORM_SUPER_ADMIN, ADMIN -> PLATFORM_ADMIN
//   - User: Authoritative Business Owners (via Business.ownerId or OWNER BusinessMembership) -> BUSINESS_OWNER
//   - Backfills missing OWNER BusinessMembership records for businesses owned by User.ownerId
//   - Flags ambiguous accounts (e.g. legacy User with SUPER_ADMIN and zero owned businesses/memberships)
//     for manual review instead of guessing or auto-promoting to platform admin.
//
// Usage:
//   DRY_RUN=true node src/scripts/migrate-roles-and-memberships.js
//   node src/scripts/migrate-roles-and-memberships.js

require('dotenv').config();
const mongoose = require('mongoose');
const PlatformAdmin = require('../models/PlatformAdmin');
const User = require('../models/User');
const Business = require('../models/Business');
const BusinessMembership = require('../models/BusinessMembership');

async function migrateRolesAndMemberships({ dryRun = false } = {}) {
  const report = {
    dryRun,
    migratedPlatformAdmins: [],
    migratedBusinessOwners: [],
    backfilledMemberships: [],
    preservedStaffCount: 0,
    manualReviewAccounts: [],
    executedAt: new Date().toISOString(),
  };

  // 1. Normalize PlatformAdmin accounts
  const legacyAdmins = await PlatformAdmin.find({
    role: { $in: ['SUPER_ADMIN', 'ADMIN'] },
  });

  for (const admin of legacyAdmins) {
    const targetRole = admin.role === 'SUPER_ADMIN' ? 'PLATFORM_SUPER_ADMIN' : 'PLATFORM_ADMIN';
    report.migratedPlatformAdmins.push({
      _id: String(admin._id),
      email: admin.email,
      from: admin.role,
      to: targetRole,
    });
    if (!dryRun) {
      admin.role = targetRole;
      await admin.save();
    }
  }

  // 2. Backfill OWNER BusinessMembership for every Business.ownerId that lacks one
  const businesses = await Business.find({}).select('_id name ownerId').lean();
  for (const biz of businesses) {
    if (!biz.ownerId) continue;
    const existing = await BusinessMembership.findOne({
      businessId: biz._id,
      userId: biz.ownerId,
    }).lean();

    if (!existing) {
      report.backfilledMemberships.push({
        businessId: String(biz._id),
        businessName: biz.name,
        ownerId: String(biz.ownerId),
      });
      if (!dryRun) {
        await BusinessMembership.create({
          businessId: biz._id,
          userId: biz.ownerId,
          role: 'OWNER',
          legacyRole: 'BUSINESS_OWNER',
          storeAccess: [],
          status: 'ACTIVE',
          joinedAt: new Date(),
        });
      }
    } else if (existing.role === 'OWNER' && existing.legacyRole === 'SUPER_ADMIN' && !dryRun) {
      await BusinessMembership.updateOne(
        { _id: existing._id },
        { $set: { legacyRole: 'BUSINESS_OWNER' } },
      );
    }
  }

  // 3. Evaluate all User accounts currently carrying SUPER_ADMIN
  const legacyUsers = await User.find({ role: 'SUPER_ADMIN' });
  for (const u of legacyUsers) {
    const [ownsAnyBusiness, ownerMembership, anyMembership] = await Promise.all([
      Business.exists({ ownerId: u._id }),
      BusinessMembership.exists({ userId: u._id, role: 'OWNER', status: 'ACTIVE' }),
      BusinessMembership.exists({ userId: u._id }),
    ]);

    if (ownsAnyBusiness || ownerMembership || u.onboardingStep === 'registered') {
      report.migratedBusinessOwners.push({
        _id: String(u._id),
        email: u.email,
        from: u.role,
        to: 'BUSINESS_OWNER',
        reason: ownsAnyBusiness
          ? 'Business.ownerId match'
          : ownerMembership
          ? 'OWNER BusinessMembership match'
          : 'Unboarded owner registration',
      });
      if (!dryRun) {
        u.role = 'BUSINESS_OWNER';
        await u.save();
      }
    } else {
      // Ambiguous account — log for manual review instead of auto-promoting
      report.manualReviewAccounts.push({
        _id: String(u._id),
        email: u.email,
        currentRole: u.role,
        hasAnyMembership: Boolean(anyMembership),
        note: 'Legacy User.role=SUPER_ADMIN without Business.ownerId or OWNER membership; requires manual review.',
      });
    }
  }

  // 4. Preserve non-owner business staff roles and normalize any membership legacyRole=SUPER_ADMIN on OWNER
  report.preservedStaffCount = await User.countDocuments({
    role: {
      $in: [
        'ADMIN',
        'SALES_MANAGER',
        'SALES_ATTENDANT',
        'FINANCE_MANAGER',
        'FINANCE_CASHIER',
        'WAREHOUSE_MANAGER',
        'WAREHOUSE_STAFF',
      ],
    },
  });

  if (!dryRun) {
    await BusinessMembership.updateMany(
      { role: 'OWNER', legacyRole: 'SUPER_ADMIN' },
      { $set: { legacyRole: 'BUSINESS_OWNER' } },
    );
  }

  return report;
}

if (require.main === module) {
  const dryRun = String(process.env.DRY_RUN || '').toLowerCase() === 'true';
  mongoose
    .connect(process.env.MONGODB_URI)
    .then(() => migrateRolesAndMemberships({ dryRun }))
    .then(async (report) => {
      console.log(JSON.stringify(report, null, 2));
      await mongoose.disconnect();
    })
    .catch((err) => {
      console.error('Role migration failed:', err);
      process.exit(1);
    });
}

module.exports = { migrateRolesAndMemberships };
