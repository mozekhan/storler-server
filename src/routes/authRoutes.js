const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const protect = require('../middleware/auth');
const rateLimiters = require('../middleware/rateLimit');

router.post('/register', rateLimiters.auth, authController.register);
router.post('/login', rateLimiters.auth, authController.login);
router.post('/refresh', rateLimiters.auth, authController.refreshToken);
router.post('/logout', protect, authController.logout);
router.get('/me', protect, authController.getCurrentUser);
router.put('/change-password', protect, authController.changePassword);
router.delete('/delete-account', protect, authController.deleteAccount);
router.post('/delete-account', protect, authController.deleteAccount);
router.post('/reset-password', rateLimiters.auth, authController.resetPassword);
router.post('/confirm-reset-password', rateLimiters.auth, authController.confirmResetPassword);


module.exports = router;


