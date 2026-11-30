// routes/businessRoutes.js
const express = require('express');
const router = express.Router();
const protect = require('../middleware/auth');
const businessController = require('../controllers/businessController');

router.use(protect);

// List my businesses (used by mobile + web after login)
router.get('/', businessController.getMyBusinesses);

// Create a new business (onboarding step 2)
router.post('/', businessController.createBusiness);

// Get a specific business
router.get('/:id', businessController.getBusinessById);

// Update business settings
router.put('/:id', businessController.updateBusiness);

// Mark onboarding complete
router.post('/:id/onboarding/complete', businessController.completeOnboarding);

// Create a store under this business (onboarding step 3)
router.post('/:id/stores', businessController.createStore);

module.exports = router;