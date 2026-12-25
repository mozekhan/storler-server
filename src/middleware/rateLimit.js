// const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
// const { AppError } = require('./errorHandler');

// const createRateLimiter = (options = {}) => {
//   return rateLimit({
//     windowMs: options.windowMs || 15 * 60 * 1000,
//     max: options.max || 100,
//     message: {
//       success: false,
//       error: 'Rate Limit Exceeded',
//       message: 'Too many requests, please try again later.'
//     },
//     standardHeaders: true,
//     legacyHeaders: false,

//     keyGenerator: (req) => {
//       // ✅ Round 1 #2/#36: ipKeyGenerator expects a string, not the req.
//       // Fall back to req.ip (already a string in Express).
//       return req.user?._id?.toString() || req.ip;
//     },

//     // ✅ Round 1 #1: use next(err) so Express's error handler processes it.
//     // Throwing inside the handler results in an unhandled rejection.
//     handler: (req, res, next) => {
//       next(new AppError('Too many requests, please try again later.', 429));
//     },

//     ...options
//   });
// };

// // Specific rate limiters
// const rateLimiters = {
//     auth: createRateLimiter({
//     windowMs: 15 * 60 * 1000,
//     max: 5,
//     keyGenerator: (req) => req.ip   // ✅ Round 1 #36
//   }),

//   api: createRateLimiter({
//     windowMs: 15 * 60 * 1000,
//     max: 100
//   }),

//   sensitive: createRateLimiter({
//     windowMs: 60 * 60 * 1000,
//     max: 20
//   }),

//   scan: createRateLimiter({
//     windowMs: 60 * 1000,
//     max: 30
//   }),

//   reports: createRateLimiter({
//     windowMs: 60 * 60 * 1000,
//     max: 10
//   })
// };

// module.exports = rateLimiters;




















const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { AppError } = require('./errorHandler');

const createRateLimiter = (options = {}) => {
  const {
    windowMs = 15 * 60 * 1000,
    max = 100,
    keyGenerator,
    ...otherOptions
  } = options;

  return rateLimit({
    windowMs,
    max,

    message: {
      success: false,
      error: 'Rate Limit Exceeded',
      message: 'Too many requests, please try again later.'
    },

    standardHeaders: true,
    legacyHeaders: false,

    // Preserve user-based limiting while safely handling IPv6.
    keyGenerator: keyGenerator || ((req) => {
      if (req.user?._id) {
        return `user:${req.user._id.toString()}`;
      }

      return `ip:${ipKeyGenerator(req.ip)}`;
    }),

    handler: (req, res, next) => {
      next(
        new AppError(
          'Too many requests, please try again later.',
          429
        )
      );
    },

    ...otherOptions
  });
};

// Specific rate limiters
const rateLimiters = {
  auth: createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 5,

    // Authentication requests are limited by IP.
    keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip)}`
  }),

  refresh: createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 60,
    keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip)}`
  }),

  api: createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 100
  }),

  sensitive: createRateLimiter({
    windowMs: 60 * 60 * 1000,
    max: 20
  }),

  scan: createRateLimiter({
    windowMs: 60 * 1000,
    max: 30
  }),

  reports: createRateLimiter({
    windowMs: 60 * 60 * 1000,
    max: 10
  })
};

module.exports = rateLimiters;
