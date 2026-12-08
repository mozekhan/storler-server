const Joi = require('joi');
const { VALID_PERIODS } = require('../utils/dateRange');
const { AppError } = require('../../middleware/errorHandler');

const baseReportQuerySchema = Joi.object({
  businessId: Joi.string().hex().length(24).optional(),
  storeId: Joi.alternatives().try(Joi.string().valid('all'), Joi.string().hex().length(24)).optional(),
  storeIds: Joi.string().optional(),
  period: Joi.string().valid(...VALID_PERIODS).optional(),
  startDate: Joi.string().optional(),
  endDate: Joi.string().optional(),
  compare: Joi.string().valid('previous', 'last_year', 'custom', 'none').optional(),
  compareStartDate: Joi.string().optional(),
  compareEndDate: Joi.string().optional(),
  groupBy: Joi.string().valid('hour', 'day', 'week', 'month', 'quarter', 'year').optional(),
  category: Joi.string().max(120).optional(),
  brand: Joi.string().max(120).optional(),
  productId: Joi.string().hex().length(24).optional(),
  customerId: Joi.string().hex().length(24).optional(),
  supplierId: Joi.string().hex().length(24).optional(),
  employeeId: Joi.string().hex().length(24).optional(),
  paymentMethod: Joi.string().valid('CASH', 'CARD', 'TRANSFER', 'CREDIT', 'MOBILE_MONEY', 'OTHER').optional(),
  status: Joi.string().max(40).optional(),
  channel: Joi.string().valid('POS', 'MOBILE', 'WEB', 'API').optional(),
  dimension: Joi.string()
    .valid(
      'product',
      'category',
      'brand',
      'variant',
      'customer',
      'customerGroup',
      'employee',
      'cashier',
      'salesperson',
      'store',
      'channel',
      'paymentMethod',
      'transactionType',
      'hour',
      'weekday',
    )
    .optional(),
  search: Joi.string().max(120).allow('').optional(),
  sortBy: Joi.string().max(60).optional(),
  sortOrder: Joi.string().valid('asc', 'desc').default('desc'),
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(500).default(50),
  offset: Joi.number().integer().min(0).optional(),
  format: Joi.string().valid('json', 'pdf', 'xlsx', 'csv').optional(),
}).unknown(true);

function validateQuery(schema = baseReportQuerySchema) {
  return (req, res, next) => {
    const { error, value } = schema.validate(req.query, {
      abortEarly: false,
      convert: true,
    });
    if (error) {
      return next(
        new AppError(
          `Invalid report query parameters: ${error.details.map((d) => d.message).join('; ')}`,
          400,
        ),
      );
    }
    req.validatedQuery = value;
    return next();
  };
}

module.exports = {
  baseReportQuerySchema,
  validateQuery,
};
