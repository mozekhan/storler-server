// middleware/responseCache.js
//
// Simple in-memory TTL cache. Works for single-instance deployments.
// When you scale to multiple backend instances, replace with Redis
// (the redis client is already configured in config/redis.js).

const cache = new Map();
const pending = new Map();

const responseCache = (ttlSeconds = 60) => {
  return (req, res, next) => {
    // Only cache GETs
    if (req.method !== 'GET') return next();

    // Cache key: URL + user role (so business users don't get admin data)
    const key = `${req.originalUrl}|${req.user?.role || 'anon'}`;

    const cached = cache.get(key);
    if (cached && Date.now() < cached.expiresAt) {
      res.setHeader('X-Cache', 'HIT');
      return res.json(cached.body);
    }

    // Store original res.json to intercept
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

// Periodic cleanup — every 5 minutes
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of cache.entries()) {
    if (now >= entry.expiresAt) cache.delete(key);
  }
}, 5 * 60 * 1000).unref?.();

module.exports = responseCache;