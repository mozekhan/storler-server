// middleware/tenantScope.js
//
// ✅ Phase 2: resolve req.businessId for every authenticated request.
// Runs AFTER protect and AFTER storeContext (or independently, since
// business > store in the hierarchy).
//
// Resolution priority:
//   1. ?businessId query
//   2. body.businessId
//   3. X-Business-Id header
//   4. user's first OWNER membership
//   5. user's first ACTIVE membership
//
// Verification:
//   - The user MUST have an ACTIVE membership in the resolved business,
//     OR be a SUPER_ADMIN (Phase 3 will tighten this — during the
//     migration, SUPER_ADMINs see all businesses for backward compat).

const Business = require("../models/Business");
const BusinessMembership = require("../models/BusinessMembership");

module.exports = async function tenantScope(req, res, next) {
  if (!req.user) return next();

  try {
    const requested =
      req.query.businessId ||
      req.body?.businessId ||
      req.headers["x-business-id"] ||
      null;

    // Resolve candidate business
    let businessId = requested;

    if (!businessId) {
      // ✅ Prefer OWNER, then oldest ACTIVE
      let membership = await BusinessMembership.findOne({
        userId: req.user._id,
        status: "ACTIVE",
        role: "OWNER",
      }).select("businessId role");

      if (!membership) {
        membership = await BusinessMembership.findOne({
          userId: req.user._id,
          status: "ACTIVE",
        })
          .sort({ createdAt: 1 })
          .select("businessId role");
      }

      if (!membership && req.user.currentBusinessId) {
        businessId = req.user.currentBusinessId;
      } else if (!membership) {
        if (req.user.role === "SUPER_ADMIN") {
          return res.status(400).json({
            success: false,
            message: "Business context is required. Please specify businessId.",
          });
        }
        return res.status(403).json({
          success: false,
          message: "No active business membership found",
        });
      } else {
        businessId = membership.businessId;
      }
    }

    // Verify access
    let membership = null;
    if (req.user.role !== "SUPER_ADMIN") {
      membership = await BusinessMembership.findOne({
        userId: req.user._id,
        businessId,
        status: "ACTIVE",
      });
      if (!membership) {
        return res.status(403).json({
          success: false,
          message: "You do not have access to this business",
        });
      }
    } else {
      // SUPER_ADMIN — allowed, but attach membership if it exists
      membership = await BusinessMembership.findOne({
        userId: req.user._id,
        businessId,
        status: "ACTIVE",
      });
    }

    // Confirm the business itself is active
    const business = await Business.findOne({
      _id: businessId,
      isActive: true,
    }).select("_id name slug currency timezone");
    if (!business) {
      return res.status(404).json({
        success: false,
        message: "Business not found or inactive",
      });
    }

    
    req.businessId = business._id;
    req.business = business;
    req.businessMembership = membership;
    if (req.user) {
      req.user.businessId = business._id; // ✅ Phase 3: for services that take `user`
    }

    return next();
  } catch (error) {
    console.error("[tenantScope] resolution failed:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to resolve business context",
    });
  }
};
