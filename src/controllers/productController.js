const ProductService = require('../services/productService');
const ProductFieldConfigService = require('../services/productFieldConfigService');
const SubscriptionService = require('../services/subscriptionService');

/**
 * Create product
 */
exports.createProduct = async (req, res) => {
  try {
  // ✅ Phase 3: validate custom fields + pricing against business config
    const validation = await ProductFieldConfigService.validateProductPayload(
      req.businessId,
      req.body,
    );
    if (!validation.valid) {
      return res.status(400).json({
        success: false,
        message: 'Product validation failed',
        errors: validation.errors,
      });
    }

    // Merge normalized custom fields into the payload
    const enriched = {
      ...req.body,
      customFields: validation.normalized.customFields,
      customPricing: validation.normalized.customPricing,
      businessId: req.businessId,
    };

    const result = await ProductService.createProduct(
      enriched,
      req.user._id,
      req.activeStoreId || req.user.storeId,
      req.ip,
      req.headers['user-agent'],
    );

    // ✅ Phase 3: increment usage counter AFTER successful save
    await SubscriptionService.incrementUsage(req.businessId, 'products');

    res.status(201).json({
      success: true,
      data: result,
      message: `Product created successfully for store ${result.store.name}`
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Get user's accessible stores
 */
exports.getUserStores = async (req, res) => {
  try {
    const stores = await ProductService.getUserStores(req.user, req.businessId);
    res.json({
      success: true,
      data: stores
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Get products
 */
exports.getProducts = async (req, res) => {
  try {
    const baseUser = req.user?.toObject ? req.user.toObject() : { ...req.user };
    const ctxUser = {
      ...baseUser,
      businessId: req.businessId || baseUser.businessId,
      activeStoreId: req.activeStoreId || null,
    };
    const result = await ProductService.getProducts(req.query, ctxUser);

    res.json({
      success: true,
      data: result
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Get product by ID
 */
exports.getProductById = async (req, res) => {
  try {
    const { id } = req.params;
    const product = await ProductService.getProductById(id, req.user);

    res.json({
      success: true,
      data: product
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Update product
 */
exports.updateProduct = async (req, res) => {
  try {
    const { id } = req.params;
    const product = await ProductService.updateProduct(
      id,
      req.body,
      req.user._id,
      req.user,
      req.ip,
      req.headers['user-agent']
    );

    res.json({
      success: true,
      data: product,
      message: 'Product updated successfully'
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Delete product
 */
exports.deleteProduct = async (req, res) => {
  try {
    const { id } = req.params;
    await ProductService.deleteProduct(
      id,
      req.user._id,
      req.user,
      req.ip,
      req.headers['user-agent'],
    );
    // ✅ Phase 3: decrement usage counter
    await SubscriptionService.decrementUsage(req.businessId, 'products');

    res.json({
      success: true,
      message: 'Product deactivated successfully'
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Get product categories (merged business categories + legacy product categories + defaults)
 */
exports.getProductCategories = async (req, res) => {
  try {
    const CategoryService = require('../services/categoryService');
    const businessId = req.businessId || req.user?.currentBusinessId || req.user?.businessId;
    const { categories, names } = await CategoryService.listCategories(businessId);

    res.json({
      success: true,
      data: names,
      categories,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Create a new business-scoped product category (with case/whitespace duplicate prevention)
 */
exports.createProductCategory = async (req, res) => {
  try {
    const CategoryService = require('../services/categoryService');
    const businessId = req.businessId || req.user?.currentBusinessId || req.user?.businessId;
    const category = await CategoryService.createCategory(
      businessId,
      req.body?.name,
      req.user?._id,
    );

    res.status(201).json({
      success: true,
      data: category,
      message: `Category "${category.name}" created`,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      code: error.code || undefined,
      existingCategory: error.existingCategory || undefined,
      message: error.message,
    });
  }
};

/**
 * Bulk create products
 */
exports.bulkCreateProducts = async (req, res) => {
  try {
    const { products } = req.body;

    if (!Array.isArray(products) || products.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Products array is required'
      });
    }

    const result = await ProductService.bulkCreateProducts(
      products,
      req.user._id,
      req.activeStoreId || req.user.storeId,
      req.ip,
      req.headers['user-agent']
    );

    res.status(201).json({
      success: true,
      data: result,
      message: 'Bulk product creation completed'
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message
    });
  }
};