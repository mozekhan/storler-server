// ✅ Round 6 #9 / 14 #5: prevent role escalation.
// Call this from any route that mutates a user's role.
const canAssignRole = (callerRole, targetRole) => {
  if (callerRole === 'SUPER_ADMIN') return true;
  // No one but SUPER_ADMIN can create or assign SUPER_ADMIN
  if (targetRole === 'SUPER_ADMIN') return false;
  // Admins can assign any non-SUPER_ADMIN role
  if (callerRole === 'ADMIN') return true;
  // Managers can only assign staff-level roles
  const managerRoles = ['SALES_MANAGER', 'FINANCE_MANAGER', 'WAREHOUSE_MANAGER'];
  if (managerRoles.includes(callerRole)) {
    return ['SALES_ATTENDANT', 'FINANCE_CASHIER', 'WAREHOUSE_STAFF'].includes(targetRole);
  }
  return false;
};


const rbacMiddleware = (requiredPermissions = []) => {
  return (req, res, next) => {
    const user = req.user;

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "User not authenticated",
      });
    }

    // Super Admin bypasses permission checks
    if (user.role === "SUPER_ADMIN") {
      return next();
    }

    const permissions = user.permissions || [];

    // User needs ANY of the required permissions
    const hasPermission = requiredPermissions.some(permission =>
      permissions.includes(permission)
    );

    if (!hasPermission) {
      return res.status(403).json({
        success: false,
        message: "Insufficient permissions",
      });
    }

    next();
  };
};

module.exports = rbacMiddleware;
module.exports.canAssignRole = canAssignRole;