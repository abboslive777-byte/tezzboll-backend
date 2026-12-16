const asyncHandler = require('express-async-handler');
const Stadium = require('../models/Stadium');
const Booking = require('../models/Booking');
const Payout = require('../models/Payout');
const Settings = require('../models/Settings');

// Toshkent vaqti bo'yicha bugun 00:00 (server UTC'da ishlaydi)
function bugunBoshiToshkent() {
  const d = new Date(Date.now() + 5 * 3600000);
  return new Date(Date.parse(`${d.toISOString().slice(0, 10)}T00:00:00Z`) - 5 * 3600000);
}

// Bir egadan bir vaqtda ikkita so'rov kelsa, ikkinchisi birinchisi tugashini kutadi.
// Aks holda ikkalasi ham balansni "yetarli" deb ko'rib, ortiqcha pul yechilishi mumkin edi.
const qulflar = new Map();
async function navbatda(ownerId, fn) {
  const key = String(ownerId);
  const oldingi = qulflar.get(key) || Promise.resolve();
  let tugadi;
  const joriy = new Promise((r) => (tugadi = r));
  qulflar.set(key, oldingi.then(() => joriy));
  await oldingi;
  try {
    return await fn();
  } finally {
    tugadi();
    if (qulflar.get(key) === joriy) qulflar.delete(key);
  }
}

const kartaYashir = (raqam) => `•••• ${String(raqam || '').slice(-4)}`;

// Egaga tegishli maydonlar ro'yxati
async function ownerStadiumIds(ownerId) {
  const stadiums = await Stadium.find({ owner: ownerId }).select('_id').lean();
  return stadiums.map((s) => s._id);
}

// Balansni hisoblash: onlayn to'langan bronlar - komissiya - yechib olingan/kutilayotgan
async function hisoblaBalans(ownerId) {
  const settings = await Settings.get();
  const ids = await ownerStadiumIds(ownerId);

  // Faqat ONLAYN to'langanlar (naqd emas) va bekor qilinmaganlar
  const bronlar = await Booking.find({
    stadium: { $in: ids },
    paymentStatus: 'paid',
    paymentMethod: { $in: ['payme', 'click'] },
    status: { $nin: ['cancelled'] },
  })
    .select('price createdAt')
    .lean();

  const jamiTushum = bronlar.reduce((s, b) => s + (b.price || 0), 0);
  const komissiya = bronlar.length * settings.commissionPerBooking;
  const sof = Math.max(0, jamiTushum - komissiya);

  // Allaqachon yechilgan yoki kutilayotgan summalar
  const payouts = await Payout.find({
    owner: ownerId,
    status: { $in: ['pending', 'paid'] },
  })
    .select('amount status')
    .lean();

  const yechilgan = payouts
    .filter((p) => p.status === 'paid')
    .reduce((s, p) => s + p.amount, 0);
  const kutilmoqda = payouts
    .filter((p) => p.status === 'pending')
    .reduce((s, p) => s + p.amount, 0);

  return {
    onlaynBronlar: bronlar.length,
    jamiTushum,
    komissiyaBirBron: settings.commissionPerBooking,
    komissiya,
    sof,
    yechilgan,
    kutilmoqda,
    mavjud: Math.max(0, sof - yechilgan - kutilmoqda),
    minYechish: settings.minWithdrawal,
    kunlikLimit: settings.maxWithdrawalsPerDay,
  };
}

// @desc    Egasining balansi
// @route   GET /api/payouts/balance
const getBalance = asyncHandler(async (req, res) => {
  const balans = await hisoblaBalans(req.user._id);

  // Bugungi so'rovlar soni
  const bugungiSorovlar = await Payout.countDocuments({
    owner: req.user._id,
    createdAt: { $gte: bugunBoshiToshkent() },
  });

  res.json({ ...balans, bugungiSorovlar });
});

