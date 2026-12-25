const crypto = require('crypto');
const mongoose = require('mongoose');
const Business = require('../models/Business');
const Store = require('../models/Store');
const Product = require('../models/Product');
const Customer = require('../models/Customer');
const Counter = require('../models/Counter');
const Quotation = require('../models/Quotation');
const QuotationRevision = require('../models/QuotationRevision');
const QuotationActivity = require('../models/QuotationActivity');
const TransactionService = require('./transactionService');
const PricingEngineService = require('./pricingEngineService');
const MoneyMath = require('../utils/moneyMath');
const SubscriptionService = require('./subscriptionService');
const DocumentDesignService = require('./documentDesignService');
const { sanitizeDesignConfig } = require('../config/documentDesignSchema');
const { AppError } = require('../middleware/errorHandler');

const QUOTATION_STATUSES = [
  'DRAFT',
  'ISSUED',
  'SENT',
  'VIEWED',
  'ACCEPTED',
  'REJECTED',
  'EXPIRED',
  'CANCELLED',
  'REVISED',
  'CONVERTED',
];

const ALLOWED_TRANSITIONS = {
  DRAFT: ['ISSUED', 'SENT', 'CANCELLED', 'ACCEPTED'],
  REVISED: ['ISSUED', 'SENT', 'CANCELLED', 'ACCEPTED'],
  ISSUED: ['SENT', 'VIEWED', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED', 'REVISED', 'CONVERTED'],
  SENT: ['VIEWED', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED', 'REVISED', 'CONVERTED'],
  VIEWED: ['ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED', 'REVISED', 'CONVERTED'],
  ACCEPTED: ['CONVERTED', 'CANCELLED', 'REVISED'],
  REJECTED: ['REVISED'],
  EXPIRED: ['REVISED'],
  CANCELLED: [],
  CONVERTED: [],
};

/**
 * Pure deterministic calculator for quotation line items and document totals.
 * Exported directly so unit tests and controllers rely on a single source of truth.
 */
function computeQuotationTotals({
  items = [],
  discountType = 'NONE',
  discountValue = 0,
  deliveryFee = 0,
  additionalCharges = 0,
}) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError('At least one line item is required', 400);
  }

  let subtotal = 0;
  let itemDiscountSum = 0;
  let taxTotal = 0;

  const computedItems = items.map((raw) => {
    const qty = Number(raw.quantity || 0);
    const price = Number(raw.unitPrice || 0);
    if (qty <= 0) throw new AppError(`Invalid quantity for ${raw.name || 'item'}`, 400);
    if (price < 0) throw new AppError(`Invalid unit price for ${raw.name || 'item'}`, 400);

    const lineSubtotal = Number((qty * price).toFixed(2));
    const dType = raw.discountType || 'NONE';
    const dVal = Number(raw.discountValue || 0);
    let lineDiscount = 0;
    if (dType === 'PERCENT') {
      lineDiscount = Number((lineSubtotal * (Math.min(100, Math.max(0, dVal)) / 100)).toFixed(2));
    } else if (dType === 'FIXED') {
      lineDiscount = Number(Math.min(lineSubtotal, Math.max(0, dVal)).toFixed(2));
    }

    const netLine = Math.max(0, lineSubtotal - lineDiscount);
    const tRate = Math.min(100, Math.max(0, Number(raw.taxRate || 0)));
    const lineTax = Number((netLine * (tRate / 100)).toFixed(2));
    const lineTotal = Number((netLine + lineTax).toFixed(2));

    subtotal += lineSubtotal;
    itemDiscountSum += lineDiscount;
    taxTotal += lineTax;

    return {
      productId: raw.productId || null,
      sku: raw.sku || '',
      name: String(raw.name || 'Item').trim(),
      description: raw.description || '',
      category: raw.category || '',
      imageUrl: raw.imageUrl || '',
      unitOfMeasure: raw.unitOfMeasure || 'each',
      quantity: qty,
      unitPrice: price,
      discountType: dType,
      discountValue: dVal,
      taxRate: tRate,
      lineSubtotal,
      lineDiscount,
      lineTax,
      lineTotal,
    };
  });

  const baseAfterLineDiscounts = Math.max(0, subtotal - itemDiscountSum);
  let docDiscount = 0;
  if (discountType === 'PERCENT') {
    docDiscount = Number((baseAfterLineDiscounts * (Math.min(100, Math.max(0, Number(discountValue || 0))) / 100)).toFixed(2));
  } else if (discountType === 'FIXED') {
    docDiscount = Number(Math.min(baseAfterLineDiscounts, Math.max(0, Number(discountValue || 0))).toFixed(2));
  }

  const discountTotal = Number((itemDiscountSum + docDiscount).toFixed(2));
  const delivery = Math.max(0, Number(deliveryFee || 0));
  const extra = Math.max(0, Number(additionalCharges || 0));
  const totalAmount = Number(Math.max(0, subtotal - discountTotal + taxTotal + delivery + extra).toFixed(2));

  return {
    items: computedItems,
    subtotal: Number(subtotal.toFixed(2)),
    discountTotal,
    taxTotal: Number(taxTotal.toFixed(2)),
    deliveryFee: Number(delivery.toFixed(2)),
    additionalCharges: Number(extra.toFixed(2)),
    totalAmount,
  };
}

