const express = require("express");
const router = express.Router();
const paymentController = require("../controllers/paymentController");
const protect = require("../middleware/auth");
const rbacMiddleware = require("../middleware/rbac");
const { Permissions } = require("../config/roles");
const storeContext = require('../middleware/storeContext');
const tenantScope = require('../middleware/tenantScope');


router.use(protect);
router.use(tenantScope);
router.use(storeContext);

const PAYMENT_READ_PERMS = [
  Permissions.PAYMENT_PROCESS,
  Permissions.PAYMENT_REFUND,
  Permissions.REPORT_PAYMENT_READ,
  Permissions.REPORT_FINANCIAL_READ,
  Permissions.STORE_MANAGE,
];

router.get(
  "/",
  rbacMiddleware(PAYMENT_READ_PERMS),
  paymentController.getPayments,
);
router.get(
  "/transaction/:transactionId",
  rbacMiddleware(PAYMENT_READ_PERMS),
  paymentController.getPaymentsByTransaction,
);
router.get("/stats", rbacMiddleware(PAYMENT_READ_PERMS), paymentController.getPaymentStats);
router.get("/:id", rbacMiddleware(PAYMENT_READ_PERMS), paymentController.getPaymentById);
router.post(
  "/process/:id",
  rbacMiddleware(["payment:process"]),
  paymentController.processPayment,
);
router.post(
  "/refund/:paymentId",
  rbacMiddleware(["payment:refund"]),
  paymentController.refundPayment,
);

module.exports = router;
