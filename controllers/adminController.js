const asyncHandler = require('express-async-handler');
const User = require('../models/User');
const Stadium = require('../models/Stadium');
const Booking = require('../models/Booking');
const Settings = require('../models/Settings');

// Toshkent vaqti (UTC+5) bo'yicha sana yordamchilari
const TZ = 5 * 3600000;
const bugunIso = (plus = 0) => new Date(Date.now() + TZ + plus * 86400000).toISOString().slice(0, 10);
function oyBoshi() {
  return new Date(Date.parse(`${bugunIso().slice(0, 7)}-01T00:00:00Z`) - TZ);
}
// Ilova orqali qilingan haqiqiy bronlar (egasi o'zi yozgani va bloklangan vaqtlar kirmaydi)
const ILOVA = { source: { $ne: 'owner' }, status: { $nin: ['cancelled', 'blocked'] } };

// @desc    Umumiy statistika
// @route   GET /api/admin/stats
const getStats = asyncHandler(async (req, res) => {
  const bugun = bugunIso();

  const [players, owners, stadiums, bugungiBronlar] = await Promise.all([
    User.countDocuments({ role: 'user' }),
    User.countDocuments({ role: 'owner' }),
    Stadium.countDocuments({}),
    Booking.countDocuments({ date: bugun, ...ILOVA }),
  ]);

  // Shu oydagi aylanma
  const oylik = await Booking.aggregate([
    {
      $match: {
        createdAt: { $gte: oyBoshi() },
        ...ILOVA,
      },
    },
    { $group: { _id: null, jami: { $sum: '$price' }, soni: { $sum: 1 } } },
  ]);

  const settings = await Settings.get();
  const aylanma = oylik[0]?.jami || 0;

  // Onlayn to'langan bronlar soni — komissiya faqat shulardan olinadi
  const onlayn = await Booking.countDocuments({
    createdAt: { $gte: oyBoshi() },
    paymentStatus: 'paid',
    paymentMethod: { $in: ['payme', 'click'] },
    status: { $ne: 'cancelled' },
  });

  // So'nggi 7 kun bo'yicha bronlar soni
  const kunlar = [];
  for (let i = 6; i >= 0; i--) kunlar.push(bugunIso(-i));
  const haftalik = await Booking.aggregate([
    { $match: { date: { $in: kunlar }, ...ILOVA } },
    { $group: { _id: '$date', soni: { $sum: 1 } } },
  ]);
  const haftaMap = Object.fromEntries(haftalik.map((h) => [h._id, h.soni]));

  // Panel belgilari uchun: kutilayotgan so'rovlar, to'lovlar va o'qilmagan xabarlar
  const [pendingRequests, pendingPayouts, chatUnread] = await Promise.all([
    require('../models/CancelRequest').countDocuments({ status: 'pending' }),
    require('../models/Payout').countDocuments({ status: 'pending' }),
    require('../models/Message').countDocuments({ readByAdmin: false }),
  ]);

  res.json({
    pendingRequests,
    pendingPayouts,
    chatUnread,
    totalUsers: players + owners,
    players,
    owners,
    stadiums,
    bugungiBronlar,
    oylikAylanma: aylanma,
    oylikBronlar: oylik[0]?.soni || 0,
    onlaynBronlar: onlayn,
    komissiyaBirBron: settings.commissionPerBooking,
    komissiyaFoyda: onlayn * settings.commissionPerBooking,
    hafta: kunlar.map((k) => ({ sana: k, soni: haftaMap[k] || 0 })),
  });
});

// @desc    Maydon egalari ro'yxati (moliyaviy ma'lumot bilan)
// @route   GET /api/admin/owners
const getOwners = asyncHandler(async (req, res) => {
  const owners = await User.find({ role: 'owner' }).select('-password').lean();
  const settings = await Settings.get();

  const natija = await Promise.all(
    owners.map(async (o) => {
      const stadiums = await Stadium.find({ owner: o._id }).select('_id name parent').lean();
      const ids = stadiums.map((s) => s._id);

      const onlaynBronlar = await Booking.find({
        stadium: { $in: ids },
        paymentStatus: 'paid',
        paymentMethod: { $in: ['payme', 'click'] },
        status: { $ne: 'cancelled' },
      })
        .select('price')
        .lean();

      const naqdBronlar = await Booking.countDocuments({
        stadium: { $in: ids },
        paymentMethod: 'cash',
        ...ILOVA,
      });

      const onlaynTushum = onlaynBronlar.reduce((s, b) => s + (b.price || 0), 0);
      const komissiyaSumma = onlaynBronlar.length * settings.commissionPerBooking;

      const oxirgi = await Booking.findOne({ stadium: { $in: ids }, status: { $ne: 'blocked' } })
        .sort({ createdAt: -1 })
        .select('createdAt')
        .lean();

      const kunOldin = oxirgi
        ? Math.floor((Date.now() - new Date(oxirgi.createdAt)) / 86400000)
        : null;

      return {
        _id: o._id,
        fullName: o.fullName,
        phone: o.phone,
        createdAt: o.createdAt,
        stadiumCount: stadiums.length,
        stadiumNames: [...new Set(stadiums.filter((s) => !s.parent).map((s) => s.name))],
        onlaynTushum,
        onlaynSoni: onlaynBronlar.length,
        naqdSoni: naqdBronlar,
        jamiAylanma: onlaynTushum,
        komissiya: komissiyaSumma,
        oxirgiFaollikKun: kunOldin,
        faol: kunOldin !== null && kunOldin <= 14,
      };
    })
  );

  res.json(natija);
});

