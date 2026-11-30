// middleware/errorTracking.js
const logger = require('../utils/logger');

// Optional Sentry integration
let Sentry = null;
try {
  if (process.env.SENTRY_DSN) {
    Sentry = require('@sentry/node');
    Sentry.init({
      dsn: process.env.SENTRY_DSN,
      environment: process.env.NODE_ENV || 'development',
      tracesSampleRate: 0.1,
    });
    logger.info('[errorTracking] Sentry initialized');
  }
} catch (err) {
  logger.warn('[errorTracking] Sentry not installed — falling back to local log');
}

module.exports = {
  captureException(error, context = {}) {
    if (Sentry) {
      Sentry.captureException(error, { extra: context });
    } else {
      logger.error({
        type: 'exception',
        message: error.message,
        stack: error.stack,
        ...context,
      });
    }
  },

  requestHandler() {
    if (Sentry) return Sentry.Handlers.requestHandler();
    return (req, res, next) => next();
  },

  errorHandler() {
    if (Sentry) return Sentry.Handlers.errorHandler();
    return (err, req, res, next) => next(err);
  },
};