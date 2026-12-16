const express = require('express');
const router = express.Router();
const {
  getVenueAnalytics,
  getMonthlyAnalytics,
  addManualTransaction,
} = require('../controllers/analyticsController');
const { protect, ownerOnly } = require('../middleware/auth');

router.get('/venue/:venueId', protect, ownerOnly, getVenueAnalytics);
router.get('/stadium/:stadiumId', protect, ownerOnly, getMonthlyAnalytics);
router.post('/transaction', protect, ownerOnly, addManualTransaction);

module.exports = router;
