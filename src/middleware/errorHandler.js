const logger = require('../utils/logger');

const SUBSCRIPTION_ERROR_CODES = new Set([
  'FEATURE_NOT_INCLUDED',
  'FEATURE_NOT_AVAILABLE',
  'LIMIT_EXCEEDED',
  'QUOTA_EXCEEDED',
  'SUBSCRIPTION_INACTIVE',
  'SUBSCRIPTION_EXPIRED',
  'NO_SUBSCRIPTION',
  'PLAN_UPGRADE_REQUIRED',
]);

class AppError extends Error {
  constructor(message, statusCode, errorCode = null, details = null, category = null) {
    super(message);
    this.statusCode = statusCode;
    this.errorCode = errorCode;
    this.details = details;
    this.category = category;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

function inferCategory(statusCode, code) {
  if (code && SUBSCRIPTION_ERROR_CODES.has(code)) return 'SUBSCRIPTION';
  if (statusCode === 401) return 'AUTH';
  if (statusCode === 403) return 'AUTHORIZATION';
  if (statusCode === 400 || statusCode === 422) return 'VALIDATION';
  if (statusCode === 409) return 'BUSINESS_LOGIC';
  if (statusCode === 429) return 'RATE_LIMIT';
  if (statusCode >= 500) return 'SYSTEM';
  return 'BUSINESS_LOGIC';
}

const errorHandler = (err, req, res, next) => {
  const requestId = req?.requestId || null;

  // Log full diagnostic details server-side only (never sent raw to clients in prod)
  logger.error({
    requestId,
    message: err.message,
    code: err.errorCode || err.code,
    stack: err.stack,
    path: req.path,
    method: req.method,
    ip: req.ip,
    userId: req.user?._id,
    businessId: req.businessId,
    adminId: req.platformAdmin?._id,
    query: req.query,
    params: req.params,
  });

  // Forward to error tracker
  try {
    const tracker = require('./errorTracking');
    tracker.captureException(err, {
      requestId,
      path: req.path,
      method: req.method,
      userId: req.user?._id,
      businessId: req.businessId,
    });
  } catch {}

  // Mongoose validation error
  if (err.name === 'ValidationError' && err.errors) {
    const fieldErrors = {};
    const messages = [];
    for (const [field, detail] of Object.entries(err.errors)) {
      const msg = detail?.message || `Invalid value for ${field}`;
      fieldErrors[field] = msg;
      messages.push(msg);
    }
    return res.status(400).json({
      success: false,
      code: 'VALIDATION_ERROR',
      category: 'VALIDATION',
      error: 'Validation Error',
      message: messages[0] || 'Please review the highlighted fields and correct the information.',
      details: messages,
      fieldErrors,
      requestId,
    });
  }

  // Mongoose duplicate key error
  if (err.code === 11000) {
    const keyObj = err.keyPattern || err.keyValue || {};
    const field = Object.keys(keyObj)[0] || 'record';
    const friendlyField = field.replace(/([A-Z])/g, ' $1').toLowerCase();
    return res.status(409).json({
      success: false,
      code: 'DUPLICATE_ENTRY',
      category: 'VALIDATION',
      error: 'Duplicate Entry',
      message: `A record with this ${friendlyField} already exists.`,
      details: `${field} already exists`,
      fieldErrors: field !== 'record' ? { [field]: `This ${friendlyField} is already in use.` } : undefined,
      requestId,
    });
  }

  // Mongoose CastError (invalid ObjectId)
  if (err.name === 'CastError') {
    return res.status(400).json({
      success: false,
      code: 'INVALID_IDENTIFIER',
      category: 'VALIDATION',
      error: 'Invalid ID',
      message: 'The requested record identifier is invalid.',
      requestId,
    });
  }

  // JWT error
  if (err.name === 'JsonWebTokenError') {
    return res.status(401).json({
      success: false,
      code: 'INVALID_TOKEN',
      category: 'AUTH',
      error: 'Invalid Token',
      message: 'Your session is invalid. Please sign in again to continue.',
      requestId,
    });
  }

  // Token expired
  if (err.name === 'TokenExpiredError') {
    return res.status(401).json({
      success: false,
      code: 'TOKEN_EXPIRED',
      category: 'AUTH',
      error: 'Token Expired',
      message: 'Your session has expired. Please sign in again to continue.',
      requestId,
    });
  }

  // Custom operational AppError
  if (err.isOperational) {
    const statusCode = err.statusCode || 500;
    const code = err.errorCode || null;
    const category = err.category || inferCategory(statusCode, code);
    return res.status(statusCode).json({
      success: false,
      code,
      category,
      error: code || err.message,
      message: err.message,
      ...(err.details ? { details: err.details } : {}),
      requestId,
    });
  }

  // Multer file upload errors
  if (err.name === 'MulterError') {
    const isSize = err.code === 'LIMIT_FILE_SIZE';
    return res.status(400).json({
      success: false,
      code: isSize ? 'FILE_TOO_LARGE' : 'FILE_UPLOAD_ERROR',
      category: 'VALIDATION',
      error: isSize ? 'File too large' : 'File upload error',
      message: isSize
        ? 'The uploaded file is too large. Please choose a smaller file and try again.'
        : 'We could not process the uploaded file. Please try again.',
      requestId,
    });
  }

  // Unknown / unhandled error — never leak raw DB or stack details in production
  const statusCode = err.statusCode || 500;
  const safeMessage =
    process.env.NODE_ENV === 'production' || statusCode >= 500
      ? 'Something went wrong on our end. Please try again shortly.'
      : err.message || 'An unexpected error occurred.';

  return res.status(statusCode).json({
    success: false,
    code: 'INTERNAL_SERVER_ERROR',
    category: 'SYSTEM',
    error: safeMessage,
    message: safeMessage,
    requestId,
    ...(process.env.NODE_ENV === 'development' && { stack: err.stack }),
  });
};

module.exports = {
  AppError,
  errorHandler,
  SUBSCRIPTION_ERROR_CODES,
};
