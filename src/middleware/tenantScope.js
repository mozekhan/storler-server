// middleware/tenantScope.js
//
// Resolves and strictly enforces req.businessId for every authenticated business user.
// No business role (including BUSINESS_OWNER or legacy SUPER_ADMIN) is allowed to
// bypass tenant membership verification.

const Business = require('../models/Business');
const BusinessMembership = require('../models/BusinessMembership');
const { Roles, RolePermissions, isBusinessOwnerRole } = require('../config/roles');
const { AUTH_DENIAL_CODES, denyWithDiagnostic } = require('../utils/authDiagnostics');
const { enforceReadOnlyWhenExpired } = require('./subscription');

module.exports = async function tenantScope(req, res, next) {
  if (!req.user) return next();

  try {
    const requested =
      req.query.businessId ||
      req.body?.businessId ||
      req.headers['x-business-id'] ||
      null;

    let businessId = requested;

    if (!businessId) {
      let membership = await BusinessMembership.findOne({
        userId: req.user._id,
        status: 'ACTIVE',
        role: 'OWNER',
      }).select('businessId role');

      if (!membership) {
        membership = await BusinessMembership.findOne({
          userId: req.user._id,
          status: 'ACTIVE',
        })
          .sort({ createdAt: 1 })
          .select('businessId role');
      }

      if (membership) {
        businessId = membership.businessId;
      } else if (req.user.currentBusinessId) {
        businessId = req.user.currentBusinessId?._id || req.user.currentBusinessId;
      } else {
        // Fallback: check authoritative Business.ownerId if legacy owner lacks membership
        const ownedBiz = await Business.findOne({
          ownerId: req.user._id,
          isActive: true,
        })
          .select('_id')
          .lean();
        if (ownedBiz) {
          businessId = ownedBiz._id;
        } else {
          return denyWithDiagnostic(res, {
            status: 403,
            code: AUTH_DENIAL_CODES.BUSINESS_ACCESS_DENIED,
            message: 'No active business membership found',
            req,
          });
        }
      }
    }

    // Confirm target business exists and verify ACTIVE membership in parallel (.lean() when supported)
    const runLean = (q) => (q && typeof q.lean === 'function' ? q.lean() : q);
    const [business, initialMembership] = await Promise.all([
      runLean(
        Business.findOne({
          _id: businessId,
          isActive: true,
        }).select('_id name slug currency timezone ownerId'),
      ),
      runLean(
        BusinessMembership.findOne({
          userId: req.user._id,
          businessId,
          status: 'ACTIVE',
        }),
      ),
    ]);

    if (!business) {
      return denyWithDiagnostic(res, {
        status: 404,
        code: AUTH_DENIAL_CODES.BUSINESS_CONTEXT_MISSING,
        message: 'Business not found or inactive',
        req,
        details: { requestedBusinessId: String(businessId) },
      });
    }

    let membership = initialMembership;

    // Safe self-heal ONLY when User is the authoritative ownerId on the Business document
    if (!membership && business.ownerId && String(business.ownerId) === String(req.user._id)) {
      membership = await runLean(
        BusinessMembership.findOneAndUpdate(
          { businessId: business._id, userId: req.user._id },
          {
            $set: { status: 'ACTIVE', role: 'OWNER', legacyRole: Roles.BUSINESS_OWNER },
            $setOnInsert: { storeAccess: [], joinedAt: new Date() },
          },
          { upsert: true, new: true },
        ),
      );
    }

    if (!membership) {
      return denyWithDiagnostic(res, {
        status: 403,
        code: AUTH_DENIAL_CODES.BUSINESS_ACCESS_DENIED,
        message: 'You do not have access to this business',
        req,
        details: { requestedBusinessId: String(business._id) },
      });
    }

    req.businessId = business._id;
    req.business = business;
    req.businessMembership = membership;

    // Effective role & permissions scoped strictly to this verified business membership
    const effectiveRole =
      membership.role === 'OWNER'
        ? Roles.BUSINESS_OWNER
        : membership.legacyRole ||
          (membership.role === 'ADMIN' ? Roles.ADMIN : req.user.role);

    const rolePerms = RolePermissions[effectiveRole] || RolePermissions[req.user.role] || [];
    const ownerPerms = isBusinessOwnerRole(req.user.role) || membership.role === 'OWNER'
      ? RolePermissions[Roles.BUSINESS_OWNER] || []
      : [];
    const customPerms = Array.isArray(membership.permissions) ? membership.permissions : [];

    req.user.businessId = business._id;
    req.user.effectiveBusinessRole = effectiveRole;
    req.user.permissions = Array.from(
      new Set([...(req.user.permissions || []), ...rolePerms, ...ownerPerms, ...customPerms]),
    );

    return enforceReadOnlyWhenExpired(req, res, next);
  } catch (error) {
    console.error('[tenantScope] resolution failed:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to resolve business context',
    });
  }
};
