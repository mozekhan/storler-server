// services/loginSecurityService.js
// Persistent device recognition & suspicious-login detection.
// Sends login alert emails ONLY on new/unrecognized devices or suspicious login activity.
const crypto = require('crypto');
const UserDevice = require('../models/UserDevice');
const AuditLog = require('../models/AuditLog');

function sha256(val) {
  return crypto.createHash('sha256').update(String(val || '')).digest('hex');
}

function getIpSubnet(ip) {
  const clean = String(ip || '').replace(/^::ffff:/, '').trim();
  if (!clean) return '';
  if (clean.includes('.')) {
    const parts = clean.split('.');
    return parts.length === 4 ? `${parts[0]}.${parts[1]}.${parts[2]}.0/24` : clean;
  }
  // IPv6 prefix
  return clean.split(':').slice(0, 4).join(':');
}

function parseDeviceSummary(userAgent = '', headerName = '', headerPlatform = '') {
  const ua = String(userAgent || '');
  const lower = ua.toLowerCase();

  let platform = String(headerPlatform || '').toLowerCase();
  if (!['ios', 'android', 'web'].includes(platform)) {
    if (lower.includes('iphone') || lower.includes('ipad') || lower.includes('ios')) platform = 'ios';
    else if (lower.includes('android')) platform = 'android';
    else if (lower.includes('mozilla') || lower.includes('chrome') || lower.includes('safari') || lower.includes('firefox') || lower.includes('edge')) platform = 'web';
    else platform = 'unknown';
  }

  let deviceName = String(headerName || '').trim();
  if (!deviceName) {
    let browser = 'Browser';
    if (lower.includes('edg/')) browser = 'Edge';
    else if (lower.includes('chrome/')) browser = 'Chrome';
    else if (lower.includes('firefox/')) browser = 'Firefox';
    else if (lower.includes('safari/') && !lower.includes('chrome/')) browser = 'Safari';
    else if (lower.includes('storler') || lower.includes('expo')) browser = 'Storler Mobile';

    let os = 'Unknown OS';
    if (lower.includes('windows')) os = 'Windows';
    else if (lower.includes('mac os') || lower.includes('macintosh')) os = 'macOS';
    else if (lower.includes('iphone') || lower.includes('ipad')) os = 'iOS';
    else if (lower.includes('android')) os = 'Android';
    else if (lower.includes('linux')) os = 'Linux';

    deviceName = browser === 'Storler Mobile' ? `${browser} (${os})` : `${browser} on ${os}`;
  }

  return { platform, deviceName: deviceName.slice(0, 120) };
}

function extractCountry(req) {
  return String(
    req.headers['cf-ipcountry'] ||
      req.headers['x-vercel-ip-country'] ||
      req.headers['x-country-code'] ||
      '',
  )
    .trim()
    .toUpperCase();
}

function computeFingerprint({ deviceId, userAgent, platform, ip }) {
  if (deviceId) {
    return sha256(`did:${deviceId}`);
  }
  const subnet = getIpSubnet(ip);
  const { deviceName } = parseDeviceSummary(userAgent, '', platform);
  return sha256(`fp:${platform}|${deviceName}|${subnet}`);
}

