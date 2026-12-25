// services/inventoryService.js
const mongoose = require("mongoose");
const Inventory = require("../models/Inventory");
const Product = require("../models/Product");
const Store = require("../models/Store");
const BaseService = require("./baseService");
const NotificationService = require("./notificationService");
const { AppError } = require("../middleware/errorHandler");
const AuditLog = require("../models/AuditLog");
const StockMovement = require("../models/StockMovement");

class InventoryService extends BaseService {
  /**
   * Check stock availability
   */
  async checkStock(productId, storeId, quantity) {
    const inventory = await Inventory.findOne({ productId, storeId });
    if (!inventory) {
      throw new AppError("Product not found in inventory", 404);
    }

    const available = inventory.quantity - inventory.reservedQuantity;
    if (available < quantity) {
      throw new AppError(
        `Insufficient stock. Available: ${available}, Requested: ${quantity}`,
        400,
      );
    }

    return { available, inventory, sufficient: available >= quantity };
  }

  /**
   * Reserve stock atomically to prevent concurrent overselling races
   */
  async reserveStock(productId, storeId, quantity) {
    const qty = Number(quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new AppError("Quantity to reserve must be greater than zero", 400);
    }

    const updated = await Inventory.findOneAndUpdate(
      {
        productId,
        storeId,
        $expr: {
          $gte: [{ $subtract: ["$quantity", { $ifNull: ["$reservedQuantity", 0] }] }, qty],
        },
      },
      { $inc: { reservedQuantity: qty } },
      { new: true },
    );

    if (!updated) {
      const existing = await Inventory.findOne({ productId, storeId }).lean();
      if (!existing) {
        throw new AppError("Product not found in inventory", 404);
      }
      const available = (existing.quantity || 0) - (existing.reservedQuantity || 0);
      throw new AppError(
        `Insufficient stock to reserve. Available: ${available}`,
        400,
      );
    }

    return updated;
  }

  /**
   * Release previously reserved stock (compensating rollback on transaction failure)
   */
  async releaseReservedStock(productId, storeId, quantity) {
    const qty = Number(quantity);
    if (!Number.isFinite(qty) || qty <= 0) return null;

    return Inventory.findOneAndUpdate(
      { productId, storeId },
      [
        {
          $set: {
            reservedQuantity: {
              $max: [0, { $subtract: [{ $ifNull: ["$reservedQuantity", 0] }, qty] }],
            },
          },
        },
      ],
      { new: true, updatePipeline: true },
    );
  }

  /**
   * Release stock atomically (deduct from inventory)
   */
  async releaseStock(productId, storeId, quantity) {
    const qty = Number(quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new AppError("Quantity to release must be greater than zero", 400);
    }

    const existing = await Inventory.findOne({ productId, storeId }).lean();
    if (!existing) {
      throw new AppError("Product not found in inventory", 404);
    }
    const beforeQuantity = existing.quantity || 0;

    const inventory = await Inventory.findOneAndUpdate(
      { productId, storeId, quantity: { $gte: qty } },
      [
        {
          $set: {
            quantity: { $subtract: ["$quantity", qty] },
            reservedQuantity: {
              $max: [0, { $subtract: [{ $ifNull: ["$reservedQuantity", 0] }, qty] }],
            },
            lastSoldAt: new Date(),
          },
        },
      ],
      { new: true, updatePipeline: true },
    );

    if (!inventory) {
      throw new AppError(
        `Insufficient stock to release. Available: ${beforeQuantity}`,
        400,
      );
    }

    const product = await Product.findById(productId);
    const unitCost = inventory.averageCost || product?.costPrice || 0;
    await StockMovement.create({
      businessId: inventory.businessId,
      storeId,
      productId,
      inventoryId: inventory._id,
      type: "SALE_RELEASE",
      quantityDelta: -quantity,
      beforeQuantity,
      afterQuantity: inventory.quantity,
      unitCost,
      totalCost: -(unitCost * quantity),
      referenceType: "Transaction",
      reason: "Stock released for sale",
    }).catch(() => {});

    // Check low stock
    if (inventory.quantity <= inventory.reorderPoint && product) {
      await NotificationService.sendLowStockNotification(product, inventory);
    }

    try {
      const RealtimeSyncService = require("./realtimeSyncService");
      RealtimeSyncService.emitBusinessEvent({
        event: "inventory.updated",
        entity: "Inventory",
        entityId: inventory._id,
        businessId: inventory.businessId,
        storeId,
      });
    } catch (_) {}

    return inventory;
  }

