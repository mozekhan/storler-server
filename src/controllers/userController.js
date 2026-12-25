// ============================================================
// controllers/userController.js - User management controller
// ============================================================

const User = require('../models/User');
const Store = require('../models/Store');
const BusinessMembership = require('../models/BusinessMembership');
const AuditLog = require('../models/AuditLog');
const SecurityConfig = require('../config/security');
const { AppError } = require('../middleware/errorHandler');
const StoreService = require('../services/storeService');
const { isBusinessOwnerRole } = require('../config/roles');

/**
 * Create user - ENHANCED with store assignment logic
 */
// exports.createUser = async (req, res) => {
//   try {
//     const {
//       firstName,
//       lastName,
//       email,
//       password,
//       phone,
//       role,
//       storeId,
//       permissions
//     } = req.body;

//     // Check if email already exists
//     const existingUser = await User.findOne({ email });
//     if (existingUser) {
//       return res.status(400).json({
//         success: false,
//         message: 'User with this email already exists'
//       });
//     }

//     // Validate password strength
//     const passwordValidation = SecurityConfig.validatePasswordStrength(password);
//     if (!passwordValidation.valid) {
//       return res.status(400).json({
//         success: false,
//         message: passwordValidation.message
//       });
//     }

//     let assignedStoreId = storeId;

//     // Store assignment logic
//     if (role === 'SUPER_ADMIN') {
//       // Super admin doesn't need a store
//       assignedStoreId = null;
//     } else {
//       // If no storeId provided, try to find the only active store
//       if (!assignedStoreId) {
//         const stores = await Store.find({ isActive: true });
//         if (stores.length === 0) {
//           return res.status(400).json({
//             success: false,
//             message: 'No active stores available. Please create a store first.'
//           });
//         }
//         if (stores.length === 1) {
//           // Only one store exists, assign to it
//           assignedStoreId = stores[0]._id;
//         } else {
//           return res.status(400).json({
//             success: false,
//             message: 'Multiple stores available. Please specify a store.'
//           });
//         }
//       } else {
//         // Validate the provided store exists and is active
//         const store = await Store.findOne({ _id: assignedStoreId, isActive: true });
//         if (!store) {
//           return res.status(404).json({
//             success: false,
//             message: 'Store not found or inactive'
//           });
//         }
//       }
//     }

//     // Check permission to create this role
//     if (req.user.role !== 'SUPER_ADMIN') {
//       const roleHierarchy = {
//         'ADMIN': ['SALES_MANAGER', 'SALES_ATTENDANT', 'FINANCE_MANAGER', 'FINANCE_CASHIER', 'WAREHOUSE_MANAGER', 'WAREHOUSE_STAFF'],
//         'SALES_MANAGER': ['SALES_ATTENDANT'],
//         'FINANCE_MANAGER': ['FINANCE_CASHIER'],
//         'WAREHOUSE_MANAGER': ['WAREHOUSE_STAFF']
//       };
      
//       const allowedRoles = roleHierarchy[req.user.role] || [];
//       if (!allowedRoles.includes(role) && req.user.role !== 'SUPER_ADMIN') {
//         return res.status(403).json({
//           success: false,
//           message: `You don't have permission to create users with role ${role}`
//         });
//       }

//       // Non-super admin can only create users in their store
//       if (assignedStoreId && assignedStoreId.toString() !== req.user.storeId?.toString()) {
//         return res.status(403).json({
//           success: false,
//           message: 'You can only create users in your own store'
//         });
//       }
//     }

//     // Build user data
//     const userData = {
//       firstName: SecurityConfig.sanitizeInput(firstName),
//       lastName: SecurityConfig.sanitizeInput(lastName),
//       email: email.toLowerCase(),
//       password,
//       phone: SecurityConfig.sanitizeInput(phone),
//       role,
//       isActive: true,
//       permissions: permissions || [],
//       currentStoreId: assignedStoreId
//     };

//     // Only set storeId for non-super admin
//     if (role !== 'SUPER_ADMIN') {
//       userData.storeId = assignedStoreId;
//     }

//     // For super admin, set assignedStores to all stores or specific ones
//     if (role === 'SUPER_ADMIN') {
//       // Super admin has access to all stores
//       const allStores = await Store.find({ isActive: true }).select('_id');
//       userData.assignedStores = allStores.map(s => s._id);
//     }

//     const user = new User(userData);
//     await user.save();

