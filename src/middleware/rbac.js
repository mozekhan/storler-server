const { Roles, isBusinessOwnerRole } = require('../config/roles');
const { AUTH_DENIAL_CODES, denyWithDiagnostic } = require('../utils/authDiagnostics');

const canAssignRole = (callerRole, targetRole) => {
  // Business users can never assign platform-domain roles
  if (['PLATFORM_SUPER_ADMIN', 'PLATFORM_ADMIN'].includes(targetRole)) {
    return false;
  }

  if (isBusinessOwnerRole(callerRole)) {
    return Object.values(Roles).includes(targetRole);
  }

  // Cannot create or promote someone to Business Owner or legacy Super Admin
  if (targetRole === Roles.BUSINESS_OWNER || targetRole === Roles.SUPER_ADMIN) {
    return false;
  }

  if (callerRole === Roles.ADMIN) {
    return Object.values(Roles).includes(targetRole);
  }

  const managerRoles = [Roles.SALES_MANAGER, Roles.FINANCE_MANAGER, Roles.WAREHOUSE_MANAGER];
  if (managerRoles.includes(callerRole)) {
    return [Roles.SALES_ATTENDANT, Roles.FINANCE_CASHIER, Roles.WAREHOUSE_STAFF].includes(targetRole);
  }

  return false;
};

/**
 * Business RBAC permission check.
 * Accepts either an array of permissions or multiple string arguments.
 */
const rbacMiddleware = (...args) => {
  const flatPermissions = args.flat().filter(Boolean);

  return (req, res, next) => {
    const user = req.user;
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'User not authenticated',
      });
    }

    // Verified business owners (scoped strictly to req.businessMembership) hold full business permissions
    const isVerifiedOwner =
      req.businessMembership?.role === 'OWNER' ||
      (isBusinessOwnerRole(user.role) && Boolean(req.businessMembership));

    if (isVerifiedOwner || isBusinessOwnerRole(user.role)) {
      return next();
    }

    if (flatPermissions.length === 0) {
      return next();
    }

    const permissions = user.permissions || [];
    const hasPermission = flatPermissions.some((permission) =>
      permissions.includes(permission),
    );

    if (!hasPermission) {
      return denyWithDiagnostic(res, {
        status: 403,
        code: AUTH_DENIAL_CODES.MISSING_PERMISSION,
        message: 'Insufficient permissions for this action',
        req,
        details: { requiredPermissions: flatPermissions },
      });
    }

    return next();
  };
};

module.exports = rbacMiddleware;
module.exports.canAssignRole = canAssignRole;