class QuotationService {
  async _nextQuotationNumber(businessId, prefix = 'QT') {
    const year = new Date().getFullYear();
    const seq = await Counter.nextSequence(`quotation:${businessId}:${year}`);
    return `${prefix}-${year}-${String(seq).padStart(6, '0')}`;
  }

  async _resolveBusinessContext(businessId) {
    const business = await Business.findById(businessId).lean();
    if (!business) throw new AppError('Business not found', 404);
    return {
      business,
      prefix: business.settings?.quotationPrefix || 'QT',
      defaultTerms: business.settings?.quotationTermsDefault || 'Valid until expiry date listed above.',
      snapshot: {
        name: business.name,
        logoUrl: business.logoUrl || '',
        phone: business.phone || '',
        email: business.email || '',
        website: business.website || '',
        address: business.address || '',
        registrationNumber: business.registrationNumber || '',
        brandColor: business.brandColor || '#5145CD',
      },
    };
  }

  async _enrichItemsFromProducts(businessId, rawItems = []) {
    const productIds = rawItems.map((i) => i.productId).filter((id) => id && mongoose.Types.ObjectId.isValid(id));
    const products = productIds.length
      ? await Product.find({ businessId, _id: { $in: productIds } }).lean()
      : [];
    const byId = new Map(products.map((p) => [String(p._id), p]));

    return rawItems.map((raw) => {
      const p = raw.productId ? byId.get(String(raw.productId)) : null;
      const img = p
        ? (p.enhancedImageUrl && p.activeImageVersion === 'ENHANCED'
            ? p.enhancedImageUrl
            : p.enhancedImageUrl || p.originalImageUrl || p.imageUrl)
        : raw.imageUrl;
      const hasExplicitPrice =
        raw.unitPrice !== undefined &&
        raw.unitPrice !== null &&
        raw.unitPrice !== '' &&
        raw.isManualPrice === true;
      return {
        ...raw,
        productId: p?._id || raw.productId || null,
        sku: raw.sku || p?.sku || '',
        name: raw.name || p?.name || 'Item',
        description: raw.description !== undefined ? raw.description : (p?.description || ''),
        category: raw.category || p?.category || '',
        imageUrl: img || '',
        unitOfMeasure: raw.unitOfMeasure || p?.unitOfMeasure || 'each',
        unitPrice: raw.unitPrice !== undefined ? Number(raw.unitPrice) : Number(p?.unitPrice || 0),
        hasManualPrice: hasExplicitPrice,
        taxRate: raw.taxRate !== undefined ? Number(raw.taxRate) : Number(p?.taxRate || 0),
      };
    });
  }

  async _resolveCustomerSnapshot(businessId, customerId, customerSnapshot = {}) {
    if (customerId && mongoose.Types.ObjectId.isValid(customerId)) {
      const c = await Customer.findOne({ _id: customerId, businessId }).lean();
      if (!c) throw new AppError('Customer not found in this business', 404);
      return {
        customerId: c._id,
        customerSnapshot: {
          name: customerSnapshot.name || c.name,
          companyName: customerSnapshot.companyName || '',
          email: customerSnapshot.email || c.email || '',
          phone: customerSnapshot.phone || c.phone || '',
          address: customerSnapshot.address || c.location?.address || '',
          customerGroup: c.customerGroup || 'RETAIL',
        },
      };
    }
    if (!customerSnapshot?.name || !String(customerSnapshot.name).trim()) {
      throw new AppError('Customer name is required for quotation', 400);
    }
    return {
      customerId: null,
      customerSnapshot: {
        name: String(customerSnapshot.name).trim(),
        companyName: customerSnapshot.companyName || '',
        email: customerSnapshot.email || '',
        phone: customerSnapshot.phone || '',
        address: customerSnapshot.address || '',
        customerGroup: customerSnapshot.customerGroup || 'RETAIL',
      },
    };
  }

  async _logActivity({ businessId, quotationId, action, actorId = null, actorLabel = 'Staff', message = '', metadata = {} }) {
    await QuotationActivity.create({
      businessId,
      quotationId,
      action,
      actorId,
      actorLabel,
      message,
      metadata,
    }).catch(() => {});
  }

  async _buildStoreSnapshot(businessId, storeId) {
    if (!storeId || !mongoose.Types.ObjectId.isValid(storeId)) return null;
    const store = await Store.findOne({ _id: storeId, businessId }).lean();
    if (!store) return null;
    const addr = store.address;
    const addressStr =
      typeof addr === 'string'
        ? addr
        : [addr?.street, addr?.city, addr?.state, addr?.zipCode, addr?.country].filter(Boolean).join(', ');
    return {
      _id: store._id,
      name: store.name || '',
      code: store.code || '',
      address: addressStr,
      phone: store.phone || '',
      email: store.email || '',
    };
  }

