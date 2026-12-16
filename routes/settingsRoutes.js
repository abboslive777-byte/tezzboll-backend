const express = require('express');
const asyncHandler = require('express-async-handler');
const Settings = require('../models/Settings');

const router = express.Router();

// @desc    Ilova uchun ochiq sozlamalar (zalog, bekor qilish shartlari)
// @route   GET /api/settings/public
router.get(
  '/public',
  asyncHandler(async (req, res) => {
    const s = await Settings.get();
    res.json({
      depositPerHour: s.depositPerHour,
      cancelFee: s.cancelFee,
      latePenaltyPercent: s.latePenaltyPercent,
      couponValidDays: s.couponValidDays,
      supportEmail: s.supportEmail || '',
      supportTelegram: s.supportTelegram || 'TEZZBOLLBOT',
    });
  })
);

module.exports = router;
