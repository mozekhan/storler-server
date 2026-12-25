// const Notification = require('../models/Notification');
// const User = require('../models/User');
// const { AppError } = require('../middleware/errorHandler');

// class NotificationService {
//   async createNotification(userId, storeId, type, title, message, data = {}, priority = 'MEDIUM') {
//     const notification = new Notification({
//       userId,
//       storeId,
//       type,
//       title,
//       message,
//       data,
//       priority,
//       read: false,
//       delivered: false
//     });

//     await notification.save();

//     // Emit real-time notification if socket is available
//     const io = require('../server').io;
//     if (io) {
//       io.to(`user-${userId}`).emit('notification', notification);
//     }

//     return notification;
//   }

//   async sendTransactionNotification(transaction, event) {
//     const messages = {
//       'created': `New transaction ${transaction.transactionNumber} created`,
//       'sales_qr': `Sales QR generated for ${transaction.transactionNumber}`,
//       'paid': `Transaction ${transaction.transactionNumber} has been paid`,
//       'payment_qr': `Payment QR generated for ${transaction.transactionNumber}`,
//       'released': `Stock released for ${transaction.transactionNumber}`,
//       'completed': `Transaction ${transaction.transactionNumber} completed`,
//       'cancelled': `Transaction ${transaction.transactionNumber} has been cancelled`
//     };

//     const message = messages[event] || `Transaction ${transaction.transactionNumber} updated`;
//     const title = 'Transaction Update';

//     // Get relevant users
//     const userIds = [
//       transaction.salesAttendantId,
//       transaction.financeAttendantId,
//       transaction.warehouseStaffId
//     ].filter(id => id);

//     // Get store managers
//     const managers = await User.find({
//       storeId: transaction.storeId,
//       role: { $in: ['ADMIN', 'SALES_MANAGER', 'FINANCE_MANAGER', 'WAREHOUSE_MANAGER'] },
//       isActive: true
//     });

//     const allUserIds = [...userIds, ...managers.map(m => m._id)];

//     // Create notifications for each user
//     for (const userId of allUserIds) {
//       await this.createNotification(
//         userId,
//         transaction.storeId,
//         'TRANSACTION',
//         title,
//         message,
//         {
//           transactionId: transaction._id,
//           transactionNumber: transaction.transactionNumber,
//           event
//         },
//         event === 'cancelled' ? 'HIGH' : 'MEDIUM'
//       );
//     }
//   }

//   async sendLowStockNotification(product, inventory) {
//     const title = 'Low Stock Alert';
//     const message = `${product.name} (${product.sku}) is running low. Current stock: ${inventory.quantity}, Reorder point: ${inventory.reorderPoint}`;

//     // Get warehouse managers and admins
//     const users = await User.find({
//       storeId: inventory.storeId,
//       role: { $in: ['WAREHOUSE_MANAGER', 'ADMIN'] },
//       isActive: true
//     });

//     for (const user of users) {
//       await this.createNotification(
//         user._id,
//         inventory.storeId,
//         'INVENTORY',
//         title,
//         message,
//         {
//           productId: product._id,
//           productName: product.name,
//           sku: product.sku,
//           currentStock: inventory.quantity,
//           reorderPoint: inventory.reorderPoint
//         },
//         'HIGH'
//       );
//     }
//   }

//   async sendDailyReportNotification(storeId, report) {
//     const title = 'Daily Report';
//     const message = `Daily report for ${new Date().toLocaleDateString()}`;

//     const users = await User.find({
//       storeId,
//       role: { $in: ['ADMIN', 'SALES_MANAGER', 'FINANCE_MANAGER', 'WAREHOUSE_MANAGER'] },
//       isActive: true
//     });

//     for (const user of users) {
//       await this.createNotification(
//         user._id,
//         storeId,
//         'REPORT',
//         title,
//         message,
//         {
//           report,
//           date: new Date()
//         },
//         'MEDIUM'
//       );
//     }
//   }

//   async getNotifications(userId, options = {}) {
//     const { page = 1, limit = 20, read, type } = options;

//     const query = { userId };
//     if (read !== undefined) query.read = read;
//     if (type) query.type = type;

//     const skip = (parseInt(page) - 1) * parseInt(limit);

//     const [notifications, total] = await Promise.all([
//       Notification.find(query)
//         .sort({ createdAt: -1 })
//         .skip(skip)
//         .limit(parseInt(limit)),
//       Notification.countDocuments(query)
//     ]);

//     return {
//       notifications,
//       pagination: {
//         page: parseInt(page),
//         limit: parseInt(limit),
//         total,
//         pages: Math.ceil(total / parseInt(limit))
//       }
//     };
//   }

//   async markAsRead(notificationId, userId) {
//     const notification = await Notification.findOne({ _id: notificationId, userId });
//     if (!notification) {
//       throw new AppError('Notification not found', 404);
//     }

