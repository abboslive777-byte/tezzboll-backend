const asyncHandler = require('express-async-handler');
const User = require('../models/User');
const Verification = require('../models/Verification');
const generateToken = require('../utils/generateToken');
const { raqamniTozala } = require('../utils/phone');

// @desc    Ro'yxatdan o'tish
// @route   POST /api/auth/register
// @access  Public
const registerUser = asyncHandler(async (req, res) => {
  const { fullName, password, role, verifyToken } = req.body;
  // Raqam doim bir xil ko'rinishda saqlanadi: "+998901234567"
  const phone = raqamniTozala(req.body.phone);

  if (!fullName || !req.body.phone || !password) {
    res.status(400);
    throw new Error("Iltimos barcha maydonlarni to'ldiring");
  }
  if (phone.length !== 13 || !phone.startsWith('+998')) {
    res.status(400);
    throw new Error("Telefon raqam noto'g'ri. Masalan: +998 90 123 45 67");
  }
  if (String(password).length < 6) {
    res.status(400);
    throw new Error("Parol kamida 6 ta belgidan iborat bo'lsin");
  }

  // Telegram tasdiqlash yoqilgan bo'lsa, tokenni tekshiramiz
  let tgChat = '';
  if (process.env.REQUIRE_TELEGRAM_VERIFY === 'true') {
    if (!verifyToken) {
      res.status(400);
      throw new Error('Avval telefon raqamni tasdiqlang');
    }
    const v = await Verification.findOne({ verifyToken, verified: true, purpose: { $ne: 'reset' } });
    if (!v) {
      res.status(400);
      throw new Error("Tasdiqlash amal qilmaydi. Qaytadan urinib ko'ring");
    }
    if (v.phone !== phone || !v.phoneConfirmed) {
      res.status(400);
      throw new Error('Tasdiqlangan raqam mos kelmadi');
    }
    tgChat = v.telegramChatId || '';
  }

  const userExists = await User.findOne({ phone });
  if (userExists) {
    res.status(400);
    throw new Error("Bu telefon raqam bilan foydalanuvchi allaqachon ro'yxatdan o'tgan");
  }

  const user = await User.create({
    fullName: String(fullName).trim(),
    phone,
    password,
    role: role === 'owner' ? 'owner' : 'user',
    isPhoneVerified: process.env.REQUIRE_TELEGRAM_VERIFY === 'true',
    telegramChatId: tgChat,
  });

  // Tasdiqlash bir marta ishlatiladi
  if (verifyToken) await Verification.deleteMany({ verifyToken });

  res.status(201).json({
    _id: user._id,
    fullName: user.fullName,
    phone: user.phone,
    role: user.role,
    token: generateToken(user._id),
  });

});

// @desc    Tizimga kirish
// @route   POST /api/auth/login
// @access  Public
const loginUser = asyncHandler(async (req, res) => {
  const { password } = req.body;
  const raw = String(req.body.phone || '').trim();
  const phone = raqamniTozala(raw);

  // Avval yagona ko'rinishda, topilmasa eski yozilgan ko'rinishda qidiramiz
  const user = (await User.findOne({ phone })) || (raw ? await User.findOne({ phone: raw }) : null);

  if (user && (await user.matchPassword(password))) {
    res.json({
      _id: user._id,
      fullName: user.fullName,
      phone: user.phone,
      role: user.role,
      token: generateToken(user._id),
    });
  } else {
    res.status(401);
    throw new Error("Telefon raqam yoki parol noto'g'ri");
  }
});

// @desc    O'z profilini olish
// @route   GET /api/auth/me
// @access  Private
const getMe = asyncHandler(async (req, res) => {
  const { pushToken, telegramChatId, ...u } = req.user.toObject();
  res.json({ ...u, telegramLinked: !!telegramChatId });
});

// @desc    Ismni o'zgartirish
// @route   PUT /api/auth/me   { fullName }
// @access  Private
const updateMe = asyncHandler(async (req, res) => {
  const fullName = String(req.body.fullName || '').trim();
  if (fullName.length < 2 || fullName.length > 60) {
    res.status(400);
    throw new Error("Ism 2–60 ta belgidan iborat bo'lsin");
  }
  const user = await User.findById(req.user._id);
  user.fullName = fullName;
  await user.save();
  res.json({ _id: user._id, fullName: user.fullName, phone: user.phone, role: user.role });
});

// @desc    Parolni o'zgartirish (eski parol bilan)
// @route   PUT /api/auth/password   { oldPassword, newPassword }
// @access  Private
const changePassword = asyncHandler(async (req, res) => {
  const { oldPassword, newPassword } = req.body;
  if (!newPassword || String(newPassword).length < 6) {
    res.status(400);
    throw new Error("Yangi parol kamida 6 ta belgidan iborat bo'lsin");
  }
  const user = await User.findById(req.user._id);
  if (!(await user.matchPassword(String(oldPassword || '')))) {
    res.status(400);
    throw new Error("Hozirgi parol noto'g'ri");
  }
  user.password = String(newPassword);
  await user.save();
  res.json({ ok: true });
});

// @desc    Parolni tiklash — Telegram orqali raqam tasdiqlangandan keyin
// @route   POST /api/auth/reset-password   { phone, verifyToken, password }
// @access  Public
const resetPassword = asyncHandler(async (req, res) => {
  const phone = raqamniTozala(req.body.phone);
  const { verifyToken, password } = req.body;
  if (!password || String(password).length < 6) {
    res.status(400);
    throw new Error("Parol kamida 6 ta belgidan iborat bo'lsin");
  }
  const v = verifyToken
    ? await Verification.findOne({ verifyToken, verified: true, purpose: 'reset' })
    : null;
  if (!v || v.phone !== phone || !v.phoneConfirmed) {
    res.status(400);
    throw new Error("Tasdiqlash amal qilmaydi. Qaytadan urinib ko'ring");
  }
  const user = await User.findOne({ phone });
  if (!user) {
    res.status(404);
    throw new Error('Bu raqam bilan hisob topilmadi');
  }
  user.password = String(password);
  if (v.telegramChatId) user.telegramChatId = v.telegramChatId;
  await user.save();
  await Verification.deleteMany({ verifyToken });

  res.json({
    _id: user._id,
    fullName: user.fullName,
    phone: user.phone,
    role: user.role,
    token: generateToken(user._id),
  });
});

module.exports = { registerUser, loginUser, getMe, updateMe, changePassword, resetPassword };
