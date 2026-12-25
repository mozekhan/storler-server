// src/models/SupportTicket.js
const mongoose = require('mongoose');

const attachmentSchema = new mongoose.Schema(
  {
    name: { type: String, trim: true, maxlength: 160 },
    url: { type: String, trim: true, maxlength: 2000 },
    mimeType: { type: String, trim: true, maxlength: 100 },
  },
  { _id: false },
);

const messageSchema = new mongoose.Schema(
  {
    senderType: {
      type: String,
      enum: ['BUSINESS', 'ADMIN'],
      required: true,
    },
    senderId: { type: mongoose.Schema.Types.ObjectId, required: true },
    senderName: { type: String, trim: true, default: '' },
    senderEmail: { type: String, trim: true, default: '' },
    body: { type: String, required: true, trim: true, maxlength: 4000 },
    attachments: [attachmentSchema],
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true },
);

const supportTicketSchema = new mongoose.Schema(
  {
    ticketNumber: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      required: true,
      index: true,
    },
    storeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Store',
      default: null,
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    category: {
      type: String,
      enum: ['TECHNICAL', 'BILLING', 'ACCOUNT', 'FEATURE_REQUEST', 'GENERAL'],
      default: 'GENERAL',
      index: true,
    },
    priority: {
      type: String,
      enum: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'],
      default: 'MEDIUM',
    },
    subject: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    description: {
      type: String,
      required: true,
      trim: true,
      maxlength: 4000,
    },
    status: {
      type: String,
      enum: ['OPEN', 'IN_PROGRESS', 'AWAITING_BUSINESS_RESPONSE', 'RESOLVED', 'CLOSED'],
      default: 'OPEN',
      index: true,
    },
    attachments: [attachmentSchema],
    messages: [messageSchema],
    assignedAdminId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PlatformAdmin',
      default: null,
    },
    assignedAt: { type: Date, default: null },
    assignedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PlatformAdmin',
      default: null,
    },
    // Strict privacy ownership model: every ticket is private to its creator (createdBy)
    // and authorized Platform Support Administrators.
    visibility: {
      type: String,
      enum: ['PRIVATE', 'LEGACY_SHARED'],
      default: 'PRIVATE',
      index: true,
    },
    hadLegacyMultiParticipantReplies: { type: Boolean, default: false },
    lastReadByUserAt: { type: Date, default: null },
    lastReadByAdminAt: { type: Date, default: null },
    lastMessageAt: { type: Date, default: Date.now, index: true },
    resolvedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

supportTicketSchema.index({ businessId: 1, createdBy: 1, lastMessageAt: -1 });
supportTicketSchema.index({ createdBy: 1, status: 1, lastMessageAt: -1 });
supportTicketSchema.index({ assignedAdminId: 1, status: 1, lastMessageAt: -1 });
supportTicketSchema.index({ businessId: 1, status: 1, lastMessageAt: -1 });
supportTicketSchema.index({ status: 1, lastMessageAt: -1 });

module.exports = mongoose.model('SupportTicket', supportTicketSchema);
