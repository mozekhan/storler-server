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

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: process.env.CORS_ORIGIN,
    credentials: true
  }
});
app.set('io', io);
global.__storlerIO = io;

// Middleware
app.use(helmet());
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
setTimeout(() => {
  SubscriptionService.runExpirationSweep().catch((err) =>
    console.error('[SubscriptionSweep] startup run failed:', err.message),
  );
}, 15000);
setInterval(() => {
  SubscriptionService.runExpirationSweep().catch((err) =>
    console.error('[SubscriptionSweep] scheduled run failed:', err.message),
  );
}, 6 * 60 * 60 * 1000);

// Start reliable notification outbox & scheduled campaign worker
const { startNotificationWorker } = require('./services/notificationWorker');
startNotificationWorker({ intervalMs: 30000 });

// Routes
const routes = require('./routes');
app.use('/api', routes);

// WebSocket events with JWT authentication for personal, business, store & platform rooms
const jwt = require('jsonwebtoken');
io.on('connection', (socket) => {
  const token =
    socket.handshake?.auth?.token ||
    (socket.handshake?.headers?.authorization || '').replace(/^Bearer\s+/i, '');

  if (token) {
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      if (decoded?.userId) {
        socket.data.userId = String(decoded.userId);
        socket.join(`user-${decoded.userId}`);
      }
      if (decoded?.businessId) {
        socket.join(`business-${decoded.businessId}`);
      }
    } catch (_) {
      // Check Platform Admin JWT secret if configured
      try {
        const pSecret = process.env.PLATFORM_JWT_SECRET || process.env.JWT_SECRET;
        const pDecoded = jwt.verify(token, pSecret);
        if (pDecoded?.adminId || pDecoded?.scope === 'platform') {
          socket.data.adminId = String(pDecoded.adminId || pDecoded.id || '');
          socket.join('platform-admins');
        }
      } catch (_ignored) {}
    }
  }

  socket.on('join-store', async (storeId) => {
    if (!storeId || !socket.data.userId) return;
    try {
      const Store = require('./models/Store');
      const BusinessMembership = require('./models/BusinessMembership');
      const store = await Store.findById(storeId).select('businessId').lean();
      if (!store) return;
      const member = await BusinessMembership.findOne({
        businessId: store.businessId,
        userId: socket.data.userId,
        status: 'ACTIVE',
      }).lean();
      if (member) {
        socket.join(`store-${storeId}`);
        socket.join(`business-${store.businessId}`);
      }
    } catch (_) {}
  });

  socket.on('join-business', async (businessId) => {
    if (!businessId || !socket.data.userId) return;
    try {
      const BusinessMembership = require('./models/BusinessMembership');
      const member = await BusinessMembership.findOne({
        businessId,
        userId: socket.data.userId,
        status: 'ACTIVE',
      }).lean();
      if (member) {
        socket.join(`business-${businessId}`);
      }
    } catch (_) {}
  });

  socket.on('disconnect', () => {});
});

// Global error handler
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(err.status || 500).json({
    success: false,
    message: err.message || 'Internal server error'
  });
});

const PORT = process.env.PORT || 5000;
httpServer.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});

module.exports = { app, io };