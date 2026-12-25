const MoneyMath = require('../utils/moneyMath');
const PricingSettings = require('../models/PricingSettings');
const PriceList = require('../models/PriceList');
const ProductPricing = require('../models/ProductPricing');
const ProductPrice = require('../models/ProductPrice');
const PricingRule = require('../models/PricingRule');
const Customer = require('../models/Customer');
const CustomerGroup = require('../models/CustomerGroup');
const CustomerPriceAgreement = require('../models/CustomerPriceAgreement');
const PricingApproval = require('../models/PricingApproval');
const Product = require('../models/Product');
const TaxRule = require('../models/TaxRule');
const Store = require('../models/Store');
const { Permissions, isBusinessOwnerRole } = require('../config/roles');

function toIdStr(val) {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (val._id) return String(val._id);
  return String(val);
}

function isDateWithin(now, startDate, endDate) {
  if (startDate && now < new Date(startDate)) return false;
  if (endDate && now > new Date(endDate)) return false;
  return true;
}

function matchesTimeWindow(now, conditions = {}) {
  if (Array.isArray(conditions.daysOfWeek) && conditions.daysOfWeek.length > 0) {
    if (!conditions.daysOfWeek.includes(now.getDay())) return false;
  }
  if (conditions.startTime || conditions.endTime) {
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const hhmm = `${hh}:${mm}`;
    if (conditions.startTime && hhmm < conditions.startTime) return false;
    if (conditions.endTime && hhmm > conditions.endTime) return false;
  }
  return true;
}

function isMethodEnabled(settings, method) {
  const methods = settings?.enabledMethods;
  if (!Array.isArray(methods) || methods.length === 0) return true;
  if (methods.includes('HYBRID')) return true;
  return methods.includes(method);
}

function getDefaultSettings(businessId, currency = 'NGN') {
  return {
    businessId,
    storeId: null,
    configVersion: 1,
    defaultPricingMethod: 'FIXED',
    defaultPriceListId: null,
    enabledMethods: [
      'FIXED',
      'NEGOTIABLE',
      'MULTI_LIST',
      'TIERED',
      'CUSTOMER_SPECIFIC',
      'PROMOTIONAL',
      'VARIANT',
      'MULTI_UNIT',
    ],
    negotiation: {
      mode: 'CONTROLLED',
      requireReason: true,
      allowPriceIncrease: true,
      roleLimits: PricingSettings.DEFAULT_ROLE_LIMITS,
    },
    minimumPricePolicy: {
      enforceMinSellingPrice: true,
      enforceMinMarginPercent: false,
      minMarginPercent: 0,
      blockBelowCost: true,
    },
    discountStacking: {
      mode: 'PRIORITY_FIRST',
      priorityOrder: ['CUSTOMER_AGREEMENT', 'PRICE_LIST', 'QUANTITY_TIER', 'PROMOTION', 'NEGOTIATED'],
      maxCombinedDiscountPercent: 50,
    },
    quantityPricing: {
      enabled: true,
      evaluationScope: 'PER_LINE',
      allowMixedProductBundles: true,
    },
    customerPricing: {
      enabled: true,
      autoApplyOnSelect: true,
    },
    promotionalPricing: {
      enabled: true,
    },
    taxConfig: {
      defaultTaxRuleId: null,
      taxInclusive: false,
      applyTaxAfterDiscount: true,
      roundingMode: 'HALF_UP',
      decimalPlaces: 2,
    },
    currency,
    approvalConfig: {
      approvalExpiryMinutes: 60,
      notifyRoles: ['BUSINESS_OWNER', 'ADMIN', 'SALES_MANAGER', 'FINANCE_MANAGER'],
      autoApproveWithinRoleLimit: true,
    },
  };
}

/**
 * Resolve role discount/override limit from settings.
 */
function resolveRoleLimit(settings, userRole, userPermissions = []) {
  if (isBusinessOwnerRole(userRole)) {
    return {
      role: userRole,
      maxDiscountPercent: 100,
      maxDiscountAmount: null,
      canSellBelowMinPrice: true,
      canSellBelowCost: true,
      requiresApprovalAbovePercent: 100,
    };
  }
  const limits = settings?.negotiation?.roleLimits || PricingSettings.DEFAULT_ROLE_LIMITS;
  const matched = limits.find((l) => l.role === userRole);
  if (matched) return matched;
  const hasOverride = userPermissions.includes(Permissions.PRICING_OVERRIDE);
  return {
    role: userRole || 'STAFF',
    maxDiscountPercent: hasOverride ? 15 : 0,
    maxDiscountAmount: null,
    canSellBelowMinPrice: false,
    canSellBelowCost: false,
    requiresApprovalAbovePercent: hasOverride ? 15 : 0,
  };
}

/**
 * Pure deterministic pricing evaluation engine.
 * Can be invoked directly in unit tests without a database, or via `evaluateCart`.
 */
