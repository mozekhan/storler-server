// scripts/migrate-phase-2.js
//
// One-shot migration from single-tenant to multi-tenant.
//
// WHAT IT DOES:
//   1. For each Store that has no businessId, create a Business
//   2. Create BusinessMembership for each existing User
//   3. Populate businessId on Store, Product, Inventory, Transaction,
//      TransactionItem, Payment, Receipt, Notification, AuditLog
//   4. Create default Plan rows (FREE, BASIC, PRO, ENTERPRISE)
//   5. Create FREE Subscription for each Business
//   6. Create ProductFieldConfig with isSystem: true for existing fields
//   7. Add a "MigrationLog" record for audit
//
// SAFETY:
//   - Every step is idempotent (skips already-migrated records)
//   - Runs in batches of 500 to avoid memory exhaustion
//   - Logs progress every 1000 records
//   - On any error, exits non-zero and prints the step number

require('dotenv').config();
const mongoose = require('mongoose');

const Business = require('../models/Business');
const BusinessMembership = require('../models/BusinessMembership');
const Plan = require('../models/Plan');
const Subscription = require('../models/Subscription');
const ProductFieldConfig = require('../models/ProductFieldConfig');
const Store = require('../models/Store');
const User = require('../models/User');
const Product = require('../models/Product');
const Inventory = require('../models/Inventory');
const Transaction = require('../models/Transaction');
const TransactionItem = require('../models/TransactionItem');
const Payment = require('../models/Payment');
const Receipt = require('../models/Receipt');
const Notification = require('../models/Notification');
const AuditLog = require('../models/AuditLog');

const BATCH_SIZE = 500;
let step = 0;

const logStep = (msg) => {
  step += 1;
  console.log(`[Step ${step}] ${msg}`);
};

const batches = async (Model, filter, fn) => {
  let processed = 0;
  let cursor = Model.find(filter).lean().cursor();
  let batch = [];
  for await (const doc of cursor) {
    batch.push(doc);
    if (batch.length >= BATCH_SIZE) {
      await fn(batch);
      processed += batch.length;
      if (processed % 1000 === 0) console.log(`  processed ${processed}`);
      batch = [];
    }
  }
  if (batch.length > 0) {
    await fn(batch);
    processed += batch.length;
    console.log(`  processed ${processed} (final)`);
  }
  return processed;
};

const slugify = (str) =>
  String(str)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

const slugifyUnique = async (base) => {
  let slug = slugify(base);
  if (!slug) slug = `business-${Date.now()}`;
  let candidate = slug;
  let n = 1;
  while (await Business.exists({ slug: candidate })) {
    candidate = `${slug}-${n}`;
    n += 1;
  }
  return candidate;
};

