// middleware/requestLogger.js
const logger = require('../utils/logger');

module.exports = (req, res, next) => {
  // Skip health and readiness — they'd flood the logs
  if (req.path === '/api/health' || req.path === '/api/ready' || req.path === '/api') {
    return next();
  }

  const start = Date.now();

  res.on('finish', () => {
    const duration = Date.now() - start;
    logger.info({
      type: 'request',
      method: req.method,
      path: req.path,
      status: res.statusCode,
      durationMs: duration,
      ip: req.ip,
      userId: req.user?._id?.toString(),
      adminId: req.platformAdmin?._id?.toString(),
      businessId: req.businessId?.toString(),
      userAgent: req.headers['user-agent'],
    });
  });

  next();
};