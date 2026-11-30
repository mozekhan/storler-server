// scripts/verify-phase-2.js
//
// Verifies Phase 2 migration integrity. Exits 0 if all checks pass,
// non-zero if any fail. Run after migrate-phase-2.js.

require('dotenv').config();
const mongoose = require('mongoose');

const Business = require('../models/Business');
const BusinessMembership = require('../models/BusinessMembership');
const Plan = require('../models/Plan');
const Subscription = require('../models/Subscription');
const ProductFieldConfig = require('../models/ProductFieldConfig');
const Store = require('../models/Store');
const Product = require('../models/Product');
const Inventory = require('../models/Inventory');
const Transaction = require('../models/Transaction');
const TransactionItem = require('../models/TransactionItem');
const Payment = require('../models/Payment');
const Receipt = require('../models/Receipt');
const Notification = require('../models/Notification');
const AuditLog = require('../models/AuditLog');

let failures = 0;
const check = (name, condition, detail = '') => {
  if (condition) {
    console.log(`  ✓ ${name}`);
  } else {
    console.error(`  ✗ ${name} ${detail}`);
    failures += 1;
  }
};

const main = async () => {
  await mongoose.connect(process.env.MONGODB_URI);

  console.log('\n[1] Orphaned records (businessId missing)');
  const orphanChecks = {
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
  for (const [model, count] of Object.entries(orphanChecks)) {
    check(`${model} has no orphans`, count === 0, `(${count} missing)`);
  }

  console.log('\n[2] Referential integrity');
  // Every Product.businessId matches its storeId's businessId
  const mismatch = await Product.aggregate([
    {
      $lookup: {
        from: 'stores',
        localField: 'storeId',
        foreignField: '_id',
        as: 'store',
      },
    },
    { $unwind: { path: '$store', preserveNullAndEmptyArrays: true } },
    {
      $match: {
        $or: [
          { store: { $exists: false } },
          { $expr: { $ne: ['$businessId', '$store.businessId'] } },
        ],
      },
    },
    { $count: 'n' },
  ]);
  check(
    'Product.businessId matches Store.businessId',
    (mismatch[0]?.n || 0) === 0,
    `(${mismatch[0]?.n || 0} mismatches)`,
  );

  // Every Inventory.businessId matches its storeId's businessId
  const invMismatch = await Inventory.aggregate([
    {
      $lookup: {
        from: 'stores',
        localField: 'storeId',
        foreignField: '_id',
        as: 'store',
      },
    },
    { $unwind: { path: '$store', preserveNullAndEmptyArrays: true } },
    {
      $match: {
        $or: [
          { store: { $exists: false } },
          { $expr: { $ne: ['$businessId', '$store.businessId'] } },
        ],
      },
    },
    { $count: 'n' },
  ]);
  check(
    'Inventory.businessId matches Store.businessId',
    (invMismatch[0]?.n || 0) === 0,
    `(${invMismatch[0]?.n || 0} mismatches)`,
  );

  console.log('\n[3] Every business has an OWNER membership');
  const noOwner = await Business.aggregate([
    {
      $lookup: {
        from: 'businessmemberships',
        let: { bid: '$_id' },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ['$businessId', '$$bid'] },
                  { $eq: ['$role', 'OWNER'] },
                  { $eq: ['$status', 'ACTIVE'] },
                ],
              },
            },
          },
          { $limit: 1 },
        ],
        as: 'owner',
      },
    },
    { $match: { owner: { $size: 0 } } },
    { $count: 'n' },
  ]);
  check('Every business has an OWNER', (noOwner[0]?.n || 0) === 0, `(${noOwner[0]?.n || 0} without)`);

  console.log('\n[4] Every business has an active subscription');
  const noSub = await Business.aggregate([
    {
      $lookup: {
        from: 'subscriptions',
        let: { bid: '$_id' },
        pipeline: [
          {
            $match: {
              $expr: { $eq: ['$businessId', '$$bid'] },
              status: { $in: ['TRIAL', 'ACTIVE', 'PAST_DUE'] },
            },
          },
          { $limit: 1 },
        ],
        as: 'sub',
      },
    },
    { $match: { sub: { $size: 0 } } },
    { $count: 'n' },
  ]);
  check('Every business has an active subscription', (noSub[0]?.n || 0) === 0, `(${noSub[0]?.n || 0} without)`);

  console.log('\n[5] Every business has ProductFieldConfig for product+pricing');
  const noConfig = await Business.aggregate([
    {
      $lookup: {
        from: 'productfieldconfigs',
        let: { bid: '$_id' },
        pipeline: [
          { $match: { $expr: { $eq: ['$businessId', '$$bid'] } } },
        ],
        as: 'configs',
      },
    },
    {
      $match: {
        $expr: { $lt: [{ $size: '$configs' }, 2] },
      },
    },
    { $count: 'n' },
  ]);
  check(
    'Every business has product+pricing field configs',
    (noConfig[0]?.n || 0) === 0,
    `(${noConfig[0]?.n || 0} missing)`,
  );

  console.log('\n[6] All 4 default plans exist');
  for (const code of ['FREE', 'BASIC', 'PRO', 'ENTERPRISE']) {
    const exists = await Plan.exists({ code, isActive: true });
    check(`Plan ${code} exists`, !!exists);
  }

  console.log('\n[7] No duplicate subscriptions per business');
  const dupSubs = await Subscription.aggregate([
    { $match: { status: { $in: ['TRIAL', 'ACTIVE', 'PAST_DUE'] } } },
    { $group: { _id: '$businessId', n: { $sum: 1 } } },
    { $match: { n: { $gt: 1 } } },
    { $count: 'n' },
  ]);
  check('No business has multiple active subscriptions', (dupSubs[0]?.n || 0) === 0, `(${dupSubs[0]?.n || 0} with duplicates)`);

  console.log('\n[8] Existing indexes (should already exist, not new)');
  const storeIndexes = await Store.collection.indexes();
  check(
    'Store has (businessId, code) unique index',
    storeIndexes.some(
      (i) =>
        i.unique &&
        i.key.businessId === 1 &&
        i.key.code === 1,
    ),
  );

  console.log(`\n${failures === 0 ? '✓ ALL CHECKS PASSED' : `✗ ${failures} CHECKS FAILED`}`);
  await mongoose.disconnect();
  process.exit(failures === 0 ? 0 : 1);
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});