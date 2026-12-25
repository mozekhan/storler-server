// src/services/socketAuthService.js
// Centralized, unit-testable Socket.IO authentication & room authorization service.
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/User');
const PlatformAdmin = require('../models/PlatformAdmin');
const Store = require('../models/Store');
const BusinessMembership = require('../models/BusinessMembership');
const SupportTicket = require('../models/SupportTicket');
const { isPlatformSuperAdmin } = require('../config/roles');

/**
 * Verifies a Socket.IO handshake JWT against either the Business or Platform Admin domain,
 * checking live DB `isActive` status and support permissions.
 */
async function authenticateSocketToken(rawToken) {
  const token = String(rawToken || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    return { ok: false, reason: 'AUTH_TOKEN_REQUIRED' };
  }

  // 1. Try Business User JWT
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (decoded?.userId && mongoose.Types.ObjectId.isValid(decoded.userId)) {
      const user = await User.findById(decoded.userId)
        .select('_id isActive role currentBusinessId storeId assignedStores')
        .lean();
      if (!user || user.isActive === false) {
        return { ok: false, reason: 'USER_INACTIVE' };
      }
      return {
        ok: true,
        type: 'BUSINESS_USER',
        userId: String(user._id),
        businessId: user.currentBusinessId ? String(user.currentBusinessId) : null,
        storeId: user.storeId ? String(user.storeId) : null,
        assignedStores: (user.assignedStores || []).map((s) => String(s)),
      };
    }
  } catch (_) {
    // Fall through to Platform Admin JWT verification
  }

  // 2. Try Platform Admin JWT strictly with PLATFORM_JWT_SECRET
  if (process.env.PLATFORM_JWT_SECRET) {
    try {
      const pDecoded = jwt.verify(token, process.env.PLATFORM_JWT_SECRET);
      const adminId = pDecoded?.adminId || pDecoded?.id;
      if (pDecoded?.scope === 'platform' && adminId && mongoose.Types.ObjectId.isValid(adminId)) {
        const admin = await PlatformAdmin.findById(adminId)
          .select('_id isActive role permissions')
          .lean();
        if (!admin || admin.isActive === false) {
          return { ok: false, reason: 'ADMIN_INACTIVE' };
        }
        const canManageSupport =
          isPlatformSuperAdmin(admin.role) ||
          (Array.isArray(admin.permissions) && admin.permissions.includes('support:manage'));
        return {
          ok: true,
          type: 'PLATFORM_ADMIN',
          adminId: String(admin._id),
          role: admin.role,
          canManageSupport,
        };
      }
    } catch (_) {}
  }

  return { ok: false, reason: 'INVALID_TOKEN' };
}

/**
 * Verifies that a business user is authorized to join a store room (`store-${storeId}`).
 * Enforces both active BusinessMembership AND store-level access for single-store staff.
 */
async function authorizeStoreJoin({ userId, storeId, userStoreId = null, assignedStores = [] }) {
  if (!userId || !storeId || !mongoose.Types.ObjectId.isValid(storeId)) {
    return { allowed: false, reason: 'INVALID_PARAMS' };
  }

  const store = await Store.findOne({ _id: storeId, isActive: { $ne: false } })
    .select('_id businessId')
    .lean();
  if (!store) {
    return { allowed: false, reason: 'STORE_NOT_FOUND' };
  }

  const membership = await BusinessMembership.findOne({
    businessId: store.businessId,
    userId,
    status: 'ACTIVE',
  }).lean();
  if (!membership) {
    return { allowed: false, reason: 'NOT_A_MEMBER' };
  }

  const isAllStoreRole =
    membership.role === 'OWNER' ||
    (membership.role === 'ADMIN' && (!membership.storeAccess || membership.storeAccess.length === 0));

  if (!isAllStoreRole) {
    const accessible = new Set();
    if (userStoreId) accessible.add(String(userStoreId));
    for (const s of assignedStores || []) accessible.add(String(s));
    for (const s of membership.storeAccess || []) accessible.add(String(s));
    if (!accessible.has(String(storeId))) {
      return { allowed: false, reason: 'STORE_ACCESS_DENIED' };
    }
  }

  return {
    allowed: true,
    storeId: String(store._id),
    businessId: String(store.businessId),
  };
}

/**
 * Verifies that a connected socket is strictly authorized to join `support:ticket:${ticketId}`.
 * - Business users MUST be the ticket's `createdBy` owner AND an active member of `ticket.businessId`.
 *   (Colleagues, Store Managers, and Business Owners are BLOCKED from other users' private tickets.)
 * - Platform Admins MUST have `canManageSupport === true`.
 */
async function authorizeSupportTicketJoin({ socketData, ticketId }) {
  if (!socketData || !ticketId || !mongoose.Types.ObjectId.isValid(ticketId)) {
    return { allowed: false, reason: 'INVALID_TICKET' };
  }

  const ticket = await SupportTicket.findById(ticketId)
    .select('_id businessId createdBy assignedAdminId')
    .lean();
  if (!ticket) {
    return { allowed: false, reason: 'NOT_FOUND' };
  }

  if (socketData.type === 'PLATFORM_ADMIN' && socketData.adminId) {
    if (!socketData.canManageSupport) {
      return { allowed: false, reason: 'MISSING_SUPPORT_PERMISSION' };
    }
    return { allowed: true, room: `support:ticket:${String(ticket._id)}` };
  }

  if (socketData.type === 'BUSINESS_USER' && socketData.userId) {
    if (String(ticket.createdBy) !== String(socketData.userId)) {
      return { allowed: false, reason: 'NOT_TICKET_OWNER' };
    }
    const membership = await BusinessMembership.findOne({
      businessId: ticket.businessId,
      userId: socketData.userId,
      status: 'ACTIVE',
    }).lean();
    if (!membership) {
      return { allowed: false, reason: 'BUSINESS_ACCESS_DENIED' };
    }
    return { allowed: true, room: `support:ticket:${String(ticket._id)}` };
  }

  return { allowed: false, reason: 'UNAUTHENTICATED' };
}

module.exports = {
  authenticateSocketToken,
  authorizeStoreJoin,
  authorizeSupportTicketJoin,
};
