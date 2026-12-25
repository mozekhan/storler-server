// services/productService.js
const Product = require("../models/Product");
const Inventory = require("../models/Inventory");
const Transaction = require("../models/Transaction");
const BaseService = require("./baseService");
const { AppError } = require("../middleware/errorHandler");
const AuditLog = require("../models/AuditLog");
const StockMovement = require("../models/StockMovement");
const Store = require("../models/Store");
const User = require("../models/User");
const ProductImageJob = require("../models/ProductImageJob");

class ProductService extends BaseService {
  /**
   * Create a new product with store assignment
   */

async createProduct(productData, userId, userStoreId, ip, userAgent) {
    const {
    sku,
    name,
    description,
    category,
    subCategory,
    brand,
    unitPrice,
    costPrice,
    taxRate,
    warehouseLocation,
    barcode,
    minStockLevel,
    maxStockLevel,
    unitOfMeasure,
    initialQuantity = 0,
    storeId,
    businessId,          // ✅ Phase 3
    customFields,        // ✅ Phase 3
    customPricing,       // ✅ Phase 3
    imageUrl,
    originalImageUrl,
    originalPublicId,
    enhancedImageUrl,
    enhancedPublicId,
    activeImageVersion,
    enhancementStyle,
    lastJobId,
  } = productData;
  const user = await User.findById(userId);
  if (!user) {
    throw new AppError("User not found", 404);
  }

  // Determine which store to use
  let targetStoreId = storeId || userStoreId;

  // Validate store access
  // If user is SUPER_ADMIN and no storeId provided, they must select one
  if (user.role === 'SUPER_ADMIN' && !targetStoreId) {
    throw new AppError("Super Admin must select a store for the product", 400);
  }

  // Verify store exists
  const store = await Store.findById(targetStoreId);
  if (!store) {
    throw new AppError("Store not found", 404);
  }

  // ⚠️ FIX: Only check store access for NON-SUPER_ADMIN users
  // Super Admin can create products for ANY store
  if (user.role !== 'SUPER_ADMIN') {
    if (userStoreId && userStoreId.toString() !== targetStoreId.toString()) {
      throw new AppError("You can only create products for your assigned store", 403);
    }
  }

  // Validate
  const sanitizedSku = sku.toUpperCase().trim();
  const sanitizedName = this.sanitize(name);
  const sanitizedDescription = description ? this.sanitize(description) : "";

  if (unitPrice <= 0) {
    throw new AppError("Unit price must be greater than 0", 400);
  }

  if (initialQuantity < 0) {
    throw new AppError("Initial quantity cannot be negative", 400);
  }

  // Check if SKU already exists in this store
   // ✅ Phase 3: SKU is unique per business, not per store
  const existingProduct = await Product.findOne({
    sku: sanitizedSku,
    businessId,
  });
  if (existingProduct) {
    throw new AppError(
      `Product with SKU "${sanitizedSku}" already exists in store "${store.name}"`,
      400,
    );
  }

  const BarcodeService = require("./barcodeService");
  const barcodeMeta = barcode
    ? await BarcodeService.validateAndPrepareBarcode({ businessId, rawBarcode: barcode })
    : await BarcodeService.generateUniqueBarcode(businessId);

  // Auto-assign unique barcodes to any variants that lack one
  let preparedVariants = undefined;
  if (Array.isArray(productData.variants) && productData.variants.length > 0) {
    preparedVariants = [];
    for (const v of productData.variants) {
      if (v && !v.barcode) {
        const vGen = await BarcodeService.generateUniqueBarcode(businessId);
        preparedVariants.push({ ...v, barcode: vGen.barcode });
      } else {
        preparedVariants.push(v);
      }
    }
  }

    const product = new Product({
    businessId,                                   // ✅ Phase 3
    sku: sanitizedSku,
    name: sanitizedName,
    description: sanitizedDescription,
    category,
    subCategory: subCategory || "",
    brand: brand || "",
    unitPrice,
    costPrice: costPrice || 0,
    taxRate: taxRate || 0,
    storeId: targetStoreId,
    warehouseLocation: warehouseLocation || {},
    barcode: barcodeMeta.barcode,
    barcodeFormat: barcodeMeta.barcodeFormat,
    barcodeSource: barcodeMeta.barcodeSource,
    barcodeGeneratedAt: barcodeMeta.barcodeGeneratedAt,
    ...(preparedVariants ? { variants: preparedVariants } : {}),
    minStockLevel: minStockLevel || 5,
    maxStockLevel: maxStockLevel || 100,
    unitOfMeasure: unitOfMeasure || "each",
    isActive: true,
    customFields: customFields || {},              // ✅ Phase 3
    customPricing: customPricing || {},            // ✅ Phase 3
    imageUrl: (activeImageVersion === 'ENHANCED' && enhancedImageUrl) ? enhancedImageUrl : (imageUrl || originalImageUrl || undefined),
    originalImageUrl: originalImageUrl || imageUrl || undefined,
    originalPublicId: originalPublicId || undefined,
    enhancedImageUrl: enhancedImageUrl || undefined,
    enhancedPublicId: enhancedPublicId || undefined,
    activeImageVersion: activeImageVersion || (enhancedImageUrl ? 'ENHANCED' : (originalImageUrl || imageUrl ? 'ORIGINAL' : 'NONE')),
    enhancementStyle: enhancementStyle || 'AUTO STUDIO',
    lastJobId: lastJobId || undefined,
  });

  await product.save();

  if (lastJobId) {
    await ProductImageJob.updateOne(
      { _id: lastJobId, businessId },
      { $set: { productId: product._id, productName: product.name } },
    ).catch(() => {});
  }

  // Create initial inventory
    const inventory = new Inventory({
    businessId,                                    // ✅ Phase 3
    productId: product._id,
    storeId: targetStoreId,
    quantity: initialQuantity,
    reservedQuantity: 0,
    averageCost: costPrice || 0,
    reorderPoint: minStockLevel || 5,
    warehouseLocation: warehouseLocation || {},
    lastCounted: initialQuantity > 0 ? new Date() : null,
    lastRestockedAt: initialQuantity > 0 ? new Date() : null,
  });
  await inventory.save();

  if (initialQuantity > 0) {
    await StockMovement.create({
      businessId,
      storeId: targetStoreId,
      productId: product._id,
      inventoryId: inventory._id,
      type: "OPENING",
      quantityDelta: initialQuantity,
      beforeQuantity: 0,
      afterQuantity: initialQuantity,
      unitCost: costPrice || 0,
      totalCost: (costPrice || 0) * initialQuantity,
      referenceType: "Product",
      referenceId: product._id,
      reason: "Initial stock on product creation",
      performedBy: userId,
    }).catch(() => {});
  }

  // Log audit
  await this.auditLog(
    userId,
    null,
    "CREATE",
    "Product",
    product._id,
    targetStoreId,
    {
      after: {
        sku: product.sku,
        name: product.name,
        category: product.category,
        unitPrice: product.unitPrice,
        initialQuantity: initialQuantity,
        storeName: store.name,
      },
      metadata: {
        ipAddress: ip,
        userAgent,
        initialQuantity,
        storeId: targetStoreId,
      },
    },
    "INFO",
  );

  if (initialQuantity > 0) {
    await this.auditLog(
      userId,
      null,
      "UPDATE",
      "Inventory",
      inventory._id,
      targetStoreId,
      {
        before: { quantity: 0 },
        after: { quantity: initialQuantity },
        metadata: {
          ipAddress: ip,
          userAgent,
          reason: "Initial stock on product creation",
          adjustment: initialQuantity,
          productName: product.name,
          productSku: product.sku,
          storeName: store.name,
        },
      },
      "INFO",
    );
  }

  try {
    const RealtimeSyncService = require("./realtimeSyncService");
    RealtimeSyncService.emitBusinessEvent({
      event: "product.created",
      entity: "Product",
      entityId: product._id,
      businessId,
      storeId: targetStoreId,
      actorId: userId,
    });
  } catch (_) {}

  return { product, inventory, store };
}

