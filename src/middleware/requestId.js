const crypto = require('crypto');

/**
 * Generates or propagates a correlation ID (X-Request-Id) for every request.
 * Exposed via CORS (X-Request-Id) and attached to logs and error responses.
 */
function requestIdMiddleware(req, res, next) {
  const incoming = req.headers['x-request-id'];
  const id =
    typeof incoming === 'string' && incoming.trim().length > 0 && incoming.trim().length <= 64
      ? incoming.trim()
      : `req_${crypto.randomBytes(8).toString('hex')}`;

  req.requestId = id;
  res.setHeader('X-Request-Id', id);
  next();
}

module.exports = requestIdMiddleware;
