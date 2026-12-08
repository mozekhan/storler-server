const mongoose = require("mongoose");

const inventorySchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Business",
      required: true,
      index: true,
    },
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    storeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Store",
      required: true,
    },
    quantity: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    reservedQuantity: {
      type: Number,
      default: 0,
    },
    warehouseLocation: {
      aisle: String,
      shelf: String,
      bin: String,
    },
    lastCounted: Date,
    reorderPoint: {
      type: Number,
      default: 5,
    },
    averageCost: {
      type: Number,
      default: 0,
      min: 0,
    },
    damagedQuantity: {
      type: Number,
      default: 0,
      min: 0,
    },
    expiredQuantity: {
      type: Number,
      default: 0,
      min: 0,
    },
    inTransitQuantity: {
      type: Number,
      default: 0,
      min: 0,
    },
    lastRestockedAt: Date,
    lastSoldAt: Date,
    createdAt: {
      type: Date,
      default: Date.now,
    },
    updatedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  },
);

inventorySchema.index({ productId: 1, storeId: 1 }, { unique: true });
inventorySchema.index({ businessId: 1, storeId: 1 });
inventorySchema.index({ businessId: 1, productId: 1 });
inventorySchema.index({ businessId: 1, storeId: 1, quantity: 1 });

module.exports = mongoose.model("Inventory", inventorySchema);