//     // Log audit
//     await AuditLog.create({
//       actorId: req.user._id,
//       actorRole: req.user.role,
//       action: 'CREATE',
//       resourceType: 'User',
//       resourceId: user._id,
//       storeId: assignedStoreId,
//       details: {
//         after: {
//           firstName: user.firstName,
//           lastName: user.lastName,
//           email: user.email,
//           role: user.role,
//           storeId: user.storeId,
//           currentStoreId: user.currentStoreId
//         },
//         metadata: {
//           ipAddress: req.ip,
//           userAgent: req.headers['user-agent']
//         }
//       },
//       severity: 'INFO'
//     });

//     const userResponse = user.toObject();
//     delete userResponse.password;
//     delete userResponse.refreshToken;

//     res.status(201).json({
//       success: true,
//       data: userResponse,
//       message: `User created successfully${assignedStoreId ? ' and assigned to store' : ''}`
//     });
//   } catch (error) {
//     res.status(error.statusCode || 500).json({
//       success: false,
//       message: error.message
//     });
//   }
// };

// controllers/userController.js - createUser method

// Per-business serialization queue to prevent concurrent staff-creation race conditions
const staffCreateLocks = new Map();
function withStaffCreateLock(businessId, task) {
  const key = String(businessId || 'global');
  const prev = staffCreateLocks.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(task);
  staffCreateLocks.set(key, next);
  next.finally(() => {
    if (staffCreateLocks.get(key) === next) staffCreateLocks.delete(key);
  });
  return next;
}