class LoginSecurityService {
  /**
   * Evaluate a successful login for device recognition & suspicious signals.
   * Only emits NEW_DEVICE_LOGIN or SUSPICIOUS_LOGIN when warranted.
   */
  static async evaluateAndNotifyLogin({
    user,
    accountType = 'USER',
    req,
    deviceId = '',
    businessId = null,
    previousLastLogin = null,
  }) {
    try {
      if (!user?._id) return { notified: false, reason: 'NO_USER' };

      const ip = String(req?.ip || '').replace(/^::ffff:/, '').trim();
      const userAgent = String(req?.headers?.['user-agent'] || '').slice(0, 512);
      const country = extractCountry(req || { headers: {} });
      const { platform, deviceName } = parseDeviceSummary(
        userAgent,
        req?.headers?.['x-device-name'],
        req?.headers?.['x-device-platform'],
      );
      const fingerprint = computeFingerprint({ deviceId, userAgent, platform, ip });

      // 1. Look up existing device record (by deviceId first, then fingerprint)
      let existingDevice = null;
      if (deviceId) {
        existingDevice = await UserDevice.findOne({
          userId: user._id,
          accountType,
          deviceId,
        });
      }
      if (!existingDevice) {
        existingDevice = await UserDevice.findOne({
          userId: user._id,
          accountType,
          deviceFingerprint: fingerprint,
        });
      }

      // 2. Check suspicious login signals
      const suspiciousReasons = [];

      // Signal A: >= 5 failed logins for this user or IP in the last 15 minutes
      const fifteenMinAgo = new Date(Date.now() - 15 * 60 * 1000);
      const recentFailedCount = await AuditLog.countDocuments({
        action: 'LOGIN',
        'details.metadata.success': false,
        createdAt: { $gte: fifteenMinAgo },
        $or: [
          { actorId: user._id },
          ...(ip ? [{ 'details.metadata.ipAddress': ip }] : []),
        ],
      }).catch(() => 0);

      if (recentFailedCount >= 5) {
        suspiciousReasons.push(`${recentFailedCount} failed login attempts in the last 15 minutes`);
      }

      // Signal B: Revoked device re-used
      if (existingDevice && existingDevice.revokedAt) {
        suspiciousReasons.push('Previously revoked device was used to sign in');
      }

      // Signal C: Rapid geo / country change (< 2 hours since last login from another country)
      if (country) {
        const latestActiveDevice = await UserDevice.findOne({
          userId: user._id,
          accountType,
          revokedAt: null,
          lastCountry: { $nin: ['', null] },
        })
          .sort({ lastSeenAt: -1 })
          .lean();

        if (
          latestActiveDevice &&
          latestActiveDevice.lastCountry &&
          latestActiveDevice.lastCountry !== country &&
          latestActiveDevice.lastSeenAt &&
          Date.now() - new Date(latestActiveDevice.lastSeenAt).getTime() < 2 * 60 * 60 * 1000
        ) {
          suspiciousReasons.push(
            `Rapid location change detected (${latestActiveDevice.lastCountry} → ${country})`,
          );
        }
      }

      const isSuspicious = suspiciousReasons.length > 0;
      const now = new Date();

      // 3. Recognized active device & NOT suspicious -> silently update & return (NO email!)
      if (existingDevice && !existingDevice.revokedAt && !isSuspicious) {
        existingDevice.lastSeenAt = now;
        existingDevice.lastIp = ip || existingDevice.lastIp;
        if (country) existingDevice.lastCountry = country;
        if (deviceName) existingDevice.deviceName = deviceName;
        if (userAgent) existingDevice.userAgent = userAgent;
        existingDevice.loginCount = (existingDevice.loginCount || 0) + 1;
        await existingDevice.save();
        return { notified: false, recognized: true, device: existingDevice };
      }

      // 4. First-time rollout backfill: if user has 0 UserDevice records & logged in previously,
      // check if this IP or UA already appears in AuditLog over the last 30 days to avoid
      // sending a false-positive wave of "new device" emails to existing users.
      let isMigrationBackfill = false;
      if (!existingDevice && !isSuspicious && previousLastLogin) {
        const deviceCount = await UserDevice.countDocuments({ userId: user._id, accountType });
        if (deviceCount === 0) {
          const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
          const priorMatch = await AuditLog.findOne({
            actorId: user._id,
            action: 'LOGIN',
            'details.metadata.success': { $ne: false },
            createdAt: { $gte: thirtyDaysAgo },
            $or: [
              ...(ip ? [{ 'details.metadata.ipAddress': ip }] : []),
              ...(userAgent ? [{ 'details.metadata.userAgent': userAgent }] : []),
            ],
          }).lean();
          if (priorMatch) {
            isMigrationBackfill = true;
          }
        }
      }

      // 5. Upsert device record
      const deviceDoc = await UserDevice.findOneAndUpdate(
        { userId: user._id, accountType, deviceFingerprint: fingerprint },
        {
          $set: {
            deviceId: deviceId || existingDevice?.deviceId || undefined,
            deviceName,
            platform,
            userAgent,
            lastIp: ip,
            lastCountry: country || existingDevice?.lastCountry || '',
            lastSeenAt: now,
            isTrusted: !isSuspicious,
            revokedAt: null,
          },
          $setOnInsert: {
            firstIp: ip,
            firstSeenAt: now,
          },
          $inc: { loginCount: 1 },
        },
        { upsert: true, new: true },
      );

      // Suppress notification on immediate post-registration first login (within 5 min of signup)
      const isInitialSignupLogin =
        !isSuspicious &&
        !previousLastLogin &&
        user.createdAt &&
        Date.now() - new Date(user.createdAt).getTime() < 5 * 60 * 1000;

      if (isMigrationBackfill || isInitialSignupLogin) {
        return {
          notified: false,
          recognized: true,
          backfilled: isMigrationBackfill,
          device: deviceDoc,
        };
      }

      // 6. Emit NEW_DEVICE_LOGIN or SUSPICIOUS_LOGIN via NotificationEngineService
      const NotificationEngineService = require('./notificationEngineService');
      const eventType = isSuspicious ? 'SUSPICIOUS_LOGIN' : 'NEW_DEVICE_LOGIN';
      const dedupeKey = isSuspicious
        ? `suspicious_login:${user._id}:${ip || fingerprint}`
        : `new_device:${user._id}:${fingerprint}`;

      await NotificationEngineService.emitEvent({
        eventType,
        businessId: businessId || user.currentBusinessId || user.businessId || null,
        actorId: user._id,
        recipientUserIds: accountType === 'USER' ? [user._id] : [],
        explicitEmails: accountType === 'PLATFORM_ADMIN' && user.email ? [user.email] : [],
        title: isSuspicious
          ? 'Suspicious sign-in detected on your Storler account'
          : 'New device sign-in to your Storler account',
        message: isSuspicious
          ? `Suspicious login from ${deviceName} (${ip || 'Unknown IP'}): ${suspiciousReasons.join('; ')}.`
          : `A new sign-in occurred from ${deviceName} (${ip || 'Unknown IP'}). If this wasn't you, change your password immediately.`,
        entityType: 'User',
        entityId: user._id,
        dedupeKey,
        dedupeWindowMinutes: isSuspicious ? 30 : 60,
        templateData: {
          userName: user.firstName || user.name || user.email,
          device: deviceName,
          deviceName,
          platform,
          ipAddress: ip || 'Unknown',
          location: country || 'Unknown',
          reason: suspiciousReasons.join('; ') || 'Unrecognized device',
          timestamp: now.toUTCString(),
        },
      });

      return {
        notified: true,
        eventType,
        suspiciousReasons,
        device: deviceDoc,
      };
    } catch (err) {
      console.warn('[LoginSecurityService] evaluateAndNotifyLogin error:', err.message);
      return { notified: false, error: err.message };
    }
  }

  static async listDevices(userId, accountType = 'USER') {
    return UserDevice.find({ userId, accountType, revokedAt: null })
      .sort({ lastSeenAt: -1 })
      .lean();
  }

  static async revokeDevice(userId, deviceDocId, accountType = 'USER') {
    const doc = await UserDevice.findOneAndUpdate(
      { _id: deviceDocId, userId, accountType },
      { $set: { revokedAt: new Date(), isTrusted: false } },
      { new: true },
    );
    return doc;
  }
}

module.exports = LoginSecurityService;
