const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { RolePermissions } = require("../config/roles");

// Short-TTL in-memory user cache prevents redundant 5-way populated User queries
// across parallel dashboard/mobile requests (15s TTL, bounded to 500 entries).
const AUTH_CACHE_TTL_MS = 15 * 1000;
const AUTH_CACHE_MAX = 500;
const userAuthCache = new Map();

function invalidateUserAuthCache(userId) {
  if (userId) userAuthCache.delete(String(userId));
}

const protect = async (req, res, next) => {
  try {
    const token =
      req.cookies?.accessToken ||
      req.headers.authorization?.split(" ")[1];

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Access denied. No token provided."
      });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const cacheKey = String(decoded.userId);
    const now = Date.now();
    const cached = process.env.NODE_ENV !== "test" ? userAuthCache.get(cacheKey) : null;

    let userObject;
    if (cached && cached.expiresAt > now) {
      userObject = { ...cached.user };
    } else {
      const user = await User.findById(decoded.userId)
        .populate("storeId", "name code currency taxRate")
        .populate("currentStoreId", "name code currency taxRate")
        .populate("assignedStores", "name code currency taxRate")
        .populate("currentBusinessId", "name slug currency timezone")
        .select("-password -refreshToken")
        .lean();

      if (!user) {
        return res.status(401).json({
          success: false,
          message: "User not found"
        });
      }

      if (!user.isActive) {
        return res.status(403).json({
          success: false,
          message: "Account is deactivated"
        });
      }

      userObject = {
        ...user,
        permissions: RolePermissions[user.role] || [],
        activeStoreId:
          user.currentStoreId?._id ||
          user.currentStoreId ||
          user.storeId?._id ||
          user.storeId ||
          null,
      };

      if (process.env.NODE_ENV !== "test") {
        if (userAuthCache.size >= AUTH_CACHE_MAX) {
          userAuthCache.delete(userAuthCache.keys().next().value);
        }
        userAuthCache.set(cacheKey, {
          user: userObject,
          expiresAt: now + AUTH_CACHE_TTL_MS,
        });
      }
    }

    req.user = userObject;

    next();
  } catch (error) {
    if (error.name === "TokenExpiredError") {
      return res.status(401).json({
        success: false,
        message: "Token expired"
      });
    }

    return res.status(401).json({
      success: false,
      message: "Invalid token"
    });
  }
};

protect.protect = protect;
protect.invalidateUserAuthCache = invalidateUserAuthCache;
module.exports = protect;