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
exports.createStore = async (req, res) => {
  try {
    const businessId = req.params.id;

    // Access check
    const membership = await BusinessMembership.findOne({
      businessId,
      userId: req.user._id,
      status: 'ACTIVE',
    });
    if (!membership && req.user.role !== 'SUPER_ADMIN') {
      return res.status(403).json({
        success: false,
        message: 'You do not have access to this business',
      });
    }
    if (
      req.user.role !== 'SUPER_ADMIN' &&
      !['OWNER', 'ADMIN'].includes(membership.role)
    ) {
      return res.status(403).json({
        success: false,
        message: 'Only owners and administrators can create stores',
      });
    }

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
    
    // ✅ Round 24: advance user's onboarding progress to store_created
    try {
      const user = await User.findById(req.user._id);
      if (user && user.onboardingStep !== 'completed') {
        user.onboardingStep = 'store_created';
        await user.save();
      }
    } catch (err) {
      console.warn('[createStore] user onboarding update failed:', err.message);
    }

    res.status(201).json({ success: true, data: store });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
      error: error.errorCode,
    });
  }
};