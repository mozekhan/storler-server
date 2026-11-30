// routes/publicRoutes.js
const express = require('express');
const router = express.Router();
const publicController = require('../controllers/publicController');
const rateLimiters = require('../middleware/rateLimit');

router.get('/plans', publicController.getPublicPlans);
router.post('/contact', rateLimiters.auth, publicController.submitContact);

module.exports = router;
