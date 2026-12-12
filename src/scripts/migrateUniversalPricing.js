/**
 * Idempotent, Non-Destructive Universal Pricing Migration Script
 *
 * Safely migrates existing Businesses, Customers, and Products to the
 * Storler Universal Pricing Engine without modifying or corrupting any
 * existing Product.unitPrice, Product.customPricing, or historical Transactions.
 *
 * Usage:
 *   node src/scripts/migrateUniversalPricing.js [--dry-run]
 */

require('dotenv').config();
const mongoose = require('mongoose');
const Business = require('../models/Business');
const Product = require('../models/Product');
const Customer = require('../models/Customer');
const PricingSettings = require('../models/PricingSettings');
const PriceList = require('../models/PriceList');
const ProductPricing = require('../models/ProductPricing');
const ProductPrice = require('../models/ProductPrice');
const CustomerGroup = require('../models/CustomerGroup');

const SYSTEM_PRICING_KEYS = new Set(['unitPrice', 'costPrice', 'taxRate']);

async function migrateBusiness(business, { dryRun = false } = {}) {
  const stats = {
    businessId: String(business._id),
    businessName: business.name,
    settingsCreated: 0,
    priceListsCreated: 0,
    customerGroupsCreated: 0,
    customersLinked: 0,
    productPricingsCreated: 0,
    productPricesCreated: 0,
  };

  const currency = (business.currency || 'NGN').toUpperCase();

  // 1. Ensure default "Standard Retail" PriceList
  let defaultList = await PriceList.findOne({ businessId: business._id, isDefault: true });
  if (!defaultList) {
    defaultList = await PriceList.findOne({ businessId: business._id, code: 'RETAIL' });
  }
  if (!defaultList) {
    stats.priceListsCreated += 1;
    if (!dryRun) {
      defaultList = await PriceList.create({
        businessId: business._id,
        name: 'Standard Retail',
        code: 'RETAIL',
        description: 'Default retail selling price list (auto-migrated)',
        currency,
        priority: 100,
        isDefault: true,
        isActive: true,
      });
    }
  }

  // 2. Ensure business-level PricingSettings
  const existingSettings = await PricingSettings.findOne({ businessId: business._id, storeId: null });
  if (!existingSettings) {
    stats.settingsCreated += 1;
    if (!dryRun) {
      await PricingSettings.create({
        businessId: business._id,
        storeId: null,
        defaultPricingMethod: 'FIXED',
        defaultPriceListId: defaultList?._id || null,
        currency,
      });
    }
  }

  // 3. Migrate Customer groups & link Customer.customerGroupId
  const customers = await Customer.find({ businessId: business._id }).lean();
  const groupCache = new Map();
  const existingGroups = await CustomerGroup.find({ businessId: business._id }).lean();
  for (const g of existingGroups) groupCache.set(g.code, g);

  for (const cust of customers) {
    const code = (cust.customerGroup || 'RETAIL').toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    let grp = groupCache.get(code);
    if (!grp) {
      stats.customerGroupsCreated += 1;
      if (!dryRun) {
        grp = await CustomerGroup.create({
          businessId: business._id,
          name: code.charAt(0) + code.slice(1).toLowerCase(),
          code,
          defaultPriceListId: code === 'RETAIL' ? defaultList?._id || null : null,
        });
        groupCache.set(code, grp);
      } else {
        grp = { _id: 'dry-run-group', code };
        groupCache.set(code, grp);
      }
    }
    if (!cust.customerGroupId && grp?._id && !dryRun) {
      await Customer.updateOne({ _id: cust._id }, { $set: { customerGroupId: grp._id } });
      stats.customersLinked += 1;
    } else if (!cust.customerGroupId) {
      stats.customersLinked += 1;
    }
  }

  // 4. Migrate Products -> ProductPricing + ProductPrice (non-destructive)
  const products = await Product.find({ businessId: business._id }).lean();
  const priceListByCode = new Map();
  const allLists = await PriceList.find({ businessId: business._id }).lean();
  for (const pl of allLists) priceListByCode.set(pl.code, pl);

  for (const p of products) {
    const existingProfile = await ProductPricing.findOne({
      businessId: business._id,
      productId: p._id,
      storeId: null,
    }).lean();

    if (!existingProfile) {
      stats.productPricingsCreated += 1;
      if (!dryRun) {
        await ProductPricing.create({
          businessId: business._id,
          productId: p._id,
          storeId: null,
          pricingMode: 'INHERIT_BUSINESS',
          standardPrice: Number(p.unitPrice || 0),
          baseUnit: {
            code: 'BASE',
            name: p.unitOfMeasure || 'Unit',
          },
          isActive: p.isActive !== false,
        });
      }
    }

    // Default price list entry
    if (defaultList?._id) {
      const existingBasePrice = await ProductPrice.findOne({
        businessId: business._id,
        productId: p._id,
        priceListId: defaultList._id,
        variantSku: '',
        unitCode: 'BASE',
        storeId: null,
      }).lean();

      if (!existingBasePrice) {
        stats.productPricesCreated += 1;
        if (!dryRun) {
          await ProductPrice.create({
            businessId: business._id,
            productId: p._id,
            priceListId: defaultList._id,
            storeId: null,
            variantSku: '',
            unitCode: 'BASE',
            unitPrice: Number(p.unitPrice || 0),
            currency,
            isActive: true,
          });
        }
      }
    }

    // Non-destructively map numeric customPricing keys to dynamic PriceLists
    if (p.customPricing && typeof p.customPricing === 'object') {
      const entries =
        p.customPricing instanceof Map
          ? [...p.customPricing.entries()]
          : Object.entries(p.customPricing);

      for (const [rawKey, rawVal] of entries) {
        if (SYSTEM_PRICING_KEYS.has(rawKey) || rawKey.endsWith('__archived')) continue;
        const numVal = Number(rawVal);
        if (!Number.isFinite(numVal) || numVal <= 0) continue;

        const plCode = rawKey.toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 50);
        let pl = priceListByCode.get(plCode);
        if (!pl) {
          stats.priceListsCreated += 1;
          if (!dryRun) {
            pl = await PriceList.create({
              businessId: business._id,
              name: rawKey.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
              code: plCode,
              description: `Migrated from legacy custom pricing field "${rawKey}"`,
              currency,
              priority: 110,
              isDefault: false,
              isActive: true,
            });
            priceListByCode.set(plCode, pl);
          } else {
            pl = { _id: `dry-${plCode}`, code: plCode };
            priceListByCode.set(plCode, pl);
          }
        }

        if (!dryRun && pl?._id) {
          const exists = await ProductPrice.findOne({
            businessId: business._id,
            productId: p._id,
            priceListId: pl._id,
            variantSku: '',
            unitCode: 'BASE',
            storeId: null,
          }).lean();
          if (!exists) {
            await ProductPrice.create({
              businessId: business._id,
              productId: p._id,
              priceListId: pl._id,
              storeId: null,
              variantSku: '',
              unitCode: 'BASE',
              unitPrice: numVal,
              currency,
              isActive: true,
            });
            stats.productPricesCreated += 1;
          }
        } else {
          stats.productPricesCreated += 1;
        }
      }
    }
  }

  return stats;
}

async function runMigration({ dryRun = false } = {}) {
  const businesses = await Business.find({}).select('_id name currency').lean();
  const results = [];
  for (const b of businesses) {
    results.push(await migrateBusiness(b, { dryRun }));
  }
  return results;
}

if (require.main === module) {
  const dryRun = process.argv.includes('--dry-run');
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) {
    console.error('MONGODB_URI is not set.');
    process.exit(1);
  }
  mongoose
    .connect(uri)
    .then(async () => {
      console.log(`[migrateUniversalPricing] Connected. dryRun=${dryRun}`);
      const results = await runMigration({ dryRun });
      console.table(results);
      await mongoose.disconnect();
      process.exit(0);
    })
    .catch((err) => {
      console.error('[migrateUniversalPricing] Failed:', err);
      process.exit(1);
    });
}

module.exports = { migrateBusiness, runMigration };