  async createQuotation({ businessId, storeId, userId, payload }) {
    const resolvedStoreId = payload.storeId || storeId || null;
    const [bizCtx, storeSnap] = await Promise.all([
      this._resolveBusinessContext(businessId),
      this._buildStoreSnapshot(businessId, resolvedStoreId),
    ]);
    const enrichedItems = await this._enrichItemsFromProducts(businessId, payload.items);
    const productBacked = enrichedItems.filter((it) => it.productId);
    let evaluatedByKey = new Map();
    let evaluatedSummary = null;
    if (productBacked.length > 0) {
      try {
        const evalRes = await PricingEngineService.evaluateCart({
          businessId,
          storeId: resolvedStoreId,
          customerId: payload.customerId || null,
          priceListId: payload.priceListId || null,
          items: productBacked.map((it) => ({
            productId: it.productId,
            variantSku: it.variantSku || undefined,
            unitCode: it.unitCode || 'BASE',
            quantity: Number(it.quantity || 1),
            // Only pass requestedUnitPrice when the user explicitly overrode the line price;
            // otherwise let PricingEngineService resolve price lists, tiers, agreements & promos.
            requestedUnitPrice: it.hasManualPrice && it.unitPrice != null ? Number(it.unitPrice) : undefined,
            requestedDiscount: it.lineDiscount != null ? Number(it.lineDiscount) : undefined,
            taxRate: it.taxRate != null ? Number(it.taxRate) : undefined,
          })),
          documentDiscount:
            payload.discountType && payload.discountType !== 'NONE'
              ? { type: payload.discountType, value: Number(payload.discountValue || 0) }
              : null,
          deliveryFee: Number(payload.deliveryFee || 0),
          additionalCharges: Number(payload.additionalCharges || 0),
          user: payload._user || { _id: userId },
          approvalToken: payload.approvalToken || null,
        });
        evaluatedSummary = evalRes.summary;
        for (const el of evalRes.items || []) {
          const k = `${el.productId}|${el.variantSku || ''}|${el.unitCode || 'BASE'}`;
          evaluatedByKey.set(k, el);
        }
      } catch (_) {}
    }

    const pricedItems = enrichedItems.map((it) => {
      if (!it.productId) return it;
      const k = `${String(it.productId)}|${it.variantSku || ''}|${(it.unitCode || 'BASE').toUpperCase()}`;
      const ev = evaluatedByKey.get(k);
      if (!ev) return it;
      return {
        ...it,
        variantSku: ev.variantSku || it.variantSku || '',
        unitCode: ev.unitCode || it.unitCode || 'BASE',
        conversionFactor: ev.conversionFactor || 1,
        unitPrice: MoneyMath.round(ev.unitPrice, 2),
        lineDiscount: MoneyMath.round(ev.discountAmount, 2),
        taxRate: ev.taxRate,
        pricingSnapshot: ev.pricingSnapshot || null,
      };
    });

    const totals = computeQuotationTotals({
      items: pricedItems,
      discountType: payload.discountType || 'NONE',
      discountValue: payload.discountValue || 0,
      deliveryFee: payload.deliveryFee || 0,
      additionalCharges: payload.additionalCharges || 0,
    });

    const cust = await this._resolveCustomerSnapshot(businessId, payload.customerId, payload.customerSnapshot || {
      name: payload.customerName,
      email: payload.customerEmail,
      phone: payload.customerPhone,
      address: payload.customerAddress,
      companyName: payload.customerCompany,
    });

    const issueDate = payload.issueDate ? new Date(payload.issueDate) : new Date();
    const expiryDate = payload.expiryDate
      ? new Date(payload.expiryDate)
      : new Date(issueDate.getTime() + 14 * 86400000);

    const quotationNumber = await this._nextQuotationNumber(businessId, bizCtx.prefix);
    const initialStatus = payload.issueNow ? 'ISSUED' : 'DRAFT';

    const fullBranding = await DocumentDesignService.getBusinessBranding(businessId).catch(() => bizCtx.snapshot);
    const brandingSnapshot = DocumentDesignService.buildBrandingSnapshot(fullBranding, {
      ...(storeSnap
        ? {
            branchName: storeSnap.name,
            branchCode: storeSnap.code,
            branchAddress: storeSnap.address,
            branchPhone: storeSnap.phone,
            branchEmail: storeSnap.email,
          }
        : {}),
      ...(payload.brandingSnapshot || {}),
    });
    const resolvedTpl = await DocumentDesignService.resolveTemplate({
      businessId,
      templateIdOrCode: payload.selectedTemplateId || payload.templateCode || null,
      documentType: 'QUOTATION',
    });
    const designSnapshot = payload.designSnapshot || payload.designConfiguration
      ? sanitizeDesignConfig(payload.designSnapshot || payload.designConfiguration, resolvedTpl.designConfiguration)
      : resolvedTpl.designConfiguration;

    const doc = await Quotation.create({
      businessId,
      storeId: resolvedStoreId,
      storeSnapshot: storeSnap,
      quotationNumber,
      revisionNumber: 1,
      title: payload.title || 'Sales Quotation',
      status: initialStatus,
      issueDate,
      expiryDate,
      priceListId: payload.priceListId || evaluatedSummary?.priceListId || null,
      currency: payload.currency || evaluatedSummary?.currency || bizCtx.business.currency || 'NGN',
      customerId: cust.customerId,
      customerSnapshot: cust.customerSnapshot,
      businessProfileSnapshot: bizCtx.snapshot,
      brandingSnapshot,
      selectedTemplateId: String(resolvedTpl.template._id || resolvedTpl.templateCode),
      templateCode: resolvedTpl.templateCode,
      templateVersion: resolvedTpl.templateVersion || 1,
      documentVersion: 1,
      designSnapshot,
      commercialTerms: payload.commercialTerms || {},
      acceptanceDetails: payload.acceptanceDetails || {},
      items: totals.items,
      discountType: payload.discountType || 'NONE',
      discountValue: Number(payload.discountValue || 0),
      subtotal: totals.subtotal,
      discountTotal: totals.discountTotal,
      taxTotal: totals.taxTotal,
      deliveryFee: totals.deliveryFee,
      additionalCharges: totals.additionalCharges,
      additionalChargesLabel: payload.additionalChargesLabel || 'Additional Charges',
      totalAmount: totals.totalAmount,
      notes: payload.notes || '',
      ...(() => {
        const cleanTermsList = Array.isArray(payload.termsList)
          ? payload.termsList.map((t) => String(t || '').trim()).filter(Boolean)
          : [];
        const resolvedTermsText =
          cleanTermsList.length > 0
            ? cleanTermsList.join('\n')
            : payload.termsAndConditions || bizCtx.defaultTerms || '';
        const finalTermsList =
          cleanTermsList.length > 0
            ? cleanTermsList
            : resolvedTermsText
              ? resolvedTermsText.split('\n').map((s) => s.trim()).filter(Boolean)
              : [];
        return {
          termsList: finalTermsList,
          termsAndConditions: resolvedTermsText,
        };
      })(),
      paymentInstructions: payload.paymentInstructions || '',
      paymentAccountDetails: (() => {
        const p = payload.paymentAccountDetails;
        if (!p || typeof p !== 'object') return undefined;
        const clean = {
          bankName: String(p.bankName || '').trim(),
          accountName: String(p.accountName || '').trim(),
          accountNumber: String(p.accountNumber || '').trim(),
          paymentNote: String(p.paymentNote || '').trim(),
        };
        return Object.values(clean).some(Boolean) ? clean : undefined;
      })(),
      createdBy: userId,
    });

    await SubscriptionService.incrementUsage(businessId, 'quotationsPerMonth', 1);
    await this._logActivity({
      businessId,
      quotationId: doc._id,
      action: payload.issueNow ? 'ISSUED' : 'CREATED',
      actorId: userId,
      message: `Quotation ${quotationNumber} created (${totals.items.length} items)`,
    });

    return doc.toObject();
  }

