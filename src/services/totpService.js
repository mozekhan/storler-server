// services/totpService.js
const speakeasy = require('speakeasy');
const QRCode = require('qrcode');
const crypto = require('crypto');
const { AppError } = require('../middleware/errorHandler');

class TOTPService {
  /**
   * Generate a new TOTP secret for a user.
   * Returns { secret, otpauthUrl, qrCodeDataUrl }.
   */
  async generateSecret(admin) {
    const secret = speakeasy.generateSecret({
      name: `Store Management Admin (${admin.email})`,
      issuer: 'Store Management',
      length: 32,
    });

    const qrCodeDataUrl = await QRCode.toDataURL(secret.otpauth_url);

    return {
      secret: secret.base32,
      otpauthUrl: secret.otpauth_url,
      qrCodeDataUrl,
    };
  }

  /**
   * Verify a 6-digit TOTP token against a base32 secret.
   * Allows ±30 seconds (1 window) for clock drift.
   */
  verify(secret, token) {
    if (!secret || !token) return false;
    return speakeasy.totp.verify({
      secret,
      encoding: 'base32',
      token: String(token).trim(),
      window: 1,
    });
  }

  /**
   * Generate 10 recovery codes. Each is single-use.
   * Returned codes are hashed before storage — the plaintext is shown
   * to the admin exactly once.
   */
  generateRecoveryCodes(count = 10) {
    const plaintext = [];
    const hashed = [];
    for (let i = 0; i < count; i++) {
      const code = crypto.randomBytes(8).toString('hex').toUpperCase();  // 16 chars
      plaintext.push(code);
      hashed.push(this._hashCode(code));
    }
    return { plaintext, hashed };
  }

  _hashCode(code) {
    return crypto.createHash('sha256').update(code.toUpperCase()).digest('hex');
  }

  /**
   * Verify a recovery code against the stored hashes.
   * If it matches, the caller must remove the used hash from the array.
   */
  verifyRecoveryCode(code, storedHashes) {
    const hash = this._hashCode(code);
    const index = storedHashes.indexOf(hash);
    return { valid: index !== -1, index };
  }
}

module.exports = new TOTPService();