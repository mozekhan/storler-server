// controllers/platformController.js
const User = require('../models/User');
const Business = require('../models/Business');
const BusinessMembership = require('../models/BusinessMembership');
const Store = require('../models/Store');
const Plan = require('../models/Plan');
const Subscription = require('../models/Subscription');
const SubscriptionTransaction = require('../models/SubscriptionTransaction');
const Transaction = require('../models/Transaction');
const AuditLog = require('../models/AuditLog');
const PlatformAdmin = require('../models/PlatformAdmin');
const mongoose = require('mongoose');
const crypto = require('crypto');

// ============================================================
// PLATFORM STATS
// ============================================================

/**
 * GET /api/platform/stats
 * High-level platform overview numbers.
 */
exports.getStats = async (req, res) => {
  try {
    const [
      totalUsers,
      activeUsers,
      totalBusinesses,
      activeBusinesses,
      subscriptionsByStatus,
      subscriptionsByPlan,
      mrrAgg,
    ] = await Promise.all([
      User.countDocuments(),
      User.countDocuments({ isActive: true }),
      Business.countDocuments(),
      Business.countDocuments({ isActive: true }),
      Subscription.aggregate([
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      Subscription.aggregate([
        { $match: { status: { $in: ['TRIAL', 'ACTIVE', 'PAST_DUE'] } } },
        { $group: { _id: '$planCode', count: { $sum: 1 } } },
      ]),
      Subscription.aggregate([
        {
          $match: {
            status: 'ACTIVE',
            planCode: { $ne: 'FREE' },
          },
        },
        {
          $lookup: {
            from: 'plans',
            localField: 'planId',
            foreignField: '_id',
            as: 'plan',
          },
        },
        { $unwind: { path: '$plan', preserveNullAndEmptyArrays: true } },
        {
          $group: {
            _id: null,
            mrr: {
              $sum: {
                $cond: [
                  { $eq: ['$plan.interval', 'YEARLY'] },
                  { $divide: [{ $ifNull: ['$plan.priceNGN', 0] }, 12] },
                  { $ifNull: ['$plan.priceNGN', 0] },
                ],
              },
            },
          },
        },
      ]),
    ]);

    const statuses = {};
    for (const s of subscriptionsByStatus) statuses[s._id] = s.count;

    const byPlan = {};
    for (const p of subscriptionsByPlan) byPlan[p._id] = p.count;

    const mrr = mrrAgg[0]?.mrr || 0;

    res.json({
      success: true,
      data: {
        users: { total: totalUsers, active: activeUsers },
        businesses: { total: totalBusinesses, active: activeBusinesses },
        subscriptions: {
          byStatus: statuses,
          byPlan,
        },
        revenue: {
          mrr,
          arr: mrr * 12,
        },
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ============================================================
// USER MANAGEMENT
// ============================================================

/**
 * GET /api/platform/users
 * Paginated user list with search and filter.
 */
exports.getUsers = async (req, res) => {
  try {
    const { page = 1, limit = 20, search, role, isActive } = req.query;
    const filter = {};
    if (search) {
      filter.$or = [
        { firstName: { $regex: search, $options: 'i' } },
        { lastName: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } },
      ];
    }
    if (role) filter.role = role;
    if (isActive !== undefined) filter.isActive = isActive === 'true';

    const skip = (parseInt(page) - 1) * parseInt(limit);
    const [users, total] = await Promise.all([
      User.find(filter)
        .select('-password -refreshToken')
        .populate('storeId', 'name code')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit))
        .lean(),
      User.countDocuments(filter),
    ]);

    // Attach business memberships
    const userIds = users.map((u) => u._id);
    const memberships = await BusinessMembership.find({ userId: { $in: userIds } })
      .populate('businessId', 'name slug')
      .lean();
    const byUser = {};
    for (const m of memberships) {
      const uid = String(m.userId);
      if (!byUser[uid]) byUser[uid] = [];
      if (m.businessId) {
        byUser[uid].push({ _id: m.businessId._id, name: m.businessId.name, role: m.role });
      }
    }

    const enriched = users.map((u) => ({ ...u, businesses: byUser[String(u._id)] || [] }));

    res.json({
      success: true,
      data: {
        users: enriched,
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total,
          pages: Math.ceil(total / parseInt(limit)),
        },
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * PATCH /api/platform/users/:id/status
 * Body: { isActive: boolean }
 */
exports.setUserStatus = async (req, res) => {
  try {
    const { isActive } = req.body;
    if (typeof isActive !== 'boolean') {
      return res.status(400).json({ success: false, message: 'isActive must be boolean' });
    }

    const user = await User.findById(req.params.id).select('-password -refreshToken');
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    user.isActive = isActive;
    // Invalidate refresh tokens on suspension
    if (!isActive) user.refreshToken = null;
    await user.save();

    await AuditLog.create({
      actorId: req.platformAdmin._id,
      actorRole: req.platformAdmin.role,
      action: 'UPDATE',
      resourceType: 'User',
      resourceId: user._id,
      details: {
        after: { isActive },
        metadata: {
          scope: 'platform',
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        },
      },
      severity: isActive ? 'INFO' : 'WARNING',
    }).catch(() => {});

    res.json({ success: true, data: user });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ============================================================
// BUSINESS MANAGEMENT
// ============================================================

/**
 * GET /api/platform/businesses
 */
exports.getBusinesses = async (req, res) => {
  try {
    const { page = 1, limit = 20, search, isActive } = req.query;
    const filter = {};
    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: 'i' } },
        { slug: { $regex: search, $options: 'i' } },
      ];
    }
    if (isActive !== undefined) filter.isActive = isActive === 'true';

    const skip = (parseInt(page) - 1) * parseInt(limit);
    const [businesses, total] = await Promise.all([
      Business.find(filter)
        .populate('ownerId', 'firstName lastName email')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit))
        .lean(),
      Business.countDocuments(filter),
    ]);

    // Enrich with subscription + counts
    const ids = businesses.map((b) => b._id);
    const [subs, storeCounts, productCounts] = await Promise.all([
      Subscription.find({ businessId: { $in: ids }, status: { $in: ['TRIAL', 'ACTIVE', 'PAST_DUE'] } })
        .select('businessId planCode status currentPeriodEnd')
        .lean(),
      Store.aggregate([
        { $match: { businessId: { $in: ids } } },
        { $group: { _id: '$businessId', count: { $sum: 1 } } },
      ]),
      mongoose.model('Product').aggregate([
        { $match: { businessId: { $in: ids } } },
        { $group: { _id: '$businessId', count: { $sum: 1 } } },
      ]),
    ]);
    const subsBy = {};
    for (const s of subs) subsBy[String(s.businessId)] = s;
    const storesBy = {};
    for (const s of storeCounts) storesBy[String(s._id)] = s.count;
    const productsBy = {};
    for (const p of productCounts) productsBy[String(p._id)] = p.count;

    const enriched = businesses.map((b) => ({
      ...b,
      subscription: subsBy[String(b._id)] || null,
      storeCount: storesBy[String(b._id)] || 0,
      productCount: productsBy[String(b._id)] || 0,
    }));

    res.json({
      success: true,
      data: {
        businesses: enriched,
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total,
          pages: Math.ceil(total / parseInt(limit)),
        },
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * PATCH /api/platform/businesses/:id/status
 */
exports.setBusinessStatus = async (req, res) => {
  try {
    const { isActive } = req.body;
    if (typeof isActive !== 'boolean') {
      return res.status(400).json({ success: false, message: 'isActive must be boolean' });
    }

    const business = await Business.findById(req.params.id);
    if (!business) return res.status(404).json({ success: false, message: 'Business not found' });

    business.isActive = isActive;
    await business.save();

    await AuditLog.create({
      actorId: req.platformAdmin._id,
      actorRole: req.platformAdmin.role,
      action: 'UPDATE',
      resourceType: 'Store',  // reuse
      resourceId: business._id,
      storeId: business._id,
      details: {
        after: { isActive },
        metadata: {
          scope: 'platform',
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        },
      },
      severity: isActive ? 'INFO' : 'WARNING',
    }).catch(() => {});

    res.json({ success: true, data: business });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ============================================================
// PLAN MANAGEMENT
// ============================================================

/**
 * GET /api/platform/plans
 */
exports.getPlans = async (req, res) => {
  try {
    const plans = await Plan.find().sort({ sortOrder: 1 }).lean();
    res.json({ success: true, data: plans });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * POST /api/platform/plans
 * Creates a new plan.
 */
exports.createPlan = async (req, res) => {
  try {
    const plan = await Plan.create(req.body);
    await AuditLog.create({
      actorId: req.platformAdmin._id,
      actorRole: req.platformAdmin.role,
      action: 'CREATE',
      resourceType: 'Store',  // reuse
      resourceId: plan._id,
      details: {
        after: { code: plan.code, name: plan.name },
        metadata: { scope: 'platform', ipAddress: req.ip },
      },
    }).catch(() => {});
    res.status(201).json({ success: true, data: plan });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

/**
 * PATCH /api/platform/plans/:id
 */
exports.updatePlan = async (req, res) => {
  try {
    const plan = await Plan.findById(req.params.id);
    if (!plan) return res.status(404).json({ success: false, message: 'Plan not found' });

    // Don't allow changing the plan `code` (would break subscriptions)
    const updates = { ...req.body };
    delete updates.code;

    Object.assign(plan, updates);
    await plan.save();

    await AuditLog.create({
      actorId: req.platformAdmin._id,
      actorRole: req.platformAdmin.role,
      action: 'UPDATE',
      resourceType: 'Store',
      resourceId: plan._id,
      details: {
        after: updates,
        metadata: { scope: 'platform', ipAddress: req.ip },
      },
    }).catch(() => {});

    res.json({ success: true, data: plan });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

/**
 * DELETE /api/platform/plans/:id
 * Archive (soft-delete) — never hard-delete a plan that has subscriptions.
 */
exports.archivePlan = async (req, res) => {
  try {
    const plan = await Plan.findById(req.params.id);
    if (!plan) return res.status(404).json({ success: false, message: 'Plan not found' });

    const activeSubs = await Subscription.countDocuments({
      planId: plan._id,
      status: { $in: ['TRIAL', 'ACTIVE', 'PAST_DUE'] },
    });
    if (activeSubs > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot archive plan: ${activeSubs} active subscription(s) still use it. Migrate those first.`,
      });
    }

    plan.isActive = false;
    plan.isPublic = false;
    await plan.save();

    res.json({ success: true, data: plan });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ============================================================
// SUBSCRIPTION MANAGEMENT
// ============================================================

/**
 * GET /api/platform/subscriptions
 */
exports.getSubscriptions = async (req, res) => {
  try {
    const { page = 1, limit = 20, status, planCode, search } = req.query;
    const filter = {};
    if (status) filter.status = status;
    if (planCode) filter.planCode = planCode;

    const skip = (parseInt(page) - 1) * parseInt(limit);
    let query = Subscription.find(filter)
      .populate('businessId', 'name slug')
      .populate('planId', 'code name')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parseInt(limit));

    if (search) {
      // Search by business name — requires join
      const matchingBiz = await Business.find({
        name: { $regex: search, $options: 'i' },
      }).select('_id').lean();
      filter.businessId = { $in: matchingBiz.map((b) => b._id) };
      query = Subscription.find(filter)
        .populate('businessId', 'name slug')
        .populate('planId', 'code name')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit));
    }

    const [subs, total] = await Promise.all([
      query.lean(),
      Subscription.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: {
        subscriptions: subs,
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total,
          pages: Math.ceil(total / parseInt(limit)),
        },
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * POST /api/platform/subscriptions/grant
 * Body: { businessId, planCode, durationDays }
 * Manually grant a subscription (e.g. for a customer who paid via bank transfer).
 */
exports.grantSubscription = async (req, res) => {
  try {
    const { businessId, planCode, durationDays = 30 } = req.body;
    if (!businessId || !planCode) {
      return res.status(400).json({ success: false, message: 'businessId and planCode required' });
    }

    const [business, plan] = await Promise.all([
      Business.findById(businessId),
      Plan.findOne({ code: planCode, isActive: true }),
    ]);
    if (!business) return res.status(404).json({ success: false, message: 'Business not found' });
    if (!plan) return res.status(404).json({ success: false, message: 'Plan not found' });

    // Cancel any existing active subscription
    await Subscription.updateMany(
      { businessId, status: { $in: ['TRIAL', 'ACTIVE', 'PAST_DUE'] } },
      { $set: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: 'Replaced by manual grant' } },
    );

    const now = new Date();
    const periodEnd = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);

    const sub = await Subscription.create({
      businessId,
      planId: plan._id,
      planCode: plan.code,
      planSnapshot: { features: plan.features, limits: plan.limits },
      status: 'ACTIVE',
      provider: 'MANUAL',
      currentPeriodStart: now,
      currentPeriodEnd: periodEnd,
      autoRenew: false,
    });

    await SubscriptionTransaction.create({
      subscriptionId: sub._id,
      businessId,
      provider: 'MANUAL',
      providerEventId: `manual_grant_${sub._id}_${Date.now()}`,
      eventType: 'MANUAL_GRANT',
      rawPayload: { grantedBy: req.platformAdmin._id, durationDays },
    });

    await AuditLog.create({
      actorId: req.platformAdmin._id,
      actorRole: req.platformAdmin.role,
      action: 'UPDATE',
      resourceType: 'Store',
      resourceId: businessId,
      details: {
        after: { planCode, periodEnd },
        metadata: { scope: 'platform', ipAddress: req.ip, action: 'manual_grant' },
      },
    }).catch(() => {});

    res.status(201).json({ success: true, data: sub });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * POST /api/platform/subscriptions/:id/extend
 * Body: { days }
 */
exports.extendSubscription = async (req, res) => {
  try {
    const { days = 30 } = req.body;
    const sub = await Subscription.findById(req.params.id);
    if (!sub) return res.status(404).json({ success: false, message: 'Subscription not found' });

    const base = sub.currentPeriodEnd && sub.currentPeriodEnd > new Date()
      ? sub.currentPeriodEnd
      : new Date();
    sub.currentPeriodEnd = new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
    if (sub.status === 'EXPIRED') sub.status = 'ACTIVE';
    await sub.save();

    await AuditLog.create({
      actorId: req.platformAdmin._id,
      actorRole: req.platformAdmin.role,
      action: 'UPDATE',
      resourceType: 'Store',
      resourceId: sub.businessId,
      details: {
        after: { currentPeriodEnd: sub.currentPeriodEnd, status: sub.status },
        metadata: { scope: 'platform', ipAddress: req.ip, action: 'extend', days },
      },
    }).catch(() => {});

    res.json({ success: true, data: sub });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ============================================================
// PLATFORM ANALYTICS
// ============================================================

/**
 * GET /api/platform/analytics
 * Subscription growth, revenue trends.
 */
exports.getAnalytics = async (req, res) => {
  try {
    const [subGrowth, revenueTrend, planDistribution] = await Promise.all([
      Subscription.aggregate([
        {
          $group: {
            _id: {
              year: { $year: '$createdAt' },
              month: { $month: '$createdAt' },
            },
            newSubs: { $sum: 1 },
          },
        },
        { $sort: { '_id.year': 1, '_id.month': 1 } },
        { $limit: 24 },
      ]),
      SubscriptionTransaction.aggregate([
        { $match: { eventType: { $in: ['PURCHASE', 'RENEWAL'] } } },
        {
          $group: {
            _id: {
              year: { $year: '$createdAt' },
              month: { $month: '$createdAt' },
            },
            revenue: { $sum: '$amount' },
          },
        },
        { $sort: { '_id.year': 1, '_id.month': 1 } },
        { $limit: 24 },
      ]),
      Subscription.aggregate([
        { $match: { status: { $in: ['TRIAL', 'ACTIVE'] } } },
        { $group: { _id: '$planCode', count: { $sum: 1 } } },
      ]),
    ]);

    res.json({
      success: true,
      data: { subGrowth, revenueTrend, planDistribution },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ============================================================
// PAYMENTS (SubscriptionTransaction ledger)
// ============================================================

exports.getPayments = async (req, res) => {
  try {
    const { provider, eventType, startDate, endDate, page = 1, limit = 20 } = req.query;
    const filter = {};
    if (provider) filter.provider = provider;
    if (eventType) filter.eventType = eventType;
    if (startDate || endDate) {
      filter.createdAt = {};
      if (startDate) filter.createdAt.$gte = new Date(startDate);
      if (endDate) filter.createdAt.$lte = new Date(endDate);
    }

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(100, Math.max(1, Number(limit) || 20));
    const skip = (pageNum - 1) * limitNum;

    const [payments, total] = await Promise.all([
      SubscriptionTransaction.find(filter)
        .select('-rawPayload')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limitNum)
        .populate('businessId', 'name')
        .lean(),
      SubscriptionTransaction.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: {
        payments,
        total,
        page: pageNum,
        pages: Math.ceil(total / limitNum),
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ============================================================
// STORES (cross-platform list)
// ============================================================

exports.getStores = async (req, res) => {
  try {
    const { businessId, page = 1, limit = 20, search } = req.query;
    const filter = {};
    if (businessId) filter.businessId = businessId;
    if (search) filter.name = { $regex: search, $options: 'i' };

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(100, Math.max(1, Number(limit) || 20));
    const skip = (pageNum - 1) * limitNum;

    const [stores, total] = await Promise.all([
      Store.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limitNum)
        .populate('businessId', 'name')
        .lean(),
      Store.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: {
        stores,
        total,
        page: pageNum,
        pages: Math.ceil(total / limitNum),
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ============================================================
// PLATFORM ADMINS CRUD
// ============================================================

exports.getAdmins = async (req, res) => {
  try {
    const { page = 1, limit = 20 } = req.query;
    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(100, Math.max(1, Number(limit) || 20));
    const skip = (pageNum - 1) * limitNum;

    const [admins, total] = await Promise.all([
      PlatformAdmin.find({}, '-password -refreshToken -twoFactorSecret -recoveryCodes')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limitNum)
        .lean(),
      PlatformAdmin.countDocuments(),
    ]);

    res.json({
      success: true,
      data: {
        admins,
        total,
        page: pageNum,
        pages: Math.ceil(total / limitNum),
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.createAdmin = async (req, res) => {
  try {
    if (req.admin.role !== 'SUPER_ADMIN') {
      return res.status(403).json({ success: false, message: 'Only SUPER_ADMIN can create admins' });
    }
    const { email, password, firstName, lastName, role, permissions } = req.body;
    if (!email || !password || !firstName || !lastName) {
      return res.status(400).json({ success: false, message: 'email, password, firstName, lastName are required' });
    }
    if (password.length < 12) {
      return res.status(400).json({ success: false, message: 'Password must be at least 12 characters' });
    }
    const existing = await PlatformAdmin.findOne({ email: email.toLowerCase() });
    if (existing) {
      return res.status(409).json({ success: false, message: 'Admin with this email already exists' });
    }
    const admin = await PlatformAdmin.create({
      email: email.toLowerCase(),
      password,
      firstName,
      lastName,
      role: role || 'ADMIN',
      permissions: permissions || ['platform:stats'],
      createdBy: req.admin._id,
    });
    const safe = admin.toObject();
    delete safe.password;
    delete safe.refreshToken;
    delete safe.twoFactorSecret;
    delete safe.recoveryCodes;
    res.status(201).json({ success: true, data: safe });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.updateAdmin = async (req, res) => {
  try {
    if (req.admin.role !== 'SUPER_ADMIN') {
      return res.status(403).json({ success: false, message: 'Only SUPER_ADMIN can update admins' });
    }
    const { id } = req.params;
    const { permissions, role, isActive } = req.body;
    const update = {};
    if (permissions !== undefined) update.permissions = permissions;
    if (role !== undefined) update.role = role;
    if (isActive !== undefined) update.isActive = isActive;

    const admin = await PlatformAdmin.findByIdAndUpdate(
      id,
      update,
      { new: true, runValidators: true, select: '-password -refreshToken -twoFactorSecret -recoveryCodes' },
    ).lean();
    if (!admin) return res.status(404).json({ success: false, message: 'Admin not found' });
    res.json({ success: true, data: admin });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ============================================================
// CANCEL SUBSCRIPTION
// ============================================================

exports.cancelSubscription = async (req, res) => {
  try {
    const { id } = req.params;
    const { reason } = req.body || {};
    const sub = await Subscription.findById(id);
    if (!sub) return res.status(404).json({ success: false, message: 'Subscription not found' });
    if (['CANCELLED', 'EXPIRED'].includes(sub.status)) {
      return res.status(400).json({ success: false, message: `Subscription is already ${sub.status}` });
    }
    sub.status = 'CANCELLED';
    sub.cancelledAt = new Date();
    sub.cancelReason = reason || 'Cancelled by platform admin';
    await sub.save();

    await AuditLog.create({
      actorId: req.admin._id,
      actorRole: req.admin.role,
      action: 'SUBSCRIPTION_CANCELLED',
      resourceType: 'Subscription',
      resourceId: sub._id,
      businessId: sub.businessId,
      details: { metadata: { reason: sub.cancelReason, scope: 'platform' } },
    }).catch(() => {});

    res.json({ success: true, data: sub });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ============================================================
// SYSTEM HEALTH
// ============================================================

exports.getHealth = async (req, res) => {
  try {
    const mongoState = mongoose.connection.readyState;
    const mongoStatus =
      mongoState === 1 ? 'connected' : mongoState === 2 ? 'connecting' : 'disconnected';

    let redisStatus = 'unknown';
    try {
      const redisClient = require('../config/redis');
      const client = redisClient.getClient?.();
      if (client && client.status === 'ready') {
        redisStatus = 'connected';
      } else if (client) {
        redisStatus = client.status || 'disconnected';
      } else {
        redisStatus = 'not_configured';
      }
    } catch {
      redisStatus = 'disconnected';
    }

    const mem = process.memoryUsage();
    res.json({
      success: true,
      data: {
        status: mongoStatus === 'connected' ? 'healthy' : 'degraded',
        uptime: process.uptime(),
        timestamp: new Date().toISOString(),
        memory: {
          heapUsed: Math.round(mem.heapUsed / 1024 / 1024),
          heapTotal: Math.round(mem.heapTotal / 1024 / 1024),
          rss: Math.round(mem.rss / 1024 / 1024),
          unit: 'MB',
        },
        services: {
          mongodb: mongoStatus,
          redis: redisStatus,
        },
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ============================================================
// PAYMENTS (SubscriptionTransaction ledger)
// ============================================================
exports.getPayments = async (req, res) => {
  try {
    const { provider, eventType, startDate, endDate, page = 1, limit = 20 } = req.query;
    const filter = {};
    if (provider) filter.provider = provider;
    if (eventType) filter.eventType = eventType;
    if (startDate || endDate) {
      filter.createdAt = {};
      if (startDate) filter.createdAt.$gte = new Date(startDate);
      if (endDate) filter.createdAt.$lte = new Date(endDate);
    }
    const skip = (Number(page) - 1) * Number(limit);
    const [payments, total] = await Promise.all([
      SubscriptionTransaction.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit))
        .populate('businessId', 'name')
        .lean(),
      SubscriptionTransaction.countDocuments(filter),
    ]);
    res.json({ success: true, data: { payments, total, page: Number(page), pages: Math.ceil(total / Number(limit)) } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ============================================================
// STORES (cross-platform list)
// ============================================================
exports.getStores = async (req, res) => {
  try {
    const { businessId, page = 1, limit = 20, search } = req.query;
    const filter = {};
    if (businessId) filter.businessId = businessId;
    if (search) filter.name = { $regex: search, $options: 'i' };
    const skip = (Number(page) - 1) * Number(limit);
    const [stores, total] = await Promise.all([
      Store.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit))
        .populate('businessId', 'name')
        .lean(),
      Store.countDocuments(filter),
    ]);
    res.json({ success: true, data: { stores, total, page: Number(page), pages: Math.ceil(total / Number(limit)) } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ============================================================
// PLATFORM ADMINS CRUD
// ============================================================
exports.getAdmins = async (req, res) => {
  try {
    const { page = 1, limit = 20 } = req.query;
    const skip = (Number(page) - 1) * Number(limit);
    const [admins, total] = await Promise.all([
      PlatformAdmin.find({}, '-password -refreshToken -twoFASecret')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit))
        .lean(),
      PlatformAdmin.countDocuments(),
    ]);
    res.json({ success: true, data: { admins, total, page: Number(page), pages: Math.ceil(total / Number(limit)) } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.createAdmin = async (req, res) => {
  try {
    if (req.admin.role !== 'SUPER_ADMIN') {
      return res.status(403).json({ success: false, message: 'Only SUPER_ADMIN can create admins' });
    }
    const { email, password, firstName, lastName, role, permissions } = req.body;
    if (!email || !password || !firstName || !lastName) {
      return res.status(400).json({ success: false, message: 'email, password, firstName, lastName are required' });
    }
    const existing = await PlatformAdmin.findOne({ email: email.toLowerCase() });
    if (existing) return res.status(409).json({ success: false, message: 'Admin with this email already exists' });
    const admin = await PlatformAdmin.create({
      email: email.toLowerCase(), password, firstName, lastName,
      role: role || 'ADMIN',
      permissions: permissions || [],
    });
    const { password: _, refreshToken: __, twoFASecret: ___, ...safe } = admin.toObject();
    res.status(201).json({ success: true, data: safe });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.updateAdmin = async (req, res) => {
  try {
    if (req.admin.role !== 'SUPER_ADMIN') {
      return res.status(403).json({ success: false, message: 'Only SUPER_ADMIN can update admins' });
    }
    const { id } = req.params;
    const { permissions, role, isActive } = req.body;
    const update = {};
    if (permissions !== undefined) update.permissions = permissions;
    if (role !== undefined) update.role = role;
    if (isActive !== undefined) update.isActive = isActive;
    const admin = await PlatformAdmin.findByIdAndUpdate(id, update, { new: true, select: '-password -refreshToken -twoFASecret' }).lean();
    if (!admin) return res.status(404).json({ success: false, message: 'Admin not found' });
    res.json({ success: true, data: admin });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ============================================================
// CANCEL SUBSCRIPTION
// ============================================================
exports.cancelSubscription = async (req, res) => {
  try {
    const { id } = req.params;
    const { reason } = req.body;
    const sub = await Subscription.findById(id);
    if (!sub) return res.status(404).json({ success: false, message: 'Subscription not found' });
    if (['CANCELLED', 'EXPIRED'].includes(sub.status)) {
      return res.status(400).json({ success: false, message: `Subscription is already ${sub.status}` });
    }
    sub.status = 'CANCELLED';
    sub.cancelledAt = new Date();
    sub.cancelReason = reason || 'Cancelled by platform admin';
    await sub.save();
    res.json({ success: true, data: sub });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ============================================================
// SYSTEM HEALTH
// ============================================================
exports.getHealth = async (req, res) => {
  try {
    const mongoState = mongoose.connection.readyState;
    const mongoStatus = mongoState === 1 ? 'connected' : mongoState === 2 ? 'connecting' : 'disconnected';

    let redisStatus = 'unknown';
    try {
      const redisClient = require('../config/redis');
      if (redisClient && typeof redisClient.ping === 'function') {
        await redisClient.ping();
        redisStatus = 'connected';
      } else {
        redisStatus = 'not_configured';
      }
    } catch {
      redisStatus = 'disconnected';
    }

    const mem = process.memoryUsage();
    res.json({
      success: true,
      data: {
        status: mongoStatus === 'connected' ? 'healthy' : 'degraded',
        uptime: process.uptime(),
        timestamp: new Date().toISOString(),
        memory: {
          heapUsed: Math.round(mem.heapUsed / 1024 / 1024),
          heapTotal: Math.round(mem.heapTotal / 1024 / 1024),
          rss: Math.round(mem.rss / 1024 / 1024),
          unit: 'MB',
        },
        services: {
          mongodb: mongoStatus,
          redis: redisStatus,
        },
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};