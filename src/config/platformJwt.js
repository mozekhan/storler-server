// config/platformJwt.js
const jwt = require('jsonwebtoken');
const { AppError } = require('../middleware/errorHandler');

class PlatformJWTService {
  constructor() {
    // ✅ PHASE 6: SEPARATE SECRETS. Never reuse JWT_SECRET here.
    // A business user token cannot be used on platform admin endpoints.
    this.secret = process.env.PLATFORM_JWT_SECRET;
    this.refreshSecret = process.env.PLATFORM_JWT_REFRESH_SECRET;
    this.accessExpiry = process.env.PLATFORM_JWT_EXPIRE || '30m';
    this.refreshExpiry = process.env.PLATFORM_JWT_REFRESH_EXPIRE || '7d';

    if (!this.secret || !this.refreshSecret) {
      throw new Error(
        'PLATFORM_JWT_SECRET and PLATFORM_JWT_REFRESH_SECRET must be set. ' +
        'These are separate from the business JWT secrets.',
      );
    }
  }

  generateAccessToken(adminId, role, permissions) {
    try {
      return jwt.sign(
        { adminId, role, permissions, scope: 'platform' },  // scope marker
        this.secret,
        { expiresIn: this.accessExpiry },
      );
    } catch {
      throw new AppError('Failed to generate platform token', 500);
    }
  }

  generateRefreshToken(adminId) {
    return jwt.sign(
      { adminId, scope: 'platform' },
      this.refreshSecret,
      { expiresIn: this.refreshExpiry },
    );
  }

  verifyAccessToken(token) {
    try {
      const decoded = jwt.verify(token, this.secret);
      // ✅ Reject tokens that don't claim to be platform tokens
      if (decoded.scope !== 'platform') {
        throw new AppError('Invalid platform token', 401, 'INVALID_SCOPE');
      }
      return decoded;
    } catch (error) {
      if (error.name === 'TokenExpiredError') {
        throw new AppError('Platform token expired', 401, 'TOKEN_EXPIRED');
      }
      if (error.errorCode) throw error;
      throw new AppError('Invalid platform token', 401, 'INVALID_TOKEN');
    }
  }

  verifyRefreshToken(token) {
    try {
      const decoded = jwt.verify(token, this.refreshSecret);
      if (decoded.scope !== 'platform') {
        throw new AppError('Invalid platform refresh token', 401);
      }
      return decoded;
    } catch (error) {
      if (error.name === 'TokenExpiredError') {
        throw new AppError('Platform refresh token expired', 401, 'REFRESH_EXPIRED');
      }
      throw new AppError('Invalid platform refresh token', 401);
    }
  }
}

module.exports = new PlatformJWTService();