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

// Middleware
app.use(helmet());
app.use(cors(securityConfig.getCorsConfig()));
// app.use(cors({
//   origin: process.env.CORS_ORIGIN,
//   credentials: true
// }));
app.use(compression({ threshold: 1024, level: 6 }));
app.use(morgan('combined'));
app.use(express.json({ limit: '10mb' }));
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

// Routes
const routes = require('./routes');
app.use('/api', routes);

// WebSocket events
io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);
  
  socket.on('join-store', (storeId) => {
    socket.join(`store-${storeId}`);
  });
  
  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
  });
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