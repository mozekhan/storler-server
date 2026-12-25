const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const SupportService = require('../src/services/supportService');
const SupportTicket = require('../src/models/SupportTicket');
const BusinessMembership = require('../src/models/BusinessMembership');
const Store = require('../src/models/Store');
const {
  authorizeSupportTicketJoin,
  authorizeStoreJoin,
} = require('../src/services/socketAuthService');
const rbacMiddleware = require('../src/middleware/rbac');
const storeContext = require('../src/middleware/storeContext');
const { Roles, Permissions } = require('../src/config/roles');

const oid = () => new mongoose.Types.ObjectId();

// ---------------------------------------------------------------------------
// 1. Support Privacy Matrix (API Layer — Individual Ownership Enforcement)
// ---------------------------------------------------------------------------
test('Support API: Staff A1 can open own ticket; Staff A2, Owner A, and Business B are blocked with 404', async () => {
  const bizA = oid();
  const bizB = oid();
  const staffA1 = oid();
  const staffA2 = oid();
  const ownerA = oid();
  const ticketA1Id = oid();

  const storedTicket = {
    _id: ticketA1Id,
    businessId: bizA,
    createdBy: staffA1,
    subject: 'Private HR / account issue',
    messages: [{ senderType: 'BUSINESS', senderId: staffA1, body: 'Confidential message' }],
    status: 'OPEN',
  };

  const origFindOne = SupportTicket.findOne;
  SupportTicket.findOne = (query) => {
    const match =
      String(query._id) === String(storedTicket._id) &&
      String(query.businessId) === String(storedTicket.businessId) &&
      String(query.createdBy) === String(storedTicket.createdBy);
    return {
      populate() { return this; },
      lean: async () => (match ? storedTicket : null),
    };
  };

  try {
    // Staff A1 opens own conversation -> ALLOWED
    const own = await SupportService.getBusinessTicket({
      businessId: bizA,
      userId: staffA1,
      ticketId: ticketA1Id,
    });
    assert.equal(String(own._id), String(ticketA1Id));

    // Staff A2 (same business, same store) opens Staff A1's conversation -> BLOCKED (404)
    await assert.rejects(
      () => SupportService.getBusinessTicket({ businessId: bizA, userId: staffA2, ticketId: ticketA1Id }),
      (err) => err.statusCode === 404,
    );

    // Owner A opens Staff A1's private conversation -> BLOCKED (404)
    await assert.rejects(
      () => SupportService.getBusinessTicket({ businessId: bizA, userId: ownerA, ticketId: ticketA1Id }),
      (err) => err.statusCode === 404,
    );

    // Business B accesses Business A conversation -> BLOCKED (404)
    await assert.rejects(
      () => SupportService.getBusinessTicket({ businessId: bizB, userId: staffA1, ticketId: ticketA1Id }),
      (err) => err.statusCode === 404,
    );

    // Manipulated / invalid ticket ID -> BLOCKED (404)
    await assert.rejects(
      () => SupportService.getBusinessTicket({ businessId: bizA, userId: staffA1, ticketId: 'not-an-objectid' }),
      (err) => err.statusCode === 404,
    );
  } finally {
    SupportTicket.findOne = origFindOne;
  }
});

test('Support API: listBusinessTickets strictly filters by both businessId AND createdBy', async () => {
  const bizA = oid();
  const staffA1 = oid();
  let capturedQuery = null;

  const origFind = SupportTicket.find;
  const origCount = SupportTicket.countDocuments;
  SupportTicket.find = (q) => {
    capturedQuery = q;
    return {
      populate() { return this; },
      sort() { return this; },
      skip() { return this; },
      limit() { return this; },
      lean: async () => [],
    };
  };
  SupportTicket.countDocuments = async () => 0;

  try {
    await SupportService.listBusinessTickets({ businessId: bizA, userId: staffA1 });
    assert.equal(String(capturedQuery.businessId), String(bizA));
    assert.equal(String(capturedQuery.createdBy), String(staffA1));
  } finally {
    SupportTicket.find = origFind;
    SupportTicket.countDocuments = origCount;
  }
});