//     notification.read = true;
//     notification.readAt = new Date();
//     await notification.save();

//     return notification;
//   }

//   async markAllAsRead(userId) {
//     await Notification.updateMany(
//       { userId, read: false },
//       { read: true, readAt: new Date() }
//     );
//     return { success: true };
//   }

//   async getUnreadCount(userId) {
//     return await Notification.countDocuments({ userId, read: false });
//   }

//   async deleteNotification(notificationId, userId) {
//     const notification = await Notification.findOneAndDelete({ _id: notificationId, userId });
//     if (!notification) {
//       throw new AppError('Notification not found', 404);
//     }
//     return { success: true };
//   }

//   async deleteAllNotifications(userId) {
//     await Notification.deleteMany({ userId });
//     return { success: true };
//   }
// }

// module.exports = new NotificationService();























// ============================================================
// services/notificationService.js - Unified notification service
// ============================================================

const Notification = require('../models/Notification');
const User = require('../models/User');
const Store = require('../models/Store');
const BaseService = require('./baseService');
const { AppError } = require('../middleware/errorHandler');

class NotificationService extends BaseService {
  /**
   * Create a notification
   */
  async createNotification(userId, storeId, type, title, message, data = {}, priority = 'MEDIUM', businessId = null) {
    try {
      const normalizedStoreId = storeId?._id || storeId;
      let resolvedBusinessId =
        businessId?._id ||
        businessId ||
        data?.businessId ||
        null;

      if (!resolvedBusinessId && normalizedStoreId) {
        const store = await Store.findById(normalizedStoreId).select('businessId').lean();
        resolvedBusinessId = store?.businessId || null;
      }

      if (!resolvedBusinessId) {
        console.warn('[NotificationService] Skipping notification: missing businessId', {
          userId,
          storeId: normalizedStoreId,
          type,
        });
        return null;
      }

      const notification = new Notification({
        businessId: resolvedBusinessId,
        userId,
        storeId: normalizedStoreId,
        type,
        title,
        message,
        data,
        priority,
        read: false,
        delivered: false
      });

      await notification.save();

      // Emit real-time notification (only if server.js is already loaded)
      try {
        const serverPath = require.resolve('../server');
        const io = require.cache[serverPath]?.exports?.io;
        if (io) {
          io.to(`user-${userId}`).emit('notification', notification);
        }
      } catch (emitErr) {
        console.warn('[NotificationService] Socket emit failed:', emitErr?.message);
      }

      // Dispatch mobile push notification (non-blocking, respects user pushEnabled preference)
      try {
        const UserNotificationPreference = require('../models/UserNotificationPreference');
        const ExpoPushAdapter = require('./expoPushAdapter');
        const pref = await UserNotificationPreference.findOne({
          userId,
          $or: [{ businessId: resolvedBusinessId }, { businessId: null }],
        })
          .select('channelPreferences.pushEnabled')
          .lean()
          .catch(() => null);

        if (pref?.channelPreferences?.pushEnabled !== false) {
          const upperType = String(type || '').toUpperCase();
          const channelId =
            priority === 'URGENT' || upperType.includes('SECURITY')
              ? 'alerts'
              : upperType.includes('APPROVAL') || upperType.includes('OVERRIDE')
              ? 'approvals'
              : upperType.includes('TRANSACTION') || upperType.includes('SALE') || upperType.includes('STOCK') || upperType.includes('INVENTORY')
              ? 'sales'
              : 'default';

          ExpoPushAdapter.sendPushToUsers({
            userIds: [userId],
            businessId: resolvedBusinessId,
            title,
            body: message,
            channelId,
            priority,
            data: {
              ...data,
              notificationId: String(notification._id),
              type: upperType,
              entityType: data?.entityType || (data?.transactionId ? 'Transaction' : data?.productId ? 'Product' : undefined),
              entityId: data?.entityId || data?.transactionId || data?.productId || undefined,
            },
          })
            .then(async (pushRes) => {
              if (pushRes?.sent > 0) {
                await Notification.updateOne(
                  { _id: notification._id },
                  { $set: { pushSent: true, pushSentAt: new Date() }, $addToSet: { channels: 'PUSH' } },
                ).catch(() => {});
              }
            })
            .catch(() => {});
        }
      } catch (_) {}

      return notification;
    } catch (err) {
      console.error('[NotificationService] Failed to create notification:', err?.message);
      // Notifications are side-effects; never fail the primary business operation
      return null;
    }
  }

