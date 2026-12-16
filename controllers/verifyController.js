const asyncHandler = require('express-async-handler');
const crypto = require('crypto');
const Verification = require('../models/Verification');
const User = require('../models/User');
const { raqamniTozala, yashir } = require('../utils/phone');

const BOT_USERNAME = process.env.TELEGRAM_BOT_USERNAME || 'TEZZBOLLBOT';

// @desc    Tasdiqlash so'rovini boshlash
// @route   POST /api/verify/request
const requestCode = asyncHandler(async (req, res) => {
  const { phone, fullName } = req.body;
  const purpose = req.body.purpose === 'reset' ? 'reset' : 'register';

  if (!phone) {
    res.status(400);
    throw new Error('Telefon raqamni kiriting');
  }

  const raqam = raqamniTozala(phone);

  if (raqam.length < 13) {
    res.status(400);
    throw new Error("Telefon raqam to'liq emas");
  }

  const mavjud = await User.findOne({ phone: raqam });
  if (purpose === 'register' && mavjud) {
    res.status(400);
    throw new Error("Bu raqam allaqachon ro'yxatdan o'tgan. «Kirish» orqali kiring");
  }
  if (purpose === 'reset' && !mavjud) {
    res.status(404);
    throw new Error('Bu raqam bilan hisob topilmadi');
  }

  const v = await Verification.yarat(raqam, fullName, purpose);

  res.json({
    startToken: v.startToken,
    botUsername: BOT_USERNAME,
    deepLink: `https://t.me/${BOT_USERNAME}?start=${v.startToken}`,
    expiresIn: 900,
  });
});

// @desc    Kod kelganini tekshirish
// @route   GET /api/verify/status/:startToken
const checkStatus = asyncHandler(async (req, res) => {
  const v = await Verification.findOne({ startToken: req.params.startToken });

  if (!v) {
    res.status(404);
    throw new Error("So'rov topilmadi");
  }

  res.json({
    codeSent: !!v.code,
    verified: v.verified,
    botOpened: !!v.telegramChatId,
    // 'mismatch' — Telegram hisobining raqami boshqa; 'not_own' — birovning kontakti
    failReason: v.failReason,
    telegramPhone: v.telegramPhone ? yashir(v.telegramPhone) : null,
  });
});

// @desc    Kodni tekshirish
// @route   POST /api/verify/confirm
const confirmCode = asyncHandler(async (req, res) => {
  const { startToken, code } = req.body;

  if (!startToken || !code) {
    res.status(400);
    throw new Error('Kodni kiriting');
  }

  const v = await Verification.findOne({ startToken });

  if (!v) {
    res.status(404);
    throw new Error("So'rov topilmadi yoki muddati o'tgan");
  }

  if (v.verified) {
    return res.json({ verifyToken: v.verifyToken, phone: v.phone });
  }

  if (v.attempts >= 5) {
    res.status(429);
    throw new Error("Juda ko'p urinish. Qaytadan boshlang");
  }

  if (!v.code || !v.phoneConfirmed) {
    res.status(400);
    throw new Error("Kod hali yuborilmagan. Botda «Raqamni yuborish» tugmasini bosing");
  }

  if (String(code).trim() !== v.code) {
    v.attempts += 1;
    await v.save();
    res.status(400);
    throw new Error(`Kod noto'g'ri. ${5 - v.attempts} ta urinish qoldi`);
  }

  v.verified = true;
  v.verifyToken = crypto.randomBytes(24).toString('hex');
  await v.save();

  res.json({ verifyToken: v.verifyToken, phone: v.phone });
});

module.exports = { requestCode, checkStatus, confirmCode };
