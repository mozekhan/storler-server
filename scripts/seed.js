/**
 * STORLER – Complete Database Seed Script
 * ========================================
 * Run with: node scripts/seed.js
 *
 * What it seeds:
 *  • Plans (FREE, BASIC, PRO, ENTERPRISE)
 *  • 1 × SUPER_ADMIN user
 *  • 1 × Business (Storler Demo Ltd)
 *  • 2 × Stores  (Main Store, Branch Store)
 *  • BusinessMembership for every staff member
 *  • 6 × Staff users (one per operational role)
 *  • 20× Products across 4 categories, spread across both stores
 *  • Inventory records for every product+store combination
 *  • 1 × ACTIVE Subscription (PRO plan)
 *  • 10× Transactions in various statuses (PENDING → COMPLETED)
 *  • 10× Payments linked to completed transactions
 *  • 5 × Expense records (various categories)
 *  • 5 × Notifications
 *
 * TEST CREDENTIALS
 * ─────────────────────────────────────────────────────────────
 * Role              Email                          Password
 * ─────────────────────────────────────────────────────────────
 * SUPER_ADMIN       superadmin@storler.test        Test@1234!
 * ADMIN             admin@storler.test             Test@1234!
 * SALES_MANAGER     sales.manager@storler.test     Test@1234!
 * SALES_ATTENDANT   sales.attendant@storler.test   Test@1234!
 * FINANCE_MANAGER   finance.manager@storler.test   Test@1234!
 * FINANCE_CASHIER   finance.cashier@storler.test   Test@1234!
 * WAREHOUSE_MANAGER warehouse.manager@storler.test Test@1234!
 * WAREHOUSE_STAFF   warehouse.staff@storler.test   Test@1234!
 * ─────────────────────────────────────────────────────────────
 */

'use strict';

require('dotenv').config();
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

// ── Models ────────────────────────────────────────────────────────────────────
const User              = require('../src/models/User');
const Business          = require('../src/models/Business');
const BusinessMembership = require('../src/models/BusinessMembership');
const Store             = require('../src/models/Store');
const Plan              = require('../src/models/Plan');
const Subscription      = require('../src/models/Subscription');
const Product           = require('../src/models/Product');
const Inventory         = require('../src/models/Inventory');
const TransactionItem   = require('../src/models/TransactionItem');
const Transaction       = require('../src/models/Transaction');
const Payment           = require('../src/models/Payment');
const Expense           = require('../src/models/Expense');
const Notification      = require('../src/models/Notification');

// ── Config ────────────────────────────────────────────────────────────────────
const MONGO_URI =
  process.env.MONGODB_URI ||
  `mongodb+srv://${process.env.MONGODB_USERNAME}:${process.env.MONGODB_PASSWORD}@storler.7om3wlv.mongodb.net`;

const DEFAULT_PASSWORD = 'Test@1234!';
const BUSINESS_SLUG    = 'storler-demo-ltd';

// ── Helpers ───────────────────────────────────────────────────────────────────
const hash = (pw) => bcrypt.hashSync(pw, 10);

let txnCounter  = 1000;
let pymtCounter = 500;
const nextTxnNo  = () => `TXN-${++txnCounter}`;
const nextPymtNo = () => `PAY-${++pymtCounter}`;

function daysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d;
}

function addDays(date, n) {
  const d = new Date(date);
  d.setDate(d.getDate() + n);
  return d;
}

