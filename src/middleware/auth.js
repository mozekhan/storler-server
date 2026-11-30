const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { RolePermissions } = require("../config/roles");

const protect = async (req, res, next) => {
  try {
    const token =
      req.cookies.accessToken ||
      req.headers.authorization?.split(" ")[1];

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Access denied. No token provided."
      });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const user = await User.findById(decoded.userId)
      .populate("storeId", "name code currency taxRate")
      .populate("currentStoreId", "name code currency taxRate")
      .populate("assignedStores", "name code currency taxRate")
      .populate("currentBusinessId", "name slug currency timezone")
      .select("-password -refreshToken");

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

    // Convert Mongoose document to plain object
    const userObject = user.toObject();

    // ✅ Round 14 #15: permissions attached reliably on every request
    userObject.permissions = RolePermissions[user.role] || [];

    // ✅ Round 20: activeStoreId defaults to currentStoreId ?? storeId.
    // The storeContext middleware (below) may override it per-request
    // based on ?storeId / X-Store-Id — but this default keeps every
    // existing service working without a storeId query param.
    userObject.activeStoreId =
      userObject.currentStoreId?._id ||
      userObject.currentStoreId ||
      userObject.storeId?._id ||
      userObject.storeId ||
      null;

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

module.exports = protect;