// scripts/seed-test-business.js
//
// Creates a complete test business:
//   - 1 Business "TestMart Enterprises" (Enterprise plan)
//   - 3 Stores (Lagos, Abuja, Port Harcourt)
//   - 6 Users (business SUPER_ADMIN, OWNER, ADMIN, SALES_MANAGER,
//              FINANCE_CASHIER, WAREHOUSE_STAFF)
//   - 6 Memberships
//   - ProductFieldConfig (Size, Color, Wholesale Price)
//   - 20 Products
//   - Inventory in all 3 stores
//   - ~15 completed transactions over 30 days
//   - 3 Expenses
//   - Notifications for each manager
//
// Idempotent: skips records that already exist by email/slug/code.
// Safe to re-run.

require('dotenv').config();
const mongoose = require('mongoose');
const crypto = require('crypto');

const Business = require('../models/Business');
const BusinessMembership = require('../models/BusinessMembership');
const Plan = require('../models/Plan');
const Subscription = require('../models/Subscription');
const SubscriptionTransaction = require('../models/SubscriptionTransaction');
const ProductFieldConfig = require('../models/ProductFieldConfig');
const Store = require('../models/Store');
const User = require('../models/User');
const Product = require('../models/Product');
const Inventory = require('../models/Inventory');
const Transaction = require('../models/Transaction');
const TransactionItem = require('../models/TransactionItem');
const Payment = require('../models/Payment');
const Expense = require('../models/Expense');
const Notification = require('../models/Notification');
const AuditLog = require('../models/AuditLog');

// ============================================================
// TEST CREDENTIALS — same password for all test users
// ============================================================
const TEST_PASSWORD = 'TestUser123!ChangeMe';

const USERS = [
  {
    email: 'superadmin@testmart.test',
    firstName: 'Sarah',
    lastName: 'SuperAdmin',
    phone: '+2348010000001',
    role: 'SUPER_ADMIN',
    membershipRole: 'OWNER',
    storeAccess: [],  // all stores
  },
  {
    email: 'owner@testmart.test',
    firstName: 'Oluwaseun',
    lastName: 'Adebayo',
    phone: '+2348010000002',
    role: 'ADMIN',
    membershipRole: 'OWNER',
    storeAccess: [],  // all stores
  },
  {
    email: 'admin@testmart.test',
    firstName: 'Chiamaka',
    lastName: 'Okafor',
    phone: '+2348010000003',
    role: 'ADMIN',
    membershipRole: 'ADMIN',
    storeAccess: [],  // all stores
  },
  {
    email: 'sales.manager@testmart.test',
    firstName: 'Tunde',
    lastName: 'Bakare',
    phone: '+2348010000004',
    role: 'SALES_MANAGER',
    membershipRole: 'MANAGER',
    storeAccess: ['lagos'],  // Lagos only
  },
  {
    email: 'cashier@testmart.test',
    firstName: 'Ngozi',
    lastName: 'Eze',
    phone: '+2348010000005',
    role: 'FINANCE_CASHIER',
    membershipRole: 'STAFF',
    storeAccess: ['lagos'],
  },
  {
    email: 'warehouse@testmart.test',
    firstName: 'Emeka',
    lastName: 'Nwosu',
    phone: '+2348010000006',
    role: 'WAREHOUSE_STAFF',
    membershipRole: 'STAFF',
    storeAccess: ['lagos', 'abuja'],  // two warehouses
  },
];

const STORES = [
  {
    key: 'lagos',
    name: 'TestMart Lagos — Main',
    code: 'TML-LAG',
    address: {
      street: '14 Adeola Odeku Street',
      city: 'Victoria Island',
      state: 'Lagos',
      country: 'Nigeria',
      zipCode: '101241',
    },
    phone: '+2349012345001',
    email: 'lagos@testmart.test',
  },
  {
    key: 'abuja',
    name: 'TestMart Abuja — Central',
    code: 'TML-ABJ',
    address: {
      street: 'Plot 1234 Aminu Kano Crescent',
      city: 'Wuse II',
      state: 'FCT',
      country: 'Nigeria',
      zipCode: '900288',
    },
    phone: '+2349012345002',
    email: 'abuja@testmart.test',
  },
  {
    key: 'portharcourt',
    name: 'TestMart Port Harcourt — Branch',
    code: 'TML-PHC',
    address: {
      street: '45 Olu Obasanjo Road',
      city: 'Port Harcourt',
      state: 'Rivers',
      country: 'Nigeria',
      zipCode: '500272',
    },
    phone: '+2349012345003',
    email: 'ph@testmart.test',
  },
];

