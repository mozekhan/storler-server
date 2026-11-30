const mongoose = require("mongoose");

const counterSchema = new mongoose.Schema(
  {
    _id: {
      type: String,
      required: true,
    },
    seq: {
      type: Number,
      required: true,
      default: 0,
    },
  },
  {
    versionKey: false,
  },
);

/**
 * Atomically obtain the next sequence number for `key`.
 *
 * If the counter document does not yet exist (e.g. first run on an existing
 * database with older records), `getInitialMax()` is invoked once to seed
 * the counter via `$setOnInsert` before incrementing. Concurrent callers
 * racing on initial creation cannot overwrite each other's seed because
 * `$setOnInsert` only applies to the single winner that inserts the doc,
 * and `$inc` is strictly atomic in MongoDB.
 */
counterSchema.statics.nextSequence = async function (key, getInitialMax) {
  let doc = await this.findOneAndUpdate(
    { _id: key },
    { $inc: { seq: 1 } },
    { returnDocument: "after" },
  );

  if (!doc) {
    const initialMax =
      typeof getInitialMax === "function" ? Number(await getInitialMax()) || 0 : 0;

    await this.findOneAndUpdate(
      { _id: key },
      { $setOnInsert: { seq: initialMax } },
      { upsert: true, returnDocument: "after" },
    );

    doc = await this.findOneAndUpdate(
      { _id: key },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: "after" },
    );
  }

  return doc.seq;
};

/**
 * Ensure the counter for `key` is at least `minSeq`.
 * Uses `$max` so concurrent calls never move the counter backward.
 */
counterSchema.statics.syncMinimum = async function (key, minSeq) {
  const safeMin = Math.max(0, Number(minSeq) || 0);
  return this.findOneAndUpdate(
    { _id: key },
    { $max: { seq: safeMin } },
    { upsert: true, returnDocument: "after" },
  );
};

module.exports = mongoose.model("Counter", counterSchema);
