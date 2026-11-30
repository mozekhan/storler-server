// scripts/syncReceiptIndexesAndCounters.js
// Drops the legacy global unique index `receiptNumber_1` on `receipts`,
// syncs the new per-store compound unique index `{ storeId: 1, receiptNumber: 1 }`,
// and initializes `counters` from any existing receipts without deleting data.

require("dotenv").config();
const mongoose = require("mongoose");
const Receipt = require("../src/models/Receipt");
const Counter = require("../src/models/Counter");

async function main() {
  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI is not set");
  }

  await mongoose.connect(process.env.MONGODB_URI);
  console.log("Connected to MongoDB");

  const collection = Receipt.collection;
  const existingIndexes = await collection.indexes();
  console.log(
    "Existing indexes on receipts:",
    existingIndexes.map((i) => `${i.name} (unique=${!!i.unique})`),
  );

  // Drop legacy global unique index if present
  const legacyIdx = existingIndexes.find(
    (i) =>
      i.name === "receiptNumber_1" &&
      i.unique === true &&
      Object.keys(i.key || {}).length === 1,
  );
  if (legacyIdx) {
    await collection.dropIndex("receiptNumber_1");
    console.log("Dropped legacy global unique index: receiptNumber_1");
  }

  // Sync schema indexes (creates { storeId: 1, receiptNumber: 1 } unique)
  const syncResult = await Receipt.syncIndexes();
  console.log("Receipt.syncIndexes() result:", syncResult);

  // Sync counters from all existing receipts grouped by (storeId, year)
  const receipts = await Receipt.find(
    {},
    { storeId: 1, receiptNumber: 1 },
  ).lean();

  const maxByKey = new Map();
  const pattern = /^RCP-(\d{4})-(\d+)$/;

  for (const r of receipts) {
    if (!r.storeId || !r.receiptNumber) continue;
    const match = pattern.exec(r.receiptNumber);
    if (!match) continue;
    const year = match[1];
    const seq = parseInt(match[2], 10);
    if (!Number.isFinite(seq)) continue;
    const key = `receipt:${String(r.storeId)}:${year}`;
    const prev = maxByKey.get(key) || 0;
    if (seq > prev) {
      maxByKey.set(key, seq);
    }
  }

  for (const [key, maxSeq] of maxByKey.entries()) {
    await Counter.syncMinimum(key, maxSeq);
    console.log(`Synced counter ${key} -> min seq ${maxSeq}`);
  }

  console.log(
    `Done. Processed ${receipts.length} existing receipts across ${maxByKey.size} store-year counters.`,
  );
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
