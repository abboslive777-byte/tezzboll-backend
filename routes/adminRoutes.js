const express = require('express');
const router = express.Router();
const { protect, adminOnly } = require('../middleware/auth');
const {
  getStats,
  getOwners,
  getRecentBookings,
  getSettings,
  updateSettings,
  getUsers,
  getUserDetail,
  broadcast,
} = require('../controllers/adminController');
const { getAllPayouts, resolvePayout } = require('../controllers/payoutController');

router.use(protect, adminOnly);

router.get('/stats', getStats);
router.get('/owners', getOwners);
router.get('/bookings', getRecentBookings);
router.get('/settings', getSettings);
router.put('/settings', updateSettings);
router.get('/users', getUsers);
router.get('/users/:id', getUserDetail);
router.post('/broadcast', broadcast);
router.get('/payouts', getAllPayouts);
router.put('/payouts/:id', resolvePayout);

module.exports = router;
