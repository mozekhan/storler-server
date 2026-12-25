const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const cookieParser = require('cookie-parser');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const { createServer } = require('http');
const { Server } = require('socket.io');
require('dotenv').config();

const securityConfig = require('./config/security');
const { errorHandler } = require('./middleware/errorHandler');

const app = express();
app.set('trust proxy', 1);

const httpServer = createServer(app);
const parsedSocketOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);
const io = new Server(httpServer, {
  cors: {
    origin: parsedSocketOrigins.length > 0 ? parsedSocketOrigins : false,
    credentials: true,
  },
});
app.set('io', io);
global.__storlerIO = io;

// Middleware
app.use(helmet());
app.use(require('./middleware/requestId'));
app.use(cors(securityConfig.getCorsConfig()));
// app.use(cors({
//   origin: process.env.CORS_ORIGIN,
//   credentials: true
// }));
app.use(compression({ threshold: 1024, level: 6 }));
app.use(morgan('combined'));
app.use(
  express.json({
    limit: '10mb',
    verify: (req, res, buf) => {
      if (req.originalUrl && req.originalUrl.includes('/webhooks/')) {
        req.rawBody = buf;
      }
    },
  }),
);
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser());

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 500
});
app.use('/api', limiter);
app.use(require('./middleware/requestLogger'));

// Database connection (tuned pool + wire compression for high concurrency)
async function connectDB() {
  try {
    await mongoose.connect(process.env.MONGODB_URI, {
      maxPoolSize: Number(process.env.MONGO_MAX_POOL_SIZE || 50),
      minPoolSize: Number(process.env.MONGO_MIN_POOL_SIZE || 5),
      maxIdleTimeMS: 30000,
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 45000,
      family: 4,
      retryWrites: true,
      retryReads: true,
      compressors: ['zlib'],
    });
    console.log('MongoDB connected (pool ready)');
  } catch (err) {
    console.error('MongoDB connection error:', err);
    process.exit(1);
  }
}

connectDB();

// Proactive subscription expiration & renewal reminder sweep (every 6 hours)
const SubscriptionService = require('./services/subscriptionService');
const startupSweepTimer = setTimeout(() => {
  SubscriptionService.runExpirationSweep().catch((err) =>
    console.error('[SubscriptionSweep] startup run failed:', err.message),
  );
}, 15000);
const scheduledSweepTimer = setInterval(() => {
  SubscriptionService.runExpirationSweep().catch((err) =>
    console.error('[SubscriptionSweep] scheduled run failed:', err.message),
  );
}, 6 * 60 * 60 * 1000);

// Start reliable notification outbox & scheduled campaign worker
const { startNotificationWorker } = require('./services/notificationWorker');
const notificationWorkerHandle = startNotificationWorker({ intervalMs: 30000 });

// Routes
const routes = require('./routes');
app.use('/api', routes);

// Safe fallback redirect if an email verification link hits the API host directly
app.get('/verify-email', (req, res) => {
  const { getNotificationConfig } = require('./config/notificationConfig');
  const cfg = getNotificationConfig();
  const token = String(req.query?.token || '').trim();
  const rawSource = String(req.query?.source || 'public').trim().toLowerCase();
  const safeSource = ['public', 'enterprise', 'mobile'].includes(rawSource) ? rawSource : 'public';
  const targetBase =
    safeSource === 'enterprise'
      ? (process.env.ENTERPRISE_WEB_URL || process.env.ENTERPRISE_PORTAL_URL || cfg.appPublicUrl).replace(/\/+$/, '')
      : cfg.appPublicUrl;
  const qs = token
    ? `?token=${encodeURIComponent(token)}&source=${encodeURIComponent(safeSource)}`
    : '';
  return res.redirect(302, `${targetBase}/verify-email${qs}`);
});

// WebSocket events with mandatory JWT handshake auth & strict room isolation
const {
  authenticateSocketToken,
  authorizeStoreJoin,
  authorizeSupportTicketJoin,
} = require('./services/socketAuthService');

io.use(async (socket, next) => {
  try {
    const token =
      socket.handshake?.auth?.token ||
      (socket.handshake?.headers?.authorization || '').replace(/^Bearer\s+/i, '');
    const authResult = await authenticateSocketToken(token);
    if (!authResult.ok) {
      return next(new Error(authResult.reason || 'UNAUTHORIZED'));
    }
    socket.data = authResult;
    return next();
  } catch (_) {
    return next(new Error('AUTH_ERROR'));
  }
});