const PRODUCTS = [
  // Electronics
  { sku: 'ELE-TVS-001', name: 'Samsung 55" Smart TV', category: 'Electronics', subCategory: 'Televisions', brand: 'Samsung', unitPrice: 450000, costPrice: 380000, taxRate: 7.5, size: null, color: null, wholesale: 420000 },
  { sku: 'ELE-PHN-001', name: 'iPhone 15 Pro 128GB', category: 'Electronics', subCategory: 'Smartphones', brand: 'Apple', unitPrice: 1250000, costPrice: 1050000, taxRate: 7.5, size: '128GB', color: 'Natural Titanium', wholesale: 1180000 },
  { sku: 'ELE-LPT-001', name: 'MacBook Air M3 13"', category: 'Electronics', subCategory: 'Laptops', brand: 'Apple', unitPrice: 1850000, costPrice: 1600000, taxRate: 7.5, size: '13-inch', color: 'Midnight', wholesale: 1750000 },
  { sku: 'ELE-HDP-001', name: 'Sony WH-1000XM5', category: 'Electronics', subCategory: 'Audio', brand: 'Sony', unitPrice: 380000, costPrice: 310000, taxRate: 7.5, size: null, color: 'Black', wholesale: 350000 },
  { sku: 'ELE-CHR-001', name: 'Anker 65W GaN Charger', category: 'Electronics', subCategory: 'Accessories', brand: 'Anker', unitPrice: 25000, costPrice: 18000, taxRate: 7.5, size: null, color: 'White', wholesale: 22000 },

  // Fashion
  { sku: 'FSH-SHT-001', name: 'Classic Cotton Shirt', category: 'Fashion', subCategory: 'Shirts', brand: 'TM Basics', unitPrice: 15000, costPrice: 8500, taxRate: 7.5, size: 'M', color: 'White', wholesale: 12000 },
  { sku: 'FSH-SHT-002', name: 'Classic Cotton Shirt', category: 'Fashion', subCategory: 'Shirts', brand: 'TM Basics', unitPrice: 15000, costPrice: 8500, taxRate: 7.5, size: 'L', color: 'White', wholesale: 12000 },
  { sku: 'FSH-SHT-003', name: 'Classic Cotton Shirt', category: 'Fashion', subCategory: 'Shirts', brand: 'TM Basics', unitPrice: 15000, costPrice: 8500, taxRate: 7.5, size: 'XL', color: 'Navy', wholesale: 12000 },
  { sku: 'FSH-JNS-001', name: 'Slim Fit Denim Jeans', category: 'Fashion', subCategory: 'Trousers', brand: 'TM Basics', unitPrice: 22000, costPrice: 13000, taxRate: 7.5, size: '32', color: 'Indigo', wholesale: 18000 },
  { sku: 'FSH-JNS-002', name: 'Slim Fit Denim Jeans', category: 'Fashion', subCategory: 'Trousers', brand: 'TM Basics', unitPrice: 22000, costPrice: 13000, taxRate: 7.5, size: '34', color: 'Indigo', wholesale: 18000 },

  // Groceries
  { sku: 'GRO-RIC-001', name: 'Premium Long Grain Rice 5kg', category: 'Groceries', subCategory: 'Staples', brand: 'Royal Feast', unitPrice: 8500, costPrice: 6500, taxRate: 7.5, size: '5kg', color: null, wholesale: 7500 },
  { sku: 'GRO-OIL-001', name: 'Golden Penny Vegetable Oil 5L', category: 'Groceries', subCategory: 'Cooking Oil', brand: 'Golden Penny', unitPrice: 12000, costPrice: 9500, taxRate: 7.5, size: '5L', color: null, wholesale: 10500 },
  { sku: 'GRO-SGR-001', name: 'Dangote Granulated Sugar 1kg', category: 'Groceries', subCategory: 'Staples', brand: 'Dangote', unitPrice: 1800, costPrice: 1400, taxRate: 7.5, size: '1kg', color: null, wholesale: 1600 },
  { sku: 'GRO-TEA-001', name: 'Lipton Yellow Label Tea 100 Bags', category: 'Groceries', subCategory: 'Beverages', brand: 'Lipton', unitPrice: 3200, costPrice: 2400, taxRate: 7.5, size: '100 bags', color: null, wholesale: 2800 },
  { sku: 'GRO-WTR-001', name: 'Eva Table Water 75cl (Pack of 12)', category: 'Groceries', subCategory: 'Beverages', brand: 'Eva', unitPrice: 2400, costPrice: 1800, taxRate: 7.5, size: '75cl x12', color: null, wholesale: 2100 },

  // Home & Garden
  { sku: 'HOM-PAN-001', name: 'Non-Stick Frying Pan 28cm', category: 'Home & Garden', subCategory: 'Cookware', brand: 'Tefal', unitPrice: 18000, costPrice: 12000, taxRate: 7.5, size: '28cm', color: 'Black', wholesale: 15000 },
  { sku: 'HOM-ORG-001', name: '6-Tier Shoe Rack', category: 'Home & Garden', subCategory: 'Storage', brand: 'TM Home', unitPrice: 25000, costPrice: 17000, taxRate: 7.5, size: '6-tier', color: 'Brown', wholesale: 21000 },
  { sku: 'HOM-LMP-001', name: 'LED Desk Lamp with USB Port', category: 'Home & Garden', subCategory: 'Lighting', brand: 'Philips', unitPrice: 14500, costPrice: 9500, taxRate: 7.5, size: null, color: 'White', wholesale: 12000 },
  { sku: 'HOM-PIL-001', name: 'Memory Foam Pillow', category: 'Home & Garden', subCategory: 'Bedding', brand: 'SleepWell', unitPrice: 12000, costPrice: 7500, taxRate: 7.5, size: 'Standard', color: 'White', wholesale: 10000 },
  { sku: 'HOM-TWL-001', name: 'Egyptian Cotton Towel Set (4-piece)', category: 'Home & Garden', subCategory: 'Bath', brand: 'Luxe', unitPrice: 28000, costPrice: 19000, taxRate: 7.5, size: '4-piece', color: 'Grey', wholesale: 24000 },
];