function evaluateCartPure({
  businessId,
  storeId = null,
  settings: rawSettings = null,
  store = null,
  customer = null,
  customerGroup = null,
  priceLists = [],
  requestedPriceListId = null,
  productsById = new Map(),
  productPricingsByProductId = new Map(),
  productPricesByProductId = new Map(),
  customerAgreements = [],
  pricingRules = [],
  taxRulesById = new Map(),
  items = [],
  documentDiscount = null,
  deliveryFee = 0,
  additionalCharges = 0,
  user = null,
  approval = null,
  now = new Date(),
}) {
  const settings = rawSettings || getDefaultSettings(businessId, store?.currency || 'NGN');
  const dp = settings.taxConfig?.decimalPlaces ?? 2;
  const rm = settings.taxConfig?.roundingMode || 'HALF_UP';
  const currency = settings.currency || store?.currency || 'NGN';

  const userRole = user?.role || user?.effectiveBusinessRole || '';
  const userPermissions = Array.isArray(user?.permissions) ? user.permissions : [];
  const canViewCost =
    isBusinessOwnerRole(userRole) || userPermissions.includes(Permissions.PRICING_VIEW_COST);
  const roleLimit = resolveRoleLimit(settings, userRole, userPermissions);

  const activePriceLists = priceLists.filter(
    (pl) =>
      pl &&
      pl.isActive !== false &&
      isDateWithin(now, pl.effectiveFrom, pl.effectiveTo) &&
      (!storeId || !Array.isArray(pl.storeIds) || pl.storeIds.length === 0 || pl.storeIds.some((id) => toIdStr(id) === toIdStr(storeId)))
  );
  const priceListMap = new Map(activePriceLists.map((pl) => [toIdStr(pl._id), pl]));

  // Precompute aggregate quantities for PER_PRODUCT and PER_ORDER quantity tier scopes
  const totalQtyByProduct = new Map();
  let totalOrderQty = 0;
  const distinctProductIds = new Set();
  for (const rawItem of items) {
    const pid = toIdStr(rawItem.productId);
    const qty = Number(rawItem.quantity) || 0;
    totalQtyByProduct.set(pid, (totalQtyByProduct.get(pid) || 0) + qty);
    totalOrderQty += qty;
    if (pid) distinctProductIds.add(pid);
  }

  // Step A: Resolve default/customer/requested price list at cart level
  const findAgreementPriceList = () => {
    if (!settings.customerPricing?.enabled || !customer) return null;
    const match = customerAgreements.find(
      (ag) =>
        ag.isActive !== false &&
        ag.agreementType === 'PRICE_LIST' &&
        ag.priceListId &&
        ag.scopeType === 'ALL' &&
        isDateWithin(now, ag.startDate, ag.endDate) &&
        (!ag.storeId || toIdStr(ag.storeId) === toIdStr(storeId))
    );
    return match ? toIdStr(match.priceListId) : null;
  };

  const defaultListFromSettings = toIdStr(settings.defaultPriceListId);
  const fallbackDefaultList = activePriceLists.find((pl) => pl.isDefault)?._id;

  const cartResolvedPriceListId =
    (requestedPriceListId && priceListMap.has(toIdStr(requestedPriceListId)) ? toIdStr(requestedPriceListId) : null) ||
    (findAgreementPriceList() && priceListMap.has(findAgreementPriceList()) ? findAgreementPriceList() : null) ||
    (customer?.assignedPriceListId && priceListMap.has(toIdStr(customer.assignedPriceListId)) ? toIdStr(customer.assignedPriceListId) : null) ||
    (customerGroup?.defaultPriceListId && priceListMap.has(toIdStr(customerGroup.defaultPriceListId)) ? toIdStr(customerGroup.defaultPriceListId) : null) ||
    (defaultListFromSettings && priceListMap.has(defaultListFromSettings) ? defaultListFromSettings : null) ||
    (fallbackDefaultList ? toIdStr(fallbackDefaultList) : null);

  const evaluatedLines = [];
  let requiresApproval = false;
  const allViolations = [];

  for (const rawItem of items) {
    const productId = toIdStr(rawItem.productId);
    const product = productsById.get(productId);
    if (!product) {
      throw new Error(`Product ${productId} not found`);
    }

    const quantity = Number(rawItem.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new Error(`Invalid quantity for product ${product.name}`);
    }

    const variantSku = (rawItem.variantSku || '').trim();
    const requestedUnitCode = (rawItem.unitCode || 'BASE').trim().toUpperCase();
    const profile = productPricingsByProductId.get(productId) || null;
    const priceEntries = (productPricesByProductId.get(productId) || []).filter(
      (pp) => pp && pp.isActive !== false && isDateWithin(now, pp.effectiveFrom, pp.effectiveTo)
    );

    // 1. Resolve Selling Unit & Conversion Factor
    let unitCode = 'BASE';
    let unitName = profile?.baseUnit?.name || product.unitOfMeasure || 'each';
    let conversionFactor = 1;
    let unitStandardPrice = null;
    let unitMinPrice = null;

    if (profile && Array.isArray(profile.sellingUnits) && profile.sellingUnits.length > 0) {
      const matchedUnit =
        requestedUnitCode !== 'BASE'
          ? profile.sellingUnits.find((u) => u.isActive !== false && String(u.code || u.unitCode || '').toUpperCase() === requestedUnitCode)
          : profile.sellingUnits.find((u) => u.isActive !== false && u.isDefault) || null;

      if (matchedUnit) {
        unitCode = String(matchedUnit.code || matchedUnit.unitCode || 'BASE').toUpperCase();
        unitName = matchedUnit.name || matchedUnit.unitName || unitCode;
        conversionFactor = Number(matchedUnit.conversionFactor) || 1;
        unitStandardPrice = matchedUnit.standardPrice;
        unitMinPrice = matchedUnit.minSellingPrice;
      } else if (profile.baseUnit?.code && requestedUnitCode === profile.baseUnit.code.toUpperCase()) {
        unitCode = profile.baseUnit.code.toUpperCase();
        unitName = profile.baseUnit.name || unitName;
      }
    }
    const baseUnitQuantity = MoneyMath.round(quantity * conversionFactor, 4, rm);

    // Resolve Variant Pricing & Cost
    let variantEntry = null;
    if (variantSku && profile && Array.isArray(profile.variantPricing)) {
      variantEntry = profile.variantPricing.find((v) => v.isActive !== false && v.variantSku === variantSku) || null;
    }

    const baseCostPerUnit = MoneyMath.mul(
      variantEntry?.costPrice ?? product.costPrice ?? 0,
      conversionFactor,
      dp,
      rm
    );

    // Standard product price (fallback chain: unitPrice on unit -> variant -> ProductPricing.standardPrice -> Product.unitPrice * conversionFactor)
    const standardUnitPrice = MoneyMath.round(
      unitStandardPrice != null
        ? unitStandardPrice
        : variantEntry?.standardPrice != null
        ? MoneyMath.mul(variantEntry.standardPrice, conversionFactor, dp, rm)
        : profile?.standardPrice != null
        ? MoneyMath.mul(profile.standardPrice, conversionFactor, dp, rm)
        : MoneyMath.mul(product.unitPrice || 0, conversionFactor, dp, rm),
      dp,
      rm
    );

    // 2. Resolve Price List Entry (store-specific > business-wide; variant+unit > variant+BASE > unit > BASE)
    const rawProductMode = profile?.pricingMode;
    const isInheritingBusiness = !rawProductMode || rawProductMode === 'INHERIT' || rawProductMode === 'INHERIT_BUSINESS';
    const effectivePricingMode = isInheritingBusiness
      ? settings.defaultPricingMethod || 'FIXED'
      : rawProductMode;
    const isStrictFixedProduct = effectivePricingMode === 'FIXED';

    const allowMultiList =
      !isStrictFixedProduct &&
      (effectivePricingMode === 'MULTI_LIST' || isMethodEnabled(settings, 'MULTI_LIST'));
    const linePriceListId = allowMultiList
      ? (rawItem.priceListId && priceListMap.has(toIdStr(rawItem.priceListId)) ? toIdStr(rawItem.priceListId) : null) ||
        cartResolvedPriceListId
      : null;
    const resolvedPriceList = linePriceListId ? priceListMap.get(linePriceListId) : null;

    const findBestProductPrice = (plId) => {
      if (!plId) return null;
      const candidates = priceEntries.filter(
        (pp) =>
          toIdStr(pp.priceListId) === toIdStr(plId) &&
          (!pp.storeId || toIdStr(pp.storeId) === toIdStr(storeId))
      );
      if (candidates.length === 0) return null;
      const score = (pp) => {
        let s = 0;
        if (storeId && toIdStr(pp.storeId) === toIdStr(storeId)) s += 16;
        if (variantSku && pp.variantSku === variantSku) s += 8;
        else if (!pp.variantSku) s += 2;
        else return -1;
        if (pp.unitCode === unitCode) s += 4;
        else if (pp.unitCode === 'BASE') s += 1;
        else return -1;
        return s;
      };
      const scored = candidates
        .map((c) => ({ c, s: score(c) }))
        .filter((x) => x.s >= 0)
        .sort((a, b) => b.s - a.s);
      return scored.length > 0 ? scored[0].c : null;
    };

    const matchedPriceEntry = findBestProductPrice(linePriceListId);
    const listUnitPrice = matchedPriceEntry
      ? matchedPriceEntry.unitCode === unitCode
        ? MoneyMath.round(matchedPriceEntry.unitPrice, dp, rm)
        : MoneyMath.mul(matchedPriceEntry.unitPrice, conversionFactor, dp, rm)
      : standardUnitPrice;

    // 3. Collect Candidate Discounts / Price Sources
    const candidates = [];
    let workingUnitPrice = listUnitPrice;
    const discountBreakdown = [];
    const appliedRuleIds = [];
    let appliedCustomerAgreementId = null;
    let appliedTier = null;

    if (matchedPriceEntry && listUnitPrice !== standardUnitPrice) {
      discountBreakdown.push({
        source: 'PRICE_LIST',
        label: resolvedPriceList?.name || 'Price List',
        priceListId: linePriceListId,
        unitPriceBefore: standardUnitPrice,
        unitPriceAfter: listUnitPrice,
        deltaPerUnit: MoneyMath.sub(standardUnitPrice, listUnitPrice, dp, rm),
      });
    }

    // 3a. Customer-Specific & Customer Group Agreements
    const allowCustomerPricing =
      !isStrictFixedProduct &&
      isMethodEnabled(settings, 'CUSTOMER_SPECIFIC') &&
      settings.customerPricing?.enabled !== false &&
      profile?.allowCustomerPricing !== false;
    if (allowCustomerPricing && (customer || customerGroup)) {
      const matchingAgreements = customerAgreements
        .filter((ag) => {
          if (ag.isActive === false) return false;
          if (!isDateWithin(now, ag.startDate, ag.endDate)) return false;
          if (ag.storeId && toIdStr(ag.storeId) !== toIdStr(storeId)) return false;
          if (ag.minQuantity && quantity < ag.minQuantity) return false;
          if (ag.scopeType === 'PRODUCT') {
            if (toIdStr(ag.productId) !== productId) return false;
            if (ag.variantSku && ag.variantSku !== variantSku) return false;
            if (ag.unitCode && ag.unitCode.toUpperCase() !== unitCode) return false;
          } else if (ag.scopeType === 'CATEGORY') {
            if (!product.category || ag.category.toLowerCase() !== product.category.toLowerCase()) return false;
          }
          return true;
        })
        .sort((a, b) => {
          // Customer-specific beats Group; Product beats Category beats All; lower priority number wins
          const specificity = (x) =>
            (x.customerId ? 100 : 0) +
            (x.scopeType === 'PRODUCT' ? 50 : x.scopeType === 'CATEGORY' ? 20 : 0) +
            (x.variantSku ? 10 : 0) +
            (x.unitCode ? 5 : 0);
          const diff = specificity(b) - specificity(a);
          if (diff !== 0) return diff;
          return (a.priority || 10) - (b.priority || 10);
        });

      const bestAg = matchingAgreements[0];
      if (bestAg) {
        let agUnitPrice = workingUnitPrice;
        if (bestAg.agreementType === 'FIXED_PRICE') {
          agUnitPrice = MoneyMath.round(bestAg.value, dp, rm);
        } else if (bestAg.agreementType === 'PERCENT_DISCOUNT') {
          agUnitPrice = MoneyMath.sub(workingUnitPrice, MoneyMath.percentOf(workingUnitPrice, bestAg.value, dp, rm), dp, rm);
        } else if (bestAg.agreementType === 'FIXED_DISCOUNT') {
          agUnitPrice = MoneyMath.clampMin(MoneyMath.sub(workingUnitPrice, bestAg.value, dp, rm), 0, dp, rm);
        } else if (bestAg.agreementType === 'PRICE_LIST' && bestAg.priceListId) {
          const agPlEntry = findBestProductPrice(bestAg.priceListId);
          if (agPlEntry) {
            agUnitPrice = agPlEntry.unitCode === unitCode
              ? MoneyMath.round(agPlEntry.unitPrice, dp, rm)
              : MoneyMath.mul(agPlEntry.unitPrice, conversionFactor, dp, rm);
          }
        }
        candidates.push({
          source: 'CUSTOMER_AGREEMENT',
          label: bestAg.contractReference ? `Contract ${bestAg.contractReference}` : 'Customer Agreement',
          id: toIdStr(bestAg._id),
          unitPrice: agUnitPrice,
          discountPerUnit: MoneyMath.sub(workingUnitPrice, agUnitPrice, dp, rm),
          stackable: false,
        });
      } else if (customer?.defaultDiscountPercent > 0 || customerGroup?.defaultDiscountPercent > 0) {
        const pct = customer?.defaultDiscountPercent > 0 ? customer.defaultDiscountPercent : customerGroup.defaultDiscountPercent;
        const disc = MoneyMath.percentOf(workingUnitPrice, pct, dp, rm);
        candidates.push({
          source: 'CUSTOMER_AGREEMENT',
          label: customer?.defaultDiscountPercent > 0 ? `Customer Discount (${pct}%)` : `Group Discount (${pct}%)`,
          id: null,
          unitPrice: MoneyMath.clampMin(MoneyMath.sub(workingUnitPrice, disc, dp, rm), 0, dp, rm),
          discountPerUnit: disc,
          stackable: true,
        });
      }
    }

    // 3b. Quantity Tiers (from matched ProductPrice or fallback ProductPrice for default)
    const allowQtyTiers =
      !isStrictFixedProduct &&
      isMethodEnabled(settings, 'TIERED') &&
      settings.quantityPricing?.enabled !== false &&
      profile?.allowQuantityTiers !== false;
    if (allowQtyTiers) {
      const evalScope = settings.quantityPricing?.evaluationScope || 'PER_LINE';
      const evalQty =
        evalScope === 'PER_ORDER'
          ? totalOrderQty
          : evalScope === 'PER_PRODUCT'
          ? totalQtyByProduct.get(productId) || quantity
          : quantity;

      const tierSourceEntry =
        matchedPriceEntry ||
        priceEntries
          .filter(
            (pp) =>
              !pp.priceListId &&
              (!pp.storeId || toIdStr(pp.storeId) === toIdStr(storeId)) &&
              (!pp.variantSku || pp.variantSku === variantSku) &&
              (pp.unitCode === unitCode || pp.unitCode === 'BASE')
          )
          .sort((a, b) => {
            const sa = (storeId && toIdStr(a.storeId) === toIdStr(storeId) ? 4 : 0) + (a.unitCode === unitCode ? 2 : 0);
            const sb = (storeId && toIdStr(b.storeId) === toIdStr(storeId) ? 4 : 0) + (b.unitCode === unitCode ? 2 : 0);
            return sb - sa;
          })[0];

      if (tierSourceEntry && Array.isArray(tierSourceEntry.quantityTiers) && tierSourceEntry.quantityTiers.length > 0) {
        const matchedTier = tierSourceEntry.quantityTiers
          .filter((t) => evalQty >= t.minQty && (t.maxQty == null || evalQty <= t.maxQty))
          .sort((a, b) => b.minQty - a.minQty)[0];

        if (matchedTier) {
          let tierPrice = workingUnitPrice;
          if (matchedTier.unitPrice != null) {
            tierPrice =
              tierSourceEntry.unitCode === unitCode
                ? MoneyMath.round(matchedTier.unitPrice, dp, rm)
                : MoneyMath.mul(matchedTier.unitPrice, conversionFactor, dp, rm);
          } else if (matchedTier.discountPercent != null) {
            tierPrice = MoneyMath.sub(
              workingUnitPrice,
              MoneyMath.percentOf(workingUnitPrice, matchedTier.discountPercent, dp, rm),
              dp,
              rm
            );
          }
          candidates.push({
            source: 'QUANTITY_TIER',
            label: `Qty Tier (${matchedTier.minQty}${matchedTier.maxQty ? `–${matchedTier.maxQty}` : '+'})`,
            tier: matchedTier,
            unitPrice: tierPrice,
            discountPerUnit: MoneyMath.sub(workingUnitPrice, tierPrice, dp, rm),
            stackable: true,
          });
        }
      }
    }

    // 3c. Product-level Promotional Price & PricingRules (PROMOTION, QUANTITY_TIER, CATEGORY_DISCOUNT, MIXED_BUNDLE)
    const allowPromos =
      !isStrictFixedProduct &&
      isMethodEnabled(settings, 'PROMOTIONAL') &&
      settings.promotionalPricing?.enabled !== false &&
      profile?.allowPromotions !== false;
    if (allowPromos) {
      if (
        profile?.promotionalPrice?.isActive &&
        profile.promotionalPrice.price != null &&
        isDateWithin(now, profile.promotionalPrice.startDate, profile.promotionalPrice.endDate)
      ) {
        const promoUnit = MoneyMath.mul(profile.promotionalPrice.price, conversionFactor, dp, rm);
        candidates.push({
          source: 'PROMOTION',
          label: profile.promotionalPrice.label || 'Product Promotion',
          unitPrice: promoUnit,
          discountPerUnit: MoneyMath.sub(workingUnitPrice, promoUnit, dp, rm),
          stackable: false,
        });
      }

      const activeRules = pricingRules
        .filter((r) => {
          if (!r || r.isActive === false) return false;
          if (r.ruleType === 'ORDER_THRESHOLD') return false; // handled at cart level
          if (!isDateWithin(now, r.startDate, r.endDate)) return false;
          if (!matchesTimeWindow(now, r.conditions)) return false;
          if (r.usageLimit != null && (r.usageCount || 0) >= r.usageLimit) return false;
          if (Array.isArray(r.storeIds) && r.storeIds.length > 0 && (!storeId || !r.storeIds.some((id) => toIdStr(id) === toIdStr(storeId)))) return false;
          if (Array.isArray(r.priceListIds) && r.priceListIds.length > 0 && (!linePriceListId || !r.priceListIds.some((id) => toIdStr(id) === toIdStr(linePriceListId)))) return false;
          if (Array.isArray(r.customerGroupIds) && r.customerGroupIds.length > 0) {
            const cgId = toIdStr(customerGroup?._id || customer?.customerGroupId);
            if (!cgId || !r.customerGroupIds.some((id) => toIdStr(id) === cgId)) return false;
          }
          if (Array.isArray(r.productIds) && r.productIds.length > 0 && !r.productIds.some((id) => toIdStr(id) === productId)) return false;
          if (Array.isArray(r.categories) && r.categories.length > 0 && (!product.category || !r.categories.includes(product.category))) return false;
          if (r.conditions?.minQuantity != null) {
            const checkQty = r.ruleType === 'MIXED_BUNDLE' ? totalOrderQty : quantity;
            if (checkQty < r.conditions.minQuantity) return false;
          }
          if (r.conditions?.maxQuantity != null && quantity > r.conditions.maxQuantity) return false;
          if (r.ruleType === 'MIXED_BUNDLE') {
            if (!settings.quantityPricing?.allowMixedProductBundles) return false;
            if (r.conditions?.minDistinctProducts && distinctProductIds.size < r.conditions.minDistinctProducts) return false;
          }
          return true;
        })
        .sort((a, b) => (a.priority || 100) - (b.priority || 100));

      for (const rule of activeRules) {
        let ruleUnitPrice = workingUnitPrice;
        if (rule.action.discountType === 'FIXED_UNIT_PRICE') {
          ruleUnitPrice = MoneyMath.round(rule.action.value, dp, rm);
        } else if (rule.action.discountType === 'PERCENT') {
          let disc = MoneyMath.percentOf(workingUnitPrice, rule.action.value, dp, rm);
          if (rule.action.maxDiscountAmount != null && disc > rule.action.maxDiscountAmount) {
            disc = rule.action.maxDiscountAmount;
          }
          ruleUnitPrice = MoneyMath.clampMin(MoneyMath.sub(workingUnitPrice, disc, dp, rm), 0, dp, rm);
        } else if (rule.action.discountType === 'FIXED_AMOUNT') {
          ruleUnitPrice = MoneyMath.clampMin(MoneyMath.sub(workingUnitPrice, rule.action.value, dp, rm), 0, dp, rm);
        }

        candidates.push({
          source: 'PROMOTION',
          label: rule.name,
          ruleId: toIdStr(rule._id),
          unitPrice: ruleUnitPrice,
          discountPerUnit: MoneyMath.sub(workingUnitPrice, ruleUnitPrice, dp, rm),
          stackable: rule.stackable !== false && !rule.exclusive,
          exclusive: Boolean(rule.exclusive),
        });
      }
    }

    // 4. Apply Stacking & Priority Policy
    const stackingMode =
      profile?.allowDiscountStacking === false
        ? 'EXCLUSIVE'
        : settings.discountStacking?.mode || 'PRIORITY_FIRST';
    const priorityOrder = settings.discountStacking?.priorityOrder || [
      'CUSTOMER_AGREEMENT',
      'PRICE_LIST',
      'QUANTITY_TIER',
      'PROMOTION',
      'NEGOTIATED',
    ];

    const sortByPriority = (arr) =>
      [...arr].sort((a, b) => {
        const ia = priorityOrder.indexOf(a.source);
        const ib = priorityOrder.indexOf(b.source);
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      });

    const applicableCandidates = candidates.filter((c) => c.unitPrice < workingUnitPrice || c.source === 'CUSTOMER_AGREEMENT');

    if (applicableCandidates.length > 0) {
      if (stackingMode === 'BEST_PRICE') {
        const best = [...applicableCandidates].sort((a, b) => a.unitPrice - b.unitPrice)[0];
        if (best) {
          discountBreakdown.push({
            source: best.source,
            label: best.label,
            unitPriceBefore: workingUnitPrice,
            unitPriceAfter: best.unitPrice,
            deltaPerUnit: MoneyMath.sub(workingUnitPrice, best.unitPrice, dp, rm),
          });
          workingUnitPrice = best.unitPrice;
          if (best.id && best.source === 'CUSTOMER_AGREEMENT') appliedCustomerAgreementId = best.id;
          if (best.tier) appliedTier = best.tier;
          if (best.ruleId) appliedRuleIds.push(best.ruleId);
        }
      } else if (stackingMode === 'STACK_ALL') {
        const ordered = sortByPriority(applicableCandidates);
        let stackedCount = 0;
        for (const c of ordered) {
          if (stackedCount > 0 && c.stackable === false) continue;
          const delta = c.discountPerUnit > 0 ? c.discountPerUnit : MoneyMath.sub(listUnitPrice, c.unitPrice, dp, rm);
          if (delta <= 0 && c.source !== 'CUSTOMER_AGREEMENT') continue;
          const nextPrice =
            c.source === 'CUSTOMER_AGREEMENT' && !c.stackable
              ? c.unitPrice
              : MoneyMath.clampMin(MoneyMath.sub(workingUnitPrice, Math.max(0, delta), dp, rm), 0, dp, rm);
          discountBreakdown.push({
            source: c.source,
            label: c.label,
            unitPriceBefore: workingUnitPrice,
            unitPriceAfter: nextPrice,
            deltaPerUnit: MoneyMath.sub(workingUnitPrice, nextPrice, dp, rm),
          });
          workingUnitPrice = nextPrice;
          stackedCount += 1;
          if (c.id && c.source === 'CUSTOMER_AGREEMENT') appliedCustomerAgreementId = c.id;
          if (c.tier) appliedTier = c.tier;
          if (c.ruleId) appliedRuleIds.push(c.ruleId);
          if (c.exclusive || c.stackable === false) break;
        }
      } else if (stackingMode === 'EXCLUSIVE') {
        // EXCLUSIVE: strictly the single highest-priority candidate (no secondary stacking)
        const top = sortByPriority(applicableCandidates)[0];
        if (top) {
          discountBreakdown.push({
            source: top.source,
            label: top.label,
            unitPriceBefore: workingUnitPrice,
            unitPriceAfter: top.unitPrice,
            deltaPerUnit: MoneyMath.sub(workingUnitPrice, top.unitPrice, dp, rm),
          });
          workingUnitPrice = top.unitPrice;
          if (top.id && top.source === 'CUSTOMER_AGREEMENT') appliedCustomerAgreementId = top.id;
          if (top.tier) appliedTier = top.tier;
          if (top.ruleId) appliedRuleIds.push(top.ruleId);
        }
      } else {
        // PRIORITY_FIRST: take highest-priority candidate, plus any subsequent explicitly stackable candidates from different sources
        const ordered = sortByPriority(applicableCandidates);
        const top = ordered[0];
        if (top) {
          discountBreakdown.push({
            source: top.source,
            label: top.label,
            unitPriceBefore: workingUnitPrice,
            unitPriceAfter: top.unitPrice,
            deltaPerUnit: MoneyMath.sub(workingUnitPrice, top.unitPrice, dp, rm),
          });
          workingUnitPrice = top.unitPrice;
          if (top.id && top.source === 'CUSTOMER_AGREEMENT') appliedCustomerAgreementId = top.id;
          if (top.tier) appliedTier = top.tier;
          if (top.ruleId) appliedRuleIds.push(top.ruleId);
        }
      }
    }

    // Enforce maxCombinedDiscountPercent from business settings
    const maxCombinedPct = settings.discountStacking?.maxCombinedDiscountPercent;
    if (maxCombinedPct != null && maxCombinedPct < 100 && listUnitPrice > 0) {
      const floorFromCombined = MoneyMath.sub(listUnitPrice, MoneyMath.percentOf(listUnitPrice, maxCombinedPct, dp, rm), dp, rm);
      if (workingUnitPrice < floorFromCombined && !appliedCustomerAgreementId) {
        workingUnitPrice = floorFromCombined;
      }
    }

    const systemResolvedUnitPrice = workingUnitPrice;

    // 5. Evaluate Requested Negotiation / Manual Override
    let finalUnitPrice = systemResolvedUnitPrice;
    let manualDiscountPerUnit = 0;
    const lineViolations = [];
    let lineRequiresApproval = false;
    let isNegotiated = false;

    const requestedUnitPrice =
      rawItem.requestedUnitPrice != null
        ? MoneyMath.round(rawItem.requestedUnitPrice, dp, rm)
        : rawItem.customPrice != null
        ? MoneyMath.round(rawItem.customPrice, dp, rm)
        : null;
    const requestedLineDiscount =
      rawItem.requestedDiscount != null
        ? MoneyMath.round(rawItem.requestedDiscount, dp, rm)
        : rawItem.discount != null
        ? MoneyMath.round(rawItem.discount, dp, rm)
        : 0;

    if (requestedUnitPrice != null && requestedUnitPrice !== systemResolvedUnitPrice) {
      isNegotiated = true;
      finalUnitPrice = requestedUnitPrice;
      manualDiscountPerUnit = MoneyMath.sub(systemResolvedUnitPrice, finalUnitPrice, dp, rm);
    } else if (requestedLineDiscount > 0) {
      isNegotiated = true;
      manualDiscountPerUnit = MoneyMath.div(requestedLineDiscount, quantity, dp, rm);
      finalUnitPrice = MoneyMath.clampMin(MoneyMath.sub(systemResolvedUnitPrice, manualDiscountPerUnit, dp, rm), 0, dp, rm);
    }

    // 6. Validate Negotiation Mode, Role Limits, Min Selling Price, Min Margin, Below Cost
    const negMethodEnabled =
      effectivePricingMode === 'NEGOTIABLE' || isMethodEnabled(settings, 'NEGOTIABLE');
    const effectiveNegMode =
      profile?.negotiationModeOverride && profile.negotiationModeOverride !== 'INHERIT'
        ? profile.negotiationModeOverride
        : isStrictFixedProduct || !negMethodEnabled
        ? 'DISABLED'
        : settings.negotiation?.mode && settings.negotiation.mode !== 'DISABLED'
        ? settings.negotiation.mode
        : effectivePricingMode === 'NEGOTIABLE'
        ? 'CONTROLLED'
        : 'DISABLED';

    const effectiveMinPrice =
      unitMinPrice ??
      matchedPriceEntry?.minPrice ??
      variantEntry?.minSellingPrice ??
      (profile?.minSellingPrice != null ? MoneyMath.mul(profile.minSellingPrice, conversionFactor, dp, rm) : null);

    // Check if an active APPROVED PricingApproval covers this line
    const approvedItemMatch =
      approval &&
      approval.status === 'APPROVED' &&
      (!approval.expiresAt || now <= new Date(approval.expiresAt)) &&
      Array.isArray(approval.items)
        ? approval.items.find(
            (ai) =>
              toIdStr(ai.productId) === productId &&
              (ai.variantSku || '') === variantSku &&
              (ai.unitCode || 'BASE').toUpperCase() === unitCode &&
              Math.abs(MoneyMath.sub(ai.requestedUnitPrice, finalUnitPrice, dp, rm)) <= 0.01
          )
        : null;

    if (isNegotiated) {
      discountBreakdown.push({
        source: 'NEGOTIATED',
        label: rawItem.overrideReason || 'Negotiated Price',
        unitPriceBefore: systemResolvedUnitPrice,
        unitPriceAfter: finalUnitPrice,
        deltaPerUnit: manualDiscountPerUnit,
      });

      if (effectiveNegMode === 'DISABLED') {
        lineViolations.push(`Negotiation is disabled for "${product.name}".`);
        lineRequiresApproval = true;
      } else {
        if (finalUnitPrice > systemResolvedUnitPrice && settings.negotiation?.allowPriceIncrease === false) {
          lineViolations.push(`Increasing price above standard (${systemResolvedUnitPrice}) is not permitted.`);
          lineRequiresApproval = true;
        }

        if (finalUnitPrice < systemResolvedUnitPrice) {
          const overrideDiscountPct =
            systemResolvedUnitPrice > 0
              ? MoneyMath.round(((systemResolvedUnitPrice - finalUnitPrice) / systemResolvedUnitPrice) * 100, 2, rm)
              : 0;
          const totalManualDiscountAmt = MoneyMath.mul(manualDiscountPerUnit, quantity, dp, rm);

          if (overrideDiscountPct > (roleLimit.maxDiscountPercent ?? 0)) {
            lineViolations.push(
              `Discount (${overrideDiscountPct}%) exceeds your role limit (${roleLimit.maxDiscountPercent ?? 0}%).`
            );
            lineRequiresApproval = true;
          }
          if (
            roleLimit.maxDiscountAmount != null &&
            totalManualDiscountAmt > roleLimit.maxDiscountAmount
          ) {
            lineViolations.push(
              `Discount amount (${totalManualDiscountAmt}) exceeds your role limit (${roleLimit.maxDiscountAmount}).`
            );
            lineRequiresApproval = true;
          }
          if (profile?.maxDiscountPercent != null && overrideDiscountPct > profile.maxDiscountPercent) {
            lineViolations.push(
              `Discount (${overrideDiscountPct}%) exceeds product maximum (${profile.maxDiscountPercent}%).`
            );
            lineRequiresApproval = true;
          }
        }
      }
    }

    // Floor & Margin checks
    const belowMinPrice = effectiveMinPrice != null && finalUnitPrice < effectiveMinPrice;
    if (belowMinPrice && settings.minimumPricePolicy?.enforceMinSellingPrice !== false) {
      if (!roleLimit.canSellBelowMinPrice) {
        lineViolations.push(`Price (${finalUnitPrice}) is below minimum permitted selling price (${effectiveMinPrice}).`);
        lineRequiresApproval = true;
      }
    }

    const belowCost = baseCostPerUnit > 0 && finalUnitPrice < baseCostPerUnit;
    if (belowCost && settings.minimumPricePolicy?.blockBelowCost !== false) {
      if (!roleLimit.canSellBelowCost) {
        lineViolations.push(`Price (${finalUnitPrice}) is below cost floor.`);
        lineRequiresApproval = true;
      }
    }

    const minMarginPct = profile?.minMarginPercent ?? (settings.minimumPricePolicy?.enforceMinMarginPercent ? settings.minimumPricePolicy.minMarginPercent : null);
    if (minMarginPct != null && minMarginPct > 0 && baseCostPerUnit > 0 && finalUnitPrice > 0) {
      const actualMarginPct = MoneyMath.round(
        MoneyMath.mul(MoneyMath.div(MoneyMath.sub(finalUnitPrice, baseCostPerUnit, dp, rm), finalUnitPrice, 6, rm), 100, 2, rm),
        2,
        rm
      );
      if (actualMarginPct < minMarginPct && !roleLimit.canSellBelowMinPrice) {
        lineViolations.push(`Margin is below the minimum required policy.`);
        lineRequiresApproval = true;
      }
    }

    // If covered by a valid approved token, clear approval requirement
    if (approvedItemMatch) {
      lineRequiresApproval = false;
    }

    if (lineRequiresApproval) {
      requiresApproval = true;
      allViolations.push(...lineViolations.map((v) => `${product.name}: ${v}`));
    }

    // 7. Line Totals & Tax Calculation
    const grossBeforeDiscounts = MoneyMath.mul(standardUnitPrice, quantity, dp, rm);
    const lineSubtotal = MoneyMath.mul(finalUnitPrice, quantity, dp, rm);
    const lineDiscountAmount = MoneyMath.clampMin(MoneyMath.sub(grossBeforeDiscounts, lineSubtotal, dp, rm), 0, dp, rm);
    const lineDiscountPercent =
      grossBeforeDiscounts > 0
        ? MoneyMath.round((lineDiscountAmount / grossBeforeDiscounts) * 100, 2, rm)
        : 0;

    // Resolve TaxRule > Product.taxRate > Store.taxRate > 0
    const taxRuleId = profile?.taxRuleId || settings.taxConfig?.defaultTaxRuleId || null;
    const taxRule = taxRuleId ? taxRulesById.get(toIdStr(taxRuleId)) : null;
    const effectiveTaxRate =
      rawItem.taxRate != null
        ? Number(rawItem.taxRate)
        : taxRule?.rate != null
        ? Number(taxRule.rate)
        : product.taxRate != null
        ? Number(product.taxRate)
        : store?.taxRate != null
        ? Number(store.taxRate)
        : 0;

    const taxInclusive =
      profile?.taxInclusiveOverride != null
        ? profile.taxInclusiveOverride
        : resolvedPriceList?.taxInclusiveOverride != null
        ? resolvedPriceList.taxInclusiveOverride
        : Boolean(settings.taxConfig?.taxInclusive);

    const taxBase =
      settings.taxConfig?.applyTaxAfterDiscount === false ? grossBeforeDiscounts : lineSubtotal;
    const taxCalc = MoneyMath.calculateTax(taxBase, effectiveTaxRate, {
      taxInclusive,
      decimalPlaces: dp,
      roundingMode: rm,
    });

    const netLineTotal = taxCalc.netAmount;
    const lineTaxAmount = taxCalc.taxAmount;
    const lineGrandTotal = taxInclusive ? lineSubtotal : MoneyMath.add(lineSubtotal, lineTaxAmount, dp, rm);

    const lineCostTotal = MoneyMath.mul(baseCostPerUnit, quantity, dp, rm);
    const lineMarginAmount = MoneyMath.sub(netLineTotal, lineCostTotal, dp, rm);
    const lineMarginPercent =
      netLineTotal > 0 ? MoneyMath.round((lineMarginAmount / netLineTotal) * 100, 2, rm) : 0;

    const pricingSnapshot = {
      configVersion: Number(settings.configVersion || 1),
      effectivePricingMode,
      effectiveMinPrice,
      standardUnitPrice,
      listUnitPrice,
      systemResolvedUnitPrice,
      finalUnitPrice,
      priceListId: linePriceListId,
      priceListName: resolvedPriceList?.name || null,
      customerAgreementId: appliedCustomerAgreementId,
      appliedTier,
      appliedRuleIds,
      isNegotiated,
      overrideReason: isNegotiated ? rawItem.overrideReason || '' : '',
      approvalId: approvedItemMatch ? toIdStr(approval._id) : null,
      approvedBy: approvedItemMatch ? toIdStr(approval.reviewedBy) : null,
      discountBreakdown,
      taxRuleId: taxRule ? toIdStr(taxRule._id) : null,
      taxRuleName: taxRule?.name || null,
      taxInclusive,
      unitCode,
      unitName,
      conversionFactor,
      baseUnitQuantity,
      belowMinPrice,
      belowCost,
      evaluatedAt: now.toISOString(),
    };

    const lineResult = {
      productId,
      sku: product.sku,
      variantSku,
      name: product.name,
      category: product.category || '',
      unitCode,
      unitName,
      conversionFactor,
      quantity,
      baseUnitQuantity,
      standardUnitPrice,
      resolvedUnitPrice: systemResolvedUnitPrice,
      unitPrice: finalUnitPrice,
      grossAmount: grossBeforeDiscounts,
      discountAmount: lineDiscountAmount,
      discountPercentage: lineDiscountPercent,
      subtotal: netLineTotal,
      taxRate: effectiveTaxRate,
      taxAmount: lineTaxAmount,
      taxInclusive,
      lineTotal: lineGrandTotal,
      requiresApproval: lineRequiresApproval,
      violations: lineViolations,
      pricingSnapshot,
    };

    if (canViewCost) {
      lineResult.costPrice = baseCostPerUnit;
      lineResult.costTotal = lineCostTotal;
      lineResult.marginAmount = lineMarginAmount;
      lineResult.marginPercent = lineMarginPercent;
    }

    evaluatedLines.push(lineResult);
  }

  // 8. Cart-level ORDER_THRESHOLD rules & Document-Level Discount
  const linesGrossSubtotal = MoneyMath.sum(evaluatedLines.map((l) => l.grossAmount), dp, rm);
  const linesSubtotal = MoneyMath.sum(evaluatedLines.map((l) => l.subtotal), dp, rm);
  const linesDiscountTotal = MoneyMath.sum(evaluatedLines.map((l) => l.discountAmount), dp, rm);
  const linesTaxTotal = MoneyMath.sum(evaluatedLines.map((l) => l.taxAmount), dp, rm);
  const linesTotalBeforeDoc = MoneyMath.sum(evaluatedLines.map((l) => l.lineTotal), dp, rm);

  let orderRuleDiscount = 0;
  const appliedOrderRuleIds = [];
  if (isMethodEnabled(settings, 'PROMOTIONAL') && settings.promotionalPricing?.enabled !== false) {
    const orderRules = pricingRules
      .filter((r) => {
        if (!r || r.isActive === false || r.ruleType !== 'ORDER_THRESHOLD') return false;
        if (!isDateWithin(now, r.startDate, r.endDate)) return false;
        if (!matchesTimeWindow(now, r.conditions)) return false;
        if (r.usageLimit != null && (r.usageCount || 0) >= r.usageLimit) return false;
        if (Array.isArray(r.storeIds) && r.storeIds.length > 0 && (!storeId || !r.storeIds.some((id) => toIdStr(id) === toIdStr(storeId)))) return false;
        if (Array.isArray(r.priceListIds) && r.priceListIds.length > 0 && (!cartResolvedPriceListId || !r.priceListIds.some((id) => toIdStr(id) === toIdStr(cartResolvedPriceListId)))) return false;
        if (Array.isArray(r.customerGroupIds) && r.customerGroupIds.length > 0) {
          const cgId = toIdStr(customerGroup?._id || customer?.customerGroupId);
          if (!cgId || !r.customerGroupIds.some((id) => toIdStr(id) === cgId)) return false;
        }
        if (r.conditions?.minOrderAmount != null && linesSubtotal < r.conditions.minOrderAmount) return false;
        if (r.conditions?.minQuantity != null && totalOrderQty < r.conditions.minQuantity) return false;
        return true;
      })
      .sort((a, b) => (a.priority || 100) - (b.priority || 100));

    const topOrderRule = orderRules[0];
    if (topOrderRule) {
      if (topOrderRule.action.discountType === 'PERCENT') {
        orderRuleDiscount = MoneyMath.percentOf(linesSubtotal, topOrderRule.action.value, dp, rm);
      } else if (topOrderRule.action.discountType === 'FIXED_AMOUNT') {
        orderRuleDiscount = MoneyMath.round(topOrderRule.action.value, dp, rm);
      }
      if (topOrderRule.action.maxDiscountAmount != null && orderRuleDiscount > topOrderRule.action.maxDiscountAmount) {
        orderRuleDiscount = topOrderRule.action.maxDiscountAmount;
      }
      appliedOrderRuleIds.push(toIdStr(topOrderRule._id));
    }
  }

  let docDiscountAmount = 0;
  if (documentDiscount && documentDiscount.type && documentDiscount.type !== 'NONE') {
    const val = Number(documentDiscount.value) || 0;
    if (documentDiscount.type === 'PERCENT') {
      docDiscountAmount = MoneyMath.percentOf(linesSubtotal, val, dp, rm);
    } else if (documentDiscount.type === 'FIXED') {
      docDiscountAmount = MoneyMath.round(val, dp, rm);
    }
    docDiscountAmount = Math.min(docDiscountAmount, linesSubtotal);
  }

  const totalExtraDiscount = MoneyMath.add(orderRuleDiscount, docDiscountAmount, dp, rm);
  const discountTotal = MoneyMath.add(linesDiscountTotal, totalExtraDiscount, dp, rm);
  const delivery = MoneyMath.clampMin(deliveryFee || 0, 0, dp, rm);
  const charges = MoneyMath.clampMin(additionalCharges || 0, 0, dp, rm);

  const totalAmount = MoneyMath.clampMin(
    MoneyMath.add(
      MoneyMath.add(MoneyMath.sub(linesTotalBeforeDoc, totalExtraDiscount, dp, rm), delivery, dp, rm),
      charges,
      dp,
      rm
    ),
    0,
    dp,
    rm
  );

  const summary = {
    configVersion: Number(settings.configVersion || 1),
    currency,
    priceListId: cartResolvedPriceListId,
    priceListName: cartResolvedPriceListId ? priceListMap.get(cartResolvedPriceListId)?.name || null : null,
    customerId: customer ? toIdStr(customer._id) : null,
    customerGroupId: customerGroup ? toIdStr(customerGroup._id) : customer?.customerGroupId ? toIdStr(customer.customerGroupId) : null,
    grossSubtotal: linesGrossSubtotal,
    subtotal: linesSubtotal,
    lineDiscountTotal: linesDiscountTotal,
    orderRuleDiscount,
    documentDiscountAmount: docDiscountAmount,
    discountTotal,
    taxTotal: linesTaxTotal,
    deliveryFee: delivery,
    additionalCharges: charges,
    totalAmount,
    appliedOrderRuleIds,
    requiresApproval,
    violations: allViolations,
    canViewCost,
    approvalId: approval && approval.status === 'APPROVED' ? toIdStr(approval._id) : null,
    evaluatedAt: now.toISOString(),
  };

  if (canViewCost) {
    const totalCost = MoneyMath.sum(evaluatedLines.map((l) => l.costTotal || 0), dp, rm);
    const totalMargin = MoneyMath.sub(MoneyMath.sub(linesSubtotal, totalExtraDiscount, dp, rm), totalCost, dp, rm);
    summary.costTotal = totalCost;
    summary.marginAmount = totalMargin;
    summary.marginPercent = linesSubtotal > 0 ? MoneyMath.round((totalMargin / linesSubtotal) * 100, 2, rm) : 0;
  }

  return {
    items: evaluatedLines,
    summary,
  };
}