exports.createUser = async (req, res) => {
  return withStaffCreateLock(req.businessId, async () => {
  try {
    // Re-verify staff limit inside the per-business lock to prevent parallel requests exceeding Basic's 3-staff cap
    if (req.businessId) {
      const SubscriptionService = require('../services/subscriptionService');
      try {
        await SubscriptionService.checkLimit(req.businessId, 'staff');
      } catch (limitErr) {
        return res.status(limitErr.statusCode || 403).json({
          success: false,
          code: limitErr.errorCode || 'LIMIT_EXCEEDED',
          category: 'SUBSCRIPTION',
          message: limitErr.message,
          details: limitErr.details || {},
        });
      }
    }

    const {
      firstName,
      lastName,
      email,
      password,
      phone,
      role,
      storeId,
      permissions
    } = req.body;

    // Check if email already exists
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: 'User with this email already exists'
      });
    }

    // Validate password strength
    const passwordValidation = SecurityConfig.validatePasswordStrength(password);
    if (!passwordValidation.valid) {
      return res.status(400).json({
        success: false,
        message: passwordValidation.message
      });
    }

    let assignedStoreId = null;
    let assignedStores = [];

    const businessFilter = req.businessId ? { businessId: req.businessId } : {};

    // Business owners get all active stores strictly within this business
    if (isBusinessOwnerRole(role)) {
      const allStores = await Store.find({ isActive: true, ...businessFilter }).select('_id');
      assignedStores = allStores.map(s => s._id);
      assignedStoreId = null;
    } else {
      if (!storeId) {
        const stores = await Store.find({ isActive: true, ...businessFilter });
        if (stores.length === 0) {
          return res.status(400).json({
            success: false,
            message: 'No active stores available. Please create a store first.'
          });
        }
        if (stores.length === 1) {
          assignedStoreId = stores[0]._id;
        } else {
          return res.status(400).json({
            success: false,
            message: 'Multiple stores available. Please specify a store.'
          });
        }
      } else {
        const store = await Store.findOne({ _id: storeId, isActive: true, ...businessFilter });
        if (!store) {
          return res.status(404).json({
            success: false,
            message: 'Store not found in active business or inactive'
          });
        }
        assignedStoreId = storeId;
      }
    }

    // Check permission to create this role (only BUSINESS_OWNER and Store ADMIN hold user:create)
    const callerRole = req.user.effectiveBusinessRole || req.user.role;
    const isVerifiedOwner = req.businessMembership
      ? req.businessMembership.role === 'OWNER'
      : isBusinessOwnerRole(callerRole);

    if (!isVerifiedOwner) {
      const roleHierarchy = {
        'ADMIN': ['SALES_MANAGER', 'SALES_ATTENDANT', 'FINANCE_MANAGER', 'FINANCE_CASHIER', 'WAREHOUSE_MANAGER', 'WAREHOUSE_STAFF'],
      };

      const allowedRoles = roleHierarchy[callerRole] || [];
      if (!allowedRoles.includes(role)) {
        return res.status(403).json({
          success: false,
          code: 'MISSING_PERMISSION',
          message: `You don't have permission to create users with role ${role}`
        });
      }

      // Non-owner admins/managers can only create users in their assigned store
      if (assignedStoreId && req.user.storeId && assignedStoreId.toString() !== req.user.storeId?.toString()) {
        return res.status(403).json({
          success: false,
          code: 'STORE_ACCESS_DENIED',
          message: 'You can only create users in your own store'
        });
      }
    }

    // Build user data
    const userData = {
      firstName: SecurityConfig.sanitizeInput(firstName),
      lastName: SecurityConfig.sanitizeInput(lastName),
      email: email.toLowerCase(),
      password,
      phone: SecurityConfig.sanitizeInput(phone),
      role,
      currentBusinessId: req.businessId || undefined,
      isActive: true,
      permissions: permissions || [],
    };

    if (!isBusinessOwnerRole(role)) {
      userData.storeId = assignedStoreId;
      userData.currentStoreId = assignedStoreId;
    } else {
      userData.assignedStores = assignedStores;
      userData.currentStoreId = assignedStores.length > 0 ? assignedStores[0] : null;
    }

    const user = new User(userData);
    await user.save();

    // Ensure staff/user is immediately bound to the active business via BusinessMembership
    if (req.businessId) {
      const membershipRole = isBusinessOwnerRole(role)
        ? 'OWNER'
        : role === 'ADMIN'
        ? 'ADMIN'
        : ['SALES_MANAGER', 'FINANCE_MANAGER', 'WAREHOUSE_MANAGER'].includes(role)
        ? 'MANAGER'
        : 'STAFF';
      await BusinessMembership.findOneAndUpdate(
        { businessId: req.businessId, userId: user._id },
        {
          $setOnInsert: {
            role: membershipRole,
            legacyRole: role,
            storeAccess: assignedStoreId ? [assignedStoreId] : [],
            permissions: permissions || [],
            status: 'ACTIVE',
            invitedBy: req.user._id,
            joinedAt: new Date(),
          },
        },
        { upsert: true, new: true },
      ).catch(() => {});
    }

    // Log audit
    await AuditLog.create({
      businessId: req.businessId || user.businessId || req.user?.currentBusinessId || req.user?.businessId,
      actorId: req.user._id,
      actorRole: req.user.role,
      action: 'CREATE',
      resourceType: 'User',
      resourceId: user._id,
      storeId: assignedStoreId,
      details: {
        after: {
          firstName: user.firstName,
          lastName: user.lastName,
          email: user.email,
          role: user.role,
          storeId: user.storeId || null,
          currentStoreId: user.currentStoreId,
          assignedStoresCount: user.assignedStores?.length || 0
        },
        metadata: {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent']
        }
      },
      severity: 'INFO'
    });

    const userResponse = user.toObject();
    delete userResponse.password;
    delete userResponse.refreshToken;

    res.status(201).json({
      success: true,
      data: userResponse,
      message: `User created successfully${role === 'SUPER_ADMIN' ? ' with access to all stores' : ` and assigned to store`}`
    });

    try {
      const RealtimeSyncService = require('../services/realtimeSyncService');
      RealtimeSyncService.emitBusinessEvent({
        event: 'staff.created',
        entity: 'Staff',
        entityId: userResponse._id,
        businessId: req.businessId,
        storeId: assignedStoreId,
        actorId: req.user._id,
      });
    } catch (_) {}
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message
    });
  }
  });
};

/**
 * Get users list - STORE SPECIFIC
 */
