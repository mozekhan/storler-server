// models/BusinessMembership.js
const mongoose = require('mongoose');

const membershipSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    role: {
      type: String,
      enum: ['OWNER', 'ADMIN', 'MANAGER', 'STAFF'],
      required: true,
    },
    // Legacy role from the current User.role enum — kept for access decisions
    // until Phase 3 migrates them.
    legacyRole: {
      type: String,
      enum: [
        'BUSINESS_OWNER',
        'SUPER_ADMIN',
        'ADMIN',
        'SALES_MANAGER',
        'SALES_ATTENDANT',
        'FINANCE_MANAGER',
        'FINANCE_CASHIER',
        'WAREHOUSE_MANAGER',
        'WAREHOUSE_STAFF',
      ],
    },
    // Which stores this member can access. Empty array = all stores
    // (for OWNER/ADMIN); populated for scoped members.
    storeAccess: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Store',
      },
    ],
    // Overrides for non-owners (Round 15 §membership)
    permissions: [String],
    status: {
      type: String,
      enum: ['ACTIVE', 'INVITED', 'SUSPENDED'],
      default: 'ACTIVE',
      index: true,
    },
    invitedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    joinedAt: {
      type: Date,
      default: Date.now,
    },
    lastActiveAt: Date,
  },
  { timestamps: true },
);

// One membership per (business, user)
membershipSchema.index({ businessId: 1, userId: 1 }, { unique: true });
membershipSchema.index({ userId: 1, status: 1 });
membershipSchema.index({ businessId: 1, role: 1 });

module.exports = mongoose.model('BusinessMembership', membershipSchema);