// @desc    So'nggi bronlar
// @route   GET /api/admin/bookings
const getRecentBookings = asyncHandler(async (req, res) => {
  const bronlar = await Booking.find({})
    .sort({ createdAt: -1 })
    .limit(50)
    .populate('user', 'fullName phone')
    .populate('stadium', 'name')
    .lean();
  res.json(bronlar);
});

// @desc    Sozlamalarni olish
// @route   GET /api/admin/settings
const getSettings = asyncHandler(async (req, res) => {
  const s = await Settings.get();
  res.json(s);
});

// @desc    Sozlamalarni yangilash
// @route   PUT /api/admin/settings
const updateSettings = asyncHandler(async (req, res) => {
  const s = await Settings.get();
  const {
    commissionPerBooking,
    minWithdrawal,
    maxWithdrawalsPerDay,
    depositPercent,
    depositPerHour,
    cancelFee,
    latePenaltyPercent,
    couponValidDays,
  } = req.body;

  // Faqat 0 yoki musbat butun sonlar qabul qilinadi
  const tekshir = (v, nom, max) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > max || Math.round(n) !== n) {
      res.status(400);
      throw new Error(`${nom} noto'g'ri`);
    }
    return n;
  };
  if (commissionPerBooking != null) tekshir(commissionPerBooking, 'Komissiya', 10000000);
  if (minWithdrawal != null) tekshir(minWithdrawal, 'Eng kam yechish summasi', 100000000);
  if (maxWithdrawalsPerDay != null) tekshir(maxWithdrawalsPerDay, 'Kunlik yechish soni', 100);
  if (couponValidDays != null) tekshir(couponValidDays, 'Kupon muddati', 3650);
  if (depositPercent != null) tekshir(depositPercent, 'Zalog foizi', 100);
  if (depositPerHour != null) tekshir(depositPerHour, 'Zalog summasi', 10000000);
  if (cancelFee != null) tekshir(cancelFee, 'Bekor qilish jarimasi', 10000000);
  if (latePenaltyPercent != null) tekshir(latePenaltyPercent, 'Kechikish jarimasi', 100);

  if (commissionPerBooking != null) s.commissionPerBooking = Number(commissionPerBooking);
  if (minWithdrawal != null) s.minWithdrawal = Number(minWithdrawal);
  if (maxWithdrawalsPerDay != null) s.maxWithdrawalsPerDay = Number(maxWithdrawalsPerDay);
  if (couponValidDays != null) s.couponValidDays = Number(couponValidDays);
  if (depositPercent != null) s.depositPercent = Number(depositPercent);
  if (depositPerHour != null) s.depositPerHour = Number(depositPerHour);
  if (cancelFee != null) s.cancelFee = Number(cancelFee);
  if (latePenaltyPercent != null) s.latePenaltyPercent = Number(latePenaltyPercent);

  // Yordam aloqasi: bo'sh qoldirish mumkin
  if (req.body.supportEmail != null) {
    const e = String(req.body.supportEmail).trim().toLowerCase();
    if (e && (e.length > 100 || !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(e))) {
      res.status(400);
      throw new Error("E-pochta noto'g'ri");
    }
    s.supportEmail = e;
  }
  if (req.body.supportTelegram != null) {
    const t = String(req.body.supportTelegram).trim().replace(/^@/, '').replace(/^https?:\/\/t\.me\//, '');
    if (t && !/^[A-Za-z0-9_]{5,32}$/.test(t)) {
      res.status(400);
      throw new Error("Telegram nomi noto'g'ri");
    }
    s.supportTelegram = t;
  }

  await s.save();
  res.json(s);
});