  async updateQuotation({ businessId, quotationId, userId, payload }) {
    const doc = await Quotation.findOne({ _id: quotationId, businessId });
    if (!doc) throw new AppError('Quotation not found', 404);
    if (!['DRAFT', 'REVISED'].includes(doc.status)) {
      throw new AppError(`Cannot directly edit a quotation in "${doc.status}" status. Create a revision instead.`, 400);
    }

    if (payload.items) {
      const enriched = await this._enrichItemsFromProducts(businessId, payload.items);
      const productBacked = enriched.filter((it) => it.productId);
      const effectivePriceListId = payload.priceListId !== undefined ? payload.priceListId : doc.priceListId;
      const effectiveCustomerId = payload.customerId !== undefined ? payload.customerId : doc.customerId;
      let evaluatedByKey = new Map();
      if (productBacked.length > 0) {
        try {
          const evalRes = await PricingEngineService.evaluateCart({
            businessId,
            storeId: payload.storeId || doc.storeId || null,
            customerId: effectiveCustomerId || null,
            priceListId: effectivePriceListId || null,
            items: productBacked.map((it) => ({
              productId: it.productId,
              variantSku: it.variantSku || undefined,
              unitCode: it.unitCode || 'BASE',
              quantity: Number(it.quantity || 1),
              requestedUnitPrice: it.unitPrice != null ? Number(it.unitPrice) : undefined,
              requestedDiscount: it.lineDiscount != null ? Number(it.lineDiscount) : undefined,
              taxRate: it.taxRate != null ? Number(it.taxRate) : undefined,
            })),
            documentDiscount:
              (payload.discountType ?? doc.discountType) && (payload.discountType ?? doc.discountType) !== 'NONE'
                ? { type: payload.discountType ?? doc.discountType, value: Number(payload.discountValue ?? doc.discountValue ?? 0) }
                : null,
            deliveryFee: Number(payload.deliveryFee ?? doc.deliveryFee ?? 0),
            additionalCharges: Number(payload.additionalCharges ?? doc.additionalCharges ?? 0),
            user: payload._user || { _id: userId },
            approvalToken: payload.approvalToken || null,
          });
          for (const el of evalRes.items || []) {
            const k = `${el.productId}|${el.variantSku || ''}|${el.unitCode || 'BASE'}`;
            evaluatedByKey.set(k, el);
          }
        } catch (_) {}
      }
      const pricedItems = enriched.map((it) => {
        if (!it.productId) return it;
        const k = `${String(it.productId)}|${it.variantSku || ''}|${(it.unitCode || 'BASE').toUpperCase()}`;
        const ev = evaluatedByKey.get(k);
        if (!ev) return it;
        return {
          ...it,
          variantSku: ev.variantSku || it.variantSku || '',
          unitCode: ev.unitCode || it.unitCode || 'BASE',
          conversionFactor: ev.conversionFactor || 1,
          unitPrice: MoneyMath.round(ev.unitPrice, 2),
          lineDiscount: MoneyMath.round(ev.discountAmount, 2),
          taxRate: ev.taxRate,
          pricingSnapshot: ev.pricingSnapshot || null,
        };
      });
      const totals = computeQuotationTotals({
        items: pricedItems,
        discountType: payload.discountType ?? doc.discountType,
        discountValue: payload.discountValue ?? doc.discountValue,
        deliveryFee: payload.deliveryFee ?? doc.deliveryFee,
        additionalCharges: payload.additionalCharges ?? doc.additionalCharges,
      });
      doc.items = totals.items;
      doc.subtotal = totals.subtotal;
      doc.discountTotal = totals.discountTotal;
      doc.taxTotal = totals.taxTotal;
      doc.deliveryFee = totals.deliveryFee;
      doc.additionalCharges = totals.additionalCharges;
      doc.totalAmount = totals.totalAmount;
      if (payload.priceListId !== undefined) doc.priceListId = payload.priceListId || null;
    }

    if (payload.customerId !== undefined || payload.customerSnapshot || payload.customerName) {
      const cust = await this._resolveCustomerSnapshot(
        businessId,
        payload.customerId !== undefined ? payload.customerId : doc.customerId,
        payload.customerSnapshot || {
          name: payload.customerName || doc.customerSnapshot?.name,
          email: payload.customerEmail ?? doc.customerSnapshot?.email,
          phone: payload.customerPhone ?? doc.customerSnapshot?.phone,
          address: payload.customerAddress ?? doc.customerSnapshot?.address,
        },
      );
      doc.customerId = cust.customerId;
      doc.customerSnapshot = cust.customerSnapshot;
    }

    if (payload.title !== undefined) doc.title = payload.title;
    if (payload.expiryDate) doc.expiryDate = new Date(payload.expiryDate);
    if (payload.discountType !== undefined) doc.discountType = payload.discountType;
    if (payload.discountValue !== undefined) doc.discountValue = Number(payload.discountValue || 0);
    if (payload.notes !== undefined) doc.notes = payload.notes;
    if (Array.isArray(payload.termsList)) {
      const cleanTerms = payload.termsList.map((t) => String(t || '').trim()).filter(Boolean);
      doc.termsList = cleanTerms;
      doc.termsAndConditions = cleanTerms.join('\n');
    } else if (payload.termsAndConditions !== undefined) {
      doc.termsAndConditions = payload.termsAndConditions;
      doc.termsList = String(payload.termsAndConditions || '')
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
    }
    if (payload.paymentInstructions !== undefined) doc.paymentInstructions = payload.paymentInstructions;
    if (payload.paymentAccountDetails !== undefined) {
      const p = payload.paymentAccountDetails;
      if (p && typeof p === 'object') {
        const clean = {
          bankName: String(p.bankName || '').trim(),
          accountName: String(p.accountName || '').trim(),
          accountNumber: String(p.accountNumber || '').trim(),
          paymentNote: String(p.paymentNote || '').trim(),
        };
        doc.paymentAccountDetails = Object.values(clean).some(Boolean) ? clean : undefined;
      } else {
        doc.paymentAccountDetails = undefined;
      }
    }
    if (payload.additionalChargesLabel !== undefined) doc.additionalChargesLabel = payload.additionalChargesLabel;

    await doc.save();
    await this._logActivity({
      businessId,
      quotationId: doc._id,
      action: 'UPDATED',
      actorId: userId,
      message: `Updated ${doc.quotationNumber}`,
    });

    return doc.toObject();
  }