  /**
   * Adjust stock (positive or negative)
   */
  async adjustStock(
    productId,
    storeId,
    quantity,
    reason,
    userId,
    ip,
    userAgent,
  ) {
    if (quantity === 0) {
      throw new AppError("Adjustment quantity cannot be zero", 400);
    }

    // ✅ FIX: Validate storeId exists
    if (!storeId) {
      throw new AppError("Store ID is required", 400);
    }

    const inventory = await Inventory.findOne({ productId, storeId }).populate(
      "productId",
    );
    if (!inventory) {
      throw new AppError("Inventory not found for this product and store", 404);
    }

    const beforeQuantity = inventory.quantity;
    const newQuantity = inventory.quantity + quantity;

    if (newQuantity < 0) {
      throw new AppError(
        `Insufficient stock. Current quantity: ${inventory.quantity}`,
        400,
      );
    }

    inventory.quantity = newQuantity;
    inventory.lastCounted = new Date();
    if (quantity > 0) inventory.lastRestockedAt = new Date();
    const reasonLower = String(reason || "").toLowerCase();
    let movementType = quantity > 0 ? "ADJUSTMENT_IN" : "ADJUSTMENT_OUT";
    if (reasonLower.includes("damage")) {
      movementType = "DAMAGE";
      if (quantity < 0) inventory.damagedQuantity = (inventory.damagedQuantity || 0) + Math.abs(quantity);
    } else if (reasonLower.includes("expir")) {
      movementType = "EXPIRED";
      if (quantity < 0) inventory.expiredQuantity = (inventory.expiredQuantity || 0) + Math.abs(quantity);
    } else if (reasonLower.includes("missing") || reasonLower.includes("shrink") || reasonLower.includes("theft")) {
      movementType = "MISSING";
    }
    await inventory.save();

    const unitCost = inventory.averageCost || inventory.productId?.costPrice || 0;
    await StockMovement.create({
      businessId: inventory.businessId,
      storeId,
      productId,
      inventoryId: inventory._id,
      type: movementType,
      quantityDelta: quantity,
      beforeQuantity,
      afterQuantity: inventory.quantity,
      unitCost,
      totalCost: unitCost * quantity,
      referenceType: "Manual",
      reason,
      performedBy: userId,
    }).catch(() => {});

    await this.auditLog(
      userId,
      null,
      "UPDATE",
      "Inventory",
      inventory._id,
      storeId,
      {
        before: { quantity: beforeQuantity },
        after: { quantity: inventory.quantity },
        metadata: {
          ipAddress: ip,
          userAgent,
          reason,
          adjustment: quantity,
          productId: productId.toString(),   // ✅ Round 16 #3: needed by getAuditLogs
          productName: inventory.productId?.name,
          productSku: inventory.productId?.sku,
        },
      },
      quantity < 0 ? "WARNING" : "INFO",
    );

    // Check low stock
    if (
      inventory.quantity <= inventory.reorderPoint &&
      inventory.quantity > 0
    ) {
      const product = await Product.findById(productId);
      await NotificationService.sendLowStockNotification(product, inventory);
    }

    try {
      const RealtimeSyncService = require("./realtimeSyncService");
      RealtimeSyncService.emitBusinessEvent({
        event: "inventory.updated",
        entity: "Inventory",
        entityId: inventory._id,
        businessId: inventory.businessId,
        storeId,
        actorId: userId,
      });
    } catch (_) {}

    return {
      inventory,
      adjustment: quantity,
      reason,
      previousQuantity: beforeQuantity,
      newQuantity: inventory.quantity,
    };
  }