const escRe = (t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// @desc    Foydalanuvchilar: sonlar + ro'yxat (raqam, bron soni, oxirgi maydon)
// @route   GET /api/admin/users?q=&role=all|user|owner
const getUsers = asyncHandler(async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 50);
  const role = ['user', 'owner'].includes(req.query.role) ? req.query.role : null;
  const filter = { role: role || { $in: ['user', 'owner'] } };
  if (q) {
    const raqam = q.replace(/\D/g, '');
    filter.$or = [{ fullName: new RegExp(escRe(q), 'i') }];
    if (raqam.length >= 2) filter.$or.push({ phone: new RegExp(escRe(raqam)) });
  }

  const [total, players, owners, newThisMonth, users] = await Promise.all([
    User.countDocuments({ role: { $in: ['user', 'owner'] } }),
    User.countDocuments({ role: 'user' }),
    User.countDocuments({ role: 'owner' }),
    User.countDocuments({ role: { $in: ['user', 'owner'] }, createdAt: { $gte: oyBoshi() } }),
    User.find(filter).select('fullName phone role createdAt').sort({ createdAt: -1 }).limit(200).lean(),
  ]);

  const ids = users.map((u) => u._id);
  // Har foydalanuvchi: bronlar soni (ko'p soatlik bron = 1 ta) va oxirgi maydon
  const bronlar = await Booking.find({ user: { $in: ids }, source: 'app', status: { $ne: 'blocked' } })
    .sort({ date: -1, startTime: -1 })
    .select('user groupId stadium date')
    .lean();
  const stat = [];
  const sx = {};
  for (const b of bronlar) {
    const k = String(b.user);
    if (!sx[k]) {
      sx[k] = { _id: k, guruhlar: new Set(), stadium: b.stadium, date: b.date };
      stat.push(sx[k]);
    }
    sx[k].guruhlar.add(b.groupId || String(b._id));
  }
  const stadIds = stat.map((s) => s.stadium).filter(Boolean);
  const stads = await Stadium.find({ _id: { $in: stadIds } }).select('name parent').lean();
  const rootIds = stads.map((x) => x.parent).filter(Boolean);
  const roots = await Stadium.find({ _id: { $in: rootIds } }).select('name').lean();
  const nom = {};
  roots.forEach((r) => (nom[String(r._id)] = r.name));
  stads.forEach((x) => (nom[String(x._id)] = x.parent ? nom[String(x.parent)] || x.name : x.name));
  const sm = Object.fromEntries(stat.map((x) => [String(x._id), x]));

  res.json({
    total,
    players,
    owners,
    newThisMonth,
    list: users.map((u) => {
      const x = sm[String(u._id)];
      return {
        ...u,
        bookings: x ? x.guruhlar.size : 0,
        lastVenue: x ? nom[String(x.stadium)] || '' : '',
        lastDate: x ? x.date : null,
      };
    }),
  });
});

// @desc    Bitta foydalanuvchi va uning bronlari
// @route   GET /api/admin/users/:id
const getUserDetail = asyncHandler(async (req, res) => {
  if (!/^[a-f0-9]{24}$/i.test(req.params.id)) {
    res.status(404);
    throw new Error('Topilmadi');
  }
  const user = await User.findById(req.params.id).select('fullName phone role createdAt').lean();
  if (!user) {
    res.status(404);
    throw new Error('Foydalanuvchi topilmadi');
  }
  const bs = await Booking.find({ user: user._id, source: 'app', status: { $ne: 'blocked' } })
    .sort({ date: -1, createdAt: 1 })
    .limit(300)
    .populate({ path: 'stadium', select: 'name fieldName parent', populate: { path: 'parent', select: 'name' } })
    .lean();
  // Bir necha soatlik bron — bitta qator
  const guruh = new Map();
  for (const b of bs) {
    const k = b.groupId || String(b._id);
    if (!guruh.has(k)) {
      guruh.set(k, {
        _id: k,
        venue: b.stadium?.parent?.name || b.stadium?.name || '',
        field: b.stadium?.parent ? b.stadium.fieldName : '',
        date: b.date,
        startTime: b.startTime,
        endTime: b.endTime,
        status: b.status,
        price: 0,
      });
    }
    const g = guruh.get(k);
    // Guruh soatlari xronologik tartibda yaratiladi — oxirgisi tugash vaqti
    g.endTime = b.endTime;
    g.price += b.price;
  }
  const bookings = [...guruh.values()];
  res.json({
    user,
    total: bookings.length,
    cancelled: bookings.filter((b) => b.status === 'cancelled').length,
    bookings,
  });
});

// @desc    Hammaga (yoki faqat o'yinchilar/egalarga) e'lon
// @route   POST /api/admin/broadcast  { title, body, role: all|user|owner }
const broadcast = asyncHandler(async (req, res) => {
  const title = String(req.body.title || '').trim().slice(0, 80);
  const body = String(req.body.body || '').trim().slice(0, 500);
  if (!title) {
    res.status(400);
    throw new Error('Sarlavha kiriting');
  }
  const role = ['user', 'owner'].includes(req.body.role) ? req.body.role : { $in: ['user', 'owner', 'admin'] };
  const users = await User.find({ role }).select('_id');
  await require('../services/notify').bildir(users.map((u) => u._id), { type: 'broadcast', title, body });
  res.json({ sent: users.length });
});

module.exports = {
  getStats,
  getOwners,
  getRecentBookings,
  getSettings,
  updateSettings,
  getUsers,
  getUserDetail,
  broadcast,
};