  /**
   * Create an immutable revision snapshot and reopen quotation cleanly for editing/re-issue.
   */
  async reviseQuotation({ businessId, quotationId, userId, reason = 'Updated terms or pricing' }) {
    const doc = await Quotation.findOne({ _id: quotationId, businessId });
    if (!doc) throw new AppError('Quotation not found', 404);
    if (['CONVERTED', 'CANCELLED'].includes(doc.status)) {
      throw new AppError(`Cannot revise a ${doc.status} quotation`, 400);
    }

    await QuotationRevision.create({
      businessId,
      quotationId: doc._id,
      revisionNumber: doc.revisionNumber || 1,
      quotationNumber: doc.quotationNumber,
      statusAtSnapshot: doc.status,
      reason,
      snapshot: doc.toObject(),
      createdBy: userId,
    });

    doc.revisionNumber = (doc.revisionNumber || 1) + 1;
    doc.status = 'REVISED';
    await doc.save();

    await this._logActivity({
      businessId,
      quotationId: doc._id,
      action: 'REVISED',
      actorId: userId,
      message: `Created revision v${doc.revisionNumber}: ${reason}`,
    });

    return doc.toObject();
  }

  async transitionStatus({ businessId, quotationId, targetStatus, userId, reason = '', actorLabel = 'Staff' }) {
    const doc = await Quotation.findOne({ _id: quotationId, businessId });
    if (!doc) throw new AppError('Quotation not found', 404);

    if (!QUOTATION_STATUSES.includes(targetStatus)) {
      throw new AppError(`Unsupported status: ${targetStatus}`, 400);
    }
    const allowed = ALLOWED_TRANSITIONS[doc.status] || [];
    if (!allowed.includes(targetStatus)) {
      throw new AppError(`Invalid status transition from ${doc.status} to ${targetStatus}`, 400);
    }

    doc.status = targetStatus;
    if (targetStatus === 'ACCEPTED') {
      doc.acceptedAt = new Date();
      doc.acceptedByName = actorLabel;
    } else if (targetStatus === 'REJECTED') {
      doc.rejectedAt = new Date();
      doc.rejectionReason = reason;
    } else if (targetStatus === 'CANCELLED') {
      doc.cancelledAt = new Date();
      doc.cancellationReason = reason;
    }

    await doc.save();
    await this._logActivity({
      businessId,
      quotationId: doc._id,
      action: targetStatus,
      actorId: userId,
      actorLabel,
      message: reason ? `${targetStatus}: ${reason}` : `Marked ${targetStatus}`,
    });
    return doc.toObject();
  }