const slugify = (s) =>
  String(s).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

const main = async () => {
  await mongoose.connect(process.env.MONGODB_URI);

  // ============================================================
  // 1. PLANS (must exist first)
  // ============================================================
  const enterprisePlan = await Plan.findOne({ code: 'ENTERPRISE' });
  if (!enterprisePlan) {
    console.error('ENTERPRISE plan not found. Run seed-plans.js first.');
    process.exit(1);
  }

  // ============================================================
  // 4. USERS + MEMBERSHIPS
  // ============================================================
  const userMap = {};
  for (const userDef of USERS) {
    let user = await User.findOne({ email: userDef.email });
    if (!user) {
      user = await User.create({
        firstName: userDef.firstName,
        lastName: userDef.lastName,
        email: userDef.email,
        password: TEST_PASSWORD,
        phone: userDef.phone,
        role: userDef.role,
        storeId: userDef.role === 'SUPER_ADMIN' ? undefined : storeMap.lagos._id,
        currentStoreId: userDef.role === 'SUPER_ADMIN' ? undefined : storeMap.lagos._id,
        assignedStores: userDef.storeAccess.map((k) => storeMap[k]?._id).filter(Boolean),
        isActive: true,
      });
      console.log(`  ✓ User: ${user.email} (${user.role})`);
    } else {
      console.log(`  [skip] User: ${user.email}`);
    }
    userMap[userDef.email] = user;

    // Membership
    const membershipExists = await BusinessMembership.findOne({
      userId: user._id,
      businessId: business._id,
    });
    if (!membershipExists) {
      await BusinessMembership.create({
        businessId: business._id,
        userId: user._id,
        role: userDef.membershipRole,
        legacyRole: userDef.role,
        storeAccess: userDef.storeAccess.map((k) => storeMap[k]?._id).filter(Boolean),
        status: 'ACTIVE',
        joinedAt: new Date(),
      });
    }
  }

  // Set business owner
  const ownerUser = userMap['owner@testmart.test'];
  if (!business.ownerId) {
    business.ownerId = ownerUser._id;
    await business.save();
  }

  // ============================================================
  // 2. BUSINESS
  // ============================================================
  let business = await Business.findOne({ slug: 'testmart-enterprises' });
  if (!business) {
    business = await Business.create({
      name: 'TestMart Enterprises',
      slug: 'testmart-enterprises',
      category: 'retail',
      currency: 'NGN',
      timezone: 'Africa/Lagos',
      isActive: true,
      onboardingStep: 'completed',
      settings: {
        invoicePrefix: 'TM',
        receiptFooter: 'Thank you for shopping with TestMart!',
        taxRate: 7.5,
        defaultLowStockThreshold: 10,
      },
      metrics: { storeCount: 0, productCount: 0, staffCount: 0 },
    });
    console.log(`✓ Business created: ${business.name} (${business.slug})`);
  } else {
    console.log(`[skip] Business exists: ${business.name}`);
  }

  // ============================================================
  // 3. STORES
  // ============================================================
  const storeMap = {};
  for (const storeDef of STORES) {
    let store = await Store.findOne({ businessId: business._id, code: storeDef.code });
    if (!store) {
      store = await Store.create({
        businessId: business._id,
        name: storeDef.name,
        code: storeDef.code,
        address: storeDef.address,
        phone: storeDef.phone,
        email: storeDef.email,
        taxRate: 7.5,
        currency: 'NGN',
        timezone: 'Africa/Lagos',
        receiptFooter: 'Thank you for shopping with TestMart!',
        isActive: true,
      });
      console.log(`  ✓ Store: ${store.name} (${store.code})`);
    } else {
      console.log(`  [skip] Store: ${store.name}`);
    }
    storeMap[storeDef.key] = store;
  }

  

  // ============================================================
  // 5. SUBSCRIPTION (Enterprise, ACTIVE, 1 year)
  // ============================================================
  let subscription = await Subscription.findOne({
    businessId: business._id,
    status: { $in: ['TRIAL', 'ACTIVE'] },
  });
  if (!subscription) {
    const now = new Date();
    const oneYear = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);

    subscription = await Subscription.create({
      businessId: business._id,
      planId: enterprisePlan._id,
      planCode: enterprisePlan.code,
      planSnapshot: {
        features: enterprisePlan.features,
        limits: enterprisePlan.limits,
      },
      status: 'ACTIVE',
      provider: 'MANUAL',
      currentPeriodStart: now,
      currentPeriodEnd: oneYear,
      autoRenew: true,
    });

    await SubscriptionTransaction.create({
      subscriptionId: subscription._id,
      businessId: business._id,
      provider: 'MANUAL',
      providerEventId: `seed_grant_${subscription._id}_${Date.now()}`,
      eventType: 'MANUAL_GRANT',
      amount: 20000,
      currency: 'NGN',
      rawPayload: { source: 'seed-test-business.js', note: 'Test Enterprise plan' },
    });

    console.log(`  ✓ Subscription: ENTERPRISE (ends ${oneYear.toISOString().slice(0, 10)})`);
  } else {
    console.log(`  [skip] Subscription: ${subscription.planCode}`);
  }

  // ============================================================
  // 6. CUSTOM FIELDS CONFIG
  // ============================================================
  const productFieldExists = await ProductFieldConfig.findOne({
    businessId: business._id,
    entity: 'product',
  });
  if (!productFieldExists) {
    await ProductFieldConfig.create({
      businessId: business._id,
      entity: 'product',
      version: 2,  // version 2 = added Size + Color
      fields: [
        { key: 'sku', label: 'SKU', type: 'sku', required: true, order: 1, isSystem: true, visible: true },
        { key: 'name', label: 'Product Name', type: 'text', required: true, order: 2, isSystem: true, visible: true },
        { key: 'description', label: 'Description', type: 'longtext', required: false, order: 3, isSystem: false, visible: true },
        { key: 'category', label: 'Category', type: 'text', required: true, order: 4, isSystem: false, visible: true },
        { key: 'subCategory', label: 'Sub-Category', type: 'text', required: false, order: 5, isSystem: false, visible: true },
        { key: 'brand', label: 'Brand', type: 'text', required: false, order: 6, isSystem: false, visible: true },
        { key: 'barcode', label: 'Barcode', type: 'barcode', required: false, order: 7, isSystem: false, visible: true },
        { key: 'unitOfMeasure', label: 'Unit of Measure', type: 'text', required: false, order: 8, isSystem: false, visible: true },
        { key: 'size', label: 'Size', type: 'text', required: false, order: 9, isSystem: false, visible: true },
        { key: 'color', label: 'Color', type: 'text', required: false, order: 10, isSystem: false, visible: true },
      ],
    });
    console.log('  ✓ Product field config: 10 fields (includes Size, Color)');
  }

  const pricingConfigExists = await ProductFieldConfig.findOne({
    businessId: business._id,
    entity: 'pricing',
  });
  if (!pricingConfigExists) {
    await ProductFieldConfig.create({
      businessId: business._id,
      entity: 'pricing',
      version: 2,
      fields: [
        { key: 'unitPrice', label: 'Retail Price', type: 'currency', required: true, order: 1, isSystem: true, visible: true },
        { key: 'costPrice', label: 'Cost Price', type: 'currency', required: false, order: 2, isSystem: false, visible: true },
        { key: 'wholesalePrice', label: 'Wholesale Price', type: 'currency', required: false, order: 3, isSystem: false, visible: true },
        { key: 'taxRate', label: 'Tax Rate (%)', type: 'number', required: false, order: 4, isSystem: false, visible: true, validation: { min: 0, max: 100 } },
      ],
    });
    console.log('  ✓ Pricing config: 4 fields (includes Wholesale Price)');
  }

  // ============================================================
  // 7. PRODUCTS + INVENTORY
  // ============================================================
  const lagosStore = storeMap.lagos;
  let productsCreated = 0;
  let inventoryCreated = 0;

  for (const p of PRODUCTS) {
    let product = await Product.findOne({ businessId: business._id, sku: p.sku });
    if (!product) {
      product = await Product.create({
        businessId: business._id,
        storeId: lagosStore._id,
        sku: p.sku,
        name: p.name,
        description: `${p.name} — ${p.category}${p.subCategory ? ' / ' + p.subCategory : ''}`,
        category: p.category,
        subCategory: p.subCategory || '',
        brand: p.brand || '',
        unitPrice: p.unitPrice,
        costPrice: p.costPrice,
        taxRate: p.taxRate,
        barcode: p.sku,
        minStockLevel: 10,
        maxStockLevel: 200,
        unitOfMeasure: 'each',
        isActive: true,
        customFields: {
          ...(p.size ? { size: p.size } : {}),
          ...(p.color ? { color: p.color } : {}),
        },
        customPricing: {
          ...(p.wholesale ? { wholesalePrice: p.wholesale } : {}),
        },
      });
      productsCreated++;
    }

    // Inventory in all 3 stores
    for (const store of Object.values(storeMap)) {
      const inv = await Inventory.findOne({
        businessId: business._id,
        productId: product._id,
        storeId: store._id,
      });
      if (!inv) {
        // Deterministic but "random-looking" quantities, some low
        const seed = crypto.createHash('md5').update(`${product.sku}-${store.code}`).digest()[0];
        const quantity = seed < 30 ? 3 : seed < 60 ? 8 : 50 + (seed % 100);
        await Inventory.create({
          businessId: business._id,
          productId: product._id,
          storeId: store._id,
          quantity,
          reservedQuantity: 0,
          reorderPoint: 10,
          warehouseLocation: { aisle: 'A', shelf: String((seed % 5) + 1), bin: store.code.slice(-3) },
          lastCounted: new Date(),
        });
        inventoryCreated++;
      }
    }
  }
  console.log(`  ✓ Products: ${productsCreated} created (${PRODUCTS.length} total)`);
  console.log(`  ✓ Inventory rows: ${inventoryCreated} created across 3 stores`);

  // ============================================================
  // 8. TRANSACTIONS + PAYMENTS
  // ============================================================
  const txnExists = await Transaction.countDocuments({ businessId: business._id });
  if (txnExists === 0) {
    const allProducts = await Product.find({ businessId: business._id }).limit(20);
    const salesUsers = [
      userMap['owner@testmart.test'],
      userMap['sales.manager@testmart.test'],
      userMap['admin@testmart.test'],
    ];
    const cashierUser = userMap['cashier@testmart.test'];

    let created = 0;
    for (let i = 0; i < 15; i++) {
      const daysAgo = Math.floor(i * 2);  // every 2 days
      const createdAt = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
      const store = i % 3 === 0 ? storeMap.lagos : i % 3 === 1 ? storeMap.abuja : storeMap.portHarcourt;
      const attendant = salesUsers[i % salesUsers.length];

      // Pick 1-4 products
      const itemCount = 1 + (i % 4);
      const chosen = [];
      for (let j = 0; j < itemCount; j++) {
        chosen.push(allProducts[(i * 3 + j) % allProducts.length]);
      }

      // Compute totals
      let subtotal = 0;
      let taxTotal = 0;
      for (const p of chosen) {
        const qty = 1 + (j(i) % 3);
        const lineTotal = p.unitPrice * qty;
        subtotal += lineTotal;
        taxTotal += (lineTotal * p.taxRate) / 100;
      }
      const totalAmount = subtotal + taxTotal;

      const status = i % 7 === 6 ? 'SALES_QR' : 'COMPLETED';
      const paymentMethod = ['CASH', 'CARD', 'TRANSFER', 'MOBILE_MONEY'][i % 4];
      const amountPaid = Math.ceil(totalAmount / 100) * 100;

      const txn = await Transaction.create({
        businessId: business._id,
        storeId: store._id,
        transactionNumber: `STR-TEST-${String(i + 1).padStart(4, '0')}`,
        salesAttendantId: attendant._id,
        financeAttendantId: status === 'COMPLETED' ? cashierUser._id : undefined,
        subtotal,
        taxTotal,
        totalAmount,
        salesTimestamp: createdAt,
        paymentTimestamp: status === 'COMPLETED' ? createdAt : undefined,
        status,
        salesStatus: 'SALES_QR_PRINTED',
        paymentStatus: status === 'COMPLETED' ? 'PAID' : 'PENDING',
        paymentMethod: status === 'COMPLETED' ? paymentMethod : undefined,
        paymentAmount: status === 'COMPLETED' ? totalAmount : undefined,
        amountPaid: status === 'COMPLETED' ? amountPaid : undefined,
        changeAmount: status === 'COMPLETED' ? amountPaid - totalAmount : undefined,
        salesQRData: `seed-qr-sales-${i}-${crypto.randomBytes(8).toString('hex')}`,
        paymentQRData: status === 'COMPLETED' ? `seed-qr-payment-${i}-${crypto.randomBytes(8).toString('hex')}` : undefined,
        salesQRGeneratedAt: createdAt,
        paymentQRGeneratedAt: status === 'COMPLETED' ? createdAt : undefined,
        createdAt,
      });

      // Create TransactionItems
      for (const p of chosen) {
        const qty = 1 + (j(i) % 3);
        const lineTotal = p.unitPrice * qty;
        const lineTax = (lineTotal * p.taxRate) / 100;
        await TransactionItem.create({
          businessId: business._id,
          transactionId: txn._id,
          productId: p._id,
          sku: p.sku,
          name: p.name,
          quantity: qty,
          unitPrice: p.unitPrice,
          costPrice: p.costPrice,
          totalPrice: lineTotal,
          taxRate: p.taxRate,
          taxAmount: lineTax,
        });
      }

      // Create Payment
      if (status === 'COMPLETED') {
        await Payment.create({
          businessId: business._id,
          transactionId: txn._id,
          storeId: store._id,
          paymentNumber: `PAY-TEST-${String(i + 1).padStart(4, '0')}`,
          amount: totalAmount,
          amountPaid,
          change: amountPaid - totalAmount,
          method: paymentMethod,
          status: 'COMPLETED',
          reference: `SEED-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
          processedBy: cashierUser._id,
          processedAt: createdAt,
        });
      }
      created++;
    }
    console.log(`  ✓ Transactions: ${created} created (with items + payments + QR data)`);
  } else {
    console.log(`  [skip] Transactions: ${txnExists} already exist`);
  }

  // Helper to spread items per transaction
  function j(i) {
    return (i * 7 + 3) % 5;
  }

  // ============================================================
  // 9. EXPENSES
  // ============================================================
  const expensesExist = await Expense.countDocuments({ businessId: business._id });
  if (expensesExist === 0) {
    const ownerUser2 = userMap['owner@testmart.test'];
    const expenses = [
      { category: 'rent', description: 'Monthly rent — Lagos Main', amount: 500000, daysAgo: 5 },
      { category: 'salaries', description: 'Staff salaries — November', amount: 1200000, daysAgo: 10 },
      { category: 'supplies', description: 'Store supplies and packaging', amount: 45000, daysAgo: 15 },
    ];
    for (const e of expenses) {
      await Expense.create({
        businessId: business._id,
        storeId: lagosStore._id,
        category: e.category,
        description: e.description,
        amount: e.amount,
        currency: 'NGN',
        date: new Date(Date.now() - e.daysAgo * 24 * 60 * 60 * 1000),
        paymentMethod: 'TRANSFER',
        status: 'APPROVED',
        recordedBy: ownerUser2._id,
      });
    }
    console.log(`  ✓ Expenses: ${expenses.length} created`);
  }

  // ============================================================
  // 10. NOTIFICATIONS
  // ============================================================
  const notifExists = await Notification.countDocuments({ businessId: business._id });
  if (notifExists === 0) {
    const recipients = [
      userMap['owner@testmart.test'],
      userMap['sales.manager@testmart.test'],
      userMap['warehouse@testmart.test'],
    ];
    const notifications = [
      { type: 'INVENTORY', title: 'Low stock alert', message: '5 products are below reorder point in Lagos store', priority: 'HIGH' },
      { type: 'TRANSACTION', title: 'New sale completed', message: 'A ₦450,000 sale was completed', priority: 'MEDIUM' },
      { type: 'REPORT', title: 'Weekly report ready', message: 'Your weekly sales report is ready to view', priority: 'MEDIUM' },
      { type: 'SYSTEM', title: 'Subscription renewed', message: 'Enterprise plan renewed successfully', priority: 'LOW' },
    ];
    for (const r of recipients) {
      for (const n of notifications) {
        await Notification.create({
          businessId: business._id,
          userId: r._id,
          storeId: lagosStore._id,
          type: n.type,
          title: n.title,
          message: n.message,
          priority: n.priority,
          read: Math.random() > 0.6,
          delivered: true,
        });
      }
    }
    console.log(`  ✓ Notifications: ${notifications.length * recipients.length} created`);
  }

  // ============================================================
  // 11. BUSINESS METRICS UPDATE
  // ============================================================
  business.metrics = {
    storeCount: await Store.countDocuments({ businessId: business._id, isActive: true }),
    productCount: await Product.countDocuments({ businessId: business._id, isActive: true }),
    staffCount: await BusinessMembership.countDocuments({ businessId: business._id, status: 'ACTIVE' }),
  };
  await business.save();

  // ============================================================
  // 12. AUDIT LOG ENTRY
  // ============================================================
  await AuditLog.create({
    actorId: ownerUser._id,
    actorRole: ownerUser.role,
    action: 'CREATE',
    resourceType: 'Store',
    resourceId: business._id,
    storeId: lagosStore._id,
    details: {
      metadata: {
        scope: 'seed',
        action: 'seed_test_business',
        note: 'Data created by seed-test-business.js',
      },
    },
  });

  // ============================================================
  // SUMMARY
  // ============================================================
  console.log('\n═══════════════════════════════════════════════════════════════');
  console.log('  TEST BUSINESS READY');
  console.log('═══════════════════════════════════════════════════════════════');
  console.log(`  Business:      ${business.name} (slug: ${business.slug})`);
  console.log(`  Plan:          ${subscription.planCode} (ACTIVE)`);
  console.log(`  Stores:        ${business.metrics.storeCount}`);
  console.log(`  Products:      ${business.metrics.productCount}`);
  console.log(`  Staff:         ${business.metrics.staffCount}`);
  console.log('');
  console.log('  BUSINESS USERS (password for all: TestUser123!ChangeMe):');
  for (const u of USERS) {
    console.log(`    ${u.role.padEnd(18)} ${u.email}`);
  }
  console.log('');
  console.log('  PLATFORM ADMIN:');
  console.log(`    admin@storemanagement.test (password: TestAdmin123!ChangeMe)`);
  console.log('');
  console.log('  LOGIN URLS:');
  console.log('    Mobile app:          exp:// (or your dev client)');
  console.log('    Enterprise web:      http://localhost:3000/login');
  console.log('    Platform admin:      http://localhost:3001/login');
  console.log('═══════════════════════════════════════════════════════════════');

  await mongoose.disconnect();
};

main().catch((err) => {
  console.error('\nSeed failed:', err);
  process.exit(1);
});