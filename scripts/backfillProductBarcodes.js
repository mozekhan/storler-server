// scripts/backfillProductBarcodes.js
// Usage: node scripts/backfillProductBarcodes.js [--dry-run] [--normalize-sku] [--business=<id>]
require('dotenv').config();
const mongoose = require('mongoose');
const BarcodeBackfillService = require('../src/services/barcodeBackfillService');

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const normalizeSkuCopies = args.includes('--normalize-sku');
  const bizArg = args.find((a) => a.startsWith('--business='));
  const businessId = bizArg ? bizArg.split('=')[1] : null;

  await mongoose.connect(process.env.MONGODB_URI);
  console.log('[Backfill] Connected to MongoDB. Starting barcode backfill...', {
    dryRun,
    normalizeSkuCopies,
    businessId: businessId || 'ALL',
  });

  const summary = await BarcodeBackfillService.runBackfill({
    businessId,
    normalizeSkuCopies,
    dryRun,
  });

  console.log('[Backfill] Completed:', JSON.stringify(summary, null, 2));
  await mongoose.connection.close();
}

main().catch((err) => {
  console.error('[Backfill] Fatal error:', err);
  process.exit(1);
});