  /**
   * Convert an eligible quotation cleanly into a real Storler sales Transaction via TransactionService.
   * Prevents duplicate conversion and respects tenant + store boundaries.
   */
  async convertToTransaction({ businessId, quotationId, userId, explicitStoreId = null, storeId = null, ip, userAgent }) {
    const doc = await Quotation.findOne({ _id: quotationId, businessId });
    if (!doc) throw new AppError('Quotation not found', 404);

    if (doc.status === 'CONVERTED' || doc.convertedTransactionId) {
      throw new AppError(
        `Quotation ${doc.quotationNumber} was already converted (${doc.convertedTransactionNumber || doc.convertedTransactionId})`,
        409,
      );
    }
    if (['REJECTED', 'EXPIRED', 'CANCELLED'].includes(doc.status)) {
      throw new AppError(`Cannot convert a ${doc.status} quotation`, 400);
    }
    if (doc.expiryDate && new Date(doc.expiryDate) < new Date() && doc.status !== 'ACCEPTED') {
      doc.status = 'EXPIRED';
      await doc.save();
      throw new AppError('Quotation has expired. Revise or extend expiry before converting.', 400);
    }

    // Only product-backed items can pass through TransactionService inventory checks
    const txItems = doc.items
      .filter((i) => i.productId)
      .map((i) => ({
        productId: i.productId,
        variantSku: i.variantSku || undefined,
        unitCode: i.unitCode || 'BASE',
        quantity: Number(i.quantity),
        requestedUnitPrice: Number(i.unitPrice),
        requestedDiscount: Number(i.lineDiscount || 0),
        taxRate: Number(i.taxRate || 0),
      }));

    if (txItems.length === 0) {
      throw new AppError('Quotation contains no catalogue products linked to store inventory', 400);
    }

    // Prefer explicit override -> quotation's attached store -> active store -> first product's store
    let targetStoreId = explicitStoreId || doc.storeId || storeId || null;
    if (!targetStoreId && txItems[0]?.productId) {
      const firstProd = await Product.findById(txItems[0].productId).select('storeId').lean();
      if (firstProd?.storeId) targetStoreId = firstProd.storeId;
    }
    if (!targetStoreId) {
      throw new AppError('Active store ID is required to convert quotation into a transaction', 400);
    }

    const created = await TransactionService.createTransactionWithItems(
      userId,
      targetStoreId,
      txItems,
      ip,
      userAgent,
      {
        customerId: doc.customerId || null,
        priceListId: doc.priceListId || null,
        documentDiscount:
          doc.discountType && doc.discountType !== 'NONE'
            ? { type: doc.discountType, value: Number(doc.discountValue || 0) }
            : null,
        deliveryFee: Number(doc.deliveryFee || 0),
        additionalCharges: Number(doc.additionalCharges || 0),
        approvalToken: doc.approvalToken || null,
      },
    );

    // TransactionService.createTransactionWithItems returns the transaction object directly
    // (with salesQR attached), not { transaction, salesQR }.
    const transaction = created?.transaction || created;
    const salesQR = created?.salesQR || transaction?.salesQR || null;

    if (!transaction?._id) {
      throw new AppError('Failed to create sales transaction from quotation', 500);
    }

    // Attach quotation customer & quote-level discount/delivery metadata to the created transaction if present
    if (doc.customerId) {
      const Transaction = require('../models/Transaction');
      await Transaction.updateOne(
        { _id: transaction._id },
        { $set: { customerId: doc.customerId } },
      ).catch(() => {});
    }

    doc.status = 'CONVERTED';
    doc.convertedAt = new Date();
    doc.convertedBy = userId;
    doc.convertedTransactionId = transaction._id;
    doc.convertedTransactionNumber = transaction.transactionNumber;
    await doc.save();

    await this._logActivity({
      businessId,
      quotationId: doc._id,
      action: 'CONVERTED',
      actorId: userId,
      message: `Converted to Transaction ${transaction.transactionNumber}`,
      metadata: { transactionId: transaction._id, transactionNumber: transaction.transactionNumber },
    });

    return {
      quotation: doc.toObject(),
      transaction,
      salesQR,
    };
  }