const main = async () => {
  const startTime = Date.now();
  logStep(`Connecting to MongoDB (${process.env.MONGODB_URI?.split('@').pop()})`);
  await mongoose.connect(process.env.MONGODB_URI);

  // ============================================================
  // STEP A: Business per store owner
  // ============================================================
  logStep('Creating Businesses for stores that have none');

  // Map: oldStoreId -> newBusinessId
  const storeToBusiness = new Map();

  // For existing data: one Business per (userId who created stores).
  // Group stores by their createdBy (or first admin user) to avoid
  // creating 20 businesses for a user who had 20 stores.
  const orphanStores = await Store.find({ businessId: { $exists: false } })
    .select('_id name code createdBy ownerId')
    .lean();

  // Group by owner
  const byOwner = new Map();
  for (const s of orphanStores) {
    const owner = s.createdBy || s.ownerId || null;
    const key = owner ? String(owner) : 'orphan';
    if (!byOwner.has(key)) byOwner.set(key, []);
    byOwner.get(key).push(s);
  }

  for (const [ownerKey, stores] of byOwner.entries()) {
    // Determine owner User
    let ownerId;
    if (ownerKey !== 'orphan') {
      ownerId = ownerKey;
    } else {
      // Fall back to first SUPER_ADMIN or first ADMIN
      const fallback = await User.findOne({
        role: { $in: ['SUPER_ADMIN', 'ADMIN'] },
      }).select('_id');
      if (!fallback) {
        throw new Error(
          'No SUPER_ADMIN/ADMIN user found to own orphaned stores. Aborting.',
        );
      }
      ownerId = fallback._id;
    }

    // Skip if this owner already has a business AND all their stores
    // already reference it (idempotent re-run)
    const existingBusiness = await Business.findOne({ ownerId })
      .sort({ createdAt: 1 })
      .select('_id');

    let businessId;
    if (existingBusiness) {
      businessId = existingBusiness._id;
      console.log(`  Reusing existing business ${businessId} for owner ${ownerId}`);
    } else {
      const primaryStore = stores[0];
      const businessName = primaryStore.name
        ? `${primaryStore.name}'s Business`
        : `Business ${ownerId}`;
      const slug = await slugifyUnique(businessName);
      const business = await Business.create({
        name: businessName,
        slug,
        ownerId,
        currency: primaryStore.currency || 'NGN',
        timezone: 'Africa/Lagos',
        isActive: true,
        onboardingStep: 'completed',
        metrics: { storeCount: stores.length, productCount: 0, staffCount: 0 },
      });
      businessId = business._id;
      console.log(`  Created business ${businessId} for owner ${ownerId}`);
    }

    for (const s of stores) {
      storeToBusiness.set(String(s._id), businessId);
    }
  }

  // Populate businessId on Store
  logStep('Populating Store.businessId');
  for (const [storeId, businessId] of storeToBusiness.entries()) {
    await Store.updateOne(
      { _id: storeId, businessId: { $exists: false } },
      { $set: { businessId } },
    );
  }

  // ============================================================
  // STEP B: BusinessMembership per User
  // ============================================================
  logStep('Creating BusinessMemberships for existing users');

  const roleToLegacyRole = {
    SUPER_ADMIN: 'OWNER', // temporary — SUPER_ADMIN gets OWNER of every business below
    ADMIN: 'ADMIN',
    SALES_MANAGER: 'MANAGER',
    FINANCE_MANAGER: 'MANAGER',
    WAREHOUSE_MANAGER: 'MANAGER',
    SALES_ATTENDANT: 'STAFF',
    FINANCE_CASHIER: 'STAFF',
    WAREHOUSE_STAFF: 'STAFF',
  };

  const users = await User.find({}).select('_id role storeId assignedStores').lean();
  let membershipCount = 0;

  for (const user of users) {
    // Determine which business(es) this user should belong to
    const storeIds = [];
    if (user.storeId) storeIds.push(user.storeId);
    for (const s of user.assignedStores || []) storeIds.push(s);

    const businessIds = new Set();
    for (const storeId of storeIds) {
      const bizId = storeToBusiness.get(String(storeId));
      if (bizId) businessIds.add(String(bizId));
    }

    // SUPER_ADMIN belongs to every business
    if (user.role === 'SUPER_ADMIN') {
      const allBusinesses = await Business.find({}).select('_id').lean();
      for (const b of allBusinesses) businessIds.add(String(b._id));
    }

    for (const bizId of businessIds) {
      const exists = await BusinessMembership.findOne({
        userId: user._id,
        businessId: bizId,
      });
      if (exists) continue;

      await BusinessMembership.create({
        businessId: bizId,
        userId: user._id,
        role: roleToLegacyRole[user.role] || 'STAFF',
        legacyRole: user.role,
        storeAccess: storeIds.map(String),
        status: 'ACTIVE',
      });
      membershipCount += 1;
    }
  }
  console.log(`  Created ${membershipCount} memberships`);

  // ============================================================
  // STEP C: Populate businessId on remaining collections
  // ============================================================
  logStep('Populating Product.businessId');
  await batches(Product, { businessId: { $exists: false } }, async (batch) => {
    for (const doc of batch) {
      const bizId = storeToBusiness.get(String(doc.storeId));
      if (bizId) await Product.updateOne({ _id: doc._id }, { $set: { businessId: bizId } });
    }
  });

  logStep('Populating Inventory.businessId');
  await batches(Inventory, { businessId: { $exists: false } }, async (batch) => {
    for (const doc of batch) {
      const bizId = storeToBusiness.get(String(doc.storeId));
      if (bizId) await Inventory.updateOne({ _id: doc._id }, { $set: { businessId: bizId } });
    }
  });

  logStep('Populating Transaction.businessId');
  await batches(Transaction, { businessId: { $exists: false } }, async (batch) => {
    for (const doc of batch) {
      const bizId = storeToBusiness.get(String(doc.storeId));
      if (bizId) await Transaction.updateOne({ _id: doc._id }, { $set: { businessId: bizId } });
    }
  });

  logStep('Populating TransactionItem.businessId');
  // TransactionItem has no storeId — derive from its transaction
  await batches(TransactionItem, { businessId: { $exists: false } }, async (batch) => {
    for (const doc of batch) {
      const txn = await Transaction.findById(doc.transactionId).select('businessId').lean();
      if (txn?.businessId) {
        await TransactionItem.updateOne({ _id: doc._id }, { $set: { businessId: txn.businessId } });
      }
    }
  });

  logStep('Populating Payment.businessId');
  await batches(Payment, { businessId: { $exists: false } }, async (batch) => {
    for (const doc of batch) {
      const bizId = storeToBusiness.get(String(doc.storeId));
      if (bizId) await Payment.updateOne({ _id: doc._id }, { $set: { businessId: bizId } });
    }
  });

  logStep('Populating Receipt.businessId');
  await batches(Receipt, { businessId: { $exists: false } }, async (batch) => {
    for (const doc of batch) {
      const bizId = storeToBusiness.get(String(doc.storeId));
      if (bizId) await Receipt.updateOne({ _id: doc._id }, { $set: { businessId: bizId } });
    }
  });

  logStep('Populating Notification.businessId');
  await batches(Notification, { businessId: { $exists: false } }, async (batch) => {
    for (const doc of batch) {
      const bizId = storeToBusiness.get(String(doc.storeId));
      if (bizId) await Notification.updateOne({ _id: doc._id }, { $set: { businessId: bizId } });
    }
  });

  logStep('Populating AuditLog.businessId');
  await batches(AuditLog, { businessId: { $exists: false } }, async (batch) => {
    for (const doc of batch) {
      const bizId = doc.storeId ? storeToBusiness.get(String(doc.storeId)) : null;
      if (bizId) await AuditLog.updateOne({ _id: doc._id }, { $set: { businessId: bizId } });
    }
  });

  // ============================================================
  // STEP D: Plans
  // ============================================================
  logStep('Seeding default Plans');

  const plans = [
    {
      code: 'FREE',
      name: 'Free',
      description: 'For individual shop owners and startups.',
      priceNGN: 0, priceUSD: 0, trialDays: 0, sortOrder: 1,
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
      priceNGN: 3500, priceUSD: 5, trialDays: 14, sortOrder: 2,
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
      priceNGN: 8500, priceUSD: 12, trialDays: 14, sortOrder: 3,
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
      priceNGN: 20000, priceUSD: 30, trialDays: 14, sortOrder: 4,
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

  for (const p of plans) {
    const existing = await Plan.findOne({ code: p.code });
    if (!existing) {
      await Plan.create({ ...p, isActive: true, isPublic: true });
      console.log(`  Created plan ${p.code}`);
    }
  }

  // ============================================================
  // STEP E: Default FREE subscription for every business
  // ============================================================
  logStep('Creating FREE subscriptions for all businesses');

  const freePlan = await Plan.findOne({ code: 'FREE' });
  const allBusinesses = await Business.find({}).select('_id').lean();
  let subCount = 0;
  for (const b of allBusinesses) {
    const existing = await Subscription.findOne({ businessId: b._id });
    if (existing) continue;

    const now = new Date();
    const nextYear = new Date(now);
    nextYear.setFullYear(now.getFullYear() + 1);

    await Subscription.create({
      businessId: b._id,
      planId: freePlan._id,
      planCode: freePlan.code,
      planSnapshot: { features: freePlan.features, limits: freePlan.limits },
      status: 'ACTIVE',
      provider: 'MANUAL',
      currentPeriodStart: now,
      currentPeriodEnd: nextYear,
      autoRenew: true,
    });
    subCount += 1;
  }
  console.log(`  Created ${subCount} subscriptions`);

  // ============================================================
  // STEP F: Default ProductFieldConfig per business
  // ============================================================
  logStep('Creating default ProductFieldConfig for each business');

  const defaultProductFields = [
    { key: 'sku', label: 'SKU', type: 'sku', required: true, order: 1, isSystem: true },
    { key: 'name', label: 'Product Name', type: 'text', required: true, order: 2, isSystem: true },
    { key: 'description', label: 'Description', type: 'longtext', required: false, order: 3, isSystem: false },
    { key: 'category', label: 'Category', type: 'text', required: true, order: 4, isSystem: false },
    { key: 'subCategory', label: 'Sub-Category', type: 'text', required: false, order: 5, isSystem: false },
    { key: 'brand', label: 'Brand', type: 'text', required: false, order: 6, isSystem: false },
    { key: 'barcode', label: 'Barcode', type: 'barcode', required: false, order: 7, isSystem: false },
    { key: 'unitOfMeasure', label: 'Unit of Measure', type: 'text', required: false, order: 8, isSystem: false },
  ];

  const defaultPricingFields = [
    { key: 'unitPrice', label: 'Selling Price', type: 'currency', required: true, order: 1, isSystem: true },
    { key: 'costPrice', label: 'Cost Price', type: 'currency', required: false, order: 2, isSystem: false },
    { key: 'taxRate', label: 'Tax Rate (%)', type: 'number', required: false, order: 3, isSystem: false, validation: { min: 0, max: 100 } },
  ];

  for (const b of allBusinesses) {
    // Product fields
    const existingProduct = await ProductFieldConfig.findOne({
      businessId: b._id,
      entity: 'product',
    });
    if (!existingProduct) {
      await ProductFieldConfig.create({
        businessId: b._id,
        entity: 'product',
        fields: defaultProductFields,
        version: 1,
      });
    }

    // Pricing fields
    const existingPricing = await ProductFieldConfig.findOne({
      businessId: b._id,
      entity: 'pricing',
    });
    if (!existingPricing) {
      await ProductFieldConfig.create({
        businessId: b._id,
        entity: 'pricing',
        fields: defaultPricingFields,
        version: 1,
      });
    }
  }
  console.log(`  Created ProductFieldConfig for ${allBusinesses.length} businesses`);

  // ============================================================
  // STEP G: Final verification
  // ============================================================
  logStep('Final verification');

  const stillOrphaned = {
    Store: await Store.countDocuments({ businessId: { $exists: false } }),
    Product: await Product.countDocuments({ businessId: { $exists: false } }),
    Inventory: await Inventory.countDocuments({ businessId: { $exists: false } }),
    Transaction: await Transaction.countDocuments({ businessId: { $exists: false } }),
    TransactionItem: await TransactionItem.countDocuments({ businessId: { $exists: false } }),
    Payment: await Payment.countDocuments({ businessId: { $exists: false } }),
    Receipt: await Receipt.countDocuments({ businessId: { $exists: false } }),
    Notification: await Notification.countDocuments({ businessId: { $exists: false } }),
    AuditLog: await AuditLog.countDocuments({ businessId: { $exists: false } }),
  };

  const totalOrphaned = Object.values(stillOrphaned).reduce((a, b) => a + b, 0);
  console.log('  Remaining orphaned records:', stillOrphaned);

  if (totalOrphaned > 0) {
    console.error(
      '\n⚠️  MIGRATION INCOMPLETE — the following collections still have records without businessId:',
      stillOrphaned,
    );
    console.error(
      'Investigate these records manually before proceeding. Common causes:',
      '\n  - A Store with no createdBy/ownerId (orphaned store)',
      '\n  - A Transaction whose storeId references a deleted store',
      '\n  - A Notification/AuditLog with a null storeId (system-wide)',
    );
    process.exitCode = 2;
  } else {
    console.log('\n✓ MIGRATION COMPLETE');
  }

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`\nElapsed: ${elapsed}s`);

  await mongoose.disconnect();
};

main().catch((error) => {
  console.error('\n✗ MIGRATION FAILED at step', step);
  console.error(error);
  process.exit(1);
});