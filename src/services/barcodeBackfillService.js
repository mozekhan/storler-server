// services/barcodeBackfillService.js
// Safe, idempotent, cursor-batched barcode migration for existing products & variants.
const Product = require('../models/Product');
const BarcodeService = require('./barcodeService');

class BarcodeBackfillService {
  /**
   * Backfills unique Code 128 barcodes for existing products missing a barcode
   * (and optionally products whose barcode still equals their raw SKU).
   * Preserves all product _ids, SKUs, prices, inventory, and historical transactions.
   */
  static async runBackfill({
    businessId = null,
    batchSize = 100,
    normalizeSkuCopies = false,
    dryRun = false,
  } = {}) {
    const baseFilter = {};
    if (businessId) baseFilter.businessId = businessId;

    const missingCondition = [
      { barcode: { $exists: false } },
      { barcode: null },
      { barcode: '' },
    ];
    if (normalizeSkuCopies) {
      missingCondition.push({ $expr: { $eq: ['$barcode', '$sku'] } });
    }

    let lastId = null;
    let scanned = 0;
    let updated = 0;
    let variantsUpdated = 0;
    const errors = [];

    while (true) {
      const query = {
        ...baseFilter,
        $or: [
          ...missingCondition,
          { 'variants.0': { $exists: true }, 'variants.barcode': { $in: [null, ''] } },
        ],
        ...(lastId ? { _id: { $gt: lastId } } : {}),
      };

      const batch = await Product.find(query)
        .select('_id businessId sku barcode barcodeFormat barcodeSource variants')
        .sort({ _id: 1 })
        .limit(batchSize)
        .lean();

      if (batch.length === 0) break;
      lastId = batch[batch.length - 1]._id;

      const ops = [];
      for (const prod of batch) {
        scanned += 1;
        try {
          const patch = {};
          const needsMainBarcode =
            !prod.barcode ||
            String(prod.barcode).trim() === '' ||
            (normalizeSkuCopies && String(prod.barcode).toUpperCase() === String(prod.sku || '').toUpperCase());

          if (needsMainBarcode) {
            const gen = await BarcodeService.generateUniqueBarcode(prod.businessId);
            patch.barcode = gen.barcode;
            patch.barcodeFormat = gen.barcodeFormat;
            patch.barcodeSource = 'AUTO';
            patch.barcodeGeneratedAt = gen.barcodeGeneratedAt;
          }

          if (Array.isArray(prod.variants) && prod.variants.length > 0) {
            let vChanged = false;
            const nextVariants = [];
            for (const v of prod.variants) {
              if (v && (!v.barcode || String(v.barcode).trim() === '')) {
                const vGen = await BarcodeService.generateUniqueBarcode(prod.businessId);
                nextVariants.push({ ...v, barcode: vGen.barcode });
                vChanged = true;
                variantsUpdated += 1;
              } else {
                nextVariants.push(v);
              }
            }
            if (vChanged) {
              patch.variants = nextVariants;
            }
          }

          if (Object.keys(patch).length > 0) {
            ops.push({
              updateOne: {
                filter: { _id: prod._id },
                update: { $set: patch },
              },
            });
          }
        } catch (err) {
          errors.push({ productId: String(prod._id), message: err.message });
        }
      }

      if (!dryRun && ops.length > 0) {
        const res = await Product.bulkWrite(ops, { ordered: false });
        updated += res.modifiedCount || ops.length;
      } else if (dryRun) {
        updated += ops.length;
      }
    }

    return {
      dryRun,
      scanned,
      updated,
      variantsUpdated,
      errorsCount: errors.length,
      errors: errors.slice(0, 50),
    };
  }
}

module.exports = BarcodeBackfillService;
