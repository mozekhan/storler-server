// routes/platformAdminAuthRoutes.js
const express = require('express');
const router = express.Router();
const platformAdminController = require('../controllers/platformAdminController');
const { protectPlatform } = require('../middleware/platformAuth');
const rateLimiters = require('../middleware/rateLimit');

router.post('/login', rateLimiters.auth, platformAdminController.login);
router.post('/refresh', platformAdminController.refresh);
router.post('/logout', protectPlatform, platformAdminController.logout);
router.get('/me', protectPlatform, platformAdminController.me);
router.post('/2fa/setup', protectPlatform, platformAdminController.setup2FA);
router.post('/2fa/verify', protectPlatform, platformAdminController.verify2FA);
router.post('/2fa/disable', protectPlatform, platformAdminController.disable2FA);

module.exports = router;