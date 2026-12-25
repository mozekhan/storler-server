const NotificationEvent = require('../models/NotificationEvent');
const NotificationCampaign = require('../models/NotificationCampaign');
const NotificationEngineService = require('./notificationEngineService');
const ExpoPushAdapter = require('./expoPushAdapter');

let pollTimer = null;
let isRunning = false;

/**
 * Reliable Outbox & Scheduled Campaign Background Worker.
 * Picks up PENDING / retry-eligible FAILED NotificationEvents and
 * due SCHEDULED NotificationCampaigns without blocking API requests.
 */
async function runOutboxSweep({ batchSize = 25 } = {}) {
  if (isRunning) return { skipped: true };
  isRunning = true;
  let processedEvents = 0;
  let processedCampaigns = 0;

  try {
    const now = new Date();
    const dueEvents = await NotificationEvent.find({
      processingStatus: { $in: ['PENDING', 'FAILED'] },
      nextAttemptAt: { $lte: now },
    })
      .sort({ nextAttemptAt: 1 })
      .limit(batchSize);

    for (const evt of dueEvents) {
      await NotificationEngineService.processEvent(evt);
      processedEvents += 1;
    }

    // Dispatch scheduled campaigns whose scheduledAt <= now
    const dueCampaigns = await NotificationCampaign.find({
      status: 'SCHEDULED',
      scheduledAt: { $lte: now },
    }).limit(5);

    if (dueCampaigns.length > 0) {
      const PlatformCommunicationService = require('./platformCommunicationService');
      for (const camp of dueCampaigns) {
        await PlatformCommunicationService.dispatchCampaign(camp._id).catch((err) => {
          console.error(`[NotificationWorker] Campaign ${camp._id} failed:`, err.message);
        });
        processedCampaigns += 1;
      }
    }

    // Poll due Expo push delivery receipts to clean up async DeviceNotRegistered tokens
    await ExpoPushAdapter.pollPendingReceipts().catch(() => {});
  } catch (err) {
    console.error('[NotificationWorker] sweep error:', err.message);
  } finally {
    isRunning = false;
  }

  return { processedEvents, processedCampaigns };
}

function startNotificationWorker({ intervalMs = 30000 } = {}) {
  if (pollTimer) return { stop: stopNotificationWorker };
  pollTimer = setInterval(() => {
    runOutboxSweep().catch(() => {});
  }, intervalMs);
  if (pollTimer.unref) pollTimer.unref();
  return { stop: stopNotificationWorker };
}

function stopNotificationWorker() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

module.exports = {
  runOutboxSweep,
  startNotificationWorker,
  stopNotificationWorker,
};
