const mongoose = require('mongoose');
const Business = require('../../models/Business');
const User = require('../../models/User');
const Store = require('../../models/Store');
const Plan = require('../../models/Plan');
const Subscription = require('../../models/Subscription');
const SubscriptionTransaction = require('../../models/SubscriptionTransaction');
const UsageCounter = require('../../models/UsageCounter');
const Transaction = require('../../models/Transaction');
const AuditLog = require('../../models/AuditLog');
const ReportExport = require('../../models/ReportExport');
const ReportSchedule = require('../../models/ReportSchedule');
const { roundMoney, safePercentage, divSafe } = require('../utils/money');

async function getPlatformOverview() {
  const now = new Date();
  const d30 = new Date(now.getTime() - 30 * 86400000);
  const d60 = new Date(now.getTime() - 60 * 86400000);

  const [
    totalBusinesses,
    activeBusinesses,
    inactiveBusinesses,
    newLast30,
    newPrev30,
    activatedCount,
    byCategory,
    bySubPlan,
    totalUsers,
    activeUsers,
    totalStores,
  ] = await Promise.all([
    Business.countDocuments(),
    Business.countDocuments({ isActive: true }),
    Business.countDocuments({ isActive: false }),
    Business.countDocuments({ createdAt: { $gte: d30 } }),
    Business.countDocuments({ createdAt: { $gte: d60, $lt: d30 } }),
    Business.countDocuments({ onboardingStep: 'completed' }),
    Business.aggregate([
      { $group: { _id: { $ifNull: ['$category', 'general'] }, count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]),
    Subscription.aggregate([
      { $match: { status: { $in: ['ACTIVE', 'TRIAL'] } } },
      { $group: { _id: '$planCode', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]),
    User.countDocuments(),
    User.countDocuments({ isActive: true }),
    Store.countDocuments(),
  ]);

  const growthRate =
    newPrev30 > 0
      ? safePercentage(newLast30 - newPrev30, newPrev30, 1)
      : newLast30 > 0
        ? 100
        : 0;

  return {
    businesses: {
      total: totalBusinesses,
      active: activeBusinesses,
      inactiveOrSuspended: inactiveBusinesses,
      newRegistrations30d: newLast30,
      growthRatePercent: growthRate,
      activationRatePercent: safePercentage(activatedCount, totalBusinesses, 1),
      byIndustry: byCategory.map((c) => ({ industry: c._id, count: c.count })),
      byPlan: bySubPlan.map((p) => ({ planCode: p._id, count: p.count })),
    },
    users: { total: totalUsers, active: activeUsers },
    stores: { total: totalStores },
    generatedAt: new Date().toISOString(),
  };
}

async function getSubscriptionAnalytics() {
  const [plans, subs, txEvents] = await Promise.all([
    Plan.find().sort({ sortOrder: 1 }).lean(),
    Subscription.find().lean(),
    SubscriptionTransaction.aggregate([
      { $group: { _id: '$eventType', count: { $sum: 1 }, amount: { $sum: '$amount' } } },
    ]),
  ]);

  const byStatus = {};
  const byPlan = {};
  const byProvider = {};

  for (const s of subs) {
    byStatus[s.status] = (byStatus[s.status] || 0) + 1;
    byPlan[s.planCode] = (byPlan[s.planCode] || 0) + 1;
    byProvider[s.provider] = (byProvider[s.provider] || 0) + 1;
  }

  const activeCount = byStatus.ACTIVE || 0;
  const trialCount = byStatus.TRIAL || 0;
  const churnedCount = (byStatus.CANCELLED || 0) + (byStatus.EXPIRED || 0);
  const renewals = txEvents.find((e) => e._id === 'RENEWAL')?.count || 0;
  const purchases = txEvents.find((e) => e._id === 'PURCHASE')?.count || 0;

  return {
    plans: plans.map((p) => ({
      code: p.code,
      name: p.name,
      priceNGN: p.priceNGN,
      priceUSD: p.priceUSD,
      interval: p.interval,
      isActive: p.isActive,
      subscriberCount: byPlan[p.code] || 0,
    })),
    summary: {
      totalSubscriptions: subs.length,
      activeSubscriptions: activeCount,
      trialSubscriptions: trialCount,
      expiredSubscriptions: byStatus.EXPIRED || 0,
      cancelledSubscriptions: byStatus.CANCELLED || 0,
      pastDueSubscriptions: byStatus.PAST_DUE || 0,
      churnRatePercent: safePercentage(churnedCount, subs.length, 2),
      trialToPaidConversionPercent: safePercentage(activeCount, activeCount + trialCount, 2),
      renewalsCount: renewals,
      purchasesCount: purchases,
    },
    byStatus,
    byPlan,
    byProvider,
    generatedAt: new Date().toISOString(),
  };
}

async function getPlatformRevenueAnalytics() {
  const [plans, activeSubs, txByMonth, txByPlan, txByMethod, failuresAndRefunds] = await Promise.all([
    Plan.find().lean(),
    Subscription.find({ status: 'ACTIVE' }).lean(),
    SubscriptionTransaction.aggregate([
      { $match: { eventType: { $in: ['PURCHASE', 'RENEWAL'] } } },
      {
        $group: {
          _id: {
            period: { $dateToString: { format: '%Y-%m', date: '$createdAt' } },
            currency: { $ifNull: ['$currency', 'NGN'] },
          },
          revenue: { $sum: { $ifNull: ['$amount', 0] } },
          count: { $sum: 1 },
        },
      },
      { $sort: { '_id.period': 1 } },
    ]),
    SubscriptionTransaction.aggregate([
      { $match: { eventType: { $in: ['PURCHASE', 'RENEWAL'] } } },
      {
        $lookup: {
          from: 'subscriptions',
          localField: 'subscriptionId',
          foreignField: '_id',
          as: 'sub',
        },
      },
      { $unwind: { path: '$sub', preserveNullAndEmptyArrays: true } },
      {
        $group: {
          _id: { planCode: { $ifNull: ['$sub.planCode', 'UNKNOWN'] }, currency: { $ifNull: ['$currency', 'NGN'] } },
          revenue: { $sum: { $ifNull: ['$amount', 0] } },
          count: { $sum: 1 },
        },
      },
    ]),
    SubscriptionTransaction.aggregate([
      { $match: { eventType: { $in: ['PURCHASE', 'RENEWAL'] } } },
      {
        $group: {
          _id: '$provider',
          revenue: { $sum: { $ifNull: ['$amount', 0] } },
          count: { $sum: 1 },
        },
      },
    ]),
    SubscriptionTransaction.aggregate([
      { $match: { eventType: { $in: ['PAYMENT_FAILED', 'REFUND', 'CANCELLATION', 'BILLING_ISSUE'] } } },
      { $group: { _id: '$eventType', count: { $sum: 1 }, amount: { $sum: { $ifNull: ['$amount', 0] } } } },
    ]),
  ]);

  const planMap = new Map(plans.map((p) => [p.code, p]));
  let mrrNGN = 0;
  let mrrUSD = 0;
  let payingAccounts = 0;

  for (const s of activeSubs) {
    const plan = planMap.get(s.planCode) || s.planSnapshot;
    if (!plan) continue;
    const ngn = Number(plan.priceNGN || 0);
    const usd = Number(plan.priceUSD || 0);
    const divisor = plan.interval === 'YEARLY' ? 12 : 1;
    if (ngn > 0 || usd > 0) payingAccounts++;
    mrrNGN += ngn / divisor;
    mrrUSD += usd / divisor;
  }

  return {
    mrr: {
      NGN: roundMoney(mrrNGN, 'NGN'),
      USD: roundMoney(mrrUSD, 'USD'),
    },
    arr: {
      NGN: roundMoney(mrrNGN * 12, 'NGN'),
      USD: roundMoney(mrrUSD * 12, 'USD'),
    },
    arpaNGN: payingAccounts > 0 ? roundMoney(divSafe(mrrNGN, payingAccounts, 2), 'NGN') : 0,
    payingAccounts,
    revenueTrend: txByMonth.map((r) => ({
      period: r._id.period,
      currency: r._id.currency,
      revenue: roundMoney(r.revenue, r._id.currency),
      transactions: r.count,
    })),
    revenueByPlan: txByPlan.map((r) => ({
      planCode: r._id.planCode,
      currency: r._id.currency,
      revenue: roundMoney(r.revenue, r._id.currency),
      count: r.count,
    })),
    revenueByProvider: txByMethod,
    failuresAndRefunds,
    generatedAt: new Date().toISOString(),
  };
}

async function getPlatformUsageAnalytics() {
  const now = new Date();
  const d1 = new Date(now.getTime() - 1 * 86400000);
  const d30 = new Date(now.getTime() - 30 * 86400000);

  const [dau, mau, totalTx30d, recentUsageCounters, activeBusinesses30d] = await Promise.all([
    User.countDocuments({ lastLogin: { $gte: d1 } }),
    User.countDocuments({ lastLogin: { $gte: d30 } }),
    Transaction.countDocuments({ createdAt: { $gte: d30 } }),
    UsageCounter.find({ periodStart: { $gte: new Date(now.getFullYear(), now.getMonth() - 1, 1) } })
      .populate('businessId', 'name')
      .limit(100)
      .lean(),
    Transaction.distinct('businessId', { createdAt: { $gte: d30 } }),
  ]);

  const featureTotals = {};
  for (const uc of recentUsageCounters) {
    const entries = uc.counters instanceof Map ? Array.from(uc.counters.entries()) : Object.entries(uc.counters || {});
    for (const [k, v] of entries) {
      featureTotals[k] = (featureTotals[k] || 0) + Number(v || 0);
    }
  }

  return {
    activeUsers: {
      dailyActiveUsers: dau,
      monthlyActiveUsers: mau,
      dauMauStickinessPercent: safePercentage(dau, mau, 1),
    },
    activeBusinesses30d: activeBusinesses30d.length,
    transactionVolume30d: totalTx30d,
    featureUsageTotals: featureTotals,
    generatedAt: new Date().toISOString(),
  };
}

async function getPlatformSystemOperations() {
  const d7 = new Date(Date.now() - 7 * 86400000);
  const [failedExports, failedSchedules, securityEvents, gatewayFailures] = await Promise.all([
    ReportExport.countDocuments({ status: 'FAILED', createdAt: { $gte: d7 } }),
    ReportSchedule.countDocuments({ status: 'FAILED' }),
    AuditLog.find({ severity: 'CRITICAL', timestamp: { $gte: d7 } })
      .sort({ timestamp: -1 })
      .limit(20)
      .lean(),
    SubscriptionTransaction.countDocuments({ eventType: 'PAYMENT_FAILED', createdAt: { $gte: d7 } }),
  ]);

  const mem = process.memoryUsage();
  const mongoReady = mongoose.connection.readyState === 1;

  return {
    status: mongoReady ? 'HEALTHY' : 'DEGRADED',
    uptimeSeconds: Math.round(process.uptime()),
    memoryMB: {
      heapUsed: Math.round(mem.heapUsed / 1024 / 1024),
      heapTotal: Math.round(mem.heapTotal / 1024 / 1024),
      rss: Math.round(mem.rss / 1024 / 1024),
    },
    services: {
      mongodb: mongoReady ? 'connected' : 'disconnected',
    },
    operationalCounters7d: {
      failedExports,
      failedScheduledReports: failedSchedules,
      paymentGatewayFailures: gatewayFailures,
      criticalSecurityEvents: securityEvents.length,
    },
    recentCriticalSecurityEvents: securityEvents,
    generatedAt: new Date().toISOString(),
  };
}

async function getProductStudioAnalytics() {
  const ProductImageJob = require('../../models/ProductImageJob');
  const Product = require('../../models/Product');
  const d30 = new Date(Date.now() - 30 * 86400000);

  const [
    statusCounts,
    styleCounts,
    categoryCounts,
    costAgg,
    adoptionCounts,
    topBusinesses,
    recentFailedJobs,
  ] = await Promise.all([
    ProductImageJob.aggregate([
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    ProductImageJob.aggregate([
      { $group: { _id: '$enhancementStyle', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]),
    ProductImageJob.aggregate([
      { $group: { _id: '$categoryProfile', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]),
    ProductImageJob.aggregate([
      {
        $group: {
          _id: null,
          totalCostUSD: { $sum: { $ifNull: ['$estimatedCostUSD', 0] } },
          cost30dUSD: {
            $sum: {
              $cond: [{ $gte: ['$createdAt', d30] }, { $ifNull: ['$estimatedCostUSD', 0] }, 0],
            },
          },
          avgDurationMs: { $avg: { $ifNull: ['$processingDurationMs', 0] } },
          totalJobs30d: {
            $sum: { $cond: [{ $gte: ['$createdAt', d30] }, 1, 0] },
          },
        },
      },
    ]),
    Product.aggregate([
      { $match: { isActive: true } },
      { $group: { _id: { $ifNull: ['$activeImageVersion', 'NONE'] }, count: { $sum: 1 } } },
    ]),
    ProductImageJob.aggregate([
      { $match: { createdAt: { $gte: d30 } } },
      { $group: { _id: '$businessId', jobs: { $sum: 1 }, costUSD: { $sum: { $ifNull: ['$estimatedCostUSD', 0] } } } },
      { $sort: { jobs: -1 } },
      { $limit: 10 },
      { $lookup: { from: 'businesses', localField: '_id', foreignField: '_id', as: 'biz' } },
      { $unwind: { path: '$biz', preserveNullAndEmptyArrays: true } },
      { $project: { businessId: '$_id', businessName: { $ifNull: ['$biz.name', 'Unknown'] }, jobs: 1, costUSD: { $round: ['$costUSD', 4] } } },
    ]),
    ProductImageJob.find({ status: 'FAILED' })
      .sort({ createdAt: -1 })
      .limit(10)
      .select('businessId productName categoryProfile provider errorCode errorMessage createdAt')
      .lean(),
  ]);

  const byStatus = {};
  for (const s of statusCounts) byStatus[s._id || 'UNKNOWN'] = s.count;

  const adoption = { NONE: 0, ORIGINAL: 0, ENHANCED: 0 };
  for (const a of adoptionCounts) adoption[a._id || 'NONE'] = a.count;

  const cost = costAgg[0] || { totalCostUSD: 0, cost30dUSD: 0, avgDurationMs: 0, totalJobs30d: 0 };

  return {
    jobsByStatus: byStatus,
    totalJobs: Object.values(byStatus).reduce((acc, n) => acc + n, 0),
    jobs30d: cost.totalJobs30d || 0,
    estimatedTotalCostUSD: Number((cost.totalCostUSD || 0).toFixed(4)),
    estimatedCost30dUSD: Number((cost.cost30dUSD || 0).toFixed(4)),
    avgProcessingDurationMs: Math.round(cost.avgDurationMs || 0),
    productImageAdoption: adoption,
    styleDistribution: styleCounts.map((s) => ({ style: s._id || 'AUTO STUDIO', count: s.count })),
    categoryDistribution: categoryCounts.map((c) => ({ category: c._id || 'GENERAL_MERCHANDISE', count: c.count })),
    topBusinesses30d: topBusinesses,
    recentFailedJobs,
    generatedAt: new Date().toISOString(),
  };
}

module.exports = {
  getPlatformOverview,
  getSubscriptionAnalytics,
  getPlatformRevenueAnalytics,
  getPlatformUsageAnalytics,
  getPlatformSystemOperations,
  getProductStudioAnalytics,
};