// ── Main ──────────────────────────────────────────────────────────────────────
async function seed() {
  console.log('\n🌱  Connecting to MongoDB…');
  await mongoose.connect(MONGO_URI, { dbName: 'storler' });
  console.log('✅  Connected\n');

  // ── 0. Wipe existing seed data (idempotent) ─────────────────────────────
  console.log('🗑   Clearing previous seed data…');
  const seedEmails = [
    'superadmin@storler.test',
    'admin@storler.test',
    'sales.manager@storler.test',
    'sales.attendant@storler.test',
    'finance.manager@storler.test',
    'finance.cashier@storler.test',
    'warehouse.manager@storler.test',
    'warehouse.staff@storler.test',
  ];

  const existingUsers = await User.find({ email: { $in: seedEmails } }).lean();
  const existingUserIds = existingUsers.map(u => u._id);

  const existingBiz = await Business.findOne({ slug: BUSINESS_SLUG }).lean();
  if (existingBiz) {
    const bizId = existingBiz._id;
    const stores = await Store.find({ businessId: bizId }).lean();
    const storeIds = stores.map(s => s._id);
    const products = await Product.find({ businessId: bizId }).lean();
    const productIds = products.map(p => p._id);
    const transactions = await Transaction.find({ businessId: bizId }).lean();
    const txnIds = transactions.map(t => t._id);

    await Promise.all([
      Notification.deleteMany({ userId: { $in: existingUserIds } }),
      Expense.deleteMany({ businessId: bizId }),
      Payment.deleteMany({ businessId: bizId }),
      TransactionItem.deleteMany({ transactionId: { $in: txnIds } }),
      Transaction.deleteMany({ businessId: bizId }),
      Inventory.deleteMany({ businessId: bizId }),
      Product.deleteMany({ businessId: bizId }),
      Subscription.deleteMany({ businessId: bizId }),
      BusinessMembership.deleteMany({ businessId: bizId }),
      Store.deleteMany({ businessId: bizId }),
      Business.deleteOne({ _id: bizId }),
    ]);
  }
  await User.deleteMany({ email: { $in: seedEmails } });
  await Plan.deleteMany({ code: { $in: ['FREE', 'BASIC', 'PRO', 'ENTERPRISE'] } });
  console.log('✅  Cleared\n');

  // ── 1. Plans ────────────────────────────────────────────────────────────
  console.log('📋  Seeding Plans…');
  const [planFree, planBasic, planPro, planEnterprise] = await Plan.insertMany([
    {
      code: 'FREE',
      name: 'Free',
      description: 'Get started — no credit card required.',
      priceNGN: 0, priceUSD: 0,
      interval: 'MONTHLY', trialDays: 0,
      features: { reports: false, multiStore: false, warehouseModule: true },
      limits: { stores: 1, products: 50, staff: 2 },
      isActive: true, isPublic: true, sortOrder: 0,
    },
    {
      code: 'BASIC',
      name: 'Basic — Business',
      description: 'Everything a growing business needs.',
      priceNGN: 9900, priceUSD: 9,
      interval: 'MONTHLY', trialDays: 14,
      features: { reports: true, multiStore: false, warehouseModule: true },
      limits: { stores: 1, products: 500, staff: 10 },
      isActive: true, isPublic: true, sortOrder: 1,
    },
    {
      code: 'PRO',
      name: 'Pro — Multi-Store',
      description: 'Manage multiple stores with advanced analytics.',
      priceNGN: 24900, priceUSD: 25,
      interval: 'MONTHLY', trialDays: 14,
      features: { reports: true, multiStore: true, warehouseModule: true, advancedReports: true },
      limits: { stores: 5, products: -1, staff: 50 },
      isActive: true, isPublic: true, sortOrder: 2,
    },
    {
      code: 'ENTERPRISE',
      name: 'Enterprise',
      description: 'Unlimited scale with dedicated support.',
      priceNGN: 99900, priceUSD: 99,
      interval: 'MONTHLY', trialDays: 30,
      features: { reports: true, multiStore: true, warehouseModule: true, advancedReports: true, apiAccess: true },
      limits: { stores: -1, products: -1, staff: -1 },
      isActive: true, isPublic: true, sortOrder: 3,
    },
  ]);
  console.log(`   ✅  ${await Plan.countDocuments({ code: { $in: ['FREE','BASIC','PRO','ENTERPRISE'] } })} plans created`);

  // ── 2. Users ────────────────────────────────────────────────────────────
  console.log('\n👤  Seeding Users…');
  const usersData = [
    { firstName: 'Super',      lastName: 'Admin',     email: 'superadmin@storler.test',         phone: '08000000001', role: 'SUPER_ADMIN' },
    { firstName: 'Store',      lastName: 'Admin',     email: 'admin@storler.test',              phone: '08000000002', role: 'ADMIN' },
    { firstName: 'Sales',      lastName: 'Manager',   email: 'sales.manager@storler.test',      phone: '08000000003', role: 'SALES_MANAGER' },
    { firstName: 'Sales',      lastName: 'Attendant', email: 'sales.attendant@storler.test',    phone: '08000000004', role: 'SALES_ATTENDANT' },
    { firstName: 'Finance',    lastName: 'Manager',   email: 'finance.manager@storler.test',    phone: '08000000005', role: 'FINANCE_MANAGER' },
    { firstName: 'Finance',    lastName: 'Cashier',   email: 'finance.cashier@storler.test',    phone: '08000000006', role: 'FINANCE_CASHIER' },
    { firstName: 'Warehouse',  lastName: 'Manager',   email: 'warehouse.manager@storler.test',  phone: '08000000007', role: 'WAREHOUSE_MANAGER' },
    { firstName: 'Warehouse',  lastName: 'Staff',     email: 'warehouse.staff@storler.test',    phone: '08000000008', role: 'WAREHOUSE_STAFF' },
  ];

  const createdUsers = await User.insertMany(
    usersData.map(u => ({
      ...u,
      password: hash(DEFAULT_PASSWORD),
      isActive: true,
      onboardingStep: 'completed',
    }))
  );

  const byRole = {};
  createdUsers.forEach(u => { byRole[u.role] = u; });
  const superAdmin       = byRole['SUPER_ADMIN'];
  const storeAdmin       = byRole['ADMIN'];
  const salesManager     = byRole['SALES_MANAGER'];
  const salesAttendant   = byRole['SALES_ATTENDANT'];
  const financeManager   = byRole['FINANCE_MANAGER'];
  const financeCashier   = byRole['FINANCE_CASHIER'];
  const warehouseManager = byRole['WAREHOUSE_MANAGER'];
  const warehouseStaff   = byRole['WAREHOUSE_STAFF'];

  console.log(`   ✅  ${createdUsers.length} users created`);

  // ── 3. Business ─────────────────────────────────────────────────────────
  console.log('\n🏢  Seeding Business…');
  const business = await Business.create({
    name: 'Storler Demo Ltd',
    slug: BUSINESS_SLUG,
    ownerId: storeAdmin._id,
    category: 'retail',
    currency: 'NGN',
    timezone: 'Africa/Lagos',
    isActive: true,
    onboardingStep: 'completed',
    settings: {
      invoicePrefix: 'INV',
      receiptFooter: 'Thank you for shopping with Storler Demo!',
      taxRate: 7.5,
      defaultLowStockThreshold: 5,
    },
    metrics: { storeCount: 2, productCount: 20, staffCount: 7 },
  });
  console.log(`   ✅  Business: "${business.name}" (${business._id})`);

  // ── 4. Stores ───────────────────────────────────────────────────────────
  console.log('\n🏪  Seeding Stores…');
  const [storeMain, storeBranch] = await Store.insertMany([
    {
      businessId: business._id,
      name: 'Main Store — Lagos',
      code: 'MAIN-LG',
      address: { street: '14 Broad Street', city: 'Lagos', state: 'Lagos', country: 'Nigeria' },
      phone: '0812345678', email: 'main@storler.test',
      currency: 'NGN', taxRate: 7.5,
      timezone: 'Africa/Lagos',
      receiptFooter: 'Thank you! Visit us again.',
      isActive: true,
    },
    {
      businessId: business._id,
      name: 'Branch Store — Abuja',
      code: 'BRANCH-AJ',
      address: { street: '5 Wuse Zone 3', city: 'Abuja', state: 'FCT', country: 'Nigeria' },
      phone: '0812345679', email: 'branch@storler.test',
      currency: 'NGN', taxRate: 7.5,
      timezone: 'Africa/Lagos',
      receiptFooter: 'Thank you for your patronage!',
      isActive: true,
    },
  ]);
  console.log(`   ✅  2 stores created: "${storeMain.name}", "${storeBranch.name}"`);

  // Update users with storeId and businessId
  await User.updateMany(
    { _id: { $in: createdUsers.map(u => u._id) } },
    { currentBusinessId: business._id }
  );
  await User.updateMany(
    { _id: { $in: [storeAdmin._id, salesManager._id, salesAttendant._id, financeManager._id, financeCashier._id] } },
    { storeId: storeMain._id, currentStoreId: storeMain._id }
  );
  await User.updateMany(
    { _id: { $in: [warehouseManager._id, warehouseStaff._id] } },
    { storeId: storeBranch._id, currentStoreId: storeBranch._id }
  );
  await User.updateOne(
    { _id: superAdmin._id },
    { assignedStores: [storeMain._id, storeBranch._id] }
  );

  // ── 5. BusinessMemberships ──────────────────────────────────────────────
  console.log('\n👥  Seeding BusinessMemberships…');
  const membershipsData = [
    { userId: superAdmin._id,       role: 'OWNER',   legacyRole: 'SUPER_ADMIN',       storeAccess: [storeMain._id, storeBranch._id] },
    { userId: storeAdmin._id,       role: 'OWNER',   legacyRole: 'ADMIN',             storeAccess: [] },
    { userId: salesManager._id,     role: 'MANAGER', legacyRole: 'SALES_MANAGER',     storeAccess: [storeMain._id] },
    { userId: salesAttendant._id,   role: 'STAFF',   legacyRole: 'SALES_ATTENDANT',   storeAccess: [storeMain._id] },
    { userId: financeManager._id,   role: 'MANAGER', legacyRole: 'FINANCE_MANAGER',   storeAccess: [storeMain._id] },
    { userId: financeCashier._id,   role: 'STAFF',   legacyRole: 'FINANCE_CASHIER',   storeAccess: [storeMain._id] },
    { userId: warehouseManager._id, role: 'MANAGER', legacyRole: 'WAREHOUSE_MANAGER', storeAccess: [storeBranch._id] },
    { userId: warehouseStaff._id,   role: 'STAFF',   legacyRole: 'WAREHOUSE_STAFF',   storeAccess: [storeBranch._id] },
  ];

  await BusinessMembership.insertMany(
    membershipsData.map(m => ({
      ...m,
      businessId: business._id,
      status: 'ACTIVE',
      invitedBy: storeAdmin._id,
      joinedAt: new Date(),
    }))
  );
  console.log(`   ✅  ${membershipsData.length} memberships created`);

  // ── 6. Subscription (PRO, ACTIVE) ───────────────────────────────────────
  console.log('\n💳  Seeding Subscription…');
  const subStart = daysAgo(10);
  const subEnd   = addDays(subStart, 30);
  const sub = await Subscription.create({
    businessId: business._id,
    planId: planPro._id,
    planCode: planPro.code,
    planSnapshot: planPro.toObject(),
    status: 'ACTIVE',
    provider: 'MANUAL',
    providerSubId: `manual-seed-${Date.now()}`,
    currentPeriodStart: subStart,
    currentPeriodEnd: subEnd,
    autoRenew: true,
  });
  console.log(`   ✅  Subscription: ${sub.planCode} / ${sub.status} (expires ${subEnd.toDateString()})`);

  // ── 7. Products ─────────────────────────────────────────────────────────
  console.log('\n📦  Seeding Products…');
  const productsRaw = [
    // Electronics — Main Store
    { sku: 'ELEC-001', name: 'Bluetooth Speaker Pro',     category: 'Electronics', brand: 'SoundMax',  unitPrice: 15000,  costPrice: 9000,  taxRate: 7.5, storeId: storeMain._id,   minStockLevel: 5 },
    { sku: 'ELEC-002', name: 'Wireless Earbuds X2',       category: 'Electronics', brand: 'AudioPeak', unitPrice: 8500,   costPrice: 5000,  taxRate: 7.5, storeId: storeMain._id,   minStockLevel: 10 },
    { sku: 'ELEC-003', name: 'USB-C Fast Charger 65W',    category: 'Electronics', brand: 'PowerCell', unitPrice: 3500,   costPrice: 1800,  taxRate: 7.5, storeId: storeMain._id,   minStockLevel: 15 },
    { sku: 'ELEC-004', name: 'Smart LED Desk Lamp',       category: 'Electronics', brand: 'LumiTech',  unitPrice: 7200,   costPrice: 4000,  taxRate: 7.5, storeId: storeBranch._id, minStockLevel: 5 },
    { sku: 'ELEC-005', name: 'Portable Power Bank 20000', category: 'Electronics', brand: 'PowerCell', unitPrice: 11000,  costPrice: 6500,  taxRate: 7.5, storeId: storeBranch._id, minStockLevel: 8 },

    // Beverages — Main Store
    { sku: 'BEV-001', name: 'Natural Spring Water 1.5L',  category: 'Beverages', brand: 'AquaFresh',  unitPrice: 350,   costPrice: 150,  taxRate: 0, storeId: storeMain._id,   minStockLevel: 50 },
    { sku: 'BEV-002', name: 'Orange Juice Premium 1L',    category: 'Beverages', brand: 'FreshGold',  unitPrice: 1200,  costPrice: 700,  taxRate: 0, storeId: storeMain._id,   minStockLevel: 30 },
    { sku: 'BEV-003', name: 'Energy Drink 330ml',         category: 'Beverages', brand: 'RocketFuel', unitPrice: 800,   costPrice: 450,  taxRate: 0, storeId: storeMain._id,   minStockLevel: 40 },
    { sku: 'BEV-004', name: 'Green Tea Pack 25 bags',     category: 'Beverages', brand: 'TeaLeaf',    unitPrice: 1500,  costPrice: 900,  taxRate: 0, storeId: storeBranch._id, minStockLevel: 20 },
    { sku: 'BEV-005', name: 'Coconut Water 500ml',        category: 'Beverages', brand: 'TropiCo',    unitPrice: 650,   costPrice: 350,  taxRate: 0, storeId: storeBranch._id, minStockLevel: 25 },

    // Groceries — Branch Store
    { sku: 'GRC-001', name: 'Basmati Rice 5kg',           category: 'Groceries', brand: 'Royal Chef',  unitPrice: 6500,  costPrice: 4500, taxRate: 0, storeId: storeMain._id,   minStockLevel: 10 },
    { sku: 'GRC-002', name: 'Refined Vegetable Oil 5L',   category: 'Groceries', brand: 'PureGold',    unitPrice: 8900,  costPrice: 6500, taxRate: 0, storeId: storeMain._id,   minStockLevel: 10 },
    { sku: 'GRC-003', name: 'Tomato Paste 400g × 12',     category: 'Groceries', brand: 'ChefBest',    unitPrice: 4200,  costPrice: 2800, taxRate: 0, storeId: storeBranch._id, minStockLevel: 12 },
    { sku: 'GRC-004', name: 'Wheat Flour 10kg',           category: 'Groceries', brand: 'Golden Penny', unitPrice: 7200, costPrice: 5100, taxRate: 0, storeId: storeBranch._id, minStockLevel: 8 },
    { sku: 'GRC-005', name: 'Sugar 1kg',                  category: 'Groceries', brand: 'Dangote',     unitPrice: 1600,  costPrice: 1100, taxRate: 0, storeId: storeBranch._id, minStockLevel: 20 },

    // Health & Beauty — Branch Store
    { sku: 'HB-001', name: 'Vitamin C 1000mg × 60 tabs',  category: 'Health & Beauty', brand: 'HealthPlus', unitPrice: 4500, costPrice: 2500, taxRate: 7.5, storeId: storeMain._id,   minStockLevel: 15 },
    { sku: 'HB-002', name: 'Moisturizing Lotion 400ml',   category: 'Health & Beauty', brand: 'GlowSkin',   unitPrice: 2800, costPrice: 1500, taxRate: 7.5, storeId: storeMain._id,   minStockLevel: 20 },
    { sku: 'HB-003', name: 'Anti-Bacterial Hand Wash 1L', category: 'Health & Beauty', brand: 'CleanShield', unitPrice: 1900, costPrice: 950, taxRate: 7.5, storeId: storeBranch._id, minStockLevel: 25 },
    { sku: 'HB-004', name: 'Toothpaste Triple Protection',category: 'Health & Beauty', brand: 'DentaPro',   unitPrice: 1200, costPrice: 650, taxRate: 7.5, storeId: storeBranch._id, minStockLevel: 30 },
    { sku: 'HB-005', name: 'Sunscreen SPF50 150ml',       category: 'Health & Beauty', brand: 'SunGuard',  unitPrice: 5500, costPrice: 3200, taxRate: 7.5, storeId: storeBranch._id, minStockLevel: 10 },
  ];

  const products = await Product.insertMany(
    productsRaw.map(p => ({
      ...p,
      businessId: business._id,
      description: `${p.name} — high-quality ${p.category.toLowerCase()} product by ${p.brand}.`,
      warehouseLocation: { aisle: 'A', shelf: String(Math.ceil(Math.random() * 5)), bin: String(Math.ceil(Math.random() * 20)) },
      isActive: true,
    }))
  );
  console.log(`   ✅  ${products.length} products created`);

  // ── 8. Inventory ────────────────────────────────────────────────────────
  console.log('\n📊  Seeding Inventory…');
  const inventoryQty = [80, 2, 150, 60, 30, 200, 100, 80, 150, 120, 45, 60, 90, 40, 300, 70, 110, 250, 180, 50];
  const inventoryRecords = products.map((p, i) => ({
    businessId: business._id,
    productId:  p._id,
    storeId:    p.storeId,
    quantity:   inventoryQty[i] ?? 50,
    reservedQuantity: 0,
    reorderPoint: p.minStockLevel,
    warehouseLocation: p.warehouseLocation,
    lastCounted: daysAgo(Math.floor(Math.random() * 7)),
  }));
  await Inventory.insertMany(inventoryRecords);
  console.log(`   ✅  ${inventoryRecords.length} inventory records created`);

  // ── 9. Transactions & Payments ──────────────────────────────────────────
  console.log('\n💰  Seeding Transactions & Payments…');

  // Helper: build a completed transaction with payment
  async function makeTransaction({ store, product, qty, status, daysBack, withPayment }) {
    const unitPrice   = product.unitPrice;
    const totalAmount = unitPrice * qty;
    const taxAmount   = (product.taxRate / 100) * totalAmount;

    const txnNo  = nextTxnNo();
    const createdAt = daysAgo(daysBack);

    // Create the Transaction first so we have an _id for TransactionItem
    const txn = await Transaction.create({
      businessId:        business._id,
      transactionNumber: txnNo,
      storeId:           store._id,
      salesAttendantId:  salesAttendant._id,
      items:             [],  // will push below
      subtotal:          totalAmount,
      taxTotal:          taxAmount,
      discountTotal:     0,
      totalAmount:       totalAmount + taxAmount,
      status,
      salesTimestamp: createdAt,
      createdAt,
    });

    // Now create TransactionItem with valid transactionId
    const item = await TransactionItem.create({
      businessId:    business._id,
      transactionId: txn._id,
      storeId:       store._id,
      productId:     product._id,
      name:          product.name,
      sku:           product.sku,
      quantity:      qty,
      unitPrice,
      costPrice:     product.costPrice || 0,
      totalPrice:    unitPrice * qty,
      taxRate:       product.taxRate,
      taxAmount,
    });

    // Link item back to transaction
    await Transaction.updateOne({ _id: txn._id }, { $push: { items: item._id } });

    if (withPayment && status === 'COMPLETED') {
      await Payment.create({
        businessId:    business._id,
        transactionId: txn._id,
        storeId:       store._id,
        paymentNumber: nextPymtNo(),
        amount:        txn.totalAmount,
        amountPaid:    txn.totalAmount,
        change:        0,
        method:        ['CASH', 'TRANSFER', 'CARD', 'MOBILE_MONEY'][Math.floor(Math.random() * 4)],
        status:        'COMPLETED',
        reference:     `REF-${txnNo}`,
        processedBy:   financeCashier._id,
        processedAt:   createdAt,
      });
    }

    return txn;
  }

  // Scatter products across stores
  const mainProducts   = products.filter(p => p.storeId.toString() === storeMain._id.toString());
  const branchProducts = products.filter(p => p.storeId.toString() === storeBranch._id.toString());

  const txnScenarios = [
    { store: storeMain,   product: mainProducts[0],   qty: 2, status: 'COMPLETED', daysBack: 1,  withPayment: true  },
    { store: storeMain,   product: mainProducts[1],   qty: 1, status: 'COMPLETED', daysBack: 2,  withPayment: true  },
    { store: storeMain,   product: mainProducts[2],   qty: 5, status: 'COMPLETED', daysBack: 3,  withPayment: true  },
    { store: storeMain,   product: mainProducts[3],   qty: 3, status: 'COMPLETED', daysBack: 5,  withPayment: true  },
    { store: storeMain,   product: mainProducts[4],   qty: 1, status: 'PAID',      daysBack: 0,  withPayment: false },
    { store: storeMain,   product: mainProducts[5],   qty: 10,status: 'PENDING',   daysBack: 0,  withPayment: false },
    { store: storeBranch, product: branchProducts[0], qty: 4, status: 'COMPLETED', daysBack: 7,  withPayment: true  },
    { store: storeBranch, product: branchProducts[1], qty: 2, status: 'COMPLETED', daysBack: 10, withPayment: true  },
    { store: storeBranch, product: branchProducts[2], qty: 3, status: 'COMPLETED', daysBack: 14, withPayment: true  },
    { store: storeBranch, product: branchProducts[3], qty: 1, status: 'CANCELLED', daysBack: 15, withPayment: false },
  ];

  for (const scenario of txnScenarios) {
    await makeTransaction(scenario);
  }
  const txnCount  = await Transaction.countDocuments({ businessId: business._id });
  const pymtCount = await Payment.countDocuments({ businessId: business._id });
  console.log(`   ✅  ${txnCount} transactions / ${pymtCount} payments created`);

  // ── 10. Expenses ────────────────────────────────────────────────────────
  console.log('\n🧾  Seeding Expenses…');
  await Expense.insertMany([
    { businessId: business._id, storeId: storeMain._id,   recordedBy: financeManager._id, category: 'rent',        description: 'Monthly shop rent — October',         amount: 85000, date: daysAgo(28), paymentMethod: 'TRANSFER', reference: 'RENT-OCT', status: 'APPROVED' },
    { businessId: business._id, storeId: storeMain._id,   recordedBy: financeManager._id, category: 'utilities',   description: 'Electricity bill — EKEDC',             amount: 22500, date: daysAgo(20), paymentMethod: 'TRANSFER', reference: 'ELEC-NOV', status: 'APPROVED' },
    { businessId: business._id, storeId: storeMain._id,   recordedBy: storeAdmin._id,     category: 'supplies',    description: 'Printer paper and cartridges',         amount: 8400,  date: daysAgo(10), paymentMethod: 'CASH',     reference: 'SUP-001',  status: 'APPROVED' },
    { businessId: business._id, storeId: storeBranch._id, recordedBy: warehouseManager._id, category: 'transport', description: 'Cargo delivery — Abuja warehouse',     amount: 15000, date: daysAgo(5),  paymentMethod: 'CASH',     status: 'APPROVED' },
    { businessId: business._id, storeId: storeBranch._id, recordedBy: storeAdmin._id,     category: 'maintenance', description: 'Air conditioner servicing and regas',  amount: 35000, date: daysAgo(3),  paymentMethod: 'CASH',     reference: 'MAINT-01', status: 'PENDING' },
  ]);
  console.log(`   ✅  ${await Expense.countDocuments({ businessId: business._id })} expenses created`);

  // ── 11. Notifications ───────────────────────────────────────────────────
  console.log('\n🔔  Seeding Notifications…');
  const Notification_model = mongoose.model('Notification');
  const notifSchema = Notification_model.schema;

  await Notification.insertMany([
    { userId: storeAdmin._id,       businessId: business._id, storeId: storeMain._id,   type: 'INVENTORY', title: 'Low Stock Alert',      message: 'Wireless Earbuds X2 is running low (2 units remaining). Restock soon.', read: false, priority: 'HIGH',   createdAt: daysAgo(1) },
    { userId: financeManager._id,   businessId: business._id, storeId: storeMain._id,   type: 'PAYMENT',   title: 'Payment Received',    message: 'Payment of ₦30,000 received for transaction TXN-1001 via Cash.', read: false, priority: 'MEDIUM', createdAt: daysAgo(2) },
    { userId: warehouseManager._id, businessId: business._id, storeId: storeBranch._id, type: 'INVENTORY', title: 'Stock Replenished',   message: 'Basmati Rice 5kg has been restocked to 45 units.', read: true, priority: 'LOW',    createdAt: daysAgo(3) },
    { userId: storeAdmin._id,       businessId: business._id, storeId: storeMain._id,   type: 'SYSTEM',    title: 'Subscription Active', message: 'Your PRO subscription is active and renews in 20 days.', read: true, priority: 'MEDIUM', createdAt: daysAgo(5) },
    { userId: salesManager._id,     businessId: business._id, storeId: storeMain._id,   type: 'TRANSACTION', title: 'New Transaction',   message: 'Sales transaction TXN-1004 has been completed successfully.', read: false, priority: 'MEDIUM', createdAt: daysAgo(0) },
  ]);
  console.log(`   ✅  5 notifications created`);

  // ── Summary ─────────────────────────────────────────────────────────────
  console.log('\n' + '═'.repeat(60));
  console.log('🎉  SEED COMPLETE — Storler Demo Database is ready!');
  console.log('═'.repeat(60));
  console.log(`
  Business : Storler Demo Ltd  (slug: ${BUSINESS_SLUG})
  Stores   : Main Store — Lagos  |  Branch Store — Abuja

  TEST CREDENTIALS (all passwords: ${DEFAULT_PASSWORD})
  ──────────────────────────────────────────────────────
  SUPER_ADMIN       superadmin@storler.test
  ADMIN             admin@storler.test
  SALES_MANAGER     sales.manager@storler.test
  SALES_ATTENDANT   sales.attendant@storler.test
  FINANCE_MANAGER   finance.manager@storler.test
  FINANCE_CASHIER   finance.cashier@storler.test
  WAREHOUSE_MANAGER warehouse.manager@storler.test
  WAREHOUSE_STAFF   warehouse.staff@storler.test
  ──────────────────────────────────────────────────────
  Plans          : FREE, BASIC, PRO, ENTERPRISE
  Subscription   : PRO / ACTIVE
  Products       : ${products.length} (across both stores)
  Inventory      : ${inventoryRecords.length} records
  Transactions   : ${txnCount}  (COMPLETED, PAID, PENDING, CANCELLED)
  Payments       : ${pymtCount}
  Expenses       : 5
  Notifications  : 5
  `);

  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error('\n❌  Seed failed:', err);
  mongoose.disconnect();
  process.exit(1);
});