io.on('connection', (socket) => {
  const ctx = socket.data || {};

  if (ctx.type === 'BUSINESS_USER' && ctx.userId) {
    socket.join(`user-${ctx.userId}`);
  } else if (ctx.type === 'PLATFORM_ADMIN' && ctx.adminId) {
    socket.join('platform-admins');
    socket.join(`platform-admin-${ctx.adminId}`);
    if (ctx.canManageSupport) {
      socket.join('platform-support');
    }
  }

  socket.on('join-store', async (storeId, ack) => {
    if (ctx.type !== 'BUSINESS_USER' || !ctx.userId) {
      if (typeof ack === 'function') ack({ ok: false, error: 'FORBIDDEN' });
      return;
    }
    try {
      const check = await authorizeStoreJoin({
        userId: ctx.userId,
        storeId,
        userStoreId: ctx.storeId,
        assignedStores: ctx.assignedStores,
      });
      if (!check.allowed) {
        if (typeof ack === 'function') ack({ ok: false, error: check.reason });
        return;
      }
      socket.join(`store-${check.storeId}`);
      socket.join(`business-${check.businessId}`);
      if (typeof ack === 'function') ack({ ok: true });
    } catch (_) {
      if (typeof ack === 'function') ack({ ok: false, error: 'ERROR' });
    }
  });

  socket.on('join-business', async (businessId, ack) => {
    if (ctx.type !== 'BUSINESS_USER' || !ctx.userId || !businessId) {
      if (typeof ack === 'function') ack({ ok: false, error: 'FORBIDDEN' });
      return;
    }
    try {
      const BusinessMembership = require('./models/BusinessMembership');
      const member = await BusinessMembership.findOne({
        businessId,
        userId: ctx.userId,
        status: 'ACTIVE',
      }).lean();
      if (member) {
        socket.join(`business-${businessId}`);
        if (typeof ack === 'function') ack({ ok: true });
      } else if (typeof ack === 'function') {
        ack({ ok: false, error: 'BUSINESS_ACCESS_DENIED' });
      }
    } catch (_) {
      if (typeof ack === 'function') ack({ ok: false, error: 'ERROR' });
    }
  });

  // Strict per-conversation private support rooms
  socket.on('support:join-ticket', async (ticketId, ack) => {
    try {
      const check = await authorizeSupportTicketJoin({ socketData: ctx, ticketId });
      if (!check.allowed) {
        if (typeof ack === 'function') ack({ ok: false, error: 'ACCESS_DENIED' });
        return;
      }
      socket.join(check.room);
      if (typeof ack === 'function') ack({ ok: true, room: check.room });
    } catch (_) {
      if (typeof ack === 'function') ack({ ok: false, error: 'ERROR' });
    }
  });

  socket.on('support:leave-ticket', (ticketId) => {
    if (ticketId) {
      socket.leave(`support:ticket:${String(ticketId)}`);
    }
  });

  // Cleanly leave scoped rooms when user switches business/store
  socket.on('switch-context', () => {
    for (const room of socket.rooms) {
      if (
        room.startsWith('store-') ||
        room.startsWith('business-') ||
        room.startsWith('support:ticket:')
      ) {
        socket.leave(room);
      }
    }
  });

  socket.on('disconnect', () => {});
});

// Hardened global error handler (hides internal stack/messages in production)
app.use(errorHandler);

const PORT = process.env.PORT || 5000;
httpServer.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});

// Graceful shutdown for zero-downtime deploys (Render, Docker, Kubernetes)
let shuttingDown = false;
async function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[Server] Received ${signal}. Starting graceful shutdown...`);
  clearTimeout(startupSweepTimer);
  clearInterval(scheduledSweepTimer);
  try {
    if (notificationWorkerHandle && typeof notificationWorkerHandle.stop === 'function') {
      notificationWorkerHandle.stop();
    } else if (notificationWorkerHandle) {
      clearInterval(notificationWorkerHandle);
    }
  } catch (_) {}

  const forceExit = setTimeout(() => {
    console.error('[Server] Forced exit after shutdown timeout');
    process.exit(1);
  }, 10000);
  forceExit.unref();

  try {
    io.close();
  } catch (_) {}

  httpServer.close(async () => {
    try {
      await mongoose.connection.close(false);
    } catch (_) {}
    console.log('[Server] Shutdown complete.');
    process.exit(0);
  });
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

module.exports = { app, io };