// ---------------------------------------------------------------------------
// 2. Support Privacy Matrix (Real-Time Socket.IO Room Authorization)
// ---------------------------------------------------------------------------
test('Socket.IO support:join-ticket enforces strict per-user & platform-permission room isolation', async () => {
  const bizA = oid();
  const staffA1 = oid();
  const staffA2 = oid();
  const ownerA = oid();
  const ticketA1Id = oid();

  const origTicketFindById = SupportTicket.findById;
  const origMemberFindOne = BusinessMembership.findOne;

  SupportTicket.findById = (id) => ({
    select() { return this; },
    lean: async () =>
      String(id) === String(ticketA1Id)
        ? { _id: ticketA1Id, businessId: bizA, createdBy: staffA1 }
        : null,
  });
  BusinessMembership.findOne = (q) => ({
    lean: async () =>
      String(q.businessId) === String(bizA) ? { businessId: bizA, userId: q.userId, status: 'ACTIVE' } : null,
  });

  try {
    // Staff A1 joins own room -> ALLOWED
    const r1 = await authorizeSupportTicketJoin({
      socketData: { type: 'BUSINESS_USER', userId: String(staffA1) },
      ticketId: String(ticketA1Id),
    });
    assert.equal(r1.allowed, true);
    assert.equal(r1.room, `support:ticket:${String(ticketA1Id)}`);

    // Staff A2 joins Staff A1's room -> BLOCKED
    const r2 = await authorizeSupportTicketJoin({
      socketData: { type: 'BUSINESS_USER', userId: String(staffA2) },
      ticketId: String(ticketA1Id),
    });
    assert.equal(r2.allowed, false);
    assert.equal(r2.reason, 'NOT_TICKET_OWNER');

    // Owner A joins Staff A1's room -> BLOCKED
    const r3 = await authorizeSupportTicketJoin({
      socketData: { type: 'BUSINESS_USER', userId: String(ownerA) },
      ticketId: String(ticketA1Id),
    });
    assert.equal(r3.allowed, false);
    assert.equal(r3.reason, 'NOT_TICKET_OWNER');

    // Authorized Platform Support Admin -> ALLOWED
    const r4 = await authorizeSupportTicketJoin({
      socketData: { type: 'PLATFORM_ADMIN', adminId: String(oid()), canManageSupport: true },
      ticketId: String(ticketA1Id),
    });
    assert.equal(r4.allowed, true);

    // Unauthorized Platform Admin (lacks support:manage) -> BLOCKED
    const r5 = await authorizeSupportTicketJoin({
      socketData: { type: 'PLATFORM_ADMIN', adminId: String(oid()), canManageSupport: false },
      ticketId: String(ticketA1Id),
    });
    assert.equal(r5.allowed, false);
    assert.equal(r5.reason, 'MISSING_SUPPORT_PERMISSION');
  } finally {
    SupportTicket.findById = origTicketFindById;
    BusinessMembership.findOne = origMemberFindOne;
  }
});

// ---------------------------------------------------------------------------
// 3. Socket.IO Store Room Isolation
// ---------------------------------------------------------------------------
test('Socket.IO authorizeStoreJoin blocks single-store staff from joining another store in the same business', async () => {
  const bizA = oid();
  const store1 = oid();
  const store2 = oid();
  const staffId = oid();

  const origStoreFindOne = Store.findOne;
  const origMemberFindOne = BusinessMembership.findOne;

  Store.findOne = (q) => ({
    select() { return this; },
    lean: async () => ({ _id: q._id, businessId: bizA }),
  });
  BusinessMembership.findOne = () => ({
    lean: async () => ({ businessId: bizA, userId: staffId, role: 'STAFF', status: 'ACTIVE', storeAccess: [store1] }),
  });

  try {
    const ok = await authorizeStoreJoin({ userId: String(staffId), storeId: String(store1), userStoreId: String(store1) });
    assert.equal(ok.allowed, true);

    const denied = await authorizeStoreJoin({ userId: String(staffId), storeId: String(store2), userStoreId: String(store1) });
    assert.equal(denied.allowed, false);
    assert.equal(denied.reason, 'STORE_ACCESS_DENIED');
  } finally {
    Store.findOne = origStoreFindOne;
    BusinessMembership.findOne = origMemberFindOne;
  }
});

