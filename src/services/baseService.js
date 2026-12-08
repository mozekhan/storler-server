// ============================================================
// services/baseService.js - Base service with common functionality
// ============================================================

const mongoose = require('mongoose');
const AuditLog = require('../models/AuditLog');
const Store = require('../models/Store');
const User = require('../models/User');
const { AppError } = require('../middleware/errorHandler');

function isObjectIdLike(val) {
  if (!val) return false;
  if (val instanceof mongoose.Types.ObjectId) return true;
  if (typeof val === 'string') return mongoose.Types.ObjectId.isValid(val);
  if (typeof val === 'object' && val._bsontype === 'ObjectId') return true;
  return false;
}

class BaseService {
  constructor() {
    this.auditLog = this.auditLog.bind(this);
  }

  /**
   * Unified audit logging - single source of truth.
   *
   * Supports both signatures:
   *   auditLog(actorId, actorRole, action, resourceType, resourceId, storeId, businessId, details, severity)
   *   auditLog(actorId, actorRole, action, resourceType, resourceId, storeId, details, severity)
   */
  async auditLog(
    actorId,
    actorRole,
    action,
    resourceType,
    resourceId,
    storeId,
    businessIdOrDetails,
    detailsOrSeverity,
    maybeSeverity = 'INFO'
  ) {
    try {
      let businessId = null;
      let details = {};
      let severity = 'INFO';

      if (isObjectIdLike(businessIdOrDetails)) {
        businessId = businessIdOrDetails;
        details = detailsOrSeverity || {};
        severity = maybeSeverity || 'INFO';
      } else {
        details = businessIdOrDetails || {};
        severity = typeof detailsOrSeverity === 'string' ? detailsOrSeverity : 'INFO';
        businessId =
          details?.businessId ||
          details?.after?.businessId ||
          details?.before?.businessId ||
          null;
      }

      const normalizedStoreId = storeId?._id || storeId || undefined;

      if (!businessId && normalizedStoreId) {
        const store = await Store.findById(normalizedStoreId).select('businessId').lean();
        businessId = store?.businessId || null;
      }

      if (!businessId && actorId) {
        const actor = await User.findById(actorId).select('currentBusinessId').lean();
        businessId = actor?.currentBusinessId || null;
      }

      if (!businessId) {
        console.warn('Skipping audit log: unable to resolve businessId', {
          action,
          resourceType,
          resourceId,
        });
        return null;
      }

      const auditLog = new AuditLog({
        actorId,
        actorRole: actorRole || 'SYSTEM',
        action,
        resourceType,
        resourceId,
        storeId: normalizedStoreId,
        businessId: businessId?._id || businessId,
        details: {
          before: details?.before || null,
          after: details?.after || null,
          metadata: details?.metadata || {}
        },
        severity
      });
      await auditLog.save();
      return auditLog;
    } catch (error) {
      console.error('Failed to create audit log:', error);
      // Don't throw - audit logging shouldn't break the main flow
    }
  }

  /**
   * Get user from request object
   */
  getUserFromReq(req) {
    return {
      id: req.user?._id,
      role: req.user?.role,
      storeId: req.user?.storeId,
      ip: req.ip,
      userAgent: req.headers?.['user-agent']
    };
  }

  /**
   * Build metadata from request
   */
  buildMetadata(req, additional = {}) {
    return {
      ipAddress: req.ip,
      userAgent: req.headers?.['user-agent'],
      ...additional
    };
  }

  /**
   * Check if user has access to a store
   */
  hasStoreAccess(user, storeId) {
    if (user.role === 'BUSINESS_OWNER' || user.role === 'SUPER_ADMIN') return true;
    return user.storeId?.toString() === storeId?.toString();
  }

  /**
   * Sanitize input
   */
  sanitize(input) {
    if (typeof input !== 'string') return input;
    return input.trim().replace(/[<>]/g, '');
  }
}

module.exports = BaseService;
