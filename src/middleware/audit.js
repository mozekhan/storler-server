const AuditLog = require('../models/AuditLog');
const logger = require('../utils/logger');

/**
 * Deep-redact sensitive fields from an object before it hits the audit log.
 * Round 1 #22 / 8 #11: req.body contained plaintext passwords.
 */
const SENSITIVE_KEY = /password|passwd|pwd|token|secret|authorization|api[_-]?key|credit[_-]?card|cvv|cvc|ssn|pin/i;

const redact = (value, depth = 0) => {
  if (depth > 6) return '[truncated]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    // Trim very long values (base64 images, tokens)
    return value.length > 500 ? `${value.slice(0, 500)}…` : value;
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1));

  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (SENSITIVE_KEY.test(k)) {
      out[k] = '***REDACTED***';
    } else {
      out[k] = redact(v, depth + 1);
    }
  }
  return out;
};

const auditMiddleware = (options = {}) => {
  return async (req, res, next) => {
    // Store original end function
    const originalEnd = res.end;
    const originalJson = res.json;

    // Capture response data
    let responseBody = null;
    res.json = function(data) {
      responseBody = data;
      return originalJson.call(this, data);
    };

    // Log after response is sent
    res.end = function(chunk, encoding) {
      const endTime = Date.now();
      const duration = endTime - req.startTime;

      // Log if audit is enabled for this route
      if (options.enabled !== false) {
        const auditData = {
          businessId: req.businessId || req.user?.currentBusinessId || req.user?.businessId,
          actorId: req.user?._id,
          actorRole: req.user?.role,
          action: req.method,
          resourceType: options.resourceType || 'API',
          resourceId: req.params.id || req.body.id || null,
          storeId: req.user?.storeId,
          details: {
            metadata: {
              ipAddress: req.ip,
              userAgent: req.headers['user-agent'],
              method: req.method,
              path: req.path,
              query: redact(req.query),
              body: redact(req.body),
              statusCode: res.statusCode,
              duration: duration,
              response: redact(responseBody)
            }
          },
          severity: res.statusCode >= 400 ? 'WARNING' : 'INFO'
        };

        // Create audit log asynchronously
        AuditLog.create(auditData)
          .catch(err => logger.error('Failed to create audit log:', err));

        // Also log to file
        logger.info('API Request', {
          method: req.method,
          path: req.path,
          status: res.statusCode,
          duration: duration,
          userId: req.user?._id,
          ip: req.ip
        });
      }

      return originalEnd.call(this, chunk, encoding);
    };

    // Set start time
    req.startTime = Date.now();
    next();
  };
};

module.exports = auditMiddleware;