// utils/authCookies.js
// Centralized, consistent httpOnly cookie configuration for business users & platform admins.
const crypto = require('crypto');

const IS_PROD = process.env.NODE_ENV === 'production';

function getBaseCookieOptions(maxAgeMs) {
  return {
    httpOnly: true,
    secure: IS_PROD,
    // SameSite=None + Secure works for both cross-site and first-party HTTPS requests
    // (and when proxied through Next.js rewrites on the same domain, browsers treat it as first-party).
    sameSite: IS_PROD ? 'none' : 'lax',
    path: '/',
    ...(typeof maxAgeMs === 'number' ? { maxAge: maxAgeMs } : {}),
  };
}

function setAuthCookies(res, accessToken, refreshToken) {
  if (accessToken) {
    res.cookie('accessToken', accessToken, getBaseCookieOptions(15 * 60 * 1000));
  }
  if (refreshToken) {
    res.cookie('refreshToken', refreshToken, getBaseCookieOptions(7 * 24 * 60 * 60 * 1000));
  }
}

function clearAuthCookies(res) {
  const clearOpts = getBaseCookieOptions();
  res.clearCookie('accessToken', clearOpts);
  res.clearCookie('refreshToken', clearOpts);
}

function setPlatformAuthCookies(res, accessToken, refreshToken) {
  if (accessToken) {
    res.cookie('platformAccessToken', accessToken, getBaseCookieOptions(30 * 60 * 1000));
  }
  if (refreshToken) {
    res.cookie('platformRefreshToken', refreshToken, getBaseCookieOptions(7 * 24 * 60 * 60 * 1000));
  }
}

function clearPlatformAuthCookies(res) {
  const clearOpts = getBaseCookieOptions();
  res.clearCookie('platformAccessToken', clearOpts);
  res.clearCookie('platformRefreshToken', clearOpts);
}

function ensureDeviceIdCookie(req, res) {
  const headerDeviceId = String(req.headers['x-device-id'] || '').trim();
  const cookieDeviceId = String(req.cookies?.storler_device_id || '').trim();
  const deviceId = headerDeviceId || cookieDeviceId || crypto.randomUUID();

  // Set persistent 1-year httpOnly device recognition cookie for web browsers
  if (!cookieDeviceId || (headerDeviceId && cookieDeviceId !== headerDeviceId)) {
    res.cookie('storler_device_id', deviceId, getBaseCookieOptions(365 * 24 * 60 * 60 * 1000));
  }
  return deviceId;
}

module.exports = {
  getBaseCookieOptions,
  setAuthCookies,
  clearAuthCookies,
  setPlatformAuthCookies,
  clearPlatformAuthCookies,
  ensureDeviceIdCookie,
};
