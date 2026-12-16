const express = require('express');
const router = express.Router();
const {
  getAvailability,
  createBooking,
  getMyBookings,
  cancelBooking,
  getStadiumBookings,
  getVenueBookings,
  ownerToday,
  blockSlot,
  setAttendance,
  createOwnerBooking,
  deleteOwnerBooking,
} = require('../controllers/bookingController');
const { protect, ownerOnly } = require('../middleware/auth');

router.get('/availability', getAvailability);
router.get('/my', protect, getMyBookings);
router.get('/stadium/:stadiumId', protect, ownerOnly, getStadiumBookings);
router.get('/owner/today', protect, ownerOnly, ownerToday);
router.get('/venue/:venueId', protect, ownerOnly, getVenueBookings);
router.post('/block', protect, ownerOnly, blockSlot);
router.post('/owner', protect, ownerOnly, createOwnerBooking);
router.delete('/owner/:groupId', protect, ownerOnly, deleteOwnerBooking);
router.post('/', protect, createBooking);
router.put('/:id/cancel', protect, cancelBooking);
router.put('/:id/attendance', protect, ownerOnly, setAttendance);

module.exports = router;
