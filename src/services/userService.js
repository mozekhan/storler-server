// services/userService.js
const User = require('../models/User');
const Store = require('../models/Store');
const BaseService = require('./baseService');
const { AppError } = require('../middleware/errorHandler');
const { RolePermissions } = require('../config/roles');
const { canAssignRole: canCreateRole } = require('../middleware/rbac');

class UserService extends BaseService {
  async getUsers(query, requestingUser) {
    const { page = 1, limit = 20, search, role, storeId, isActive } = query;
    const filter = {};
    const businessId = (
      requestingUser.businessId?._id ||
      requestingUser.businessId ||
      requestingUser.currentBusinessId?._id ||
      requestingUser.currentBusinessId
    )?.toString();

    if (businessId) {
      const BusinessMembership = require('../models/BusinessMembership');
      const memberships = await BusinessMembership.find({ businessId, status: 'ACTIVE' })
        .select('userId')
        .lean();
      filter._id = { $in: memberships.map((m) => m.userId) };
    }

    const isMultiStore =
      requestingUser.role === 'BUSINESS_OWNER' ||
      requestingUser.role === 'SUPER_ADMIN' ||
      requestingUser.role === 'ADMIN';
    if (!isMultiStore) {
      filter.storeId = requestingUser.storeId?._id || requestingUser.storeId;
    } else if (storeId) {
      filter.storeId = storeId;
    }

    if (role) filter.role = role;
    if (isActive !== undefined) filter.isActive = isActive === 'true';

    if (search) {
      filter.$or = [
        { firstName: { $regex: search, $options: 'i' } },
        { lastName: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } },
      ];
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [users, total] = await Promise.all([
      User.find(filter)
        .populate('storeId', 'name code')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit))
        .select('-password -refreshToken'),
      User.countDocuments(filter),
    ]);

    return {
      users,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit)),
      },
    };
  }

  async getUserById(id, requestingUser) {
    const user = await User.findById(id)
      .populate('storeId', 'name code')
      .populate('assignedStores', 'name code')
      .select('-password -refreshToken');
    if (!user) throw new AppError('User not found', 404);

    const businessId = (
      requestingUser.businessId?._id ||
      requestingUser.businessId ||
      requestingUser.currentBusinessId?._id ||
      requestingUser.currentBusinessId
    )?.toString();
    if (businessId) {
      const BusinessMembership = require('../models/BusinessMembership');
      const member = await BusinessMembership.findOne({ businessId, userId: user._id }).lean();
      if (!member) throw new AppError('Access denied', 403);
    }
    const isMultiStore =
      requestingUser.role === 'BUSINESS_OWNER' ||
      requestingUser.role === 'SUPER_ADMIN' ||
      requestingUser.role === 'ADMIN';
    if (!isMultiStore) {
      const reqStoreId = requestingUser.storeId?._id || requestingUser.storeId;
      const targetStoreId = user.storeId?._id || user.storeId;
      if (String(reqStoreId) !== String(targetStoreId)) {
        throw new AppError('Access denied', 403);
      }
    }
    return user;
  }

  async createUser(data, requestingUser, ip, userAgent) {
    const {
      firstName, lastName, email, password, phone, role, storeId,
    } = data;

    // Enforce role hierarchy — cannot create someone above your own level
    if (requestingUser.role !== 'SUPER_ADMIN' && !canCreateRole(requestingUser.role, role)) {
      throw new AppError(`You cannot create a user with role "${role}"`, 403);
    }

    if (role === 'SUPER_ADMIN' && requestingUser.role !== 'SUPER_ADMIN') {
      throw new AppError('Only a Super Admin can create another Super Admin', 403);
    }

    const existing = await User.findOne({ email: email.toLowerCase() });
    if (existing) throw new AppError('A user with this email already exists', 409);

    const targetStoreId =
      role === 'SUPER_ADMIN'
        ? null
        : storeId || (requestingUser.role !== 'SUPER_ADMIN'
            ? requestingUser.storeId?._id || requestingUser.storeId
            : null);

    if (role !== 'SUPER_ADMIN' && !targetStoreId) {
      throw new AppError('A store is required for this role', 400);
    }

    const user = new User({
      firstName: this.sanitize(firstName),
      lastName: this.sanitize(lastName),
      email: email.toLowerCase(),
      password,
      phone: this.sanitize(phone),
      role,
      storeId: targetStoreId,
      isActive: true,
    });
    await user.save();

    await this.auditLog(
      requestingUser._id,
      requestingUser.role,
      'CREATE',
      'User',
      user._id,
      targetStoreId,
      {
        after: { email: user.email, role: user.role, storeId: targetStoreId },
        metadata: { ipAddress: ip, userAgent },
      }
    );

    const result = user.toObject();
    delete result.password;
    delete result.refreshToken;
    return result;
  }

  async updateUser(id, data, requestingUser, ip, userAgent) {
    const user = await User.findById(id);
    if (!user) throw new AppError('User not found', 404);

    const businessId = (
      requestingUser.businessId?._id ||
      requestingUser.businessId ||
      requestingUser.currentBusinessId?._id ||
      requestingUser.currentBusinessId
    )?.toString();
    if (businessId) {
      const BusinessMembership = require('../models/BusinessMembership');
      const member = await BusinessMembership.findOne({ businessId, userId: user._id }).lean();
      if (!member) throw new AppError('Access denied', 403);
    }
    const isMultiStore =
      requestingUser.role === 'BUSINESS_OWNER' ||
      requestingUser.role === 'SUPER_ADMIN' ||
      requestingUser.role === 'ADMIN';
    if (!isMultiStore) {
      const reqStoreId = requestingUser.storeId?._id || requestingUser.storeId;
      const targetStoreId = user.storeId?._id || user.storeId;
      if (String(reqStoreId) !== String(targetStoreId)) {
        throw new AppError('Access denied', 403);
      }
    }

    // Enforce role hierarchy on role changes
    if (data.role && data.role !== user.role) {
      if (requestingUser.role !== 'SUPER_ADMIN') {
        if (!canCreateRole(requestingUser.role, data.role)) {
          throw new AppError(`You cannot assign role "${data.role}"`, 403);
        }
        // Cannot promote to SUPER_ADMIN
        if (data.role === 'SUPER_ADMIN') {
          throw new AppError('Only a Super Admin can create another Super Admin', 403);
        }
      }
    }

    const before = user.toObject();
    const allowed = ['firstName', 'lastName', 'phone', 'isActive', 'role', 'storeId'];
    for (const field of allowed) {
      if (data[field] !== undefined) {
        if (field === 'firstName' || field === 'lastName' || field === 'phone') {
          user[field] = this.sanitize(data[field]);
        } else {
          user[field] = data[field];
        }
      }
    }
    await user.save();

    await this.auditLog(
      requestingUser._id,
      requestingUser.role,
      'UPDATE',
      'User',
      user._id,
      user.storeId,
      {
        before: { role: before.role, isActive: before.isActive },
        after: { role: user.role, isActive: user.isActive },
        metadata: { ipAddress: ip, userAgent },
      }
    );

    const result = user.toObject();
    delete result.password;
    delete result.refreshToken;
    return result;
  }

  async deleteUser(id, requestingUser, ip, userAgent) {
    const user = await User.findById(id);
    if (!user) throw new AppError('User not found', 404);

    if (requestingUser.role !== 'SUPER_ADMIN') {
      const reqStoreId = requestingUser.storeId?._id || requestingUser.storeId;
      const targetStoreId = user.storeId?._id || user.storeId;
      if (String(reqStoreId) !== String(targetStoreId)) {
        throw new AppError('Access denied', 403);
      }
      if (user.role === 'SUPER_ADMIN' || user.role === 'ADMIN') {
        throw new AppError('You cannot deactivate this user', 403);
      }
    }

    user.isActive = false;
    await user.save();

    await this.auditLog(
      requestingUser._id,
      requestingUser.role,
      'UPDATE',
      'User',
      user._id,
      user.storeId,
      { after: { isActive: false }, metadata: { ipAddress: ip, userAgent } },
      'WARNING'
    );

    return { success: true };
  }

  /**
   * Get current user with store context (used by GET /users/me).
   * NOTE: unlike authController.getCurrentUser, this DOES include permissions
   * because it goes through the auth middleware path that attaches them.
   */
  async getCurrentUserWithStore(userId, ip, userAgent) {
    const user = await User.findById(userId)
      .populate('storeId', 'name code currency taxRate')
      .populate('currentStoreId', 'name code currency taxRate')
      .populate('assignedStores', 'name code')
      .select('-password -refreshToken');
    if (!user) throw new AppError('User not found', 404);

    const obj = user.toObject();
    obj.permissions = RolePermissions[user.role] || [];
    obj.activeStoreId =
      obj.currentStoreId?._id || obj.currentStoreId || obj.storeId?._id || obj.storeId;
    return obj;
  }

  /**
   * Switch the user's active store. Used by POST /users/switch-store.
   */
  async switchStore(userId, storeId, ip, userAgent) {
    if (!storeId) throw new AppError('Store ID is required', 400);

    const user = await User.findById(userId);
    if (!user) throw new AppError('User not found', 404);

    const store = await Store.findById(storeId);
    if (!store || !store.isActive) {
      throw new AppError('Store not found or inactive', 404);
    }

    // Access check
    if (user.role !== 'SUPER_ADMIN') {
      const userStoreIds = [
        user.storeId?.toString(),
        ...(user.assignedStores || []).map((s) => s?.toString()),
      ].filter(Boolean);
      if (!userStoreIds.includes(storeId.toString())) {
        throw new AppError('You do not have access to this store', 403);
      }
    }

    user.currentStoreId = storeId;
    await user.save();

    await this.auditLog(
      userId,
      user.role,
      'UPDATE',
      'User',
      user._id,
      storeId,
      {
        after: { currentStoreId: storeId },
        metadata: { ipAddress: ip, userAgent, action: 'store switch' },
      }
    );

    return {
      store: { _id: store._id, name: store.name, code: store.code },
      currentStoreId: storeId,
    };
  }

  /**
   * Get stores the user can access strictly within the active business. Used by GET /users/stores.
   */
  async getUserStores(userOrId, businessId = null) {
    const userId = typeof userOrId === 'object' ? userOrId?._id : userOrId;
    const user = await User.findById(userId).select('role storeId assignedStores businessId currentBusinessId');
    if (!user) throw new AppError('User not found', 404);

    const resolvedBizId =
      businessId ||
      (typeof userOrId === 'object' ? userOrId?.businessId : null) ||
      user.businessId ||
      user.currentBusinessId;

    if (!resolvedBizId) {
      throw new AppError('Business context is required to list stores', 403);
    }

    if (user.role === 'SUPER_ADMIN' || user.role === 'BUSINESS_OWNER') {
      return Store.find({ businessId: resolvedBizId, isActive: true })
        .select('_id name code')
        .sort({ name: 1 });
    }

    const storeIds = new Set();
    if (user.storeId) storeIds.add(user.storeId.toString());
    for (const s of user.assignedStores || []) {
      if (s) storeIds.add(s.toString());
    }

    if (storeIds.size === 0) return [];
    return Store.find({ _id: { $in: [...storeIds] }, businessId: resolvedBizId, isActive: true })
      .select('_id name code')
      .sort({ name: 1 });
  }
}

module.exports = new UserService();