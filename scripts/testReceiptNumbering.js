// scripts/testReceiptNumbering.js
// Verifies atomic per-store receipt numbering:
// 1. Concurrent receipt creation within a store produces unique sequential numbers
// 2. Two different stores (even in the same business) can independently have RCP-YYYY-000001
// 3. Pre-existing test receipts in a store do not collide with new receipts
// 4. Year transitions get independent per-store-year counters
// 5. Same (storeId, receiptNumber) is rejected by MongoDB compound unique index

require("dotenv").config();
const assert = require("assert");
const mongoose = require("mongoose");
const Receipt = require("../src/models/Receipt");
const Counter = require("../src/models/Counter");
const ReceiptService = require("../src/services/receiptService");

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);

  const businessId = new mongoose.Types.ObjectId();
  const storeA = new mongoose.Types.ObjectId();
  const storeB = new mongoose.Types.ObjectId();
  const txnBase = new mongoose.Types.ObjectId();
  const year = new Date().getFullYear();

  try {
    // 1. Seed an older test receipt in storeA with seq 5 (simulating pre-existing DB records)
    await Receipt.create({
      businessId,
      transactionId: txnBase,
      storeId: storeA,
      type: "SALES",
      receiptNumber: `RCP-${year}-000005`,
      qrCode: "test-qr-seed",
    });

    // 2. Concurrent creation of 10 receipts in storeA (no counter exists yet!)
    const concurrentPromises = Array.from({ length: 10 }, (_, idx) =>
      ReceiptService.createReceiptRecord(
        {
          _id: new mongoose.Types.ObjectId(),
          businessId,
          storeId: storeA,
        },
        "SALES",
        `qr-a-${idx}`,
        null,
        {},
      ),
    );
    const createdA = await Promise.all(concurrentPromises);
    const numbersA = createdA.map((r) => r.receiptNumber).sort();
    assert.strictEqual(new Set(numbersA).size, 10, "All 10 concurrent receipts in storeA must be unique");
    assert.strictEqual(numbersA[0], `RCP-${year}-000006`, "Should continue after seeded 000005");
    assert.strictEqual(numbersA[9], `RCP-${year}-000015`, "Should reach 000015");

    // 3. Store B (same business!) starts independently at 000001
    const firstB = await ReceiptService.createReceiptRecord(
      {
        _id: new mongoose.Types.ObjectId(),
        businessId,
        storeId: storeB,
      },
      "SALES",
      "qr-b-1",
      null,
      {},
    );
    assert.strictEqual(
      firstB.receiptNumber,
      `RCP-${year}-000001`,
      "Store B must independently get RCP-YYYY-000001",
    );

    // 4. Year transition produces independent sequence
    const nextYearNum = await ReceiptService._generateNextReceiptNumber(storeB, year + 1);
    assert.strictEqual(
      nextYearNum,
      `RCP-${year + 1}-000001`,
      "Next year must start at 000001 for storeB",
    );

    // 5. Compound unique index still rejects duplicate (storeId, receiptNumber)
    let dupRejected = false;
    try {
      await Receipt.create({
        businessId,
        transactionId: new mongoose.Types.ObjectId(),
        storeId: storeB,
        type: "SALES",
        receiptNumber: `RCP-${year}-000001`,
        qrCode: "dup-qr",
      });
    } catch (err) {
      if (err && err.code === 11000) dupRejected = true;
    }
    assert.strictEqual(dupRejected, true, "Duplicate (storeId, receiptNumber) must be rejected");

    console.log("ALL RECEIPT NUMBERING TESTS PASSED");
  } finally {
    // Cleanup test data
    await Receipt.deleteMany({ storeId: { $in: [storeA, storeB] } });
    await Counter.deleteMany({
      _id: {
        $in: [
          `receipt:${String(storeA)}:${year}`,
          `receipt:${String(storeB)}:${year}`,
          `receipt:${String(storeB)}:${year + 1}`,
        ],
      },
    });
    await mongoose.disconnect();
  }
}

run().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
