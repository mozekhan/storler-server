// controllers/healthController.js
const mongoose = require('mongoose');

exports.liveness = (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    version: process.env.npm_package_version || '1.0.0',
  });
};

exports.readiness = async (req, res) => {
  const checks = {
    mongo: false,
    redis: process.env.REDIS_URL ? false : 'disabled',
  };

  try {
    checks.mongo = mongoose.connection.readyState === 1;
  } catch {}

  if (process.env.REDIS_URL) {
    try {
      const redisClient = require('../config/redis');
      const client = redisClient.getClient();
      checks.redis = client?.status === 'ready';
    } catch {
      checks.redis = false;
    }
  }

  const allReady =
    checks.mongo === true && (checks.redis === true || checks.redis === 'disabled');

  res.status(allReady ? 200 : 503).json({
    status: allReady ? 'ready' : 'not_ready',
    checks,
    timestamp: new Date().toISOString(),
  });
};