// ---------------------------------------------------------------------------
// 4. Backend RBAC: Cross-Business Owner Escalation Blocked
// ---------------------------------------------------------------------------
test('rbacMiddleware does NOT escalate global BUSINESS_OWNER when active businessMembership is STAFF', () => {
  const middleware = rbacMiddleware([Permissions.PAYMENT_REFUND]);
  let nextCalled = false;
  let statusCode = null;

  const req = {
    user: {
      _id: oid(),
      role: Roles.BUSINESS_OWNER, // owns some OTHER business
      effectiveBusinessRole: Roles.SALES_ATTENDANT,
      permissions: [Permissions.TRANSACTION_CREATE],
    },
    businessMembership: {
      role: 'STAFF',
      legacyRole: Roles.SALES_ATTENDANT,
    },
    originalUrl: '/api/payments/123/refund',
    method: 'POST',
  };
  const res = {
    status(code) {
      statusCode = code;
      return { json() {} };
    },
  };

  middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(statusCode, 403);
});

// ---------------------------------------------------------------------------
// 5. Backend storeContext: Single-Store Staff Cannot Bypass Store Scope via ?storeId=all
// ---------------------------------------------------------------------------
test('storeContext forces assigned store when single-store staff passes ?storeId=all', async () => {
  const assignedStore = oid();
  const req = {
    user: {
      _id: oid(),
      role: Roles.SALES_ATTENDANT,
      storeId: assignedStore,
      currentStoreId: assignedStore,
      permissions: [Permissions.TRANSACTION_CREATE],
    },
    businessMembership: {
      role: 'STAFF',
      storeAccess: [assignedStore],
    },
    query: { storeId: 'all' },
    body: {},
    params: {},
    headers: {},
  };
  const res = {
    status() {
      return { json() {} };
    },
  };

  let nextCalled = false;
  await storeContext(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(String(req.activeStoreId), String(assignedStore));
  assert.notEqual(req.consolidatedStoreRequested, true);
});

// ---------------------------------------------------------------------------
// 6. Transaction Visibility: Cashier & Warehouse Staff See Store Queue; Sales Attendant Own Only
// ---------------------------------------------------------------------------
test('TransactionService.getTransactions allows FINANCE_CASHIER and WAREHOUSE_STAFF to see store queue while scoping SALES_ATTENDANT to own', async () => {
  const TransactionService = require('../src/services/transactionService');
  const Transaction = require('../src/models/Transaction');

  const bizA = oid();
  const storeA = oid();
  const cashierId = oid();
  const warehouseId = oid();
  const attendantId = oid();

  const capturedFilters = [];
  const origFind = Transaction.find;
  const origCount = Transaction.countDocuments;

  Transaction.find = (filter) => {
    capturedFilters.push(filter);
    return {
      select() { return this; },
      populate() { return this; },
      sort() { return this; },
      skip() { return this; },
      limit() { return this; },
      lean: async () => [],
    };
  };
  Transaction.countDocuments = async () => 0;

  try {
    await TransactionService.getTransactions(
      { status: 'SALES_QR' },
      { _id: cashierId, role: Roles.FINANCE_CASHIER, businessId: bizA, activeStoreId: storeA },
    );
    await TransactionService.getTransactions(
      { status: 'PAYMENT_QR' },
      { _id: warehouseId, role: Roles.WAREHOUSE_STAFF, businessId: bizA, activeStoreId: storeA },
    );
    await TransactionService.getTransactions(
      {},
      { _id: attendantId, role: Roles.SALES_ATTENDANT, businessId: bizA, activeStoreId: storeA },
    );

    const [cashierFilter, warehouseFilter, attendantFilter] = capturedFilters;

    // Cashier sees all store SALES_QR awaiting payment (no financeAttendantId restriction)
    assert.equal(String(cashierFilter.businessId), String(bizA));
    assert.equal(String(cashierFilter.storeId), String(storeA));
    assert.equal(cashierFilter.status, 'SALES_QR');
    assert.equal(cashierFilter.financeAttendantId, undefined);

    // Warehouse staff sees all store PAYMENT_QR awaiting release (no warehouseStaffId restriction)
    assert.equal(String(warehouseFilter.businessId), String(bizA));
    assert.equal(String(warehouseFilter.storeId), String(storeA));
    assert.equal(warehouseFilter.status, 'PAYMENT_QR');
    assert.equal(warehouseFilter.warehouseStaffId, undefined);

    // Sales attendant remains restricted to own sales
    assert.equal(String(attendantFilter.businessId), String(bizA));
    assert.equal(String(attendantFilter.storeId), String(storeA));
    assert.equal(String(attendantFilter.salesAttendantId), String(attendantId));
  } finally {
    Transaction.find = origFind;
    Transaction.countDocuments = origCount;
  }
});

// ---------------------------------------------------------------------------
// 7. Store Admin vs Business Owner Store Scope & Tenant Isolation
// ---------------------------------------------------------------------------
test('storeContext grants storeId=all to BUSINESS_OWNER but locks Store ADMIN to their assigned store', async () => {
  const adminStore = oid();

  // Case A: BUSINESS_OWNER with ?storeId=all -> consolidated all-store view allowed
  const ownerReq = {
    user: { _id: oid(), role: Roles.BUSINESS_OWNER, storeId: adminStore, permissions: [] },
    businessMembership: { role: 'OWNER', storeAccess: [] },
    query: { storeId: 'all' },
    body: {},
    params: {},
    headers: {},
  };
  await storeContext(ownerReq, { status() { return { json() {} }; } }, () => {});
  assert.equal(ownerReq.activeStoreId, null);
  assert.equal(ownerReq.consolidatedStoreRequested, true);

  // Case B: Store ADMIN with ?storeId=all -> strictly locked to assigned store
  const adminReq = {
    user: { _id: oid(), role: Roles.ADMIN, storeId: adminStore, currentStoreId: adminStore, permissions: [] },
    businessMembership: { role: 'ADMIN', storeAccess: [adminStore] },
    query: { storeId: 'all' },
    body: {},
    params: {},
    headers: {},
  };
  await storeContext(adminReq, { status() { return { json() {} }; } }, () => {});
  assert.equal(String(adminReq.activeStoreId), String(adminStore));
  assert.notEqual(adminReq.consolidatedStoreRequested, true);
});

test('ProductService.getProductCategories enforces businessId tenant isolation and scopes Store ADMIN to activeStoreId', async () => {
  const ProductService = require('../src/services/productService');
  const Product = require('../src/models/Product');
  const bizA = oid();
  const storeA = oid();

  const captured = [];
  const origDistinct = Product.distinct;
  Product.distinct = async (field, query) => {
    if (field === 'category') captured.push(query);
    return [];
  };

  try {
    await ProductService.getProductCategories({
      role: Roles.BUSINESS_OWNER,
      businessId: bizA,
    });
    await ProductService.getProductCategories({
      role: Roles.ADMIN,
      businessId: bizA,
      activeStoreId: storeA,
    });

    assert.equal(String(captured[0].businessId), String(bizA));
    assert.equal(captured[0].storeId, undefined);
    assert.equal(String(captured[1].businessId), String(bizA));
    assert.equal(String(captured[1].storeId), String(storeA));
  } finally {
    Product.distinct = origDistinct;
  }
});

// ---------------------------------------------------------------------------
// 8. Option 2A: Globally Unique Store + Business Prefixed Payment Numbers
// ---------------------------------------------------------------------------
test('PaymentService.generatePaymentNumber produces globally unique, tenant-scoped contiguous numbers even with identical store codes', async () => {
  const PaymentService = require('../src/services/paymentService');
  const Counter = require('../src/models/Counter');

  const bizA = oid();
  const bizB = oid();
  const storeA = oid();
  const storeB = oid();

  const counters = new Map();
  const origStoreFindById = Store.findById;
  const origNextSeq = Counter.nextSequence;

  Store.findById = () => ({
    select() { return this; },
    lean: async () => ({ code: 'MAIN' }), // Both businesses have store code MAIN
  });
  Counter.nextSequence = async (key) => {
    const next = (counters.get(key) || 0) + 1;
    counters.set(key, next);
    return next;
  };

  try {
    const pA1 = await PaymentService.generatePaymentNumber(bizA, storeA);
    const pA2 = await PaymentService.generatePaymentNumber(bizA, storeA);
    const pB1 = await PaymentService.generatePaymentNumber(bizB, storeB);

    const year = new Date().getFullYear();
    assert.ok(pA1.endsWith(`-${year}-000001`), `Expected 000001, got ${pA1}`);
    assert.ok(pA2.endsWith(`-${year}-000002`), `Expected 000002, got ${pA2}`);
    assert.ok(pB1.endsWith(`-${year}-000001`), `Expected 000001 for Biz B, got ${pB1}`);
    // Globally distinct even when both stores share code "MAIN" and sequence "000001"
    assert.notEqual(pA1, pB1);
  } finally {
    Store.findById = origStoreFindById;
    Counter.nextSequence = origNextSeq;
  }
});
