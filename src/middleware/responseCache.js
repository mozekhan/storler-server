// middleware/responseCache.js
//
// Business- and user-scoped in-memory TTL cache.

const cache = new Map();

const responseCache = (ttlSeconds = 60) => {
  return (req, res, next) => {
    if (req.method !== 'GET') return next();

    const biz = req.businessId ? String(req.businessId) : 'platform';
    const store = req.activeStoreId ? String(req.activeStoreId) : 'all';
    const actor = req.platformAdmin?._id
      ? `pa:${req.platformAdmin._id}`
      : `u:${req.user?._id || 'anon'}:${req.user?.role || 'anon'}`;
    const key = `${biz}|${store}|${actor}|${req.originalUrl}`;

    const cached = cache.get(key);
    if (cached && Date.now() < cached.expiresAt) {
      res.setHeader('X-Cache', 'HIT');
      return res.json(cached.body);
    }

    const originalJson = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode === 200 && body?.success) {
        cache.set(key, {
          body,
          expiresAt: Date.now() + ttlSeconds * 1000,
        });
        res.setHeader('X-Cache', 'MISS');
      }
      return originalJson(body);
    };

    next();
  };
};

responseCache.invalidateBusiness = (businessId) => {
  const prefix = `${String(businessId)}|`;
  for (const key of cache.keys()) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
};

responseCache.clearAll = () => {
  cache.clear();
};

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of cache.entries()) {
    if (now >= entry.expiresAt) cache.delete(key);
  }
}, 5 * 60 * 1000).unref?.();

module.exports = responseCache;