// @desc    Pul yechish so'rovi
// @route   POST /api/payouts
const createPayout = asyncHandler(async (req, res) => {
  const { amount, cardNumber, cardHolder } = req.body;
  const summa = Number(amount);

  if (!Number.isFinite(summa) || summa <= 0 || !cardNumber) {
    res.status(400);
    throw new Error("Summa va karta raqamini kiriting");
  }

  const raqam = String(cardNumber).replace(/\s/g, '');
  if (raqam.length !== 16 || !/^\d+$/.test(raqam)) {
    res.status(400);
    throw new Error("Karta raqami 16 ta raqamdan iborat bo'lishi kerak");
  }

  const payout = await navbatda(req.user._id, async () => {
    const balans = await hisoblaBalans(req.user._id);

    if (summa < balans.minYechish) {
      res.status(400);
      throw new Error(`Eng kam yechish summasi ${balans.minYechish.toLocaleString('ru-RU')} so'm`);
    }

    if (summa > balans.mavjud) {
      res.status(400);
      throw new Error(`Balansingizda ${balans.mavjud.toLocaleString('ru-RU')} so'm bor`);
    }

    // Kunlik limit (Toshkent vaqti bo'yicha)
    const bugungiSorovlar = await Payout.countDocuments({
      owner: req.user._id,
      createdAt: { $gte: bugunBoshiToshkent() },
    });
    if (bugungiSorovlar >= balans.kunlikLimit) {
      res.status(400);
      throw new Error(`Kuniga ${balans.kunlikLimit} martadan ko'p so'rov yuborib bo'lmaydi`);
    }

    return Payout.create({
      owner: req.user._id,
      amount: summa,
      cardNumber: raqam,
      cardHolder: cardHolder || '',
    });
  });

  res.status(201).json({ ...payout.toObject(), cardNumber: kartaYashir(payout.cardNumber) });
});

// @desc    Egasining yechimlar tarixi
// @route   GET /api/payouts/my
const getMyPayouts = asyncHandler(async (req, res) => {
  const payouts = await Payout.find({ owner: req.user._id })
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();

  // Karta raqamini yashiramiz — faqat oxirgi 4 raqam
  const xavfsiz = payouts.map((p) => ({
    ...p,
    cardNumber: kartaYashir(p.cardNumber),
  }));

  res.json(xavfsiz);
});

// ===== ADMIN =====

// @desc    Barcha yechish so'rovlari
// @route   GET /api/admin/payouts
const getAllPayouts = asyncHandler(async (req, res) => {
  const { status } = req.query;
  const filter = status ? { status } : {};

  const payouts = await Payout.find(filter)
    .sort({ status: 1, createdAt: -1 })
    .limit(100)
    .populate('owner', 'fullName phone')
    .lean();

  res.json(payouts);
});

// @desc    To'lovni tasdiqlash yoki rad etish
// @route   PUT /api/admin/payouts/:id
const resolvePayout = asyncHandler(async (req, res) => {
  const { status, adminNote } = req.body;

  if (!['paid', 'rejected'].includes(status)) {
    res.status(400);
    throw new Error("Holat 'paid' yoki 'rejected' bo'lishi kerak");
  }

  const payout = await Payout.findById(req.params.id);
  if (!payout) {
    res.status(404);
    throw new Error("So'rov topilmadi");
  }

  if (payout.status !== 'pending') {
    res.status(400);
    throw new Error("Bu so'rov allaqachon hal qilingan");
  }

  payout.status = status;
  payout.adminNote = adminNote || '';
  if (status === 'paid') payout.paidAt = new Date();
  // To'lov hal qilingach, karta raqami bazada saqlanmaydi — faqat oxirgi 4 raqam qoladi
  payout.cardNumber = kartaYashir(payout.cardNumber);
  await payout.save();

  res.json(payout);
});

module.exports = {
  getBalance,
  createPayout,
  getMyPayouts,
  getAllPayouts,
  resolvePayout,
  hisoblaBalans,
};
