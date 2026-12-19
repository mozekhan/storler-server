const Store = require("../models/Store");
const User = require("../models/User");
const BusinessMembership = require("../models/BusinessMembership");
const Transaction = require("../models/Transaction");
const Product = require("../models/Product");
const Inventory = require("../models/Inventory");
const BaseService = require("./baseService");
const { AppError } = require("../middleware/errorHandler");
const { isBusinessOwnerRole } = require("../config/roles");
const { assertSameBusiness, resolveBusinessId } = require("../utils/tenantAssert");

class StoreService extends BaseService {
  /**
   * Create a new store
   */
  async createStore(storeData, userId, businessId, ip, userAgent) {
    const { name, code, address, phone, email, taxRate, currency } = storeData;

    if (!businessId) {
       throw new AppError('Business context is required to create a store', 400);
     }
     if (!name || !code) {
       throw new AppError('Store name and code are required', 400);
     }

    // Check if store code already exists
    const existingStore = await Store.findOne({
       businessId,
       code: code.toUpperCase().trim(),
     });

    if (existingStore) {
      throw new AppError("Store with this code already exists", 400);
    }

    // Check if store name already exists
    const existingName = await Store.findOne({
       businessId,
       name: name.trim(),
     });
    if (existingName) {
      throw new AppError("Store with this name already exists", 400);
    }

    const normalizedAddress =
      typeof address === "string"
        ? { street: address.trim(), city: "", state: "", country: "", zipCode: "" }
        : {
            street: address?.street || "",
            city: address?.city || "",
            state: address?.state || "",
            country: address?.country || "",
            zipCode: address?.zipCode || "",
          };

    const store = new Store({
      businessId,
      name: this.sanitize(name),
      code: code.toUpperCase().trim(),
      address: normalizedAddress,
      phone: phone || "",
      email: email?.toLowerCase() || "",
      taxRate: parseFloat(taxRate) || 0,
      currency: currency?.toUpperCase() || "NGN",
      isActive: true,
    });

    await store.save();

    // Grant the creator immediate access to the newly created store so switching
    // to it works even when assignedStores / membership.storeAccess is populated.
    if (userId) {
      await Promise.all([
        User.updateOne(
          { _id: userId },
          { $addToSet: { assignedStores: store._id } },
        ).catch(() => {}),
        BusinessMembership.updateOne(
          {
            userId,
            businessId,
            status: "ACTIVE",
            "storeAccess.0": { $exists: true },
          },
          { $addToSet: { storeAccess: store._id } },
        ).catch(() => {}),
      ]);
    }

    // Log audit
    await this.auditLog(
      userId,
      null,
      "CREATE",
      "Store",
      store._id,
      store._id,
      {
        after: {
          name: store.name,
          code: store.code,
          taxRate: store.taxRate,
          currency: store.currency,
          businessId,
        },
        metadata: { ipAddress: ip, userAgent },
      },
      "INFO",
    );

    return store;
  }

