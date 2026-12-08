// controllers/platformAuditController.js
const AuditLog = require('../models/AuditLog');
const User = require('../models/User');
const PlatformAdmin = require('../models/PlatformAdmin');
const Business = require('../models/Business');
const Store = require('../models/Store');

exports.list = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 25,
      scope = 'all',
      search,
      action,
      resourceType,
      severity,
      businessId,
      startDate,
      endDate,
    } = req.query;

    const filter = {};
    if (scope === 'platform') {
      filter['details.metadata.scope'] = 'platform';
    } else if (scope === 'business') {
      filter['details.metadata.scope'] = { $ne: 'platform' };
    }

    if (action) filter.action = String(action).toUpperCase();
    if (resourceType) filter.resourceType = resourceType;
    if (severity) filter.severity = String(severity).toUpperCase();
    if (businessId) filter.businessId = businessId;

    if (search && String(search).trim()) {
      const rx = { $regex: String(search).trim(), $options: 'i' };
      filter.$or = [
        { action: rx },
        { resourceType: rx },
        { actorRole: rx },
        { 'details.metadata.action': rx },
        { 'details.metadata.reason': rx },
        { 'details.metadata.ipAddress': rx },
      ];
    }

    if (startDate || endDate) {
      filter.timestamp = {};
      if (startDate) filter.timestamp.$gte = new Date(startDate);
      if (endDate) {
        const end = new Date(endDate);
        if (String(endDate).length <= 10) end.setHours(23, 59, 59, 999);
        filter.timestamp.$lte = end;
      }
    }

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 25));
    const skip = (pageNum - 1) * limitNum;

    const [logs, total, criticalCount, warningCount, platformCount] = await Promise.all([
      AuditLog.find(filter)
        .sort({ timestamp: -1, createdAt: -1 })
        .skip(skip)
        .limit(limitNum)
        .lean(),
      AuditLog.countDocuments(filter),
      AuditLog.countDocuments({ ...filter, severity: 'CRITICAL' }),
      AuditLog.countDocuments({ ...filter, severity: 'WARNING' }),
      AuditLog.countDocuments({ ...filter, 'details.metadata.scope': 'platform' }),
    ]);

    // Batch-resolve actor, business, and store names (no N+1 queries)
    const actorIds = Array.from(new Set(logs.map((l) => l.actorId && String(l.actorId)).filter(Boolean)));
    const bizIds = Array.from(new Set(logs.map((l) => l.businessId && String(l.businessId)).filter(Boolean)));
    const storeIds = Array.from(new Set(logs.map((l) => l.storeId && String(l.storeId)).filter(Boolean)));

    const [users, admins, businesses, stores] = await Promise.all([
      actorIds.length
        ? User.find({ _id: { $in: actorIds } }).select('firstName lastName name email').lean()
        : [],
      actorIds.length
        ? PlatformAdmin.find({ _id: { $in: actorIds } }).select('firstName lastName name email role').lean()
        : [],
      bizIds.length
        ? Business.find({ _id: { $in: bizIds } }).select('name slug').lean()
        : [],
      storeIds.length
        ? Store.find({ _id: { $in: storeIds } }).select('name code').lean()
        : [],
    ]);

    const actorMap = new Map();
    for (const u of users) {
      actorMap.set(String(u._id), {
        name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.name || u.email,
        email: u.email,
        kind: 'USER',
      });
    }
    for (const a of admins) {
      actorMap.set(String(a._id), {
        name: [a.firstName, a.lastName].filter(Boolean).join(' ') || a.name || a.email,
        email: a.email,
        kind: 'PLATFORM_ADMIN',
      });
    }

    const bizMap = new Map(businesses.map((b) => [String(b._id), b.name]));
    const storeMap = new Map(stores.map((s) => [String(s._id), s.name]));

    const enrichedLogs = logs.map((l) => {
      const actor = l.actorId ? actorMap.get(String(l.actorId)) : null;
      return {
        ...l,
        actorName: actor?.name || 'System',
        actorEmail: actor?.email || '',
        actorKind: actor?.kind || (l.details?.metadata?.scope === 'platform' ? 'PLATFORM_ADMIN' : 'USER'),
        businessName: l.businessId ? bizMap.get(String(l.businessId)) || '' : '',
        storeName: l.storeId ? storeMap.get(String(l.storeId)) || '' : '',
        scope: l.details?.metadata?.scope === 'platform' ? 'platform' : 'business',
      };
    });

    res.json({
      success: true,
      data: {
        logs: enrichedLogs,
        summary: {
          total,
          criticalCount,
          warningCount,
          platformCount,
          businessCount: Math.max(0, total - platformCount),
        },
        pagination: {
          page: pageNum,
          limit: limitNum,
          total,
          pages: Math.max(1, Math.ceil(total / limitNum)),
        },
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
