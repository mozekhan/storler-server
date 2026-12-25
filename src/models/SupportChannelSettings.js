// src/models/SupportChannelSettings.js
const mongoose = require('mongoose');

const supportChannelSettingsSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      default: 'default',
      unique: true,
    },
    supportEmail: {
      type: String,
      trim: true,
      default: 'support@storler.com',
    },
    supportPhone: {
      type: String,
      trim: true,
      default: '',
    },
    whatsappNumber: {
      type: String,
      trim: true,
      default: '',
    },
    liveChatUrl: {
      type: String,
      trim: true,
      default: '',
    },
    supportHours: {
      type: String,
      trim: true,
      default: 'Mon – Sat, 8:00 AM – 6:00 PM WAT',
    },
    responseSla: {
      type: String,
      trim: true,
      default: 'Usually responds within 2–4 business hours',
    },
    enableInAppTickets: { type: Boolean, default: true },
    enableEmail: { type: Boolean, default: true },
    enableWhatsapp: { type: Boolean, default: true },
    enablePhone: { type: Boolean, default: true },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PlatformAdmin',
      default: null,
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model('SupportChannelSettings', supportChannelSettingsSchema);
