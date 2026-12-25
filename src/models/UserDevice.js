// models/UserDevice.js
const mongoose = require('mongoose');

const userDeviceSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    accountType: {
      type: String,
      enum: ['USER', 'PLATFORM_ADMIN'],
      default: 'USER',
    },
    deviceId: {
      type: String,
      trim: true,
      index: true,
    },
    deviceFingerprint: {
      type: String,
      required: true,
      index: true,
    },
    deviceName: {
      type: String,
      trim: true,
      default: 'Unknown Device',
    },
    platform: {
      type: String,
      enum: ['ios', 'android', 'web', 'unknown'],
      default: 'unknown',
    },
    userAgent: {
      type: String,
      maxlength: 512,
      default: '',
    },
    firstIp: {
      type: String,
      default: '',
    },
    lastIp: {
      type: String,
      default: '',
    },
    lastCountry: {
      type: String,
      default: '',
    },
    isTrusted: {
      type: Boolean,
      default: true,
    },
    firstSeenAt: {
      type: Date,
      default: Date.now,
    },
    lastSeenAt: {
      type: Date,
      default: Date.now,
    },
    loginCount: {
      type: Number,
      default: 1,
    },
    revokedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true },
);

userDeviceSchema.index(
  { userId: 1, accountType: 1, deviceFingerprint: 1 },
  { unique: true },
);
userDeviceSchema.index({ userId: 1, accountType: 1, revokedAt: 1, lastSeenAt: -1 });

module.exports = mongoose.model('UserDevice', userDeviceSchema);