exports.getUsers = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 20,
      role,
      storeId,
      isActive,
      search
    } = req.query;

    const BusinessMembership = require('../models/BusinessMembership');
    const query = {};

    // Strict tenant isolation: only return users who belong to the active business
    if (req.businessId) {
      const memberUserIds = await BusinessMembership.find({
        businessId: req.businessId,
      }).distinct('userId');
      query._id = { $in: memberUserIds };
    }

    const effectiveRole = req.user.effectiveBusinessRole || req.user.role;
    const isOwner =
      req.businessMembership?.role === 'OWNER' ||
      ['SUPER_ADMIN', 'BUSINESS_OWNER'].includes(effectiveRole);

    if (!isOwner) {
      // Non-owner can only see users in their active store
      if (req.activeStoreId) {
        query.storeId = req.activeStoreId;
      }
      if (effectiveRole !== 'ADMIN' && req.businessMembership?.role !== 'ADMIN') {
        query.role = { $ne: 'ADMIN' };
      }
    } else if (storeId && String(storeId).toLowerCase() !== 'all') {
      // Business Owner can filter by store
      query.storeId = storeId;
    }

    if (role) query.role = role;
    if (isActive !== undefined) query.isActive = isActive === 'true';

    if (search) {
      const escaped = String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      query.$or = [
        { firstName: { $regex: escaped, $options: 'i' } },
        { lastName: { $regex: escaped, $options: 'i' } },
        { email: { $regex: escaped, $options: 'i' } }
      ];
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [users, total] = await Promise.all([
      User.find(query)
        .populate('storeId', 'name code')
        .populate('currentStoreId', 'name code')
        .select('-password -refreshToken')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit)),
      User.countDocuments(query)
    ]);

    res.json({
      success: true,
      data: {
        users,
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total,
          pages: Math.ceil(total / parseInt(limit))
        }
      }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Get user by ID - TENANT & STORE SPECIFIC
 */
exports.getUserById = async (req, res) => {
  try {
    const { id } = req.params;

    // Strict tenant isolation: verify target user belongs to the active business
    if (req.businessId) {
      const BusinessMembership = require('../models/BusinessMembership');
      const targetMembership = await BusinessMembership.findOne({
        businessId: req.businessId,
        userId: id,
      }).lean();
      if (!targetMembership) {
        return res.status(404).json({
          success: false,
          message: 'User not found'
        });
      }
    }

    const user = await User.findById(id)
      .populate('storeId', 'name code')
      .populate('currentStoreId', 'name code')
      .populate('assignedStores', 'name code')
      .select('-password -refreshToken');

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    const effectiveRole = req.user.effectiveBusinessRole || req.user.role;
    const isOwner =
      req.businessMembership?.role === 'OWNER' ||
      ['SUPER_ADMIN', 'BUSINESS_OWNER'].includes(effectiveRole);

    // Check store access for non-owners
    if (!isOwner) {
      if (user.storeId && req.activeStoreId && user.storeId._id.toString() !== req.activeStoreId.toString()) {
        return res.status(403).json({
          success: false,
          message: 'Access denied'
        });
      }
      if (user.role === 'ADMIN' && effectiveRole !== 'ADMIN' && req.businessMembership?.role !== 'ADMIN') {
        return res.status(403).json({
          success: false,
          message: 'Access denied'
        });
      }
    }

    res.json({
      success: true,
      data: user
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Update user - ENHANCED
 */
// exports.updateUser = async (req, res) => {
//   try {
//     const { id } = req.params;
//     const updates = req.body;

//     const user = await User.findById(id);
//     if (!user) {
//       return res.status(404).json({
//         success: false,
//         message: 'User not found'
//       });
//     }

//     // Check access
//     if (req.user.role === 'ADMIN' && user.role === 'SUPER_ADMIN') {
//       return res.status(403).json({
//         success: false,
//         message: 'Cannot modify super admin'
//       });
//     }

//     if (req.user.role !== 'SUPER_ADMIN') {
//       if (user.storeId && user.storeId.toString() !== req.user.storeId.toString()) {
//         return res.status(403).json({
//           success: false,
//           message: 'Access denied'
//         });
//       }
//       if (user.role === 'ADMIN' && req.user.role !== 'ADMIN') {
//         return res.status(403).json({
//           success: false,
//           message: 'Access denied'
//         });
//       }
//     }

//     const before = user.toObject();

//     // Update allowed fields
//     const allowedUpdates = ['firstName', 'lastName', 'phone', 'isActive', 'permissions', 'currentStoreId'];
//     allowedUpdates.forEach(field => {
//       if (updates[field] !== undefined) {
//         if (field === 'firstName' || field === 'lastName' || field === 'phone') {
//           user[field] = SecurityConfig.sanitizeInput(updates[field]);
//         } else {
//           user[field] = updates[field];
//         }
//       }
//     });

//     // Role update only for super admin
//     if (req.user.role === 'SUPER_ADMIN' && updates.role) {
//       user.role = updates.role;
//       // If role changes, update storeId logic
//       if (updates.role === 'SUPER_ADMIN') {
//         user.storeId = undefined;
//         // Assign all stores
//         const allStores = await Store.find({ isActive: true }).select('_id');
//         user.assignedStores = allStores.map(s => s._id);
//       } else if (!user.storeId) {
//         // If moving from super admin to staff, need a store
//         const stores = await Store.find({ isActive: true });
//         if (stores.length === 0) {
//           return res.status(400).json({
//             success: false,
//             message: 'No active stores available'
//           });
//         }
//         if (stores.length === 1) {
//           user.storeId = stores[0]._id;
//           user.currentStoreId = stores[0]._id;
//         } else {
//           // Need to specify store
//           if (updates.storeId) {
//             user.storeId = updates.storeId;
//             user.currentStoreId = updates.storeId;
//           } else {
//             return res.status(400).json({
//               success: false,
//               message: 'Multiple stores available. Please specify a store.'
//             });
//           }
//         }
//       }
//     }

//     // Store update only for super admin
//     if (req.user.role === 'SUPER_ADMIN' && updates.storeId && user.role !== 'SUPER_ADMIN') {
//       const store = await Store.findById(updates.storeId);
//       if (!store) {
//         return res.status(404).json({
//           success: false,
//           message: 'Store not found'
//         });
//       }
//       user.storeId = updates.storeId;
//       if (!updates.currentStoreId) {
//         user.currentStoreId = updates.storeId;
//       }
//     }

//     // Validate currentStoreId
//     if (updates.currentStoreId && user.role !== 'SUPER_ADMIN') {
//       const store = await Store.findById(updates.currentStoreId);
//       if (!store || !store.isActive) {
//         return res.status(404).json({
//           success: false,
//           message: 'Store not found or inactive'
//         });
//       }
//       // Ensure user has access to this store
//       if (user.storeId && user.storeId.toString() !== updates.currentStoreId.toString()) {
//         return res.status(403).json({
//           success: false,
//           message: 'User does not have access to this store'
//         });
//       }
//     }

//     await user.save();

//     // Log audit
//     await AuditLog.create({
//       actorId: req.user._id,
//       actorRole: req.user.role,
//       action: 'UPDATE',
//       resourceType: 'User',
//       resourceId: user._id,
//       storeId: user.storeId,
//       details: {
//         before: {
//           firstName: before.firstName,
//           lastName: before.lastName,
//           email: before.email,
//           role: before.role,
//           storeId: before.storeId,
//           isActive: before.isActive
//         },
//         after: {
//           firstName: user.firstName,
//           lastName: user.lastName,
//           role: user.role,
//           storeId: user.storeId,
//           currentStoreId: user.currentStoreId,
//           isActive: user.isActive
//         },
//         metadata: {
//           ipAddress: req.ip,
//           userAgent: req.headers['user-agent']
//         }
//       }
//     });

//     const userResponse = user.toObject();
//     delete userResponse.password;
//     delete userResponse.refreshToken;

//     res.json({
//       success: true,
//       data: userResponse
//     });
//   } catch (error) {
//     res.status(500).json({
//       success: false,
//       message: error.message
//     });
//   }
// };


// controllers/userController.js - updateUser method

exports.updateUser = async (req, res) => {
  try {
    const { id } = req.params;
    const updates = req.body;

    const user = await User.findById(id);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    // Check access
    if (req.user.role === 'ADMIN' && user.role === 'SUPER_ADMIN') {
      return res.status(403).json({
        success: false,
        message: 'Cannot modify super admin'
      });
    }

    if (req.user.role !== 'SUPER_ADMIN') {
      if (user.storeId && user.storeId.toString() !== req.activeStoreId.toString()) {
      // req.user.storeId.toString()) {
        return res.status(403).json({
          success: false,
          message: 'Access denied'
        });
      }
      if (user.role === 'ADMIN' && req.user.role !== 'ADMIN') {
        return res.status(403).json({
          success: false,
          message: 'Access denied'
        });
      }
    }

    const before = user.toObject();

    // Update allowed fields
    const allowedUpdates = ['firstName', 'lastName', 'phone', 'isActive', 'permissions', 'currentStoreId'];
    allowedUpdates.forEach(field => {
      if (updates[field] !== undefined) {
        if (field === 'firstName' || field === 'lastName' || field === 'phone') {
          user[field] = SecurityConfig.sanitizeInput(updates[field]);
        } else {
          user[field] = updates[field];
        }
      }
    });

    // ✅ FIX: Role update only for super admin
    if (req.user.role === 'SUPER_ADMIN' && updates.role) {
      const oldRole = user.role;
      user.role = updates.role;
      
      // If changing from SUPER_ADMIN to another role
      if (oldRole === 'SUPER_ADMIN' && updates.role !== 'SUPER_ADMIN') {
        // Need to assign a store
        const storeId = updates.storeId;
        if (!storeId) {
          const stores = await Store.find({ isActive: true });
          if (stores.length === 0) {
            return res.status(400).json({
              success: false,
              message: 'No active stores available'
            });
          }
          if (stores.length === 1) {
            user.storeId = stores[0]._id;
            user.currentStoreId = stores[0]._id;
          } else {
            return res.status(400).json({
              success: false,
              message: 'Multiple stores available. Please specify a store.'
            });
          }
        } else {
          const store = await Store.findById(storeId);
          if (!store) {
            return res.status(404).json({
              success: false,
              message: 'Store not found'
            });
          }
          user.storeId = storeId;
          user.currentStoreId = storeId;
        }
        // Clear assigned stores for non-super admin
        user.assignedStores = [];
      }
      
      // If changing to SUPER_ADMIN
      if (updates.role === 'SUPER_ADMIN' && oldRole !== 'SUPER_ADMIN') {
        // Clear storeId and assign all stores
        user.storeId = undefined;
        const allStores = await Store.find({ isActive: true }).select('_id');
        user.assignedStores = allStores.map(s => s._id);
        user.currentStoreId = allStores.length > 0 ? allStores[0]._id : null;
      }
    }

    // ✅ FIX: Store update only for super admin when user is not super admin
    if (req.user.role === 'SUPER_ADMIN' && updates.storeId && user.role !== 'SUPER_ADMIN') {
      const store = await Store.findById(updates.storeId);
      if (!store) {
        return res.status(404).json({
          success: false,
          message: 'Store not found'
        });
      }
      user.storeId = updates.storeId;
      if (!updates.currentStoreId) {
        user.currentStoreId = updates.storeId;
      }
    }

    // ✅ FIX: For super admin, update assigned stores if needed
    if (req.user.role === 'SUPER_ADMIN' && user.role === 'SUPER_ADMIN' && updates.assignedStores) {
      // Validate all stores exist
      const stores = await Store.find({ _id: { $in: updates.assignedStores }, isActive: true });
      if (stores.length !== updates.assignedStores.length) {
        return res.status(400).json({
          success: false,
          message: 'One or more stores not found or inactive'
        });
      }
      user.assignedStores = updates.assignedStores;
    }

    // Validate currentStoreId
    if (updates.currentStoreId) {
      const store = await Store.findById(updates.currentStoreId);
      if (!store || !store.isActive) {
        return res.status(404).json({
          success: false,
          message: 'Store not found or inactive'
        });
      }
      
      // Ensure user has access to this store
      if (user.role === 'SUPER_ADMIN') {
        // Super admin has access to all stores
        // Check if the store is in assignedStores or is active
        const hasAccess = user.assignedStores.some(s => s.toString() === updates.currentStoreId.toString());
        if (!hasAccess) {
          // If not in assignedStores, add it
          const storeExists = await Store.findById(updates.currentStoreId);
          if (storeExists && storeExists.isActive) {
            user.assignedStores.push(updates.currentStoreId);
          } else {
            return res.status(403).json({
              success: false,
              message: 'User does not have access to this store'
            });
          }
        }
      } else if (user.storeId && user.storeId.toString() !== updates.currentStoreId.toString()) {
        return res.status(403).json({
          success: false,
          message: 'User does not have access to this store'
        });
      }
    }

    await user.save();

    // Log audit
    await AuditLog.create({
      businessId: req.businessId || user.businessId || req.user?.currentBusinessId || req.user?.businessId,
      actorId: req.user._id,
      actorRole: req.user.role,
      action: 'UPDATE',
      resourceType: 'User',
      resourceId: user._id,
      storeId: user.storeId,
      details: {
        before: {
          firstName: before.firstName,
          lastName: before.lastName,
          email: before.email,
          role: before.role,
          storeId: before.storeId,
          isActive: before.isActive,
          assignedStoresCount: before.assignedStores?.length || 0
        },
        after: {
          firstName: user.firstName,
          lastName: user.lastName,
          role: user.role,
          storeId: user.storeId || null,
          currentStoreId: user.currentStoreId,
          isActive: user.isActive,
          assignedStoresCount: user.assignedStores?.length || 0
        },
        metadata: {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent']
        }
      }
    });

    const userResponse = user.toObject();
    delete userResponse.password;
    delete userResponse.refreshToken;

    res.json({
      success: true,
      data: userResponse
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Delete (deactivate) user
 */
exports.deleteUser = async (req, res) => {
  try {
    const { id } = req.params;

    const user = await User.findById(id);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    if (user.role === 'SUPER_ADMIN') {
      return res.status(403).json({
        success: false,
        message: 'Cannot delete super admin'
      });
    }

    if (user._id.toString() === req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Cannot delete your own account'
      });
    }

    if (req.user.role !== 'SUPER_ADMIN') {
      if (user.storeId && user.storeId.toString() !== req.activeStoreId.toString()) {
      // req.user.storeId.toString()) {
        return res.status(403).json({
          success: false,
          message: 'Access denied'
        });
      }
      if (user.role === 'ADMIN' && req.user.role !== 'ADMIN') {
        return res.status(403).json({
          success: false,
          message: 'Access denied'
        });
      }
    }

    if (req.query?.permanent === 'true') {
      return exports.permanentlyDeleteUser(req, res);
    }

    const before = user.toObject();
    user.isActive = false;
    await user.save();

    // Sync BusinessMembership status so deactivated staff immediately free up plan staff slots
    try {
      const BusinessMembership = require('../models/BusinessMembership');
      const targetBizId = req.businessId || user.businessId || req.user?.currentBusinessId || req.user?.businessId;
      await BusinessMembership.updateMany(
        {
          userId: user._id,
          ...(targetBizId ? { businessId: targetBizId } : {}),
          role: { $ne: 'OWNER' },
        },
        { $set: { status: 'SUSPENDED' } },
      );
    } catch (_) {}

    await AuditLog.create({
      businessId: req.businessId || user.businessId || req.user?.currentBusinessId || req.user?.businessId,
      actorId: req.user._id,
      actorRole: req.user.role,
      action: 'DELETE',
      resourceType: 'User',
      resourceId: user._id,
      storeId: user.storeId,
      details: {
        before: { firstName: before.firstName, lastName: before.lastName, email: before.email },
        after: { isActive: false },
        metadata: {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent']
        }
      },
      severity: 'WARNING'
    });

    res.json({
      success: true,
      message: 'User deactivated successfully'
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Permanently delete a staff member while preserving financial/audit referential integrity.
 * Removes business membership, revokes sessions/push tokens, anonymizes personal identifiers,
 * and marks deletedAt so the email can be re-used later if needed.
 * DELETE /api/users/:id/permanent  |  DELETE /api/users/:id?permanent=true  |  DELETE /api/enterprise/staff/:id
 */
exports.permanentlyDeleteUser = async (req, res, next) => {
  try {
    const { id } = req.params;
    const BusinessMembership = require('../models/BusinessMembership');

    const user = await User.findById(id);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'Staff member not found',
      });
    }

    if (user._id.toString() === req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'You cannot delete your own account from staff management',
      });
    }

    if (user.role === 'SUPER_ADMIN' || user.role === 'BUSINESS_OWNER') {
      return res.status(403).json({
        success: false,
        message: 'Business owners and super admins cannot be deleted as staff',
      });
    }

    // Strict tenant isolation: ensure target staff belongs to req.businessId
    const bizId = req.businessId ? String(req.businessId) : null;
    if (bizId) {
      const membership = await BusinessMembership.findOne({
        businessId: req.businessId,
        userId: user._id,
      }).lean();
      const userBiz = String(user.businessId || user.currentBusinessId || '');
      if (!membership && userBiz !== bizId) {
        return res.status(403).json({
          success: false,
          code: 'BUSINESS_ACCESS_DENIED',
          message: 'Access denied across business boundaries',
        });
      }
    }

    const isOwner =
      req.user.role === 'SUPER_ADMIN' ||
      req.user.role === 'BUSINESS_OWNER' ||
      req.businessMembership?.role === 'OWNER';

    if (!isOwner) {
      if (user.storeId && req.activeStoreId && user.storeId.toString() !== req.activeStoreId.toString()) {
        return res.status(403).json({
          success: false,
          message: 'Access denied',
        });
      }
      if (user.role === 'ADMIN' && req.user.role !== 'ADMIN') {
        return res.status(403).json({
          success: false,
          message: 'Only business owners or admins can delete administrators',
        });
      }
    }

    const before = {
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      role: user.role,
    };

    // Remove membership in this business
    if (req.businessId) {
      await BusinessMembership.deleteMany({
        businessId: req.businessId,
        userId: user._id,
      });
    }

    // If user still has active memberships in other businesses, keep their user doc intact
    // and just detach this business; otherwise soft-delete & anonymize the staff account.
    const remainingMemberships = await BusinessMembership.countDocuments({
      userId: user._id,
      status: 'ACTIVE',
    });

    if (remainingMemberships === 0) {
      user.isActive = false;
      user.deletedAt = new Date();
      user.deletionReason = `Deleted by ${req.user.email || req.user._id}`;
      user.refreshToken = null;
      user.email = `deleted_staff_${user._id}_${Date.now()}@deleted.storler.local`;
      user.phone = '';
      user.twoFactorEnabled = false;
      user.twoFactorSecret = undefined;
      await user.save();

      try {
        const PushToken = require('../models/PushToken');
        await PushToken.updateMany({ userId: user._id }, { $set: { isActive: false } });
      } catch {}
    }

    await AuditLog.create({
      businessId: req.businessId || user.businessId || req.user?.currentBusinessId,
      actorId: req.user._id,
      actorRole: req.user.role,
      action: 'DELETE',
      resourceType: 'User',
      resourceId: user._id,
      storeId: user.storeId,
      details: {
        before,
        after: { deleted: true, permanent: true },
        metadata: {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
          source: 'permanent_staff_delete',
        },
      },
      severity: 'WARNING',
    }).catch(() => {});

    return res.json({
      success: true,
      message: 'Staff member deleted permanently',
    });
  } catch (error) {
    if (typeof next === 'function') return next(error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || 'Failed to delete staff member',
    });
  }
};

/**
 * Switch user's current store
 */
exports.switchStore = async (req, res) => {
  try {
    const { storeId } = req.body;

    if (!storeId) {
      return res.status(400).json({
        success: false,
        message: 'Store ID is required'
      });
    }

    // Use StoreService to switch
    const result = await StoreService.switchUserStore(
      req.user._id,
      storeId,
      req.businessMembership || null,
    );

    res.json({
      success: true,
      data: result,
      message: 'Store switched successfully'
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Get user's accessible stores
 */
exports.getUserStores = async (req, res) => {
  try {
    const stores = await StoreService.getUserStores(req.user, req.businessId);

    res.json({
      success: true,
      data: stores
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Get current user with store context
 */
// exports.getCurrentUserWithStore = async (req, res) => {
//   try {
//     const user = await User.findById(req.user._id)
//       .populate('storeId', 'name code')
//       .populate('currentStoreId', 'name code')
//       .populate('assignedStores', 'name code')
//       .select('-password -refreshToken');

//     // If no currentStoreId, set to storeId or first assigned store
//     if (!user.currentStoreId && user.storeId) {
//       user.currentStoreId = user.storeId;
//       await user.save();
//     } else if (!user.currentStoreId && user.assignedStores && user.assignedStores.length > 0) {
//       user.currentStoreId = user.assignedStores[0]._id;
//       await user.save();
//     }

//     res.json({
//       success: true,
//       data: user
//     });
//   } catch (error) {
//     res.status(500).json({
//       success: false,
//       message: error.message
//     });
//   }
// };


// controllers/userController.js - getCurrentUserWithStore method

exports.getCurrentUserWithStore = async (req, res) => {
  try {
    const user = await User.findById(req.user._id)
      .populate('storeId', 'name code')
      .populate('currentStoreId', 'name code')
      .populate('assignedStores', 'name code')
      .select('-password -refreshToken');

    // ✅ FIX: Handle super admin properly
    if (user.role === 'SUPER_ADMIN') {
      // If super admin doesn't have a currentStoreId, set to first assigned store
      if (!user.currentStoreId && user.assignedStores && user.assignedStores.length > 0) {
        user.currentStoreId = user.assignedStores[0]._id;
        await user.save();
      }
      // If no assigned stores, set to null (no store selected)
      if (!user.currentStoreId) {
        user.currentStoreId = null;
      }
    } else {
      // For non-super admin
      if (!user.currentStoreId && user.storeId) {
        user.currentStoreId = user.storeId;
        await user.save();
      }
    }

    res.json({
      success: true,
      data: user
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};