  /**
   * Bulk adjust stock
   */
  async bulkAdjustStock(adjustments, userId, storeId, ip, userAgent) {
    if (!Array.isArray(adjustments) || adjustments.length === 0) {
      throw new AppError("Adjustments array is required", 400);
    }

    // ✅ FIX: Validate storeId exists
    if (!storeId) {
      throw new AppError("Store ID is required", 400);
    }

    const results = [];
    const errors = [];

    for (const adjustment of adjustments) {
      try {
        const { productId, quantity, reason } = adjustment;

        if (!reason) {
          errors.push({ productId, error: "Reason is required" });
          continue;
        }

        const result = await this.adjustStock(
          productId,
          storeId,
          quantity,
          reason,
          userId,
          ip,
          userAgent,
        );

        results.push({
          productId,
          productName: result.inventory.productId?.name || "Unknown",
          previousQuantity: result.previousQuantity,
          newQuantity: result.newQuantity,
          adjustment: result.adjustment,
        });
      } catch (error) {
        errors.push({ productId: adjustment.productId, error: error.message });
      }
    }

    return {
      results,
      errors,
      totalProcessed: results.length,
      totalErrors: errors.length,
    };
  }

  /**
   * Get low stock items
   */
  async getLowStockItems(storeId) {
    // ✅ FIX: Handle both single storeId and array of storeIds
    let query = {};

    if (Array.isArray(storeId)) {
      // Super Admin with multiple stores
      if (storeId.length === 0) {
        return [];
      }
      query.storeId = { $in: storeId };
    } else if (storeId) {
      query.storeId = storeId;
    } else {
      throw new AppError("Store ID is required", 400);
    }

    query.$expr = { $lte: ["$quantity", "$reorderPoint"] };

    return await Inventory.find(query).populate("productId");
  }

  /**
   * Get inventory summary
   */
  async getInventorySummary(storeId) {
    // ✅ FIX: Validate storeId is a valid ObjectId
    if (!storeId) {
      throw new AppError("Store ID is required", 400);
    }

    try {
      // Extract ObjectId if a Store document was passed
      const storeObjectId = storeId?._id
        ? new mongoose.Types.ObjectId(storeId._id)
        : new mongoose.Types.ObjectId(storeId);

      const stats = await Inventory.aggregate([
        {
          $match: {
            storeId: storeObjectId,
          },
        },
        {
          $group: {
            _id: null,
            totalItems: { $sum: "$quantity" },
            totalReserved: { $sum: "$reservedQuantity" },
            lowStockCount: {
              $sum: {
                $cond: [{ $lte: ["$quantity", "$reorderPoint"] }, 1, 0],
              },
            },
            outOfStockCount: {
              $sum: {
                $cond: [{ $eq: ["$quantity", 0] }, 1, 0],
              },
            },
          },
        },
      ]);

      return (
        stats[0] || {
          totalItems: 0,
          totalReserved: 0,
          lowStockCount: 0,
          outOfStockCount: 0,
        }
      );
    } catch (error) {
      console.error("Error in getInventorySummary:", error);
      throw new AppError("Failed to get inventory summary", 500);
    }
  }

