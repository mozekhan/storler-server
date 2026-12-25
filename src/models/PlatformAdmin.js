// models/PlatformAdmin.js
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const platformAdminSchema = new mongoose.Schema(
  {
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
      minlength: 12,
    },
    firstName: { type: String, required: true, trim: true },
    lastName: { type: String, required: true, trim: true },
    phone: String,

    // Fine-grained permissions for platform admin actions
    // (separate from business RBAC)
    permissions: {
      type: [String],
      enum: [
        'platform:stats',       // view platform analytics
        'users:manage',         // suspend/reactivate users
        'businesses:manage',    // suspend/reactivate businesses
        'plans:manage',         // create/edit/archive plans
        'subscriptions:manage', // grant/extend/cancel subscriptions
        'payments:view',        // view payment history
        'audit:view',           // view platform audit logs
        'admins:manage',        // create/deactivate other admins
        'platform:settings',    // system config (super admin)
        'support:manage',       // business support operations
        'notifications:manage', // platform announcements
        'notification:send_campaign',
        'notification:manage_templates',
        'notification:manage_platform_alerts',
        'notification:view_delivery_logs',
        'notification:manage_platform_communication',
      ],
      default: ['platform:stats'],
    },

    role: {
      type: String,
      enum: ['PLATFORM_SUPER_ADMIN', 'PLATFORM_ADMIN', 'SUPER_ADMIN', 'ADMIN'],
      default: 'PLATFORM_ADMIN',
    },

    isActive: { type: Boolean, default: true, index: true },

    // Auth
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

    twoFactorEnabled: { type: Boolean, default: false },
    twoFactorSecret: String,
    // Hashed recovery codes — plaintext shown to admin once, then never
    // retrievable. Each is removed from this array after use.
    recoveryCodes: {
      type: [String],
      default: [],
      select: false,  // never sent in normal queries
    },
    // Audit
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PlatformAdmin',
    },
  },
  { timestamps: true },
);

platformAdminSchema.pre('save', async function () {
  if (!this.isModified('password')) return;
  this.password = await bcrypt.hash(this.password, 12);
});

platformAdminSchema.methods.comparePassword = function (candidate) {
  return bcrypt.compare(candidate, this.password);
};

platformAdminSchema.methods.hasPermission = function (permission) {
  if (this.role === 'PLATFORM_SUPER_ADMIN' || this.role === 'SUPER_ADMIN') return true;
  return this.permissions.includes(permission);
};

platformAdminSchema.index({ email: 1, isActive: 1 });

module.exports = mongoose.model('PlatformAdmin', platformAdminSchema);