  /**
   * Get stores with filtering and pagination - STORE SPECIFIC
   */
  async getStores(query, user, businessId = null) {
    const {
      page = 1,
      limit = 20,
      search,
      isActive,
      sortBy = "createdAt",
      sortOrder = "desc",
    } = query;

    const resolvedBusinessId = resolveBusinessId(businessId) || resolveBusinessId(user);
    if (!resolvedBusinessId) {
      throw new AppError("Business context is required to list stores", 403);
    }
    const filter = { businessId: resolvedBusinessId };

    // Get stores based on user's access within the active business
    if (isBusinessOwnerRole(user.role) || user.effectiveBusinessRole === "BUSINESS_OWNER") {
      // Business owners can view all stores belonging strictly to their active business
    } else if (
      user.role === "ADMIN" ||
      user.role === "SALES_MANAGER" ||
      user.role === "FINANCE_MANAGER" ||
      user.role === "WAREHOUSE_MANAGER"
    ) {
      if (user.assignedStores?.length > 0) {
        filter._id = { $in: [user.storeId, ...user.assignedStores].filter(Boolean) };
      } else if (user.storeId) {
        filter._id = user.storeId?._id || user.storeId;
      }
    } else if (user.storeId) {
      filter._id = user.storeId?._id || user.storeId;
    }

    if (isActive !== undefined) {
      filter.isActive = isActive === "true";
    }

    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: "i" } },
        { code: { $regex: search, $options: "i" } },
        { "address.city": { $regex: search, $options: "i" } },
        { "address.state": { $regex: search, $options: "i" } },
      ];
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);
    const sort = { [sortBy]: sortOrder === "desc" ? -1 : 1 };

    const [stores, total] = await Promise.all([
      Store.find(filter).sort(sort).skip(skip).limit(parseInt(limit)),
      Store.countDocuments(filter),
    ]);

    // Get stats for each store (never fail the whole list if stats fail for a single store)
    const storesWithStats = await Promise.all(
      stores.map(async (store) => {
        let stats = null;
        try {
          stats = await this.getStoreStats(store._id, user);
        } catch (statsErr) {
          console.warn(
            `[StoreService.getStores] Could not compute stats for store ${store._id}:`,
            statsErr?.message,
          );
        }
        return {
          ...store.toObject(),
          stats,
        };
      }),
    );

    return {
      stores: storesWithStats,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit)),
      },
    };
  }

  /**
   * Get store by ID - with strict fail-closed business + store access validation
   */
  async getStoreById(storeId, user, businessId = null) {
    const store = await Store.findById(storeId);
    if (!store) {
      throw new AppError("Store not found", 404);
    }

    // Strict fail-closed tenant isolation across ALL roles (including SUPER_ADMIN / BUSINESS_OWNER)
    assertSameBusiness(store, businessId || user, "Access denied across business boundaries");

    if (!this.hasStoreAccess(user, storeId)) {
      throw new AppError("Access denied to this store", 403);
    }

    const stats = await this.getStoreStats(storeId, user, businessId || store.businessId);

    return {
      ...store.toObject(),
      stats,
    };
  }

  /**
   * Get store by code - strictly scoped to active business
   */
  async getStoreByCode(code, businessId = null) {
    const resolvedBusinessId = resolveBusinessId(businessId);
    if (!resolvedBusinessId) {
      throw new AppError("Business context is required", 403);
    }
    const store = await Store.findOne({
      businessId: resolvedBusinessId,
      code: code.toUpperCase(),
      isActive: true,
    });
    if (!store) {
      throw new AppError("Store not found", 404);
    }
    return store;
  }

  /**
   * Update store
   */
  async updateStore(storeId, updateData, userId, ip, userAgent, businessId = null) {
    const store = await Store.findById(storeId);
    if (!store) {
      throw new AppError("Store not found", 404);
    }

    if (businessId) {
      assertSameBusiness(store, businessId, "Access denied across business boundaries");
    }

    const before = store.toObject();

    // Check if code is being changed and is unique
    if (updateData.code && updateData.code.toUpperCase() !== store.code) {
      const existingStore = await Store.findOne({
        code: updateData.code.toUpperCase(),
        _id: { $ne: storeId },
      });
      if (existingStore) {
        throw new AppError("Store with this code already exists", 400);
      }
      store.code = updateData.code.toUpperCase().trim();
    }

    // Update allowed fields
    const allowedUpdates = [
      "name",
      "phone",
      "email",
      "taxRate",
      "currency",
      "isActive",
    ];
    allowedUpdates.forEach((field) => {
      if (updateData[field] !== undefined) {
        if (field === "name" || field === "phone") {
          store[field] = this.sanitize(updateData[field]);
        } else if (field === "email") {
          store[field] = updateData[field]?.toLowerCase();
        } else {
          store[field] = updateData[field];
        }
      }
    });

    // Update address
    if (updateData.address) {
      store.address = {
        street: this.sanitize(
          updateData.address.street || store.address?.street || "",
        ),
        city: this.sanitize(
          updateData.address.city || store.address?.city || "",
        ),
        state: this.sanitize(
          updateData.address.state || store.address?.state || "",
        ),
        country: this.sanitize(
          updateData.address.country || store.address?.country || "",
        ),
        zipCode: this.sanitize(
          updateData.address.zipCode || store.address?.zipCode || "",
        ),
      };
    }

    store.updatedAt = new Date();
    await store.save();

    // Log audit
    await this.auditLog(
      userId,
      null,
      "UPDATE",
      "Store",
      store._id,
      store._id,
      {
        before: {
          name: before.name,
          code: before.code,
          taxRate: before.taxRate,
          currency: before.currency,
          isActive: before.isActive,
        },
        after: {
          name: store.name,
          code: store.code,
          taxRate: store.taxRate,
          currency: store.currency,
          isActive: store.isActive,
        },
        metadata: { ipAddress: ip, userAgent },
      },
      "INFO",
    );

    return store;
  }

  /**
   * Delete (deactivate) store
   */
  async deleteStore(storeId, userId, ip, userAgent) {
    const store = await Store.findById(storeId);
    if (!store) {
      throw new AppError("Store not found", 404);
    }

    // Check if store has any active users
    const activeUsers = await User.countDocuments({
      storeId,
      isActive: true,
    });
    if (activeUsers > 0) {
      throw new AppError("Cannot delete store with active users", 400);
    }

    // Check if store has any active products
    const activeProducts = await Product.countDocuments({
      storeId,
      isActive: true,
    });
    if (activeProducts > 0) {
      throw new AppError("Cannot delete store with active products", 400);
    }

    const before = store.toObject();
    store.isActive = false;
    store.updatedAt = new Date();
    await store.save();

    // Log audit
    await this.auditLog(
      userId,
      null,
      "DELETE",
      "Store",
      store._id,
      store._id,
      {
        before: {
          name: before.name,
          code: before.code,
          isActive: before.isActive,
        },
        after: { isActive: false },
        metadata: { ipAddress: ip, userAgent },
      },
      "WARNING",
    );

    return store;
  }

  /**
   * Get store statistics - STORE SPECIFIC
   */

  async getStoreStats(storeId, user) {
    const mongoose = require("mongoose");

    const storeObjectId = new mongoose.Types.ObjectId(storeId);
    // Validate access
    if (!this.hasStoreAccess(user, storeId)) {
      throw new AppError("Access denied to this store", 403);
    }

    const revenueStatuses = ["COMPLETED", "PAID", "PARTIALLY_RELEASED"];

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const monthStart = new Date(
      new Date().getFullYear(),
      new Date().getMonth(),
      1,
    );

    const [
      totalUsers,
      totalProducts,
      totalTransactions,
      completedTransactions,
      todayRevenue,
      monthRevenue,
      totalRevenue,
    ] = await Promise.all([
      User.countDocuments({
        storeId: storeObjectId,
        isActive: true,
      }),

      Product.countDocuments({
        storeId: storeObjectId,
        isActive: true,
      }),

      Transaction.countDocuments({
        storeId: storeObjectId,
      }),

      Transaction.countDocuments({
        storeId: storeObjectId,
        status: { $in: revenueStatuses },
      }),

      // Today's Revenue
      Transaction.aggregate([
        {
          $match: {
            storeId: storeObjectId,
            status: { $in: revenueStatuses },
            createdAt: { $gte: today },
          },
        },
        {
          $group: {
            _id: null,
            total: { $sum: "$totalAmount" },
          },
        },
      ]),

      // This Month Revenue
      Transaction.aggregate([
        {
          $match: {
            storeId: storeObjectId,
            status: { $in: revenueStatuses },
            createdAt: { $gte: monthStart },
          },
        },
        {
          $group: {
            _id: null,
            total: { $sum: "$totalAmount" },
          },
        },
      ]),

      // Total Revenue
      Transaction.aggregate([
        {
          $match: {
            storeId: storeObjectId,
            status: { $in: revenueStatuses },
          },
        },
        {
          $group: {
            _id: null,
            total: { $sum: "$totalAmount" },
          },
        },
      ]),
    ]);

    // Inventory stats
        // Inventory stats
    const inventoryStats = await Inventory.aggregate([
      {
        $match: { storeId: storeObjectId },
      },
      {
        $group: {
          _id: null,
          totalItems: { $sum: "$quantity" },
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

    return {
      users: totalUsers,
      products: totalProducts,
      transactions: {
        total: totalTransactions,
        completed: completedTransactions,
        pending: totalTransactions - completedTransactions,
      },
      revenue: {
        today: todayRevenue[0]?.total || 0,
        thisMonth: monthRevenue[0]?.total || 0,
        total: totalRevenue[0]?.total || 0,
      },
      inventory: inventoryStats[0] || {
        totalItems: 0,
        lowStockCount: 0,
        outOfStockCount: 0,
      },
    };
  }

  /**
   * Get store options for dropdowns - STORE SPECIFIC
   */
  // async getStoreOptions(user) {
  //   const filter = { isActive: true };

  //   if (user.role !== "SUPER_ADMIN") {
  //     filter._id = user.storeId;
  //   }

  //   const stores = await Store.find(filter)
  //     .select("_id name code")
  //     .sort({ name: 1 });

  //   return stores.map((store) => ({
  //     value: store._id,
  //     label: `${store.name} (${store.code})`,
  //     code: store.code,
  //   }));
  // }

  // services/storeService.js - getStoreOptions method

  async getStoreOptions(user, businessId = null) {
    const resolvedBusinessId = resolveBusinessId(businessId) || resolveBusinessId(user);
    if (!resolvedBusinessId) {
      throw new AppError("Business context is required to load store options", 403);
    }

    const filter = { isActive: true, businessId: resolvedBusinessId };

    // Owners / Super Admins see all active stores strictly within their active business.
    // Non-owner staff see only their assigned stores within that business.
    const isOwner =
      isBusinessOwnerRole(user?.role) ||
      user?.role === "SUPER_ADMIN" ||
      user?.effectiveBusinessRole === "BUSINESS_OWNER";

    if (!isOwner) {
      const allowedIds = [
        user?.storeId?._id || user?.storeId,
        ...(Array.isArray(user?.assignedStores)
          ? user.assignedStores.map((s) => s?._id || s)
          : []),
      ].filter(Boolean);
      if (allowedIds.length === 0) return [];
      filter._id = { $in: allowedIds };
    }

    const stores = await Store.find(filter)
      .select("_id name code")
      .sort({ name: 1 });

    return stores.map((store) => ({
      value: store._id,
      label: `${store.name} (${store.code})`,
      code: store.code,
    }));
  }

  /**
   * Validate store access - ENHANCED
   */
  async validateStoreAccess(storeId, user) {
    return this.hasStoreAccess(user, storeId);
  }

  /**
   * Check if user has access to store - ENHANCED
   */
  // hasStoreAccess(user, storeId) {
  //   if (user.role === "SUPER_ADMIN") return true;
  //   if (!storeId) return false;

  //   const storeIdStr = storeId.toString();

  //   // Check user's primary store
  //   if (user.storeId && user.storeId.toString() === storeIdStr) {
  //     return true;
  //   }

  //   // Check assigned stores
  //   if (user.assignedStores && Array.isArray(user.assignedStores)) {
  //     return user.assignedStores.some((s) => s.toString() === storeIdStr);
  //   }

  //   return false;
  // }

  // hasStoreAccess(user, storeId) {
  //   if (!user) return false;

  //   if (user.role === "SUPER_ADMIN") {
  //     return true;
  //   }

  //   if (!storeId) {
  //     return false;
  //   }

  //   const requestedStoreId = storeId.toString();

  //   // Handle populated or unpopulated storeId
  //   const userStoreId =
  //     user.storeId?._id?.toString() ||
  //     user.storeId?.toString() ||
  //     user.currentStoreId?.toString();

  //   if (userStoreId === requestedStoreId) {
  //     return true;
  //   }

  //   if (Array.isArray(user.assignedStores)) {
  //     return user.assignedStores.some((store) => {
  //       const id = store?._id?.toString() || store?.toString();

  //       return id === requestedStoreId;
  //     });
  //   }

  //   return false;
  // }

  // services/storeService.js - Already correct

hasStoreAccess(user, storeId, membership = null) {
  if (!user) return false;

  // Business owners & legacy Super Admins have access to all stores in their active business
  if (
    isBusinessOwnerRole(user.role) ||
    user.effectiveBusinessRole === "BUSINESS_OWNER" ||
    user.role === "SUPER_ADMIN" ||
    membership?.role === "OWNER" ||
    (membership?.role === "ADMIN" &&
      (!membership.storeAccess || membership.storeAccess.length === 0))
  ) {
    return true;
  }

  if (!storeId) {
    return false;
  }

  const requestedStoreId = storeId.toString();

  // Handle populated or unpopulated storeId
  const userStoreId =
    user.storeId?._id?.toString() ||
    user.storeId?.toString() ||
    user.currentStoreId?.toString();

  if (userStoreId === requestedStoreId) {
    return true;
  }

  if (Array.isArray(membership?.storeAccess)) {
    const inMembership = membership.storeAccess.some((store) => {
      const id = store?._id?.toString() || store?.toString();
      return id === requestedStoreId;
    });
    if (inMembership) return true;
  }

  if (Array.isArray(user.assignedStores)) {
    return user.assignedStores.some((store) => {
      const id = store?._id?.toString() || store?.toString();
      return id === requestedStoreId;
    });
  }

  return false;
}

  /**
   * Get user's accessible stores
   */
  // async getUserStores(user) {
  //   if (user.role === "SUPER_ADMIN") {
  //     return await Store.find({ isActive: true }).select("_id name code");
  //   }

  //   const storeIds = [];
  //   if (user.storeId) storeIds.push(user.storeId);
  //   if (user.assignedStores) storeIds.push(...user.assignedStores);

  //   if (storeIds.length === 0) return [];

  //   return await Store.find({
  //     _id: { $in: storeIds },
  //     isActive: true,
  //   }).select("_id name code");
  // }

  // services/storeService.js - getUserStores method

  async getUserStores(user, businessId = null) {
    const resolvedBusinessId = resolveBusinessId(businessId) || resolveBusinessId(user);
    if (!resolvedBusinessId) {
      throw new AppError("Business context is required to load stores", 403);
    }

    const isOwner =
      isBusinessOwnerRole(user?.role) ||
      user?.role === "SUPER_ADMIN" ||
      user?.effectiveBusinessRole === "BUSINESS_OWNER";

    if (isOwner) {
      return await Store.find({ businessId: resolvedBusinessId, isActive: true }).select("_id name code");
    }

    const storeIds = [];
    if (user.storeId) storeIds.push(user.storeId?._id || user.storeId);
    if (user.assignedStores) {
      storeIds.push(...user.assignedStores.map((s) => s?._id || s));
    }

    if (storeIds.length === 0) return [];

    return await Store.find({
      _id: { $in: storeIds },
      businessId: resolvedBusinessId,
      isActive: true,
    }).select("_id name code");
  }

  /**
   * Switch user's current store
   */
  async switchUserStore(userId, storeId, membership = null) {
    const user = await User.findById(userId);
    if (!user) {
      throw new AppError("User not found", 404);
    }

    const store = await Store.findById(storeId);
    if (!store || !store.isActive) {
      throw new AppError("Store not found or inactive", 404);
    }

    if (
      membership?.businessId &&
      store.businessId &&
      String(store.businessId) !== String(membership.businessId)
    ) {
      throw new AppError("Store does not belong to the active business", 403);
    }

    // Validate access to the store
    if (!this.hasStoreAccess(user, storeId, membership)) {
      throw new AppError("Access denied to this store", 403);
    }

    user.currentStoreId = storeId;
    await user.save();

    try {
      const protect = require("../middleware/auth");
      protect.invalidateUserAuthCache?.(userId);
    } catch {}

    return {
      userId: user._id,
      currentStoreId: storeId,
      store: store,
    };
  }

  /**
   * Get all active stores strictly within a business
   */
  async getAllStores(businessId = null) {
    const resolvedBusinessId = resolveBusinessId(businessId);
    if (!resolvedBusinessId) {
      throw new AppError("Business context is required", 403);
    }
    return await Store.find({ businessId: resolvedBusinessId, isActive: true })
      .select("_id name code address currency taxRate")
      .sort({ name: 1 });
  }

  /**
   * Get store count for validation
   */
  async getStoreCount() {
    return await Store.countDocuments({ isActive: true });
  }
}
module.exports = new StoreService();