  /**
   * Get products with store-based filtering
   */
  async getProducts(query, user) {
    const {
      page = 1,
      limit = 20,
      category,
      search,
      isActive,
      minPrice,
      maxPrice,
      inStock,
      sortBy = "createdAt",
      sortOrder = "desc",
      storeId, // ← Filter by specific store
    } = query;

    const filter = { businessId: user.businessId };   // ✅ Phase 3 tenant scope

    const canSelectAnyStore =
      user.role === "SUPER_ADMIN" ||
      user.role === "BUSINESS_OWNER" ||
      user.role === "ADMIN" ||
      user.effectiveBusinessRole === "BUSINESS_OWNER";

    if (canSelectAnyStore) {
      if (storeId && String(storeId).toLowerCase() !== "all") {
        filter.storeId = storeId;
      } else if (!storeId && user.activeStoreId) {
        filter.storeId = user.activeStoreId;
      }
    } else {
      // Non-owner/admin staff only see their store's products
      filter.storeId = user.activeStoreId || user.storeId;
    }

    if (category) filter.category = category;
    if (isActive !== undefined) filter.isActive = isActive === "true";
    if (minPrice) filter.unitPrice = { $gte: parseFloat(minPrice) };
    if (maxPrice) {
      filter.unitPrice = filter.unitPrice || {};
      filter.unitPrice.$lte = parseFloat(maxPrice);
    }

    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: "i" } },
        { sku: { $regex: search, $options: "i" } },
        { description: { $regex: search, $options: "i" } },
        { barcode: { $regex: search, $options: "i" } },
        { "variants.barcode": { $regex: search, $options: "i" } },
        { "barcodeHistory.code": { $regex: search, $options: "i" } },
      ];
    }

    let products = [];

    // Get inventory for each product
        // ✅ Round 16 #5: handle `inStock` BEFORE pagination, so the total and
    // the page reflect the same set. This mirrors the same fix applied to
    // inventoryService.getInventory.
    if (inStock === "true") {
      const inventoryFilter = { quantity: { $gt: 0 } };
      if (filter.storeId) inventoryFilter.storeId = filter.storeId;
      else if (user.storeId) inventoryFilter.storeId = user.storeId;

      const inStockIds = await Inventory.distinct("productId", inventoryFilter);
      filter._id = { ...(filter._id || {}), $in: inStockIds };
    }

    // Rebuild the query AFTER the inStock narrowing so both the count and
    // the page query see the corrected filter.
    const skipAfterStock = (parseInt(page) - 1) * parseInt(limit);
    const sortAfterStock = { [sortBy]: sortOrder === "desc" ? -1 : 1 };

    const [foundProducts, total] = await Promise.all([
      Product.find(filter)
        .select("-imageHistory -imageMetadata")
        .populate("storeId", "name code")
        .sort(sortAfterStock)
        .skip(skipAfterStock)
        .limit(parseInt(limit))
        .lean(),
      Product.countDocuments(filter),
    ]);
    products = foundProducts;

    // Get inventory + pricing units for the page rows only (batched, O(1) Map lookup)
    const productIds = products.map((p) => p._id);
    const inventoryByProduct = new Map();
    const pricingByProduct = new Map();
    if (productIds.length > 0) {
      const inventoryQuery = { productId: { $in: productIds } };
      if (filter.storeId) inventoryQuery.storeId = filter.storeId;
      else if (user.storeId) inventoryQuery.storeId = user.storeId;
      const ProductPricing = require("../models/ProductPricing");
      const targetStoreId = filter.storeId || user.storeId || null;
      const [inventoryData, pricingDocs] = await Promise.all([
        Inventory.find(inventoryQuery).lean(),
        ProductPricing.find({
          productId: { $in: productIds },
          isActive: true,
          $or: [{ storeId: null }, ...(targetStoreId ? [{ storeId: targetStoreId }] : [])],
        })
          .select("productId storeId pricingMode baseUnit sellingUnits minSellingPrice")
          .lean()
          .catch(() => []),
      ]);
      for (const inv of inventoryData) {
        inventoryByProduct.set(String(inv.productId), inv);
      }
      for (const pp of pricingDocs || []) {
        const pid = String(pp.productId);
        // Prefer store-specific profile over business-wide profile
        if (!pricingByProduct.has(pid) || pp.storeId) {
          pricingByProduct.set(pid, pp);
        }
      }
    }

    const productsWithInventory = products.map((product) => {
      const inventory = inventoryByProduct.get(String(product._id));
      const pp = pricingByProduct.get(String(product._id));
      return {
        ...product,
        stockQuantity: inventory?.quantity ?? 0,
        inventory: inventory || { quantity: 0, reservedQuantity: 0 },
        pricingMode: pp?.pricingMode || "INHERIT_BUSINESS",
        baseUnit: pp?.baseUnit || null,
        sellingUnits: Array.isArray(pp?.sellingUnits)
          ? pp.sellingUnits.filter((u) => u && u.isActive !== false)
          : [],
      };
    });

    return {
      products: productsWithInventory,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit)),
      },
    };
  }

