// src/routes/supportRoutes.js
const express = require('express');
const router = express.Router();
const protect = require('../middleware/auth');
const tenantScope = require('../middleware/tenantScope');
const storeContext = require('../middleware/storeContext');
const supportController = require('../controllers/supportController');

router.use(protect);
router.use(tenantScope);
router.use(storeContext);

router.get('/channels', supportController.getChannels);
router.get('/tickets', supportController.listBusinessTickets);
router.post('/tickets', supportController.createBusinessTicket);
router.get('/tickets/:id', supportController.getBusinessTicket);
router.post('/tickets/:id/reply', supportController.replyBusinessTicket);

module.exports = router;
