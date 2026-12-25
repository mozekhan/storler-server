// services/barcodeService.js
// Centralized barcode generation, uniqueness validation, regeneration & server-authoritative resolution.
const crypto = require('crypto');
const Product = require('../models/Product');
const Inventory = require('../models/Inventory');
const AuditLog = require('../models/AuditLog');
const { AppError } = require('../middleware/errorHandler');

// Unambiguous Crockford-like Base32 alphabet (excludes 0/O/1/I/L for human readability)
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

function randomChars(len) {
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return out;
}

function deriveBusinessTag(businessId) {
  const hash = crypto
    .createHash('sha256')
    .update(String(businessId || 'STORLER'))
    .digest();
  let tag = '';
  for (let i = 0; i < 4; i += 1) {
    tag += ALPHABET[hash[i] % ALPHABET.length];
  }
  return tag;
}

function normalizeBarcodeInput(raw) {
  let cleaned = String(raw || '').trim();
  // Support Storler QR payload format: "storler:p:<barcode>"
  if (cleaned.toLowerCase().startsWith('storler:p:')) {
    cleaned = cleaned.slice('storler:p:'.length).trim();
  }
  return cleaned.replace(/[\r\n\t]/g, '').toUpperCase();
}

function detectBarcodeFormat(code) {
  if (/^\d{13}$/.test(code)) return 'EAN13';
  if (/^\d{8}$/.test(code)) return 'EAN8';
  if (/^\d{12}$/.test(code)) return 'UPCA';
  return 'CODE128';
}

class BarcodeService {
  static generateCandidateCode(businessId) {
    const bizTag = deriveBusinessTag(businessId);
    const body = randomChars(8);
    return `STL-${bizTag}-${body}`;
  }

