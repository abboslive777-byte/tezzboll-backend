const express = require('express');
const router = express.Router();
const { protect, ownerOnly } = require('../middleware/auth');
const { getBalance, createPayout, getMyPayouts } = require('../controllers/payoutController');

router.use(protect, ownerOnly);

router.get('/balance', getBalance);
router.get('/my', getMyPayouts);
router.post('/', createPayout);

module.exports = router;
