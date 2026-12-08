const { CALCULATION_VERSION } = require('../metrics/definitions');

/**
 * Business-scoped in-memory TTL cache for expensive BI reports.
 * Cache keys always contain businessId + calculationVersion so tenants
 * can never collide and metric logic upgrades invalidate stale entries.
 */
class ReportCache {
  constructor(defaultTtlMs = 60 * 1000) {
    this.defaultTtlMs = defaultTtlMs;
    this.store = new Map();
  }

  buildKey(scope, reportKey, params = {}) {
    const storeKey =
      scope.storeIds && scope.storeIds.length > 0
        ? scope.storeIds.map(String).sort().join(',')
        : 'all';
    const userScope = scope.restrictToOwnSales ? `own:${scope.actorId}` : 'all_staff';
    const serialized = JSON.stringify(params, Object.keys(params).sort());
    return `${CALCULATION_VERSION}:${scope.businessId}:${storeKey}:${userScope}:${reportKey}:${serialized}`;
  }

  get(key) {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  set(key, value, ttlMs = this.defaultTtlMs) {
    // Bounded eviction to prevent unbounded memory growth
    if (this.store.size > 1000) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey) this.store.delete(oldestKey);
    }
    this.store.set(key, {
      value,
      expiresAt: Date.now() + ttlMs,
    });
  }

  invalidateBusiness(businessId) {
    const prefix = `${CALCULATION_VERSION}:${businessId}:`;
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) {
        this.store.delete(key);
      }
    }
  }

  clear() {
    this.store.clear();
  }
}

module.exports = new ReportCache();