class PricingEngineService {
  /**
   * Database-backed cart evaluation entry point used by POS, Quotations, Catalogues, and preview API.
   * Uses batched queries (zero N+1).
   */
  async evaluateCart({
    businessId,
    storeId = null,
    customerId = null,
    priceListId = null,
    items = [],
    documentDiscount = null,
    deliveryFee = 0,
    additionalCharges = 0,
    user = null,
    approvalToken = null,
    now = new Date(),
  }) {
    if (!businessId) throw new Error('businessId is required for pricing evaluation');
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error('At least one item is required for pricing evaluation');
    }

    const productIds = [...new Set(items.map((i) => toIdStr(i.productId)).filter(Boolean))];

    const [
      settingsDocs,
      store,
      priceLists,
      products,
      productPricings,
      productPrices,
      pricingRules,
      taxRules,
      customer,
      approval,
    ] = await Promise.all([
      PricingSettings.find({
        businessId,
        $or: [{ storeId: null }, ...(storeId ? [{ storeId }] : [])],
      }).lean(),
      storeId ? Store.findOne({ _id: storeId, businessId }).lean() : Promise.resolve(null),
      PriceList.find({ businessId, isActive: true }).sort({ priority: 1 }).lean(),
      Product.find({ _id: { $in: productIds }, businessId }).lean(),
      ProductPricing.find({
        businessId,
        productId: { $in: productIds },
        isActive: true,
        $or: [{ storeId: null }, ...(storeId ? [{ storeId }] : [])],
      }).lean(),
      ProductPrice.find({
        businessId,
        productId: { $in: productIds },
        isActive: true,
      }).lean(),
      PricingRule.find({ businessId, isActive: true }).sort({ priority: 1 }).lean(),
      TaxRule.find({ businessId, isActive: true }).lean(),
      customerId ? Customer.findOne({ _id: customerId, businessId }).lean() : Promise.resolve(null),
      approvalToken
        ? PricingApproval.findOne({ businessId, approvalToken, status: 'APPROVED' }).lean()
        : Promise.resolve(null),
    ]);

