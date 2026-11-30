// scripts/seed-verify.js
//
// Verifies all seed data is present and consistent. Exits 0 if all
// checks pass, non-zero otherwise.
//
// USAGE: MONGODB_URI="..." node scripts/seed-verify.js

require('dotenv').config();
const mongoose = require('mongoose');

const Business = require('../models/Business');
const BusinessMembership = require('../models/BusinessMembership');
const Plan = require('../models/Plan');
const Subscription = require('../models/Subscription');
const Store = require('../models/Store');
const User = require('../models/User');
const Product = require('../models/Product');
const Inventory = require('../models/Inventory');
const Transaction = require('../models/Transaction');
const Payment = require('../models/Payment');
const Expense = require('../models/Expense');
const Notification = require('../models/Notification');
const PlatformAdmin = require('../models/PlatformAdmin');

let failed = 0;
const check = (label, condition, detail = '') => {
  if (condition) console.log(`  ✓ ${label}`);
  else { console.error(`  ✗ ${label} ${detail}`); failed++; }
};

const main = async () => {
  await mongoose.connect(process.env.MONGODB_URI);

  console.log('\n[1] Platform admin');
  const admin = await PlatformAdmin.findOne({ email: 'admin@storemanagement.test' });
  check('Platform SUPER_ADMIN exists', !!admin);
  check('Platform admin is active', admin?.isActive === true);
  check('Platform admin has SUPER_ADMIN role', admin?.role === 'SUPER_ADMIN');

  console.log('\n[2] Business');
  const business = await Business.findOne({ slug: 'testmart-enterprises' });
  check('Business exists', !!business);
  check('Business has ownerId', !!business?.ownerId);
  check('Business is active', business?.isActive === true);

  if (!business) { await mongoose.disconnect(); process.exit(1); }

  console.log('\n[3] Subscription');
  const sub = await Subscription.findOne({
    businessId: business._id,
    status: { $in: ['TRIAL', 'ACTIVE'] },
  });
  check('Active subscription exists', !!sub);
  check('Subscription is ENTERPRISE', sub?.planCode === 'ENTERPRISE');

  console.log('\n[4] Stores');
  const stores = await Store.find({ businessId: business._id, isActive: true });
  check('3 stores exist', stores.length === 3, `(${stores.length})`);
  const storeCodes = stores.map((s) => s.code).sort();
  check('Store codes match', JSON.stringify(storeCodes) === JSON.stringify(['TML-ABJ', 'TML-LAG', 'TML-PHC']));

  console.log('\n[5] Users');
  const users = await User.find({ email: { $regex: /@testmart\.test$/ } });
  check('6 business users exist', users.length === 6, `(${users.length})`);
  const expectedEmails = [
    'superadmin@testmart.test',
    'owner@testmart.test',
    'admin@testmart.test',
    'sales.manager@testmart.test',
    'cashier@testmart.test',
    'warehouse@testmart.test',
  ];
  for (const email of expectedEmails) {
    check(`User ${email} exists`, users.some((u) => u.email === email));
  }

  console.log('\n[6] Memberships');
  const memberships = await BusinessMembership.find({ businessId: business._id, status: 'ACTIVE' });
  check('6 memberships exist', memberships.length === 6, `(${memberships.length})`);

  console.log('\n[7] Products');
  const products = await Product.find({ businessId: business._id, isActive: true });
  check('20 products exist', products.length === 20, `(${products.length})`);
  const withCustomFields = products.filter((p) => p.customFields && p.customFields.size);
  check('Some products have Size custom field', withCustomFields.length > 0, `(${withCustomFields.length})`);
  const withWholesale = products.filter((p) => p.customPricing && p.customPricing.wholesalePrice);
  check('Some products have Wholesale pricing', withWholesale.length > 0, `(${withWholesale.length})`);

  console.log('\n[8] Inventory');
  const inventoryCount = await Inventory.countDocuments({ businessId: business._id });
  check('Inventory exists (60 rows = 20 products × 3 stores)', inventoryCount >= 60, `(${inventoryCount})`);
  const lowStock = await Inventory.countDocuments({
    businessId: business._id,
    $expr: { $lte: ['$quantity', '$reorderPoint'] },
  });
  check('Some low-stock items exist', lowStock > 0, `(${lowStock})`);

  console.log('\n[9] Transactions');
  const txns = await Transaction.find({ businessId: business._id });
  check('15 transactions exist', txns.length === 15, `(${txns.length})`);
  const completed = txns.filter((t) => t.status === 'COMPLETED');
  check('Most are COMPLETED', completed.length >= 12, `(${completed.length})`);
  const withQR = txns.filter((t) => t.salesQRData);
  check('All have salesQRData', withQR.length === txns.length);

  console.log('\n[10] Payments');
  const payments = await Payment.countDocuments({ businessId: business._id });
  check('Payments exist for completed txns', payments >= 12, `(${payments})`);

  console.log('\n[11] Expenses');
  const expenses = await Expense.find({ businessId: business._id });
  check('3 expenses exist', expenses.length === 3, `(${expenses.length})`);
  const totalExpenses = expenses.reduce((sum, e) => sum + e.amount, 0);
  check('Total expenses = ₦1,695,000', totalExpenses === 1695000, `(₦${totalExpenses.toLocaleString()})`);

  console.log('\n[12] Notifications');
  const notifs = await Notification.countDocuments({ businessId: business._id });
  check('Notifications exist', notifs > 0, `(${notifs})`);

  console.log('\n══════════════════════════════════════════');
  if (failed === 0) {
    console.log(`✓ ALL CHECKS PASSED`);
    await mongoose.disconnect();
    process.exit(0);
  } else {
    console.log(`✗ ${failed} CHECKS FAILED`);
    await mongoose.disconnect();
    process.exit(1);
  }
};

main().catch((err) => {
  console.error(err);
  process.exit(1);
});