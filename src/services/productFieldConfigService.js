// services/productFieldConfigService.js
const ProductFieldConfig = require('../models/ProductFieldConfig');
const Product = require('../models/Product');
const BaseService = require('./baseService');
const { AppError } = require('../middleware/errorHandler');

const ALLOWED_TYPES = new Set([
  'text', 'number', 'decimal', 'currency', 'date', 'datetime',
  'select', 'multiselect', 'checkbox', 'boolean', 'longtext',
  'image', 'file', 'barcode', 'sku', 'url',
]);

const DEFAULT_PRODUCT_FIELDS = [
  { key: 'sku', label: 'SKU', type: 'sku', required: true, visible: true, order: 0, isSystem: true },
  { key: 'name', label: 'Product Name', type: 'text', required: true, visible: true, order: 1, isSystem: true },
  { key: 'category', label: 'Category', type: 'text', required: true, visible: true, order: 2, isSystem: true },
  { key: 'description', label: 'Description', type: 'longtext', required: false, visible: true, order: 3, isSystem: true },
];

const DEFAULT_PRICING_FIELDS = [
  { key: 'unitPrice', label: 'Unit Price', type: 'currency', required: true, visible: true, order: 0, isSystem: true, description: 'Selling price per unit' },
  { key: 'costPrice', label: 'Cost Price', type: 'currency', required: false, visible: true, order: 1, isSystem: true, description: 'Purchase cost per unit' },
  { key: 'taxRate', label: 'Tax Rate (%)', type: 'decimal', required: false, visible: true, order: 2, isSystem: true, description: 'Optional tax percentage' },
];

class ProductFieldConfigService extends BaseService {
  async getConfig(businessId, entity = 'product') {
    let config = await ProductFieldConfig.findOne({ businessId, entity });
    if (!config) {
      if (entity !== 'product' && entity !== 'pricing') {
        throw new AppError(`No field configuration found for ${entity}`, 404);
      }
      const defaultFields = entity === 'pricing' ? DEFAULT_PRICING_FIELDS : DEFAULT_PRODUCT_FIELDS;
      config = await ProductFieldConfig.findOneAndUpdate(
        { businessId, entity },
        { $setOnInsert: { businessId, entity, fields: defaultFields, version: 1 } },
        { upsert: true, new: true },
      );
    }
    return config;
  }

  async updateConfig(businessId, entity, fields, userId, ip, userAgent) {
    // Validate all field definitions (allow camelCase system keys like unitPrice, costPrice, taxRate as well as snake_case custom keys)
    const validated = fields.map((f, idx) => {
      if (!f.key || !/^[a-z][a-zA-Z0-9_]*$/.test(f.key)) {
        throw new AppError(
          `Invalid field key "${f.key}". Start with a lowercase letter and use only letters, numbers, and underscores.`,
          400,
        );
      }
      if (!f.label || !f.label.trim()) {
        throw new AppError(`Field "${f.key}" is missing a label`, 400);
      }
      if (!ALLOWED_TYPES.has(f.type)) {
        throw new AppError(`Invalid field type "${f.type}"`, 400);
      }
      if ((f.type === 'select' || f.type === 'multiselect') &&
          (!f.options || f.options.length === 0)) {
        throw new AppError(
          `Field "${f.key}" of type "${f.type}" requires at least one option`,
          400,
        );
      }
      return {
        key: f.key,
        label: f.label.trim(),
        type: f.type,
        required: !!f.required,
        visible: f.visible !== false,
        order: typeof f.order === 'number' ? f.order : idx,
        options: f.options || [],
        defaultValue: f.defaultValue,
        validation: f.validation || {},
        description: f.description,
        isSystem: !!f.isSystem,
      };
    });

    // Prevent duplicate keys
    const keys = validated.map((f) => f.key);
    if (new Set(keys).size !== keys.length) {
      throw new AppError('Duplicate field keys are not allowed', 400);
    }

    // Load existing config
    const existing = await ProductFieldConfig.findOne({ businessId, entity });
    if (!existing) {
      // First time — create
      const config = await ProductFieldConfig.create({
        businessId,
        entity,
        fields: validated,
        version: 1,
      });
      return config;
    }

    // On update: system fields cannot be deleted or renamed
    const existingSystemKeys = new Set(
      existing.fields.filter((f) => f.isSystem).map((f) => f.key),
    );
    const newKeys = new Set(keys);
    for (const sysKey of existingSystemKeys) {
      if (!newKeys.has(sysKey)) {
        throw new AppError(
          `Cannot delete system field "${sysKey}"`,
          400,
        );
      }
    }
    // System fields' `key` and `type` cannot change
    for (const newField of validated) {
      const oldField = existing.fields.find((f) => f.key === newField.key);
      if (oldField?.isSystem) {
        if (oldField.type !== newField.type) {
          throw new AppError(
            `Cannot change type of system field "${newField.key}"`,
            400,
          );
        }
        // Label/description/required/visible CAN change
      }
    }

    // Identify fields being deleted
    const oldKeys = new Set(existing.fields.map((f) => f.key));
    const deletedKeys = [...oldKeys].filter((k) => !newKeys.has(k));

    // For each deleted key, schedule data cleanup. In Phase 3 we do a
    // soft-move: copy the value to `customFields.${key}__archived` on every
    // product rather than deleting. Phase 4 exposes this as "archived values".
    if (deletedKeys.length > 0) {
      const targetMap = entity === 'pricing' ? 'customPricing' : 'customFields';
      const update = {};
      for (const key of deletedKeys) {
        update[`${targetMap}.${key}__archived`] = `$${targetMap}.${key}`;
      }
      await Product.updateMany(
        { businessId },
        [
          { $set: update },
          ...deletedKeys.map((key) => ({ $unset: `${targetMap}.${key}` })),
        ],
        { updatePipeline: true },
      );
    }

    existing.fields = validated;
    existing.version += 1;
    await existing.save();

    await this.auditLog(
      userId,
      null,
      'UPDATE',
      'Product',
      existing._id,
      null,
      {
        before: { version: existing.version - 1 },
        after: { version: existing.version, deletedKeys },
        metadata: { ipAddress: ip, userAgent, action: `update_${entity}_fields` },
      },
    );

    return existing;
  }

