// services/categoryService.js
// Business-scoped product category management with case/whitespace-insensitive duplicate prevention.
const Category = require('../models/Category');
const Product = require('../models/Product');
const { AppError } = require('../middleware/errorHandler');

const DEFAULT_CATEGORIES = [
  'Beverages',
  'Groceries & Food',
  'Electronics',
  'Clothing & Apparel',
  'Health & Pharmacy',
  'Household & Cleaning',
  'Personal Care & Beauty',
  'Stationery & Office',
  'Hardware & Building Materials',
  'General Merchandise',
];

function cleanCategoryName(raw) {
  return String(raw || '').trim().replace(/\s+/g, ' ');
}

function normalizeCategoryKey(raw) {
  return cleanCategoryName(raw).toLowerCase();
}

class CategoryService {
  static async listCategories(businessId) {
    const [savedDocs, legacyNames] = await Promise.all([
      businessId
        ? Category.find({ businessId, isActive: true }).sort({ name: 1 }).lean()
        : [],
      businessId
        ? Product.distinct('category', { businessId, category: { $nin: [null, ''] } })
        : [],
    ]);

    const byKey = new Map();

    // 1. Saved business categories take priority
    for (const doc of savedDocs) {
      const key = doc.normalizedName || normalizeCategoryKey(doc.name);
      if (!key) continue;
      byKey.set(key, {
        _id: String(doc._id),
        name: cleanCategoryName(doc.name),
        normalizedName: key,
        isCustom: true,
      });
    }

    // 2. Legacy distinct product categories (so existing products' categories are always selectable)
    for (const raw of legacyNames || []) {
      const name = cleanCategoryName(raw);
      const key = normalizeCategoryKey(name);
      if (!key || byKey.has(key)) continue;
      byKey.set(key, {
        _id: null,
        name,
        normalizedName: key,
        isCustom: true,
      });
    }

    // 3. Curated default categories (always available if not already overridden)
    for (const defName of DEFAULT_CATEGORIES) {
      const key = normalizeCategoryKey(defName);
      if (!byKey.has(key)) {
        byKey.set(key, {
          _id: null,
          name: defName,
          normalizedName: key,
          isDefault: true,
        });
      }
    }

    const categories = Array.from(byKey.values()).sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
    );
    const names = categories.map((c) => c.name);
    return { categories, names };
  }

  static async createCategory(businessId, rawName, userId = null) {
    if (!businessId) {
      throw new AppError('Business context is required to create a category', 400);
    }
    const name = cleanCategoryName(rawName);
    if (!name || name.length < 2) {
      throw new AppError('Category name must be at least 2 characters', 400);
    }
    if (name.length > 80) {
      throw new AppError('Category name must be 80 characters or fewer', 400);
    }

    const normalizedName = normalizeCategoryKey(name);

    // Check existing Category doc (case- & whitespace-insensitive)
    const existing = await Category.findOne({ businessId, normalizedName }).lean();
    if (existing) {
      const err = new AppError(
        `Category "${existing.name}" already exists in this business.`,
        409,
      );
      err.code = 'CATEGORY_DUPLICATE';
      err.existingCategory = existing;
      throw err;
    }

    // Also check default categories so users don't create duplicates of built-in defaults
    const defaultMatch = DEFAULT_CATEGORIES.find(
      (d) => normalizeCategoryKey(d) === normalizedName,
    );
    if (defaultMatch) {
      const err = new AppError(
        `Category "${defaultMatch}" is already available in the category list.`,
        409,
      );
      err.code = 'CATEGORY_DUPLICATE';
      err.existingCategory = { name: defaultMatch, normalizedName };
      throw err;
    }

    const doc = await Category.create({
      businessId,
      name,
      normalizedName,
      isActive: true,
      createdBy: userId || null,
    });

    return {
      _id: String(doc._id),
      name: doc.name,
      normalizedName: doc.normalizedName,
      isCustom: true,
    };
  }
}

module.exports = CategoryService;
module.exports.cleanCategoryName = cleanCategoryName;
module.exports.normalizeCategoryKey = normalizeCategoryKey;
