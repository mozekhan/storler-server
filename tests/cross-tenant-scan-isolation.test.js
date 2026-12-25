const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const {
  assertSameBusiness,
  assertTenantAccess,
  isSameBusiness,
} = require('../src/utils/tenantAssert');

const QRService = require('../src/services/qrService');
const TransactionService = require('../src/services/transactionService');
const WarehouseService = require('../src/services/warehouseService');
const PaymentService = require('../src/services/paymentService');
const ReceiptService = require('../src/services/receiptService');

const Transaction = require('../src/models/Transaction');
const Payment = require('../src/models/Payment');
const Receipt = require('../src/models/Receipt');

const BIZ_A = new mongoose.Types.ObjectId();
const BIZ_B = new mongoose.Types.ObjectId();
const STORE_A1 = new mongoose.Types.ObjectId();
const STORE_A2 = new mongoose.Types.ObjectId();
const STORE_B1 = new mongoose.Types.ObjectId();
const TX_B = new mongoose.Types.ObjectId();
const TX_A = new mongoose.Types.ObjectId();
const USER_A = new mongoose.Types.ObjectId();

const ownerA = {
  _id: USER_A,
  role: 'BUSINESS_OWNER',
  effectiveBusinessRole: 'BUSINESS_OWNER',
  businessId: BIZ_A,
  storeId: STORE_A1,
  activeStoreId: STORE_A1,
};

const superAdminA = {
  _id: USER_A,
  role: 'SUPER_ADMIN',
  businessId: BIZ_A,
  storeId: STORE_A1,
  activeStoreId: STORE_A1,
};

const cashierA = {
  _id: USER_A,
  role: 'SALES_ATTENDANT',
  businessId: BIZ_A,
  storeId: STORE_A1,
  activeStoreId: STORE_A1,
};

function makeChainable(doc) {
  const chain = {
    populate() {
      return chain;
    },
    select() {
      return chain;
    },
    lean() {
      return Promise.resolve(doc);
    },
    then(resolve, reject) {
      return Promise.resolve(doc).then(resolve, reject);
    },
  };
  return chain;
}

test('tenantAssert: fails closed on missing businessId and blocks cross-tenant even with populated objects', () => {
  assert.equal(isSameBusiness({ businessId: BIZ_A }, BIZ_A), true);
  assert.equal(isSameBusiness({ businessId: { _id: BIZ_A } }, { businessId: BIZ_A }), true);
  assert.equal(isSameBusiness({ businessId: { _id: BIZ_B } }, BIZ_A), false);
  assert.equal(isSameBusiness({ businessId: null }, BIZ_A), false);
  assert.equal(isSameBusiness({ businessId: BIZ_A }, null), false);
  assert.equal(isSameBusiness({}, {}), false);

  assert.throws(
    () => assertSameBusiness({ businessId: BIZ_B }, BIZ_A),
    (err) => err.statusCode === 403,
  );
  assert.throws(
    () => assertSameBusiness({ businessId: null }, BIZ_A),
    (err) => err.statusCode === 403,
  );

  // Business Owner A can access Store A2 within Business A
  assert.equal(assertTenantAccess({ businessId: BIZ_A, storeId: STORE_A2 }, ownerA), true);

  // Business Owner A & Super Admin A CANNOT access Business B
  assert.throws(
    () => assertTenantAccess({ businessId: BIZ_B, storeId: STORE_B1 }, ownerA),
    (err) => err.statusCode === 403,
  );
  assert.throws(
    () => assertTenantAccess({ businessId: { _id: BIZ_B }, storeId: STORE_B1 }, superAdminA),
    (err) => err.statusCode === 403,
  );

  // Non-owner staff CANNOT access a different store within Business A
  assert.throws(
    () => assertTenantAccess({ businessId: BIZ_A, storeId: STORE_A2 }, cashierA),
    (err) => err.statusCode === 403,
  );
});