  /**
   * Generates a globally unique Code 128 barcode identifier with collision retries.
   */
  static async generateUniqueBarcode(businessId, maxAttempts = 8) {
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const candidate = this.generateCandidateCode(businessId);
      const exists = await Product.exists({
        $or: [
          { barcode: candidate },
          { 'variants.barcode': candidate },
          { 'barcodeHistory.code': candidate },
        ],
      });
      if (!exists) {
        return {
          barcode: candidate,
          barcodeFormat: 'CODE128',
          barcodeSource: 'AUTO',
          barcodeGeneratedAt: new Date(),
        };
      }
    }
    throw new AppError('Could not generate a unique barcode identifier. Please retry.', 500);
  }

  /**
   * Validates an externally provided barcode (e.g. retail EAN-13/UPC or custom Code 128).
   */
  static async validateAndPrepareBarcode({ businessId, rawBarcode, excludeProductId = null }) {
    const code = normalizeBarcodeInput(rawBarcode);
    if (!code) {
      return this.generateUniqueBarcode(businessId);
    }
    if (code.length < 3 || code.length > 64) {
      throw new AppError('Barcode must be between 3 and 64 characters', 400);
    }
    if (!/^[\x20-\x7E]+$/.test(code)) {
      throw new AppError('Barcode contains unsupported characters', 400);
    }

    const query = {
      $or: [
        { barcode: code },
        { 'variants.barcode': code },
      ],
    };
    if (excludeProductId) {
      query._id = { $ne: excludeProductId };
    }
    const duplicate = await Product.findOne(query).select('_id businessId name').lean();
    if (duplicate) {
      throw new AppError('This barcode is already assigned to another product.', 409);
    }

    return {
      barcode: code,
      barcodeFormat: detectBarcodeFormat(code),
      barcodeSource: 'EXTERNAL',
      barcodeGeneratedAt: new Date(),
    };
  }

  /**
   * Server-authoritative barcode lookup strictly scoped to req.businessId & store context.
   * Returns live product metadata, variant match (if any), active store inventory, and live pricing.
   */
  static async resolveBarcode({
    businessId,
    storeId = null,
    code,
    context = 'catalogue',
    customerId = null,
    priceListId = null,
    user = null,
  }) {
    const normalized = normalizeBarcodeInput(code);
    if (!normalized || normalized.length < 3 || normalized.length > 64) {
      throw new AppError('Invalid barcode format', 400);
    }

    // Strict tenant isolation: ONLY query products belonging to the authenticated business
    const product = await Product.findOne({
      businessId,
      $or: [
        { barcode: normalized },
        { 'variants.barcode': normalized },
        { barcodeHistory: { $elemMatch: { code: normalized, active: true } } },
      ],
    })
      .populate('storeId', 'name code')
      .lean();

    if (!product) {
      const err = new AppError('No product found matching this barcode in your business.', 404);
      err.code = 'PRODUCT_NOT_FOUND';
      throw err;
    }

    // Match variant if barcode belongs to a specific variant
    let matchedVariant = null;
    if (Array.isArray(product.variants) && product.variants.length > 0) {
      matchedVariant =
        product.variants.find(
          (v) => v?.barcode && String(v.barcode).toUpperCase() === normalized,
        ) || null;
    }

    if (product.isActive === false) {
      return {
        status: 'PRODUCT_INACTIVE',
        available: false,
        message: `"${product.name}" is currently inactive.`,
        product,
        matchedVariant,
        inventory: { quantity: 0, reservedQuantity: 0, availableQuantity: 0 },
      };
    }

    // Check store availability if a specific store context is active
    const targetStoreId = storeId || product.storeId?._id || product.storeId || null;
    const productStoreId = product.storeId?._id || product.storeId || null;
    if (
      storeId &&
      productStoreId &&
      String(productStoreId) !== String(storeId)
    ) {
      // Check whether inventory exists in the requested store before marking unavailable
      const storeInv = await Inventory.findOne({
        businessId,
        productId: product._id,
        storeId,
      }).lean();
      if (!storeInv) {
        return {
          status: 'UNAVAILABLE_IN_STORE',
          available: false,
          message: `"${product.name}" is assigned to ${product.storeId?.name || 'another store'} and is not stocked in the active store.`,
          product,
          matchedVariant,
          inventory: { quantity: 0, reservedQuantity: 0, availableQuantity: 0 },
        };
      }
    }

    // Fetch live inventory for active store
    const invQuery = { businessId, productId: product._id };
    if (targetStoreId) invQuery.storeId = targetStoreId;
    const inventoryDoc = await Inventory.findOne(invQuery).lean();
    const quantity = Number(inventoryDoc?.quantity || 0);
    const reservedQuantity = Number(inventoryDoc?.reservedQuantity || 0);
    const availableQuantity = Math.max(0, quantity - reservedQuantity);

    // Resolve live effective price via central PricingEngineService
    let livePricing = {
      unitPrice: Number(product.unitPrice || 0),
      standardPrice: Number(product.unitPrice || 0),
      effectivePricingMode: 'INHERIT_BUSINESS',
      taxRate: Number(product.taxRate || 0),
    };
    try {
      const PricingEngineService = require('./pricingEngineService');
      const evalRes = await PricingEngineService.evaluateCart({
        businessId,
        storeId: targetStoreId,
        customerId,
        priceListId,
        user,
        items: [
          {
            productId: product._id,
            variantSku: matchedVariant?.sku || undefined,
            unitCode: 'BASE',
            quantity: 1,
          },
        ],
      });
      const line = evalRes?.items?.[0];
      if (line) {
        livePricing = {
          unitPrice: line.unitPrice,
          standardPrice: line.standardUnitPrice ?? product.unitPrice,
          effectivePricingMode: line.pricingSnapshot?.effectivePricingMode || line.pricingMode || 'FIXED',
          priceListName: line.pricingSnapshot?.priceListName || null,
          taxRate: line.taxRate ?? product.taxRate ?? 0,
        };
      }
    } catch (_) {}

    const outOfStock = context === 'pos' && availableQuantity <= 0;

    return {
      status: outOfStock ? 'OUT_OF_STOCK' : 'OK',
      available: !outOfStock,
      message: outOfStock
        ? `"${product.name}" is currently out of stock in this store.`
        : 'Product resolved successfully',
      product: {
        ...product,
        unitPrice: livePricing.unitPrice,
        stockQuantity: availableQuantity,
        inventory: inventoryDoc || { quantity: 0, reservedQuantity: 0 },
      },
      matchedVariant,
      inventory: {
        quantity,
        reservedQuantity,
        availableQuantity,
      },
      pricing: livePricing,
    };
  }

  /**
   * Controlled barcode regeneration (preserves old barcode in barcodeHistory & logs AuditLog).
   */
  static async regenerateProductBarcode({
    businessId,
    productId,
    userId,
    userRole = null,
    reason = 'Manual regeneration',
    keepOldActive = false,
    ip = '',
    userAgent = '',
  }) {
    const product = await Product.findOne({ _id: productId, businessId });
    if (!product) {
      throw new AppError('Product not found', 404);
    }

    const oldBarcode = product.barcode || null;
    const oldFormat = product.barcodeFormat || 'CODE128';
    const next = await this.generateUniqueBarcode(businessId);

    if (oldBarcode) {
      product.barcodeHistory = Array.isArray(product.barcodeHistory) ? product.barcodeHistory : [];
      product.barcodeHistory.push({
        code: oldBarcode,
        format: oldFormat,
        replacedAt: new Date(),
        replacedBy: userId,
        reason: String(reason || 'Manual regeneration').slice(0, 240),
        active: Boolean(keepOldActive),
      });
    }

    product.barcode = next.barcode;
    product.barcodeFormat = next.barcodeFormat;
    product.barcodeSource = 'AUTO';
    product.barcodeGeneratedAt = next.barcodeGeneratedAt;
    await product.save();

    await AuditLog.create({
      businessId,
      actorId: userId,
      actorRole: userRole,
      action: 'UPDATE',
      resourceType: 'Product',
      resourceId: product._id,
      storeId: product.storeId || null,
      details: {
        before: { barcode: oldBarcode, barcodeFormat: oldFormat },
        after: { barcode: product.barcode, barcodeFormat: product.barcodeFormat, keepOldActive: Boolean(keepOldActive) },
        metadata: { ipAddress: ip, userAgent, action: 'BARCODE_REGENERATED', reason },
      },
    }).catch(() => {});

    return product;
  }
}

module.exports = BarcodeService;
module.exports.normalizeBarcodeInput = normalizeBarcodeInput;
module.exports.detectBarcodeFormat = detectBarcodeFormat;