    // Store override settings take precedence over business default
    const settings =
      settingsDocs.find((s) => storeId && toIdStr(s.storeId) === toIdStr(storeId)) ||
      settingsDocs.find((s) => !s.storeId) ||
      null;

    // Resolve customer group & agreements
    let customerGroup = null;
    let customerAgreements = [];
    if (customer) {
      if (customer.customerGroupId) {
        customerGroup = await CustomerGroup.findOne({
          _id: customer.customerGroupId,
          businessId,
          isActive: true,
        }).lean();
      } else if (customer.customerGroup) {
        customerGroup = await CustomerGroup.findOne({
          businessId,
          code: customer.customerGroup.toUpperCase(),
          isActive: true,
        }).lean();
      }

      const agOr = [{ customerId: customer._id }];
      if (customerGroup) agOr.push({ customerGroupId: customerGroup._id });

      customerAgreements = await CustomerPriceAgreement.find({
        businessId,
        isActive: true,
        $or: agOr,
      }).lean();
    }

    const productsById = new Map(products.map((p) => [toIdStr(p._id), p]));

    // Store-specific ProductPricing beats business-wide
    const productPricingsByProductId = new Map();
    for (const pp of productPricings) {
      const pid = toIdStr(pp.productId);
      const existing = productPricingsByProductId.get(pid);
      if (!existing || (storeId && toIdStr(pp.storeId) === toIdStr(storeId))) {
        productPricingsByProductId.set(pid, pp);
      }
    }

    const productPricesByProductId = new Map();
    for (const pp of productPrices) {
      const pid = toIdStr(pp.productId);
      if (!productPricesByProductId.has(pid)) productPricesByProductId.set(pid, []);
      productPricesByProductId.get(pid).push(pp);
    }

    const taxRulesById = new Map(taxRules.map((tr) => [toIdStr(tr._id), tr]));

    return evaluateCartPure({
      businessId,
      storeId,
      settings,
      store,
      customer,
      customerGroup,
      priceLists,
      requestedPriceListId: priceListId,
      productsById,
      productPricingsByProductId,
      productPricesByProductId,
      customerAgreements,
      pricingRules,
      taxRulesById,
      items,
      documentDiscount,
      deliveryFee,
      additionalCharges,
      user,
      approval,
      now,
    });
  }
}

module.exports = new PricingEngineService();
module.exports.PricingEngineService = PricingEngineService;
module.exports.evaluateCartPure = evaluateCartPure;
module.exports.getDefaultSettings = getDefaultSettings;
module.exports.resolveRoleLimit = resolveRoleLimit;