/**
 * Get product by ID with store validation
 */
async getProductById(productId, user) {
  const product = await Product.findById(productId).populate(
    "storeId",
    "name code",
  );
  if (!product) {
    throw new AppError("Product not found", 404);
  }

  // Enforce strict tenant businessId isolation
  const userBusinessId = (
    user.businessId?._id ||
    user.businessId ||
    user.currentBusinessId?._id ||
    user.currentBusinessId
  )?.toString();
  if (userBusinessId && product.businessId && product.businessId.toString() !== userBusinessId) {
    throw new AppError("Access denied to this product", 403);
  }

  const isMultiStoreAdmin =
    user.role === "BUSINESS_OWNER" ||
    user.role === "SUPER_ADMIN" ||
    user.role === "ADMIN" ||
    user.effectiveBusinessRole === "OWNER" ||
    user.effectiveBusinessRole === "ADMIN";

  if (isMultiStoreAdmin) {
    const inventory = await Inventory.findOne({
      productId: product._id,
      storeId: product.storeId?._id || product.storeId,
    });
    const movements = await this._getProductMovements(productId, product.storeId?._id || product.storeId);
    return {
      ...product.toObject(),
      inventory: inventory || { quantity: 0, reservedQuantity: 0 },
      movements,
    };
  }

  // For non-super-admin users, check store access
  const productStoreId = product.storeId._id || product.storeId;
  const userStoreId = user.storeId?._id || user.storeId;

  if (!productStoreId.equals(userStoreId)) {
    throw new AppError("Access denied to this product", 403);
  }

  const inventory = await Inventory.findOne({
    productId: product._id,
    storeId: productStoreId,
  });

  const movements = await this._getProductMovements(productId, productStoreId);

  return {
    ...product.toObject(),
    inventory: inventory || { quantity: 0, reservedQuantity: 0 },
    movements,
  };
}

  /**
   * Get user's accessible stores for product creation
   */
  async getUserStores(user, businessId = null) {
    const userBusinessId = (
      businessId?._id ||
      businessId ||
      user?.businessId?._id ||
      user?.businessId ||
      user?.currentBusinessId?._id ||
      user?.currentBusinessId
    )?.toString();
    if (!userBusinessId) {
      throw new AppError("Business context is required to load stores", 403);
    }

    const isMultiStoreAdmin =
      user.role === "BUSINESS_OWNER" ||
      user.role === "SUPER_ADMIN" ||
      user.role === "ADMIN" ||
      user.effectiveBusinessRole === "OWNER" ||
      user.effectiveBusinessRole === "ADMIN";

    if (isMultiStoreAdmin) {
      return await Store.find({ businessId: userBusinessId, isActive: true })
        .select("_id name code")
        .sort({ name: 1 });
    }

    // For non-super admins, only return their store strictly within their active business
    if (user.storeId) {
      const store = await Store.findOne({
        _id: user.storeId?._id || user.storeId,
        businessId: userBusinessId,
        isActive: true,
      })
        .select("_id name code")
        .lean();
      return store ? [store] : [];
    }

    return [];
  }

  /**
   * Update product
   */
  async updateProduct(productId, updateData, userId, user, ip, userAgent) {
    const product = await Product.findById(productId);
    if (!product) {
      throw new AppError("Product not found", 404);
    }

    // Check tenant & store access (safely unwrap populated ObjectIds)
    const userBusinessId = (
      user.businessId?._id ||
      user.businessId ||
      user.currentBusinessId?._id ||
      user.currentBusinessId
    )?.toString();
    if (userBusinessId && product.businessId && product.businessId.toString() !== userBusinessId) {
      throw new AppError("Access denied", 403);
    }
    const isMultiStoreAdmin =
      user.role === "BUSINESS_OWNER" ||
      user.role === "SUPER_ADMIN" ||
      user.role === "ADMIN" ||
      user.effectiveBusinessRole === "OWNER" ||
      user.effectiveBusinessRole === "ADMIN";
    const userStoreIdStr = (user.storeId?._id || user.storeId)?.toString();
    if (
      !isMultiStoreAdmin &&
      product.storeId &&
      userStoreIdStr &&
      product.storeId.toString() !== userStoreIdStr
    ) {
      throw new AppError("Access denied", 403);
    }

    const before = product.toObject();

    // Update fields
    const allowedUpdates = [
      "name",
      "description",
      "category",
      "subCategory",
      "brand",
      "unitPrice",
      "costPrice",
      "taxRate",
      "warehouseLocation",
      "minStockLevel",
      "maxStockLevel",
      "unitOfMeasure",
      "imageUrl",
      "originalImageUrl",
      "enhancedImageUrl",
      "activeImageVersion",
      "enhancementStyle",
      "customFields",
      "customPricing",
      "variants",
    ];

    allowedUpdates.forEach((field) => {
      if (updateData[field] !== undefined) {
        if (field === "name" || field === "description") {
          product[field] = this.sanitize(updateData[field]);
        } else {
          product[field] = updateData[field];
        }
      }
    });

    // Update SKU
    if (updateData.sku) {
      const newSku = updateData.sku.toUpperCase().trim();
      const existingProduct = await Product.findOne({
        sku: newSku,
        storeId: product.storeId,
        _id: { $ne: productId },
      });
      if (existingProduct) {
        throw new AppError(
          "Product with this SKU already exists in this store",
          400,
        );
      }
      product.sku = newSku;
    }

    await product.save();

    // Reverse sync: keep ProductPricing.standardPrice and optional pricingMode aligned with Product edits
    try {
      const ProductPricing = require("../models/ProductPricing");
      const pricingPatch = {};
      if (updateData.unitPrice !== undefined) {
        pricingPatch.standardPrice = Number(product.unitPrice || 0);
      }
      if (updateData.pricingMode !== undefined && updateData.pricingMode !== null) {
        const requestedMode = String(updateData.pricingMode).toUpperCase();
        if (requestedMode !== "INHERIT_BUSINESS" && requestedMode !== "INHERIT") {
          const SubscriptionService = require("./subscriptionService");
          const canCustomPrice = await SubscriptionService.hasFeature(product.businessId, "customPricing");
          if (canCustomPrice) {
            pricingPatch.pricingMode = requestedMode;
          }
        } else {
          pricingPatch.pricingMode = "INHERIT_BUSINESS";
        }
      }
      if (Object.keys(pricingPatch).length > 0) {
        const existingPricing = await ProductPricing.findOne({
          businessId: product.businessId,
          productId: product._id,
          storeId: null,
        });
        if (existingPricing) {
          await ProductPricing.updateMany(
            { businessId: product.businessId, productId: product._id },
            { $set: pricingPatch },
          );
        } else if (pricingPatch.pricingMode && pricingPatch.pricingMode !== "INHERIT_BUSINESS") {
          await ProductPricing.create({
            businessId: product.businessId,
            productId: product._id,
            storeId: null,
            pricingMode: pricingPatch.pricingMode,
            standardPrice: Number(product.unitPrice || 0),
          });
        }
      }
    } catch (syncErr) {
      console.warn("[ProductService.updateProduct] ProductPricing sync warning:", syncErr?.message);
    }

    try {
      const RealtimeSyncService = require("./realtimeSyncService");
      RealtimeSyncService.emitBusinessEvent({
        event: product.isActive === false ? "product.archived" : "product.updated",
        entity: "Product",
        entityId: product._id,
        businessId: product.businessId,
        storeId: product.storeId,
        actorId: userId,
      });
    } catch (_) {}

    // Update inventory reorder point
    if (updateData.minStockLevel) {
      await Inventory.findOneAndUpdate(
        { productId: product._id, storeId: user.storeId },
        {
          reorderPoint: updateData.minStockLevel,
          warehouseLocation:
            updateData.warehouseLocation || product.warehouseLocation,
        },
      );
    }

    // Log audit
    await this.auditLog(
      userId,
      null,
      "UPDATE",
      "Product",
      product._id,
      product.storeId,
      {
        before: {
          name: before.name,
          sku: before.sku,
          unitPrice: before.unitPrice,
          taxRate: before.taxRate,
          isActive: before.isActive,
        },
        after: {
          name: product.name,
          sku: product.sku,
          unitPrice: product.unitPrice,
          taxRate: product.taxRate,
          isActive: product.isActive,
        },
        metadata: { ipAddress: ip, userAgent },
      },
      "INFO",
    );

    return product;
  }

  /**
   * Delete (deactivate) product
   */
  async deleteProduct(productId, userId, user, ip, userAgent) {
    const product = await Product.findById(productId);
    if (!product) {
      throw new AppError("Product not found", 404);
    }

    // Check tenant & store access (safely unwrap populated ObjectIds)
    const userBusinessId = (
      user.businessId?._id ||
      user.businessId ||
      user.currentBusinessId?._id ||
      user.currentBusinessId
    )?.toString();
    if (userBusinessId && product.businessId && product.businessId.toString() !== userBusinessId) {
      throw new AppError("Access denied", 403);
    }
    const isMultiStoreAdmin =
      user.role === "BUSINESS_OWNER" ||
      user.role === "SUPER_ADMIN" ||
      user.role === "ADMIN" ||
      user.effectiveBusinessRole === "OWNER" ||
      user.effectiveBusinessRole === "ADMIN";
    const userStoreIdStr = (user.storeId?._id || user.storeId)?.toString();
    if (
      !isMultiStoreAdmin &&
      product.storeId &&
      userStoreIdStr &&
      product.storeId.toString() !== userStoreIdStr
    ) {
      throw new AppError("Access denied", 403);
    }

    // Check if product has transactions
    const hasTransactions = await Transaction.exists({
      "items.productId": product._id,
    });

    if (hasTransactions) {
      throw new AppError("Cannot delete product with transaction history", 400);
    }

    const before = product.toObject();
    product.isActive = false;
    await product.save();

    // Reverse sync: keep ProductPricing.standardPrice and optional pricingMode aligned with Product edits
    try {
      const ProductPricing = require("../models/ProductPricing");
      const pricingPatch = {};
      if (updateData.unitPrice !== undefined) {
        pricingPatch.standardPrice = Number(product.unitPrice || 0);
      }
      if (updateData.pricingMode !== undefined && updateData.pricingMode !== null) {
        const requestedMode = String(updateData.pricingMode).toUpperCase();
        if (requestedMode !== "INHERIT_BUSINESS" && requestedMode !== "INHERIT") {
          const SubscriptionService = require("./subscriptionService");
          const canCustomPrice = await SubscriptionService.hasFeature(product.businessId, "customPricing");
          if (canCustomPrice) {
            pricingPatch.pricingMode = requestedMode;
          }
        } else {
          pricingPatch.pricingMode = "INHERIT_BUSINESS";
        }
      }
      if (Object.keys(pricingPatch).length > 0) {
        const existingPricing = await ProductPricing.findOne({
          businessId: product.businessId,
          productId: product._id,
          storeId: null,
        });
        if (existingPricing) {
          await ProductPricing.updateMany(
            { businessId: product.businessId, productId: product._id },
            { $set: pricingPatch },
          );
        } else if (pricingPatch.pricingMode && pricingPatch.pricingMode !== "INHERIT_BUSINESS") {
          await ProductPricing.create({
            businessId: product.businessId,
            productId: product._id,
            storeId: null,
            pricingMode: pricingPatch.pricingMode,
            standardPrice: Number(product.unitPrice || 0),
          });
        }
      }
    } catch (syncErr) {
      console.warn("[ProductService.updateProduct] ProductPricing sync warning:", syncErr?.message);
    }

    // Log audit
    await this.auditLog(
      userId,
      null,
      "DELETE",
      "Product",
      product._id,
      product.storeId,
      {
        before: {
          name: before.name,
          sku: before.sku,
          isActive: before.isActive,
        },
        after: { isActive: false },
        metadata: { ipAddress: ip, userAgent },
      },
      "WARNING",
    );

    return product;
  }

  /**
   * Get product categories — strictly tenant-isolated by businessId
   */
  async getProductCategories(user) {
    const bizId = user?.businessId || user?.currentBusinessId;
    const query = bizId ? { businessId: bizId } : {};
    const effectiveRole = user?.effectiveBusinessRole || user?.role;
    const isOwner = effectiveRole === "SUPER_ADMIN" || effectiveRole === "BUSINESS_OWNER";

    if (!isOwner) {
      const scopedStore = user?.activeStoreId || user?.storeId?._id || user?.storeId;
      if (scopedStore) query.storeId = scopedStore;
    } else if (user?.activeStoreId) {
      query.storeId = user.activeStoreId;
    }

    const categories = await Product.distinct("category", query);

    const categoryData = await Promise.all(
      categories.map(async (category) => {
        const subCategories = await Product.distinct("subCategory", {
          ...query,
          category,
        });
        return {
          category,
          subCategories: subCategories.filter((sc) => sc && sc.length > 0),
        };
      }),
    );

    return categoryData;
  }

  /**
   * Get product movements
   */
  async _getProductMovements(productId, storeId) {
    const inventory = await Inventory.findOne({ productId, storeId });
    if (!inventory) {
      return [];
    }

    return await AuditLog.find({
      resourceType: "Inventory",
      resourceId: inventory._id,
    })
      .sort({ timestamp: -1 })
      .limit(50)
      .populate("actorId", "firstName lastName");
  }

  /**
   * Bulk create products
   */
  async bulkCreateProducts(products, userId, storeId, ip, userAgent) {
    if (!Array.isArray(products) || products.length === 0) {
      throw new AppError("Products array is required", 400);
    }

    const results = [];
    const errors = [];

    for (const productData of products) {
      try {
        const result = await this.createProduct(
          productData,
          userId,
          storeId,
          ip,
          userAgent,
        );
        results.push({
          product: result.product,
          inventory: result.inventory,
          success: true,
        });
      } catch (error) {
        errors.push({
          sku: productData.sku,
          name: productData.name,
          error: error.message,
        });
      }
    }

    return {
      results,
      errors,
      totalProcessed: results.length,
      totalErrors: errors.length,
    };
  }
}

module.exports = new ProductService();