  /**
   * Validate a product payload against the current field config.
   * Returns { valid, errors, normalized }.
   */
  async validateProductPayload(businessId, payload) {
    const productConfig = await this.getConfig(businessId, 'product');
    const pricingConfig = await this.getConfig(businessId, 'pricing');

    const errors = [];
    const customFields = {};
    const customPricing = {};

    // Validate custom product fields
    for (const field of productConfig.fields) {
      if (field.visible === false) continue;
      // Check customFields first, then always fall back to top-level payload[field.key]
      // (so core fields like category, sku, name, description validate even if isSystem flag was edited/omitted).
      let value =
        payload.customFields?.[field.key] !== undefined && payload.customFields?.[field.key] !== ''
          ? payload.customFields[field.key]
          : payload[field.key];

      const isEmpty = value === undefined || value === null || value === '';
      if (field.required && isEmpty) {
        errors.push(`Field "${field.label}" is required`);
        continue;
      }
      if (isEmpty) continue;

      // Coerce stringified numeric/boolean inputs from forms
      if (['number', 'decimal', 'currency'].includes(field.type) && typeof value === 'string') {
        const parsed = Number(value.trim());
        if (!Number.isNaN(parsed)) value = parsed;
      } else if (['boolean', 'checkbox'].includes(field.type) && typeof value === 'string') {
        if (value === 'true') value = true;
        if (value === 'false') value = false;
      }

      const err = this._validateFieldValue(field, value);
      if (err) {
        errors.push(err);
        continue;
      }
      if (!field.isSystem || payload.customFields?.[field.key] !== undefined) {
        customFields[field.key] = value;
      }
    }

    // Validate pricing fields
    for (const field of pricingConfig.fields) {
      if (field.visible === false) continue;
      let value =
        payload.customPricing?.[field.key] !== undefined && payload.customPricing?.[field.key] !== ''
          ? payload.customPricing[field.key]
          : payload[field.key] !== undefined
            ? payload[field.key]
            : field.key === 'unitPrice'
              ? payload.price
              : undefined;

      const isEmpty = value === undefined || value === null || value === '';
      if (field.required && isEmpty) {
        errors.push(`Pricing field "${field.label}" is required`);
        continue;
      }
      if (isEmpty) continue;

      if (['number', 'decimal', 'currency'].includes(field.type) && typeof value === 'string') {
        const parsed = Number(value.trim());
        if (!Number.isNaN(parsed)) value = parsed;
      }

      const err = this._validateFieldValue(field, value);
      if (err) {
        errors.push(err);
        continue;
      }
      if (!field.isSystem || payload.customPricing?.[field.key] !== undefined) {
        customPricing[field.key] = ['number', 'decimal', 'currency'].includes(field.type)
          ? Number(value)
          : value;
      }
    }

    return {
      valid: errors.length === 0,
      errors,
      normalized: { customFields, customPricing },
    };
  }

  _validateFieldValue(field, value) {
    const { type, validation = {}, options = [], label } = field;
    switch (type) {
      case 'text':
      case 'longtext':
        if (typeof value !== 'string') return `"${label}" must be text`;
        if (validation.maxLength && value.length > validation.maxLength) {
          return `"${label}" exceeds max length ${validation.maxLength}`;
        }
        return null;
      case 'number':
        if (typeof value !== 'number' || Number.isNaN(value)) return `"${label}" must be a number`;
        if (validation.min !== undefined && value < validation.min) return `"${label}" below minimum ${validation.min}`;
        if (validation.max !== undefined && value > validation.max) return `"${label}" above maximum ${validation.max}`;
        return null;
      case 'decimal':
      case 'currency':
        if (typeof value !== 'number' || Number.isNaN(value)) return `"${label}" must be a number`;
        if (value < 0) return `"${label}" cannot be negative`;
        return null;
      case 'select':
        if (!options.includes(value)) return `"${label}" must be one of: ${options.join(', ')}`;
        return null;
      case 'multiselect':
        if (!Array.isArray(value)) return `"${label}" must be an array`;
        if (value.some((v) => !options.includes(v))) return `"${label}" contains invalid options`;
        return null;
      case 'checkbox':
      case 'boolean':
        if (typeof value !== 'boolean') return `"${label}" must be true/false`;
        return null;
      case 'date':
      case 'datetime':
        if (Number.isNaN(new Date(value).getTime())) return `"${label}" must be a valid date`;
        return null;
      case 'url':
        try { new URL(value); return null; } catch { return `"${label}" must be a valid URL`; }
      case 'image':
      case 'file':
      case 'barcode':
      case 'sku':
        if (typeof value !== 'string') return `"${label}" must be text`;
        return null;
      default:
        return null;
    }
  }
}

module.exports = new ProductFieldConfigService();