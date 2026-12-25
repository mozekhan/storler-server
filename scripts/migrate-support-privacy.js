/**
 * Idempotent, Non-Destructive Migration Script: Support Ticket Privacy Lockdown
 *
 * Usage:
 *   node scripts/migrate-support-privacy.js
 *
 * What it does:
 * 1. Marks all existing SupportTicket documents with `visibility: 'PRIVATE'` so only
 *    the ticket creator (`createdBy`) and authorized Platform Support Administrators
 *    can view or reply going forward.
 * 2. Detects any legacy tickets that received BUSINESS messages from more than one
 *    distinct user (`senderId`) prior to lockdown and flags
 *    `hadLegacyMultiParticipantReplies: true` for Platform Admin audit review only
 *    (zero historical messages are deleted or overwritten).
 */
require('dotenv').config();
const mongoose = require('mongoose');
const SupportTicket = require('../src/models/SupportTicket');

async function run() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) {
    console.error('MONGODB_URI is required to run migrate-support-privacy.js');
    process.exit(1);
  }

  await mongoose.connect(uri);
  console.log('[migrate-support-privacy] Connected to MongoDB.');

  const cursor = SupportTicket.find({}).cursor();
  let scanned = 0;
  let updated = 0;
  let flaggedLegacyMulti = 0;

  for await (const ticket of cursor) {
    scanned += 1;
    const businessSenders = new Set(
      (ticket.messages || [])
        .filter((m) => m.senderType === 'BUSINESS' && m.senderId)
        .map((m) => String(m.senderId)),
    );
    const hasMulti = businessSenders.size > 1;
    const needsUpdate =
      ticket.visibility !== 'PRIVATE' || Boolean(ticket.hadLegacyMultiParticipantReplies) !== hasMulti;

    if (needsUpdate) {
      await SupportTicket.updateOne(
        { _id: ticket._id },
        {
          $set: {
            visibility: 'PRIVATE',
            hadLegacyMultiParticipantReplies: hasMulti,
          },
        },
      );
      updated += 1;
    }
    if (hasMulti) flaggedLegacyMulti += 1;
  }

  console.log(
    `[migrate-support-privacy] Complete. Scanned: ${scanned}, Updated: ${updated}, Legacy multi-participant tickets flagged: ${flaggedLegacyMulti}`,
  );
  await mongoose.disconnect();
}

run().catch((err) => {
  console.error('[migrate-support-privacy] Failed:', err);
  process.exit(1);
});