  async enablePublicShare({ businessId, quotationId, userId }) {
    const doc = await Quotation.findOne({ _id: quotationId, businessId });
    if (!doc) throw new AppError('Quotation not found', 404);
    if (!doc.shareToken) {
      doc.shareToken = crypto.randomBytes(18).toString('hex');
    }
    doc.sharedAt = new Date();
    if (doc.status === 'DRAFT' || doc.status === 'REVISED') {
      doc.status = 'SENT';
    }
    await doc.save();

    await this._logActivity({
      businessId,
      quotationId: doc._id,
      action: 'SHARED',
      actorId: userId,
      message: `Shared public link for ${doc.quotationNumber}`,
    });

    return doc.toObject();
  }

  async getPublicQuotationByToken(token) {
    const doc = await Quotation.findOne({ shareToken: token });
    if (!doc) throw new AppError('Quotation link not found', 404);

    doc.viewCount = (doc.viewCount || 0) + 1;
    doc.viewedAt = new Date();
    if (doc.status === 'ISSUED' || doc.status === 'SENT') {
      doc.status = 'VIEWED';
    }
    await doc.save();

    await this._logActivity({
      businessId: doc.businessId,
      quotationId: doc._id,
      action: 'VIEWED',
      actorLabel: doc.customerSnapshot?.name || 'Customer',
      message: 'Customer viewed shared quotation',
    });

    const storeSnap =
      doc.storeSnapshot ||
      (doc.storeId ? await this._buildStoreSnapshot(doc.businessId, doc.storeId) : null);

    return {
      quotationNumber: doc.quotationNumber,
      revisionNumber: doc.revisionNumber,
      title: doc.title,
      status: doc.status,
      issueDate: doc.issueDate,
      expiryDate: doc.expiryDate,
      currency: doc.currency,
      customerSnapshot: doc.customerSnapshot,
      businessProfileSnapshot: doc.businessProfileSnapshot,
      brandingSnapshot: doc.brandingSnapshot || null,
      storeSnapshot: storeSnap,
      items: doc.items,
      subtotal: doc.subtotal,
      discountTotal: doc.discountTotal,
      taxTotal: doc.taxTotal,
      deliveryFee: doc.deliveryFee,
      additionalCharges: doc.additionalCharges,
      additionalChargesLabel: doc.additionalChargesLabel,
      totalAmount: doc.totalAmount,
      notes: doc.notes,
      termsAndConditions: doc.termsAndConditions,
      termsList:
        Array.isArray(doc.termsList) && doc.termsList.length > 0
          ? doc.termsList
          : doc.termsAndConditions
            ? String(doc.termsAndConditions).split('\n').map((s) => s.trim()).filter(Boolean)
            : [],
      paymentInstructions: doc.paymentInstructions,
      paymentAccountDetails: doc.paymentAccountDetails || null,
      shareToken: doc.shareToken,
    };
  }

  async listQuotations({ businessId, status = null, search = '', storeId = null, page = 1, limit = 20 }) {
    // Auto-mark overdue open quotes cleanly at read time
    await Quotation.updateMany(
      {
        businessId,
        status: { $in: ['ISSUED', 'SENT', 'VIEWED'] },
        expiryDate: { $lt: new Date() },
      },
      { $set: { status: 'EXPIRED' } },
    ).catch(() => {});

    const query = { businessId };
    if (status) query.status = status;
    if (storeId && storeId !== 'all' && mongoose.Types.ObjectId.isValid(storeId)) query.storeId = storeId;
    if (search) {
      const rx = new RegExp(String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      query.$or = [
        { quotationNumber: rx },
        { title: rx },
        { 'customerSnapshot.name': rx },
        { 'customerSnapshot.companyName': rx },
      ];
    }

    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const skip = (safePage - 1) * safeLimit;

    const [items, total] = await Promise.all([
      Quotation.find(query)
        .populate('storeId', 'name code address phone email')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(safeLimit)
        .lean(),
      Quotation.countDocuments(query),
    ]);

    return {
      items,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        pages: Math.max(1, Math.ceil(total / safeLimit)),
      },
    };
  }

