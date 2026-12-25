const DevicePushToken = require('../models/DevicePushToken');

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_TOKEN_REGEX = /^Expo(nent)?PushToken\[[^\]]+\]$/;

function isValidExpoPushToken(token) {
  return typeof token === 'string' && EXPO_TOKEN_REGEX.test(token.trim());
}

/**
 * Prevents confidential secrets, passwords, or excessive sensitive details
 * from appearing on a user's lock screen.
 */
function sanitizePushText(text = '', maxLen = 160) {
  const cleaned = String(text || '')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, '[redacted]')
    .replace(/whsec_[A-Za-z0-9+/=]+/gi, '[redacted]')
    .replace(/re_[A-Za-z0-9_-]+/gi, '[redacted]')
    .replace(/password\s*[:=]\s*\S+/gi, 'password: [redacted]')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1)}…`;
}

class ExpoPushAdapter {
  async registerDevice({ userId, businessId = null, storeId = null, expoPushToken, platform = 'unknown', deviceName = '', appVersion = '' }) {
    const token = String(expoPushToken || '').trim();
    if (!isValidExpoPushToken(token)) {
      const err = new Error('Invalid Expo push token format');
      err.statusCode = 400;
      throw err;
    }

    // Upsert by unique expoPushToken — reassigns device to newly signed-in user on shared POS devices
    return DevicePushToken.findOneAndUpdate(
      { expoPushToken: token },
      {
        $set: {
          userId,
          businessId: businessId || null,
          storeId: storeId || null,
          platform: ['ios', 'android', 'web'].includes(platform) ? platform : 'unknown',
          deviceName: String(deviceName || '').slice(0, 100),
          appVersion: String(appVersion || '').slice(0, 30),
          isActive: true,
          failureCount: 0,
          lastError: null,
          lastSeenAt: new Date(),
          deactivatedAt: null,
        },
      },
      { returnDocument: 'after', upsert: true, runValidators: true }
    );
  }

  async unregisterDevice({ userId, expoPushToken }) {
    const token = String(expoPushToken || '').trim();
    if (!token) return { deactivated: 0 };
    const res = await DevicePushToken.updateOne(
      { expoPushToken: token, userId },
      { $set: { isActive: false, deactivatedAt: new Date() } }
    );
    return { deactivated: res.modifiedCount || 0 };
  }

  async listUserDevices(userId) {
    return DevicePushToken.find({ userId, isActive: true })
      .select('platform deviceName appVersion lastSeenAt createdAt')
      .sort({ lastSeenAt: -1 })
      .lean();
  }

  /**
   * Send push notifications to all active devices of one or more userIds.
   * Automatically chunks by 100 (Expo limit) and deactivates DeviceNotRegistered tokens.
   */
  async sendPushToUsers({
    userIds = [],
    businessId = null,
    title,
    body,
    data = {},
    channelId = 'default',
    priority = 'default',
    fetchImpl = global.fetch,
  }) {
    const uniqueIds = [...new Set(userIds.map((id) => String(id)).filter(Boolean))];
    if (uniqueIds.length === 0) return { sent: 0, failed: 0, deactivated: 0 };

    const query = { userId: { $in: uniqueIds }, isActive: true };
    if (businessId) {
      query.$or = [{ businessId }, { businessId: null }];
    }

    const devices = await DevicePushToken.find(query).lean();
    const validDevices = devices.filter((d) => isValidExpoPushToken(d.expoPushToken));
    if (validDevices.length === 0) return { sent: 0, failed: 0, deactivated: 0 };

    const safeTitle = sanitizePushText(title || 'Storler Notification', 80);
    const safeBody = sanitizePushText(body || 'Open Storler to view details.', 160);

    const messages = validDevices.map((d) => ({
      to: d.expoPushToken,
      sound: 'default',
      title: safeTitle,
      body: safeBody,
      data: {
        ...data,
        businessId: businessId ? String(businessId) : undefined,
      },
      channelId,
      priority: priority === 'URGENT' || priority === 'HIGH' ? 'high' : 'default',
    }));

    let sent = 0;
    let failed = 0;
    let deactivated = 0;

    if (typeof fetchImpl !== 'function') {
      return { sent: 0, failed: messages.length, deactivated: 0, error: 'fetch unavailable' };
    }

    const headers = {
      Accept: 'application/json',
      'Accept-Encoding': 'gzip, deflate',
      'Content-Type': 'application/json',
    };
    if (process.env.EXPO_ACCESS_TOKEN) {
      headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
    }

    for (let i = 0; i < messages.length; i += 100) {
      const chunk = messages.slice(i, i + 100);
      try {
        const res = await fetchImpl(EXPO_PUSH_URL, {
          method: 'POST',
          headers,
          body: JSON.stringify(chunk),
        });
        const json = await res.json().catch(() => ({}));
        const tickets = Array.isArray(json?.data) ? json.data : [];

        for (let j = 0; j < chunk.length; j += 1) {
          const ticket = tickets[j];
          const token = chunk[j].to;
          if (ticket?.status === 'ok') {
            sent += 1;
            if (ticket.id) {
              this._enqueueReceiptCheck(ticket.id, token);
            }
          } else {
            failed += 1;
            const errCode = ticket?.details?.error || ticket?.message || 'PUSH_FAILED';
            if (errCode === 'DeviceNotRegistered') {
              await DevicePushToken.updateOne(
                { expoPushToken: token },
                { $set: { isActive: false, deactivatedAt: new Date(), lastError: errCode } }
              ).catch(() => {});
              deactivated += 1;
            } else {
              await DevicePushToken.updateOne(
                { expoPushToken: token },
                { $inc: { failureCount: 1 }, $set: { lastError: String(errCode) } }
              ).catch(() => {});
            }
          }
        }
      } catch (err) {
        failed += chunk.length;
      }
    }

    return { sent, failed, deactivated };
  }

  _enqueueReceiptCheck(ticketId, expoPushToken) {
    if (!this._pendingReceipts) this._pendingReceipts = new Map();
    if (this._pendingReceipts.size > 2000) {
      const oldestKey = this._pendingReceipts.keys().next().value;
      if (oldestKey) this._pendingReceipts.delete(oldestKey);
    }
    this._pendingReceipts.set(ticketId, {
      expoPushToken,
      readyAt: Date.now() + 15 * 60 * 1000, // Expo recommends checking receipts after ~15m
    });
  }

  /**
   * Poll Expo Push Receipts API to catch async FCM/APNs delivery errors
   * (DeviceNotRegistered, InvalidCredentials, MessageTooBig).
   */
  async pollPendingReceipts({ fetchImpl = global.fetch } = {}) {
    if (!this._pendingReceipts || this._pendingReceipts.size === 0 || typeof fetchImpl !== 'function') {
      return { checked: 0, deactivated: 0 };
    }

    const now = Date.now();
    const dueIds = [];
    for (const [id, meta] of this._pendingReceipts.entries()) {
      if (meta.readyAt <= now) dueIds.push(id);
      if (dueIds.length >= 100) break;
    }
    if (dueIds.length === 0) return { checked: 0, deactivated: 0 };

    const headers = {
      Accept: 'application/json',
      'Accept-Encoding': 'gzip, deflate',
      'Content-Type': 'application/json',
    };
    if (process.env.EXPO_ACCESS_TOKEN) {
      headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
    }

    let deactivated = 0;
    try {
      const res = await fetchImpl('https://exp.host/--/api/v2/push/getReceipts', {
        method: 'POST',
        headers,
        body: JSON.stringify({ ids: dueIds }),
      });
      const json = await res.json().catch(() => ({}));
      const receipts = json?.data || {};

      for (const id of dueIds) {
        const meta = this._pendingReceipts.get(id);
        this._pendingReceipts.delete(id);
        const receipt = receipts[id];
        if (!receipt || receipt.status === 'ok') continue;

        const errCode = receipt?.details?.error || receipt?.message || 'RECEIPT_ERROR';
        if (errCode === 'DeviceNotRegistered' && meta?.expoPushToken) {
          await DevicePushToken.updateOne(
            { expoPushToken: meta.expoPushToken },
            { $set: { isActive: false, deactivatedAt: new Date(), lastError: errCode } },
          ).catch(() => {});
          deactivated += 1;
        } else if (errCode === 'InvalidCredentials') {
          console.error('[ExpoPushAdapter] Invalid FCM/APNs credentials reported by Expo receipt:', receipt?.message);
        } else if (meta?.expoPushToken) {
          await DevicePushToken.updateOne(
            { expoPushToken: meta.expoPushToken },
            { $inc: { failureCount: 1 }, $set: { lastError: String(errCode) } },
          ).catch(() => {});
        }
      }
    } catch (err) {
      console.warn('[ExpoPushAdapter] Receipt polling failed:', err?.message);
    }

    return { checked: dueIds.length, deactivated };
  }
}

module.exports = new ExpoPushAdapter();
module.exports.ExpoPushAdapter = ExpoPushAdapter;
module.exports.isValidExpoPushToken = isValidExpoPushToken;
module.exports.sanitizePushText = sanitizePushText;