test('validateQRAndGetAction: blocks Business Owner A & Super Admin A from scanning Business B QR, allows own business QR', async () => {
  const origValidateAndGet = QRService.validateAndGetTransaction;
  const origPopulateTx = TransactionService.populateTransaction;
  try {
    const txB = {
      _id: TX_B,
      transactionNumber: 'TXN-B-001',
      businessId: BIZ_B,
      storeId: { _id: STORE_B1, name: 'Biz B Store' },
      status: 'SALES_QR',
      totalAmount: 50000,
    };

    const txA = {
      _id: TX_A,
      transactionNumber: 'TXN-A-001',
      businessId: BIZ_A,
      storeId: { _id: STORE_A2, name: 'Biz A Branch 2' },
      status: 'SALES_QR',
      totalAmount: 12000,
      items: [],
    };

    TransactionService.populateTransaction = async () => txA;

    // Simulate QRService enforcing expectedBusinessId
    QRService.validateAndGetTransaction = async (qrData, expectedBusinessId) => {
      const tx = qrData === 'QR_B' ? txB : txA;
      if (expectedBusinessId !== null && expectedBusinessId !== undefined) {
        assertSameBusiness(
          tx,
          expectedBusinessId,
          'Access denied: this QR code belongs to another business',
        );
      }
      return { transaction: tx, qrType: 'SALES', step: 1, metadata: {} };
    };

    // Business Owner A scanning Business B -> BLOCKED
    const resOwnerCross = await TransactionService.validateQRAndGetAction('QR_B', ownerA);
    assert.equal(resOwnerCross.isValid, false);
    assert.match(resOwnerCross.error, /another business/i);

    // Super Admin A scanning Business B -> BLOCKED
    const resAdminCross = await TransactionService.validateQRAndGetAction('QR_B', superAdminA);
    assert.equal(resAdminCross.isValid, false);

    // Missing businessId on user -> BLOCKED (fail-closed)
    const resNoBiz = await TransactionService.validateQRAndGetAction('QR_A', {
      _id: USER_A,
      role: 'BUSINESS_OWNER',
    });
    assert.equal(resNoBiz.isValid, false);

    // Business Owner A scanning Business A (Store A2) -> ALLOWED
    const resOwnerOwn = await TransactionService.validateQRAndGetAction('QR_A', ownerA);
    assert.equal(resOwnerOwn.isValid, true);
    assert.equal(resOwnerOwn.nextAction, 'PROCEED_TO_PAYMENT');
  } finally {
    QRService.validateAndGetTransaction = origValidateAndGet;
    TransactionService.populateTransaction = origPopulateTx;
  }
});

test('scanSalesQR / scanPaymentQR / scanReleaseQR: reject cross-tenant QR and missing business context with 403', async () => {
  const origValidateQR = QRService.validateQR;
  const origFindById = Transaction.findById;

  try {
    QRService.validateQR = () => ({
      valid: true,
      data: { transactionId: String(TX_B), type: 'SALES', step: 1, metadata: {} },
    });

    const txB = {
      _id: TX_B,
      businessId: BIZ_B,
      storeId: { _id: STORE_B1, name: 'Biz B Store' },
      status: 'SALES_QR',
      qrStatus: {},
    };

    Transaction.findById = () => makeChainable(txB);

    await assert.rejects(
      () => TransactionService.scanSalesQR('FAKE_QR', USER_A, '127.0.0.1', 'test', { businessId: BIZ_A, user: ownerA }),
      (err) => err.statusCode === 403,
    );

    await assert.rejects(
      () => TransactionService.scanPaymentQR('FAKE_QR', USER_A, '127.0.0.1', 'test', { businessId: BIZ_A, user: ownerA }),
      (err) => err.statusCode === 403,
    );

    await assert.rejects(
      () => TransactionService.scanReleaseQR('FAKE_QR', USER_A, '127.0.0.1', 'test', { businessId: BIZ_A, user: ownerA }),
      (err) => err.statusCode === 403,
    );

    // Missing tenant context -> 403 fail-closed
    await assert.rejects(
      () => TransactionService.scanSalesQR('FAKE_QR', USER_A, '127.0.0.1', 'test'),
      (err) => err.statusCode === 403,
    );
  } finally {
    QRService.validateQR = origValidateQR;
    Transaction.findById = origFindById;
  }
});

