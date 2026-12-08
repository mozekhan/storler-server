/**
 * Additive, idempotent BI backfill utility.
 * Dry-run by default; pass `--execute` to persist changes.
 *
 * Actions:
 * 1. Backfills TransactionItem.storeId & cogsAmount from parent Transaction.
 * 2. Seeds baseline OPENING StockMovement entries for existing Inventory records
 *    that do not yet have any StockMovement history.
 */
require('dotenv').config();
const mongoose = require('mongoose');
const Transaction = require('../models/Transaction');
const TransactionItem = require('../models/TransactionItem');
const Inventory = require('../models/Inventory');
const StockMovement = require('../models/StockMovement');

async function run() {
  const execute = process.argv.includes('--execute');
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`Connected. Mode: ${execute ? 'EXECUTE' : 'DRY-RUN'}`);

  const itemsMissingStore = await TransactionItem.find({ storeId: { $exists: false } }).limit(5000).lean();
  let updatedItems = 0;
  if (itemsMissingStore.length > 0) {
    const txIds = Array.from(new Set(itemsMissingStore.map((i) => String(i.transactionId))));
    const txs = await Transaction.find({ _id: { $in: txIds } }).select('_id storeId').lean();
    const txStoreMap = new Map(txs.map((t) => [String(t._id), t.storeId]));
    for (const item of itemsMissingStore) {
      const storeId = txStoreMap.get(String(item.transactionId));
      if (!storeId) continue;
      updatedItems++;
      if (execute) {
        await TransactionItem.updateOne(
          { _id: item._id },
          {
            $set: {
              storeId,
              cogsAmount: (item.costPrice || 0) * (item.quantity || 0),
            },
          },
        );
      }
    }
  }

  const inventories = await Inventory.find({ quantity: { $gt: 0 } })
    .populate('productId', 'costPrice')
    .lean();
  let seededMovements = 0;
  for (const inv of inventories) {
    const existing = await StockMovement.exists({ inventoryId: inv._id });
    if (!existing) {
      seededMovements++;
      if (execute) {
        const unitCost = inv.averageCost || inv.productId?.costPrice || 0;
        await StockMovement.create({
          businessId: inv.businessId,
          storeId: inv.storeId,
          productId: inv.productId?._id || inv.productId,
          inventoryId: inv._id,
          type: 'OPENING',
          quantityDelta: inv.quantity,
          beforeQuantity: 0,
          afterQuantity: inv.quantity,
          unitCost,
          totalCost: unitCost * inv.quantity,
          referenceType: 'Manual',
          reason: 'BI baseline inventory snapshot migration',
        });
      }
    }
  }

  console.log({ execute, transactionItemsToUpdate: updatedItems, baselineMovementsToSeed: seededMovements });
  await mongoose.disconnect();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