  async getQuotation({ businessId, quotationId }) {
    const doc = await Quotation.findOne({ _id: quotationId, businessId }).lean();
    if (!doc) throw new AppError('Quotation not found', 404);
    const [revisions, activities] = await Promise.all([
      QuotationRevision.find({ businessId, quotationId }).sort({ revisionNumber: -1 }).lean(),
      QuotationActivity.find({ businessId, quotationId }).sort({ createdAt: -1 }).limit(30).lean(),
    ]);
    return { ...doc, revisions, activities };
  }

  async deleteQuotation({ businessId, quotationId }) {
    const doc = await Quotation.findOne({ _id: quotationId, businessId });
    if (!doc) throw new AppError('Quotation not found', 404);
    if (!['DRAFT', 'CANCELLED'].includes(doc.status)) {
      throw new AppError('Only DRAFT or CANCELLED quotations can be deleted. Cancel first.', 400);
    }
    await Quotation.deleteOne({ _id: doc._id });
    return { deleted: true };
  }

  /**
   * Quotation Dashboard KPIs, trends, expiry alerts & conversion rate.
   */
  async getDashboardAnalytics(businessId) {
    const bizObjId = typeof businessId === 'string' ? new mongoose.Types.ObjectId(businessId) : businessId;
    const now = new Date();
    const soon = new Date(now.getTime() + 5 * 86400000);

    const [byStatusAgg, expiringSoon, monthlyTrend] = await Promise.all([
      Quotation.aggregate([
        { $match: { businessId: bizObjId } },
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
            value: { $sum: { $ifNull: ['$totalAmount', 0] } },
          },
        },
      ]),
      Quotation.find({
        businessId: bizObjId,
        status: { $in: ['ISSUED', 'SENT', 'VIEWED'] },
        expiryDate: { $gte: now, $lte: soon },
      })
        .select('quotationNumber customerSnapshot.name totalAmount currency expiryDate status')
        .sort({ expiryDate: 1 })
        .limit(8)
        .lean(),
      Quotation.aggregate([
        { $match: { businessId: bizObjId } },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m', date: '$issueDate' } },
            quotedCount: { $sum: 1 },
            quotedValue: { $sum: '$totalAmount' },
            convertedCount: {
              $sum: { $cond: [{ $eq: ['$status', 'CONVERTED'] }, 1, 0] },
            },
            convertedValue: {
              $sum: { $cond: [{ $eq: ['$status', 'CONVERTED'] }, '$totalAmount', 0] },
            },
          },
        },
        { $sort: { _id: -1 } },
        { $limit: 6 },
      ]),
    ]);

    const statusMap = {};
    let totalCount = 0;
    let totalValue = 0;
    for (const s of byStatusAgg) {
      statusMap[s._id] = { count: s.count, value: Number(s.value.toFixed(2)) };
      totalCount += s.count;
      totalValue += s.value;
    }

    const pendingStatuses = ['DRAFT', 'ISSUED', 'SENT', 'VIEWED', 'REVISED'];
    const pendingCount = pendingStatuses.reduce((sum, st) => sum + (statusMap[st]?.count || 0), 0);
    const pendingValue = pendingStatuses.reduce((sum, st) => sum + (statusMap[st]?.value || 0), 0);
    const acceptedCount = (statusMap.ACCEPTED?.count || 0) + (statusMap.CONVERTED?.count || 0);
    const convertedCount = statusMap.CONVERTED?.count || 0;
    const convertedValue = statusMap.CONVERTED?.value || 0;
    const conversionRatePercent = totalCount > 0 ? Number(((convertedCount / totalCount) * 100).toFixed(1)) : 0;

    return {
      summary: {
        totalCount,
        totalValue: Number(totalValue.toFixed(2)),
        pendingCount,
        pendingValue: Number(pendingValue.toFixed(2)),
        acceptedCount,
        convertedCount,
        convertedValue: Number(convertedValue.toFixed(2)),
        rejectedCount: statusMap.REJECTED?.count || 0,
        expiredCount: statusMap.EXPIRED?.count || 0,
        conversionRatePercent,
      },
      byStatus: statusMap,
      expiringSoon,
      monthlyTrend: monthlyTrend.reverse(),
    };
  }
}

module.exports = new QuotationService();
module.exports.computeQuotationTotals = computeQuotationTotals;
module.exports.ALLOWED_TRANSITIONS = ALLOWED_TRANSITIONS;
module.exports.QUOTATION_STATUSES = QUOTATION_STATUSES;
