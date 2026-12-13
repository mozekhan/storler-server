// services/paymentProvider/revenueCatProvider.js
//
// RevenueCat server-side integration. Two entry points:
//   1. verifyPurchase(receipt) — called by /subscriptions/verify-purchase
//      after the client completes a purchase. Confirms the receipt with
//      RevenueCat's REST API and returns entitlement data.
//   2. handleWebhook(payload, headers) — called by /webhooks/revenuecat.
//      Processes renewals, cancellations, grace periods, expiries.
//
// Both paths end by upserting into `Subscription` + `SubscriptionTransaction`.

const fetch = require('node-fetch'); // or global fetch on Node 18+
const crypto = require('crypto');
const Subscription = require('../../models/Subscription');
const SubscriptionTransaction = require('../../models/SubscriptionTransaction');
const Plan = require('../../models/Plan');
const Business = require('../../models/Business');
const BusinessMembership = require('../../models/BusinessMembership');
const { AppError } = require('../../middleware/errorHandler');

const RC_BASE = 'https://api.revenuecat.com/v1';
const RC_SECRET = process.env.REVENUECAT_SECRET_KEY;
const RC_WEBHOOK_SECRET = process.env.REVENUECAT_WEBHOOK_SECRET;

const rcFetch = async (path, options = {}) => {
  const res = await fetch(`${RC_BASE}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${RC_SECRET}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new AppError(
      `RevenueCat API error (${res.status}): ${text}`,
      500,
      'RC_API_ERROR',
    );
  }
  return res.json();
};

class RevenueCatProvider {
  /**
   * Verify a purchase after the client completes it.
   * Returns { subscription, plan, entitlements }.
   */
  async verifyPurchase({ businessId, userId, appUserId }) {
    if (!businessId || !userId) {
      throw new AppError('businessId and userId are required', 400);
    }

    // Fetch subscriber state
    const { subscriber } = await rcFetch(`/subscribers/${encodeURIComponent(appUserId)}`);

    // Find the active entitlement
    const entitlements = subscriber.entitlements || {};
    const activeEnt = Object.values(entitlements).find((e) => e && e.expires_date === null || new Date(e.expires_date) > new Date());

    if (!activeEnt) {
      throw new AppError('No active entitlement found for this user', 400, 'NO_ENTITLEMENT');
    }

    // Find the matching subscription record already processed via webhook.
    // RevenueCat sends webhooks BEFORE the client can call this endpoint
    // (webhook arrives first), so we look up the SubscriptionTransaction
    // by its RevenueCat event ID and return the resulting Subscription.
    const productIdentifier = activeEnt.product_identifier;

    // Find the plan by RC product ID -> Plan code mapping
    const plan = await this.planForProductIdentifier(productIdentifier);
    if (!plan) {
      throw new AppError(
        `No plan mapped to RevenueCat product "${productIdentifier}". ` +
        'Check REVENUECAT_PRODUCT_MAP in your env config.',
        400,
        'UNKNOWN_PRODUCT',
      );
    }

    // Find or create the Subscription for this business
    let subscription = await Subscription.findOne({
      businessId,
      provider: 'GOOGLE_PLAY', // or APP_STORE — determined by RevenueCat
      status: { $in: ['TRIAL', 'ACTIVE', 'PAST_DUE'] },
    });

    if (!subscription) {
      // The webhook will create the actual Subscription with the right
      // period dates. If it hasn't arrived yet, we can bootstrap one here.
      subscription = await Subscription.create({
        businessId,
        planId: plan._id,
        planCode: plan.code,
        planSnapshot: { features: plan.features, limits: plan.limits },
        status: 'ACTIVE',
        provider: 'GOOGLE_PLAY',
        providerSubId: activeEnt.product_identifier,
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(activeEnt.expires_date),
        autoRenew: true,
      });
    }

    return { subscription, plan, entitlements };
  }

  /**
   * Process a RevenueCat webhook event. Must be idempotent.
   * RevenueCat retries webhooks up to 3x, and can send duplicates.
   */
  async handleWebhook(payload, headers) {
    // Verify webhook signature using constant-time comparison
    const authHeader = String(headers['authorization'] || '');
    const secret = String(RC_WEBHOOK_SECRET || '');
    const crypto = require('crypto');
    const aBuf = Buffer.from(authHeader, 'utf8');
    const bBuf = Buffer.from(secret, 'utf8');
    const validSig =
      secret.length > 0 &&
      aBuf.length === bBuf.length &&
      crypto.timingSafeEqual(aBuf, bBuf);
    if (!validSig) {
      throw new AppError('Invalid webhook signature', 401, 'INVALID_SIGNATURE');
    }

    const { event } = payload;
    if (!event || !event.id) {
      throw new AppError('Invalid webhook payload', 400, 'INVALID_PAYLOAD');
    }

    // Idempotency: check whether we've already processed this event
    const existing = await SubscriptionTransaction.findOne({
      provider: this._mapProvider(event.store),
      providerEventId: event.id,
    });
    if (existing) {
      return { ok: true, duplicate: true, transactionId: existing._id };
    }

    // Find business by app_user_id or subscriber attribute
    const businessId = await this._resolveBusinessFromEvent(event);
    if (!businessId) {
      // Log but don't 500 — RevenueCat will retry forever. Better to
      // acknowledge and store as orphaned for manual reconciliation.
      console.warn('[RevenueCat] Webhook for unknown business:', event);
      return { ok: true, orphaned: true };
    }

    // Map event type to our eventType
    const eventType = this._mapEventType(event.type);

    // Find or create the Subscription
    let subscription = await Subscription.findOne({
      businessId,
      provider: this._mapProvider(event.store),
      providerSubId: event.product_id,
      status: { $in: ['TRIAL', 'ACTIVE', 'PAST_DUE', 'CANCELLED'] },
    });

    if (!subscription) {
      // First purchase — create
      const plan = await this.planForProductIdentifier(event.product_id);
      if (!plan) {
        throw new AppError(`Unknown product ${event.product_id}`, 400);
      }
      subscription = await Subscription.create({
        businessId,
        planId: plan._id,
        planCode: plan.code,
        planSnapshot: { features: plan.features, limits: plan.limits },
        status: 'ACTIVE',
        provider: this._mapProvider(event.store),
        providerSubId: event.product_id,
        currentPeriodStart: new Date(event.purchased_at_ms || Date.now()),
        currentPeriodEnd: new Date(event.expires_date_ms || Date.now()),
        autoRenew: event.period_type !== 'TRIAL',
      });
    } else {
      // Update existing — event-specific handling
      switch (event.type) {
        case 'INITIAL_PURCHASE':
        case 'RENEWAL':
        case 'UNCANCELLATION':
          subscription.status = 'ACTIVE';
          subscription.currentPeriodStart = new Date(event.purchased_at_ms);
          subscription.currentPeriodEnd = new Date(event.expires_date_ms);
          subscription.cancelledAt = null;
          subscription.autoRenew = true;
          break;
        case 'CANCELLATION':
          subscription.autoRenew = false;
          subscription.cancelledAt = new Date();
          // Status stays ACTIVE until expiry
          break;
        case 'EXPIRATION':
          subscription.status = 'EXPIRED';
          break;
        case 'BILLING_ISSUE':
          subscription.status = 'PAST_DUE';
          break;
        case 'PRODUCT_CHANGE':
          // Upgrade/downgrade — swap the plan
          {
            const newPlan = await this.planForProductIdentifier(event.new_product_id);
            if (newPlan) {
              subscription.planId = newPlan._id;
              subscription.planCode = newPlan.code;
              subscription.planSnapshot = {
                features: newPlan.features,
                limits: newPlan.limits,
              };
            }
          }
          break;
        case 'REFUND':
          subscription.status = 'CANCELLED';
          break;
      }
      await subscription.save();
    }

    // Record the ledger entry (idempotency guard already checked)
    const transaction = await SubscriptionTransaction.create({
      subscriptionId: subscription._id,
      businessId,
      provider: this._mapProvider(event.store),
      providerEventId: event.id,
      eventType,
      amount: event.price || 0,
      currency: event.currency || 'NGN',
      rawPayload: payload,
    });

    subscription.lastPaymentId = transaction._id;
    await subscription.save();

    return {
      ok: true,
      subscriptionId: subscription._id,
      transactionId: transaction._id,
    };
  }

  /**
   * Look up a Plan by its RevenueCat product identifier.
   * Configured via env:
   *   REVENUECAT_PRODUCT_MAP={"sm_monthly":"BASIC","pro_monthly":"PRO",...}
   */
  async planForProductIdentifier(productId) {
    let map = {};
    try {
      map = JSON.parse(process.env.REVENUECAT_PRODUCT_MAP || '{}');
    } catch {
      return null;
    }
    const planCode = map[productId];
    if (!planCode) return null;
    return Plan.findOne({ code: planCode, isActive: true });
  }

  _mapProvider(store) {
    return store === 'APP_STORE' ? 'APP_STORE' : 'GOOGLE_PLAY';
  }

  _mapEventType(rcType) {
    const map = {
      INITIAL_PURCHASE: 'PURCHASE',
      RENEWAL: 'RENEWAL',
      CANCELLATION: 'CANCELLATION',
      UNCANCELLATION: 'UNCANCELLATION',
      NON_RENEWING_PURCHASE: 'PURCHASE',
      SUBSCRIPTION_PAUSED: 'PAUSE',
      EXPIRATION: 'EXPIRATION',
      BILLING_ISSUE: 'GRACE_PERIOD',
      PRODUCT_CHANGE: 'PLAN_CHANGE',
      REFUND: 'REFUND',
    };
    return map[rcType] || rcType;
  }

  /**
   * Resolve businessId from the webhook event.
   * Expects app_user_id to be set to `businessId` on the client side
   * (see frontend PurchaseService.purchase()).
   */
  async _resolveBusinessFromEvent(event) {
    // The client sets app_user_id = businessId when configuring RC SDK.
    // Validate it exists and belongs to a real business.
    const candidate = event.app_user_id;
    if (!candidate) return null;
    const business = await Business.findById(candidate).select('_id');
    return business?._id || null;
  }
}

module.exports = new RevenueCatProvider();