  /**
   * Get inventory with filters
   */
  async getInventory(query, user) {
    const {
      page = 1,
      limit = 20,
      lowStock,
      outOfStock,
      search,
      category,
      sortBy = "quantity",
      sortOrder = "asc",
      storeId: requestedStoreId,
    } = query;

    const filter = { businessId: user.businessId };   // ✅ Phase 3

   
    // // ✅ FIX: Store restriction based on role
    // if (user.role === "SUPER_ADMIN") {
    //   // Super Admin can filter by store or see all
    //   if (requestedStoreId) {
    //     filter.storeId = requestedStoreId;
    //   }
    //   // If no requestedStoreId, Super Admin sees all stores
    // } else {
    //   // Non-super admin users
    //   const userStoreId = user.storeId?._id || user.storeId;
    //   if (userStoreId) {
    //     filter.storeId = userStoreId;
    //   } else {
    //     return {
    //       inventory: [],
    //       stats: {
    //         totalItems: 0,
    //         totalReserved: 0,
    //         lowStockCount: 0,
    //         outOfStockCount: 0,
    //       },
    //       pagination: {
    //         page: parseInt(page),
    //         limit: parseInt(limit),
    //         total: 0,
    //         pages: 0,
    //       },
    //     };
    //   }
    // }

    // Strict business tenant scope on inventory list, product lookup & stats
    if (user.businessId) {
      filter.businessId = user.businessId;
    }

    // Active store resolved by storeContext middleware (req.activeStoreId)
    const activeStoreId =
      user.activeStoreId ||
      user.currentStoreId?._id ||
      user.currentStoreId ||
      user.storeId?._id ||
      user.storeId;

    if (requestedStoreId && String(requestedStoreId).toLowerCase() !== "all") {
      filter.storeId = requestedStoreId;
    } else if (activeStoreId && String(requestedStoreId || "").toLowerCase() !== "all") {
      filter.storeId = activeStoreId;
    } else if (user.role === "SUPER_ADMIN" || user.role === "BUSINESS_OWNER") {
      // Consolidated view scoped strictly to user.businessId
    } else {
         return {
          inventory: [],
          stats: {
            totalItems: 0,
            totalReserved: 0,
            lowStockCount: 0,
            outOfStockCount: 0,
          },
          pagination: {
            page: parseInt(page),
            limit: parseInt(limit),
            total: 0,
            pages: 0,
          },
        };
      }

    if (lowStock === "true") {
      filter.$expr = {
        $lte: ["$quantity", "$reorderPoint"],
      };
    }

    if (outOfStock === "true") {
      filter.quantity = 0;
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const populateOptions = {
      path: "productId",
      match: {
        isActive: true,
      },
      populate: {
        path: "storeId",
        select: "name code",
      },
    };

    // ✅ FIX (Round 16 #1): resolve matching product IDs BEFORE paginating
    // so `filter` and `populate.match` apply to the same set, and `total`
    // counts every match rather than only the current page.
    const productFilter = { isActive: true };
    if (user.businessId) {
      productFilter.businessId = user.businessId;
    }
    if (search) {
      productFilter.$or = [
        { name: { $regex: search, $options: "i" } },
        { sku: { $regex: search, $options: "i" } },
        { barcode: { $regex: search, $options: "i" } },
      ];
    }
    if (category) productFilter.category = category;

    const matchingProductIds = await Product.distinct("_id", productFilter);

    // Narrow the inventory filter to only matching products
    const inventoryFilter = {
      ...filter,
      productId: { $in: matchingProductIds },
    };

    // Now the paginated query is honest
    const total = await Inventory.countDocuments(inventoryFilter);

    let inventory = await Inventory.find(inventoryFilter)
      .populate(populateOptions)
      .sort({ [sortBy]: sortOrder === "asc" ? 1 : -1 })
      .skip(skip)
      .limit(parseInt(limit));

    // ✅ FIX: Get stats based on user role, strictly scoped to businessId
    let stats;
    if ((user.role === "SUPER_ADMIN" || user.role === "BUSINESS_OWNER") && !filter.storeId) {
      const matchStage = user.businessId
        ? { businessId: new mongoose.Types.ObjectId(String(user.businessId)) }
        : {};
      const result = await Inventory.aggregate([
        { $match: matchStage },
        {
          $group: {
            _id: null,
            totalItems: { $sum: "$quantity" },
            totalReserved: { $sum: "$reservedQuantity" },
            lowStockCount: {
              $sum: {
                $cond: [{ $lte: ["$quantity", "$reorderPoint"] }, 1, 0],
              },
            },
            outOfStockCount: {
              $sum: {
                $cond: [{ $eq: ["$quantity", 0] }, 1, 0],
              },
            },
          },
        },
      ]);
      stats = result[0] || {
        totalItems: 0,
        totalReserved: 0,
        lowStockCount: 0,
        outOfStockCount: 0,
      };
    } else if (filter.storeId) {
      stats = await this.getInventorySummary(filter.storeId);
    } else {
      stats = {
        totalItems: 0,
        totalReserved: 0,
        lowStockCount: 0,
        outOfStockCount: 0,
      };
    }

    return {
      inventory,
      stats,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit)),
      },
    };
  }

  /**
   * Get inventory by product
   */
  async getInventoryByProduct(productId, storeId, businessId = null) {
    if (!productId) {
      throw new AppError("Product ID is required", 400);
    }

    // ✅ FIX: Validate storeId
    if (!storeId) {
      throw new AppError("Store ID is required", 400);
    }

    // Find inventory for this product and store (strictly tenant-scoped when businessId is provided)
    const invQuery = { productId, storeId };
    if (businessId) invQuery.businessId = businessId;

    let inventory = await Inventory.findOne(invQuery)
      .populate({
        path: "productId",
        select:
          "name sku barcode category unitPrice costPrice minStockLevel maxStockLevel storeId",
      })
      .populate("storeId", "name code");

    let resolvedStoreId = storeId;
    let notStockedInActiveStore = false;

    // Never silently create phantom zero-stock DB rows on a read-only GET!
    // If not stocked in the requested store, check the product's primary store inventory within the same business.
    if (!inventory) {
      const productQuery = { _id: productId };
      if (businessId) productQuery.businessId = businessId;
      const product = await Product.findOne(productQuery).lean();
      if (!product) {
        throw new AppError("Product not found", 404);
      }

      if (product.storeId && String(product.storeId) !== String(storeId)) {
        const primaryInv = await Inventory.findOne({
          productId,
          storeId: product.storeId,
          ...(businessId ? { businessId } : {}),
        })
          .populate({
            path: "productId",
            select:
              "name sku barcode category unitPrice costPrice minStockLevel maxStockLevel storeId",
          })
          .populate("storeId", "name code");

        if (primaryInv) {
          inventory = primaryInv;
          resolvedStoreId = product.storeId;
          notStockedInActiveStore = true;
        }
      }

      // If truly no inventory exists in any store for this product yet, return a clean virtual 0-stock view
      if (!inventory) {
        const store = await Store.findOne({
          _id: storeId,
          ...(businessId ? { businessId } : {}),
        })
          .select("name code")
          .lean();
        return {
          _id: null,
          productId: product._id,
          storeId: store || { _id: storeId },
          quantity: 0,
          reservedQuantity: 0,
          availableQuantity: 0,
          reorderPoint: product.minStockLevel ?? 5,
          warehouseLocation: { aisle: "", shelf: "", bin: "" },
          lastCounted: null,
          notStockedInActiveStore: true,
          movements: [],
          auditLog: [],
          product,
        };
      }
    }

    // Get recent movements (last 50) for the resolved store
    const recentMovements = await this.getRecentMovements(
      productId,
      resolvedStoreId,
      50,
    );

    const qty = Number(inventory.quantity || 0);
    const reserved = Number(inventory.reservedQuantity || 0);

    // Return enriched inventory data
    return {
      _id: inventory._id,
      productId: inventory.productId._id,
      storeId: inventory.storeId,
      quantity: qty,
      reservedQuantity: reserved,
      availableQuantity: Math.max(0, qty - reserved),
      reorderPoint: inventory.reorderPoint || 5,
      warehouseLocation: inventory.warehouseLocation || {
        aisle: "",
        shelf: "",
        bin: "",
      },
      lastCounted: inventory.lastCounted || null,
      notStockedInActiveStore,
      movements: recentMovements,
      auditLog: recentMovements,
      product: inventory.productId,
    };
  }

  /**
   * Get recent movements for a product
   */
    async getRecentMovements(productId, storeId, limit = 50) {
    // ✅ Round 16 #4: there is no Movement collection. Return the AuditLog
    // history for the product's Inventory doc, shaped like movement rows so
    // the two history screens (inventory/detail, inventory/history) work.
    try {
      const inventory = await Inventory.findOne({ productId, storeId });
      if (!inventory) return [];

      const logs = await AuditLog.find({
        resourceType: "Inventory",
        resourceId: inventory._id,
      })
        .sort({ timestamp: -1 })
        .limit(limit)
        .populate("actorId", "firstName lastName");

      return logs.map((log) => ({
        _id: log._id,
        action: log.action,
        actorId: log.actorId,
        timestamp: log.timestamp,
        details: log.details,
      }));
    } catch (error) {
      console.error("Error fetching movements:", error);
      return [];
    }
  }

  /**
   * Get audit logs for a product
   */
    async getAuditLogs(productId, storeId, limit = 20) {
    try {
      // ✅ Round 16 #3: resolve the Inventory doc first, then query by resourceId.
      // resourceId is what AuditLog was designed for and what productService
      // already does correctly (see _getProductMovements).
      const inventory = await Inventory.findOne({ productId, storeId });
      if (!inventory) return [];

      return await AuditLog.find({
        resourceType: "Inventory",
        resourceId: inventory._id,
      })
        .sort({ timestamp: -1 })
        .limit(limit)
        .populate("actorId", "firstName lastName");
    } catch (error) {
      console.error("Error fetching audit logs:", error);
      return [];
    }
  }
}

module.exports = new InventoryService();
