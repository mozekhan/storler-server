const express = require("express");
const router = express.Router();
const notificationController = require("../controllers/notificationController");
const mgmt = require("../controllers/notificationManagementController");
const protect = require("../middleware/auth");
const storeContext = require('../middleware/storeContext');
const tenantScope = require('../middleware/tenantScope');
const rbacMiddleware = require('../middleware/rbac');
const { Permissions } = require('../config/roles');

router.use(protect);
router.use(tenantScope);
router.use(storeContext);

// Mobile Push Device Token Management (authenticated user-scoped)
router.get("/devices", mgmt.listPushDevices);
router.post("/devices/register", mgmt.registerPushDevice);
router.post("/devices/unregister", mgmt.unregisterPushDevice);

// Individual User Notification Preferences (3-level policy)
router.get("/preferences", mgmt.getUserPreferences);
router.put("/preferences", mgmt.updateUserPreferences);

// Business-Level Notification Settings (Owner / Admin)
router.get(
  "/business-settings",
  rbacMiddleware([Permissions.NOTIFICATION_MANAGE_BUSINESS_SETTINGS]),
  mgmt.getBusinessSettings
);
router.put(
  "/business-settings",
  rbacMiddleware([Permissions.NOTIFICATION_MANAGE_BUSINESS_SETTINGS]),
  mgmt.updateBusinessSettings
);

// Business Email Delivery Logs
router.get(
  "/delivery-logs",
  rbacMiddleware([Permissions.NOTIFICATION_VIEW_DELIVERY_LOGS]),
  mgmt.listBusinessDeliveries
);

router.get("/", notificationController.getNotifications);
router.get("/unread-count", notificationController.getUnreadCount);
router.put("/:id/read", notificationController.markNotificationRead);
router.put("/:id/acknowledge", mgmt.acknowledgeNotification);
router.put("/read-all", notificationController.markAllNotificationsRead);
router.delete("/:id", notificationController.deleteNotification);
router.delete("/", notificationController.deleteAllNotifications);

module.exports = router;