test('Transaction, Warehouse, Payment & Receipt ID-based endpoints reject cross-tenant access with 403', async () => {
  const origTxFindById = Transaction.findById;
  const origPopulateTx = TransactionService.populateTransaction;
  const origPayFindById = Payment.findById;
  const origReceiptFindById = Receipt.findById;

  try {
    const txB = {
      _id: TX_B,
      businessId: { _id: BIZ_B },
      storeId: { _id: STORE_B1 },
      status: 'SALES_QR',
      items: [],
    };
    const payB = { _id: new mongoose.Types.ObjectId(), businessId: BIZ_B, status: 'COMPLETED' };
    const receiptB = { _id: new mongoose.Types.ObjectId(), businessId: { _id: BIZ_B }, storeId: STORE_B1 };

    Transaction.findById = () => makeChainable(txB);
    TransactionService.populateTransaction = async () => txB;
    Payment.findById = () => makeChainable(payB);
    Receipt.findById = () => makeChainable(receiptB);

    await assert.rejects(
      () => TransactionService.getTransactionById(TX_B, ownerA),
      (err) => err.statusCode === 403,
    );
    await assert.rejects(
      () => TransactionService.processPayment(TX_B, USER_A, 'CASH', 1000, {}, '127.0.0.1', 'test', BIZ_A),
      (err) => err.statusCode === 403,
    );
    await assert.rejects(
      () => TransactionService.releaseStock(TX_B, USER_A, [{ productId: 'p1', quantity: 1 }], '127.0.0.1', 'test', BIZ_A),
      (err) => err.statusCode === 403,
    );
    await assert.rejects(
      () => WarehouseService.getTransactionForWarehouse(TX_B, superAdminA),
      (err) => err.statusCode === 403,
    );
    await assert.rejects(
      () => WarehouseService.completeTransaction(TX_B, USER_A, '127.0.0.1', 'test', BIZ_A),
      (err) => err.statusCode === 403,
    );
    await assert.rejects(
      () => PaymentService.processPayment(TX_B, USER_A, { method: 'CASH', amountPaid: 1000 }, '127.0.0.1', 'test', BIZ_A),
      (err) => err.statusCode === 403,
    );
    await assert.rejects(
      () => PaymentService.refundPayment(payB._id, USER_A, 'reason', '127.0.0.1', 'test', BIZ_A),
      (err) => err.statusCode === 403,
    );
    await assert.rejects(
      () => PaymentService.getPaymentsByTransaction(TX_B, BIZ_A),
      (err) => err.statusCode === 403,
    );
    await assert.rejects(
      () => ReceiptService.getReceiptById(receiptB._id, ownerA),
      (err) => err.statusCode === 403,
    );
    await assert.rejects(
      () => ReceiptService.markAsPrinted(receiptB._id, USER_A, BIZ_A),
      (err) => err.statusCode === 403,
    );
  } finally {
    Transaction.findById = origTxFindById;
    TransactionService.populateTransaction = origPopulateTx;
    Payment.findById = origPayFindById;
    Receipt.findById = origReceiptFindById;
  }
});

test('TransactionService.processPayment forwards expectedBusinessId to PaymentService.processPayment', async () => {
  const origTxFindById = Transaction.findById;
  const origPayProcess = PaymentService.processPayment;
  const origGenPayQR = TransactionService.generatePaymentQR;
  const origGenReceipt = ReceiptService.generateReceiptData;
  const origAuditLog = TransactionService.auditLog;
  const NotificationService = require('../src/services/notificationService');
  const origSendNotif = NotificationService.sendTransactionNotification;

  let forwardedBizId = null;

  try {
    const txA = {
      _id: TX_A,
      businessId: BIZ_A,
      storeId: STORE_A1,
      status: 'SALES_QR',
      totalAmount: 30000,
      items: [],
      save: async () => {},
    };

    Transaction.findById = () => makeChainable(txA);
    PaymentService.processPayment = async (txId, uId, data, ip, ua, expectedBusinessId) => {
      forwardedBizId = expectedBusinessId;
      assertSameBusiness(txA, expectedBusinessId, 'Access denied across business boundaries');
      return { payment: { _id: new mongoose.Types.ObjectId() } };
    };
    TransactionService.generatePaymentQR = async () => {};
    ReceiptService.generateReceiptData = async () => ({ receiptData: {} });
    TransactionService.auditLog = async () => {};
    NotificationService.sendTransactionNotification = async () => {};

    const res = await TransactionService.processPayment(
      TX_A,
      USER_A,
      'TRANSFER',
      30000,
      {},
      '127.0.0.1',
      'test',
      BIZ_A,
    );

    assert.equal(String(forwardedBizId), String(BIZ_A));
    assert.equal(res.transaction.paymentStatus, 'PAID');
  } finally {
    Transaction.findById = origTxFindById;
    PaymentService.processPayment = origPayProcess;
    TransactionService.generatePaymentQR = origGenPayQR;
    ReceiptService.generateReceiptData = origGenReceipt;
    TransactionService.auditLog = origAuditLog;
    NotificationService.sendTransactionNotification = origSendNotif;
  }
});
