// controllers/businessController.js
const BusinessService = require('../services/businessService');
const Business = require('../models/Business');
const Store = require('../models/Store');
const User = require('../models/User');
const StoreService = require('../services/storeService');
const BusinessMembership = require('../models/BusinessMembership');

/**
 * POST /api/businesses
 * Create a new business. The authenticated user becomes its OWNER.
 * Body: { name, category?, currency?, timezone? }
 */
exports.createBusiness = async (req, res) => {
  try {
    // Enforce multi-business plan limit when user already owns >= 1 business
    const ownedBusinesses = await Business.find({
      ownerId: req.user._id,
      isActive: true,
    })
      .select('_id')
      .lean();

    if (ownedBusinesses.length > 0) {
      const SubscriptionService = require('../services/subscriptionService');
      let maxAllowed = 1;
      for (const biz of ownedBusinesses) {
        const ent = await SubscriptionService.resolveBusinessEntitlements(biz._id);
        if (ent.isActive) {
          const lim = ent.getLimit('businesses');
          if (lim === -1) {
            maxAllowed = -1;
            break;
          }
          if (lim > maxAllowed) maxAllowed = lim;
        }
      }
      if (maxAllowed !== -1 && ownedBusinesses.length >= maxAllowed) {
        return res.status(403).json({
          success: false,
          code: 'LIMIT_EXCEEDED',
          category: 'SUBSCRIPTION',
          error: 'LIMIT_EXCEEDED',
          message: `Your current plan allows up to ${maxAllowed} business${maxAllowed === 1 ? '' : 'es'}. Upgrade to Enterprise to create multiple businesses.`,
          details: {
            limitKey: 'businesses',
            limitLabel: 'Businesses',
            currentUsage: ownedBusinesses.length,
            limit: maxAllowed,
            requiredPlan: 'ENTERPRISE',
            upgradeRequired: true,
          },
          requestId: req.requestId || null,
        });
      }
    }

    const result = await BusinessService.createBusiness(
      req.body,
      req.user._id,
      req.ip,
      req.headers['user-agent'],
    );
    // ✅ Phase 3: persist active business so tenantScope is one query, not two
     await User.updateOne(
       { _id: req.user._id, onboardingStep: 'registered' },
       {
         $set: {
           currentBusinessId: result.business._id,
           onboardingStep: 'business_created',
         },
       },
     );

    // Emit non-blocking business onboarding confirmation notification
    try {
      const NotificationEngineService = require('../services/notificationEngineService');
      NotificationEngineService.emitEvent({
        eventId: `biz-reg-${result.business._id}`,
        eventType: 'BUSINESS_REGISTERED',
        businessId: result.business._id,
        entityType: 'Business',
        entityId: result.business._id,
        payload: {
          title: `Welcome! ${result.business.name} is live on Storler`,
          message: `Your business "${result.business.name}" has been registered successfully.`,
          businessName: result.business.name,
          currency: result.business.currency || 'NGN',
          planName: result.subscription?.planCode || 'Starter',
          directRecipients: [
            {
              userId: req.user._id,
              email: req.user.email,
              name: `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim(),
            },
          ],
        },
      }).catch(() => {});
    } catch (_) {}

    res.status(201).json({
      success: true,
      data: {
        business: result.business,
        membership: result.membership,
        subscription: {
          planCode: result.subscription.planCode,
          status: result.subscription.status,
          currentPeriodEnd: result.subscription.currentPeriodEnd,
        },
      },
      message: 'Business created successfully',
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
      error: error.errorCode,
    });
  }
};

/**
 * GET /api/businesses
 * List all businesses the authenticated user belongs to.
 */
exports.getMyBusinesses = async (req, res) => {
  try {
    const businesses = await BusinessService.getMyBusinesses(req.user._id);
    res.json({ success: true, data: businesses });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * GET /api/businesses/:id
 * Get a single business.
 */
exports.getBusinessById = async (req, res) => {
  try {
    const business = await BusinessService.getBusinessById(
      req.params.id,
      req.user._id,
      req.user.role,
    );
    res.json({ success: true, data: business });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * PUT /api/businesses/:id
 * Update business settings.
 * Body: { name?, category?, currency?, timezone?, logoUrl?, settings? }
 */
exports.updateBusiness = async (req, res) => {
  try {
    const business = await BusinessService.updateBusiness(
      req.params.id,
      req.body,
      req.user._id,
      req.ip,
      req.headers['user-agent'],
    );
    res.json({ success: true, data: business });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * POST /api/businesses/:id/onboarding/complete
 * Marks onboarding as done for this business.
 */
exports.completeOnboarding = async (req, res) => {
  try {
    const business = await BusinessService.markOnboardingComplete(
      req.params.id,
      req.user._id,
    );
    res.json({ success: true, data: business });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * POST /api/businesses/:id/stores
 * Create the first (or subsequent) store under a business.
 * Body: { name, code?, address?, phone?, email? }
 *
 * Note: this is a variant of POST /stores. The difference:
 *   - POST /stores requires businessId in body (for existing businesses)
 *   - POST /businesses/:id/stores takes the id from the URL
 *
 * Both delegate to StoreService.createStore.
 */
exports.createStore = async (req, res, next) => {
  try {
    const businessId = req.params.id;

    // Strict membership check (owners must hold active OWNER/ADMIN membership in this business)
    const membership = await BusinessMembership.findOne({
      businessId,
      userId: req.user._id,
      status: 'ACTIVE',
    });
    if (!membership) {
      return res.status(403).json({
        success: false,
        code: 'BUSINESS_ACCESS_DENIED',
        message: 'You do not have access to this business',
      });
    }
    if (!['OWNER', 'ADMIN'].includes(membership.role)) {
      return res.status(403).json({
        success: false,
        code: 'MISSING_PERMISSION',
        message: 'Only owners and administrators can create stores',
      });
    }

    // Enforce plan store limit before creating store
    const SubscriptionService = require('../services/subscriptionService');
    await SubscriptionService.checkLimit(businessId, 'stores');

    // StoreService.createStore validates uniqueness, writes the store,
    // and logs audit
    const store = await StoreService.createStore(
      // { ...req.body, businessId },
      req.body,
      req.user._id,
      businessId,
      req.ip,
      req.headers['user-agent'],
    );

    // If this is the user's first store, set it as their primary + current
    if (!req.user.storeId) {
      const user = await User.findById(req.user._id);
      if (user) {
        user.storeId = store._id;
        user.currentStoreId = store._id;
        await user.save();
      }
    }
    
    // Advance user & business onboarding progress to completed once first store is created
    try {
      const Business = require('../models/Business');
      const user = await User.findById(req.user._id);
      if (user && user.onboardingStep !== 'completed') {
        user.onboardingStep = 'completed';
        await user.save();
      }
      await Business.updateOne(
        { _id: businessId, onboardingStep: { $ne: 'completed' } },
        { $set: { onboardingStep: 'completed' } },
      );
    } catch (err) {
      console.warn('[createStore] user onboarding update failed:', err.message);
    }

    res.status(201).json({ success: true, data: store });
  } catch (error) {
    if (error.isOperational || error.errorCode === 'LIMIT_EXCEEDED') {
      return res.status(error.statusCode || 403).json({
        success: false,
        code: error.errorCode || null,
        category: error.category || (error.errorCode === 'LIMIT_EXCEEDED' ? 'SUBSCRIPTION' : 'BUSINESS_LOGIC'),
        error: error.errorCode || error.message,
        message: error.message,
        ...(error.details ? { details: error.details } : {}),
        requestId: req.requestId || null,
      });
    }
    return next(error);
  }
};