  /**
   * Send transaction notification
   */
  async sendTransactionNotification(transaction, event) {
    const messages = {
      'created': `New transaction ${transaction.transactionNumber} created`,
      'sales_qr': `Sales QR generated for ${transaction.transactionNumber}`,
      'paid': `Transaction ${transaction.transactionNumber} has been paid`,
      'payment_qr': `Payment QR generated for ${transaction.transactionNumber}`,
      'released': `Stock released for ${transaction.transactionNumber}`,
      'completed': `Transaction ${transaction.transactionNumber} completed`,
      'cancelled': `Transaction ${transaction.transactionNumber} has been cancelled`
    };

    const message = messages[event] || `Transaction ${transaction.transactionNumber} updated`;
    const title = 'Transaction Update';

    const userIds = [
      transaction.salesAttendantId,
      transaction.financeAttendantId,
      transaction.warehouseStaffId
    ].filter(id => id);

    const managers = await User.find({
      storeId: transaction.storeId,
      role: { $in: ['ADMIN', 'SALES_MANAGER', 'FINANCE_MANAGER', 'WAREHOUSE_MANAGER'] },
      isActive: true
    });

    const allUserIds = [...userIds, ...managers.map(m => m._id)];

    for (const userId of allUserIds) {
      await this.createNotification(
        userId,
        transaction.storeId,
        'TRANSACTION',
        title,
        message,
        {
          transactionId: transaction._id,
          transactionNumber: transaction.transactionNumber,
          event
        },
        event === 'cancelled' ? 'HIGH' : 'MEDIUM',
        transaction.businessId
      );
    }
  }

  /**
   * Send low stock notification
   */
  async sendLowStockNotification(product, inventory) {
    const title = 'Low Stock Alert';
    const message = `${product.name} (${product.sku}) is running low. Current stock: ${inventory.quantity}, Reorder point: ${inventory.reorderPoint}`;

    const users = await User.find({
      storeId: inventory.storeId,
      role: { $in: ['WAREHOUSE_MANAGER', 'ADMIN'] },
      isActive: true
    });

    for (const user of users) {
      await this.createNotification(
        user._id,
        inventory.storeId,
        'INVENTORY',
        title,
        message,
        {
          productId: product._id,
          productName: product.name,
          sku: product.sku,
          currentStock: inventory.quantity,
          reorderPoint: inventory.reorderPoint
        },
        'HIGH',
        inventory.businessId || product.businessId
      );
    }
  }

  /**
   * Send daily report notification
   */
  async sendDailyReportNotification(storeId, report) {
    const title = 'Daily Report';
    const message = `Daily report for ${new Date().toLocaleDateString()}`;

    const users = await User.find({
      storeId,
      role: { $in: ['ADMIN', 'SALES_MANAGER', 'FINANCE_MANAGER', 'WAREHOUSE_MANAGER'] },
      isActive: true
    });

    for (const user of users) {
      await this.createNotification(
        user._id,
        storeId,
        'REPORT',
        title,
        message,
        { report, date: new Date() },
        'MEDIUM'
      );
    }
  }

  /**
   * Get user notifications
   */
  async getNotifications(userId, options = {}) {
    const { page = 1, limit = 20, read, type, businessId } = options;

    const query = { userId };
    if (businessId) {
      query.$or = [{ businessId }, { businessId: null }];
    }
    if (read !== undefined) query.read = read;
    if (type) query.type = type;

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [notifications, total] = await Promise.all([
      Notification.find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit)),
      Notification.countDocuments(query)
    ]);

    return {
      notifications,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit))
      }
    };
  }

  /**
   * Mark notification as read
   */
  async markAsRead(notificationId, userId) {
    const notification = await Notification.findOne({ _id: notificationId, userId });
    if (!notification) {
      throw new AppError('Notification not found', 404);
    }

    notification.read = true;
    notification.readAt = new Date();
    await notification.save();

    return notification;
  }

  /**
   * Mark all notifications as read
   */
  async markAllAsRead(userId, businessId = null) {
    const query = { userId, read: false };
    if (businessId) query.$or = [{ businessId }, { businessId: null }];
    await Notification.updateMany(query, { read: true, readAt: new Date() });
    return { success: true };
  }

  /**
   * Get unread count
   */
  async getUnreadCount(userId, businessId = null) {
    const query = { userId, read: false };
    if (businessId) query.$or = [{ businessId }, { businessId: null }];
    return await Notification.countDocuments(query);
  }

  /**
   * Delete notification
   */
  async deleteNotification(notificationId, userId, businessId = null) {
    const query = { _id: notificationId, userId };
    if (businessId) query.$or = [{ businessId }, { businessId: null }];
    const notification = await Notification.findOneAndDelete(query);
    if (!notification) {
      throw new AppError('Notification not found', 404);
    }
    return { success: true };
  }

  /**
   * Delete all notifications
   */
  async deleteAllNotifications(userId, businessId = null) {
    const query = { userId };
    if (businessId) query.$or = [{ businessId }, { businessId: null }];
    await Notification.deleteMany(query);
    return { success: true };
  }
}

module.exports = new NotificationService();