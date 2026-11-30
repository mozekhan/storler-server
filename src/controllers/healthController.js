// controllers/healthController.js
const mongoose = require('mongoose');
const redisClient = require('../config/redis');

exports.liveness = (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    version: process.env.npm_package_version || 'unknown',
  });
};

exports.readiness = async (req, res) => {
  const checks = { mongo: false, redis: false };

  try {
    checks.mongo = mongoose.connection.readyState === 1;
  } catch {}

  try {
    const client = redisClient.getClient();
    checks.redis = client?.status === 'ready';
  } catch {}

  const allReady = Object.values(checks).every(Boolean);
  res.status(allReady ? 200 : 503).json({
    status: allReady ? 'ready' : 'not_ready',
    checks,
    timestamp: new Date().toISOString(),
  });
};