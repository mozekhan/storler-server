const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const { RolePermissions } = require("../config/roles");

const userSchema = new mongoose.Schema(
  {
    firstName: {
      type: String,
      required: true,
      trim: true,
    },
    lastName: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    password: {
      type: String,
      required: true,
      minlength: 6,
    },
    phone: {
      type: String,
      required: true,
    },
    role: {
      type: String,
      enum: [
        "BUSINESS_OWNER",
        "SUPER_ADMIN",
        "ADMIN",
        "SALES_MANAGER",
        "SALES_ATTENDANT",
        "FINANCE_MANAGER",
        "FINANCE_CASHIER",
        "WAREHOUSE_MANAGER",
        "WAREHOUSE_STAFF",
      ],
      required: true,
    },
    storeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Store",
    },
    // Track which store the user is currently working in (for multi-store access)
    currentStoreId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Store",
    },
    // ✅ Phase 3: active business for multi-business users
    currentBusinessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Business",
      index: true,
    },
    // Store assignments for users who can access multiple stores (super admin)
    assignedStores: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Store",
      },
    ],

    isActive: {
      type: Boolean,
      default: true,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    deletionReason: {
      type: String,
      default: null,
    },
    termsAcceptedAt: {
      type: Date,
      default: null,
    },
    privacyAcceptedAt: {
      type: Date,
      default: null,
    },
    legalVersion: {
      type: String,
      default: null,
    },
    onboardingStep: {
      type: String,
      enum: ["registered", "business_created", "store_created", "completed"],
      default: "registered",
    },
    twoFactorEnabled: {
      type: Boolean,
      default: false,
    },
    twoFactorSecret: String,
    emailVerified: {
      type: Boolean,
    },
    emailVerifiedAt: Date,
    emailVerificationTokenHash: {
      type: String,
      select: false,
    },
    emailVerificationExpiry: {
      type: Date,
      select: false,
    },
    emailVerificationSentAt: {
      type: Date,
      select: false,
    },
    pendingEmail: {
      type: String,
      lowercase: true,
      trim: true,
    },
    lastLogin: Date,
    refreshToken: String,
    refreshTokens: {
      type: [
        {
          tokenHash: { type: String, required: true },
          deviceId: { type: String, default: '' },
          createdAt: { type: Date, default: Date.now },
          expiresAt: { type: Date },
        },
      ],
      default: [],
      select: false,
    },
    resetPasswordToken: {
      type: String,
      select: false,
    },
    resetPasswordExpiry: {
      type: Date,
      select: false,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
    updatedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  },
);

userSchema.pre("save", async function () {
  if (!this.isModified("password")) return;

  this.password = await bcrypt.hash(this.password, 10);
});

userSchema.methods.comparePassword = async function (candidatePassword) {
  return await bcrypt.compare(candidatePassword, this.password);
};

userSchema.methods.hasPermission = function (permission) {
  if (this.role === "SUPER_ADMIN" || this.role === "BUSINESS_OWNER") return true;

  return (RolePermissions[this.role] || []).includes(permission);
};

// Check if user has access to a specific store
userSchema.methods.hasStoreAccess = function (storeId) {
  if (this.role === "SUPER_ADMIN" || this.role === "BUSINESS_OWNER") return true;
  if (this.storeId && this.storeId.toString() === storeId.toString())
    return true;
  if (
    this.assignedStores &&
    this.assignedStores.some((s) => s.toString() === storeId.toString())
  )
    return true;
  return false;
};

// Get all stores the user has access to
userSchema.methods.getAccessibleStores = function () {
  if (this.role === "SUPER_ADMIN" || this.role === "BUSINESS_OWNER") {
    // Return all stores for business owner / super admin (will be populated by service)
    return null; // Will be handled by service
  }
  const storeIds = [];
  if (this.storeId) storeIds.push(this.storeId);
  if (this.assignedStores) storeIds.push(...this.assignedStores);
  return storeIds;
};

module.exports = mongoose.model("User", userSchema);
