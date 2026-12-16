const asyncHandler = require('express-async-handler');
const Booking = require('../models/Booking');
const Stadium = require('../models/Stadium');
const Transaction = require('../models/Transaction');
const { bildir, qisqaSana } = require('../services/notify');

// Vaqtni band qiladigan holatlar ("keldi"/"kelmadi" belgilangani ham band bo'lib qoladi)
const BUSY = ['pending_payment', 'confirmed', 'blocked', 'completed', 'no_show'];

// Toshkent vaqti bo'yicha bugungi sana "YYYY-MM-DD"
const todayTashkent = () => {
  const d = new Date(Date.now() + 5 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
};

// Joy egasimi? Yonma-yon maydon bo'lsa ham egasi bitta.
const isOwner = (stadium, user) =>
  stadium && user && stadium.owner.toString() === user._id.toString();

// Ish vaqti bo'yicha slotlar ro'yxati
function slotsForDate(stadium, date) {
  const dayNames = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const dayKey = dayNames[new Date(`${date}T12:00:00`).getDay()];
  const workingDay = (stadium.workingHours || []).find((w) => w.day === dayKey);

  // Agar ish kunlari sozlanmagan bo'lsa - standart 08:00-23:00
  const open = workingDay ? workingDay.open : '08:00';
  const close = workingDay ? workingDay.close : '23:00';
  const duration = stadium.slotDurationMinutes || 60;
  return generateSlots(open, close, duration);
}

// Yopilish vaqti ochilishdan kichik yoki teng bo'lsa (08:00–02:00),
// maydon yarim tundan keyin ham ishlaydi. Yarim tundan keyingi slotlar
// shu kunning davomi hisoblanadi va "00:00", "01:00" deb yoziladi.
function generateSlots(open, close, durationMinutes) {
  const slots = [];
  const [oh, om] = open.split(':').map(Number);
  const [ch, cm] = close.split(':').map(Number);
  const startTotal = oh * 60 + om;
  let endTotal = ch * 60 + cm;
  if (endTotal <= startTotal) endTotal += 24 * 60;

  const fmt = (mins) => {
    const m = ((mins % 1440) + 1440) % 1440;
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  };

  for (let t = startTotal; t + durationMinutes <= endTotal; t += durationMinutes) {
    slots.push({ start: fmt(t), end: fmt(t + durationMinutes) });
  }
  return slots;
}

function getPriceForHour(stadium, hour) {
  const override = (stadium.hourlyPriceOverrides || []).find((o) => o.hour === hour);
  return override ? override.price : stadium.pricePerHour;
}

// ---------------------------------------------------------------
// Vaqt yordamchilari (hammasi Toshkent vaqti, UTC+5)
// ---------------------------------------------------------------
const TZ_MS = 5 * 60 * 60 * 1000;
const PENDING_TTL_MIN = 15; // to'lanmagan onlayn bron shuncha daqiqada bo'shaydi
const PLAYER_MAX_DAYS = 14; // o'yinchi necha kun oldinga bron qila oladi
const OWNER_MAX_DAYS = 60; // egasi necha kun oldinga yozib qo'ya oladi
const MAX_ACTIVE_PER_USER = 12; // bitta o'yinchining oldindagi faol bron soatlari

const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// Slot boshlanish vaqti (ms). Yarim tundan keyingi slotlar ertasi kunga tushadi.
function slotStartMs(date, startTime, firstStart) {
  const [h, m] = startTime.split(':').map(Number);
  const dayShift = startTime < firstStart ? 1 : 0;
  return Date.parse(`${addDays(date, dayShift)}T00:00:00Z`) - TZ_MS + (h * 60 + m) * 60000;
}

function slotPassed(date, startTime, firstStart) {
  return slotStartMs(date, startTime, firstStart) <= Date.now();
}

// Vaqtni band qilgan bronlar (muddati o'tgan to'lanmagan bronlar hisobga olinmaydi)
function busyQuery(stadiumId, date) {
  const cutoff = new Date(Date.now() - PENDING_TTL_MIN * 60000);
  return {
    stadium: stadiumId,
    date,
    status: { $in: BUSY },
    $or: [{ status: { $ne: 'pending_payment' } }, { createdAt: { $gt: cutoff } }],
  };
}

// Muddati o'tgan to'lanmagan bronlarni bekor qiladi — vaqt bo'shaydi
async function expirePending(stadiumId, date) {
  const cutoff = new Date(Date.now() - PENDING_TTL_MIN * 60000);
  await Booking.updateMany(
    { stadium: stadiumId, date, status: 'pending_payment', createdAt: { $lte: cutoff } },
    { $set: { status: 'cancelled', active: false, cancelReason: "To'lov vaqti tugadi" } }
  );
}

// Sana va vaqtlarni tekshiradi, ish vaqtidagi slotlarni qaytaradi
function tekshirSlotlar(res, stadium, date, startTimes, maxDays) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) {
    res.status(400);
    throw new Error("Sana noto'g'ri");
  }
  const today = todayTashkent();
  // Kechagi sana faqat yarim tundan keyingi slotlar uchun (masalan 01:00) ruxsat
  if (date < addDays(today, -1) || date > addDays(today, maxDays)) {
    res.status(400);
    throw new Error(`Faqat bugundan ${maxDays} kungacha bron qilish mumkin`);
  }
  const slots = slotsForDate(stadium, date);
  if (!slots.length) {
    res.status(400);
    throw new Error('Bu kuni maydon ishlamaydi');
  }
  const firstStart = slots[0].start;
  const tanlangan = [];
  for (const t of startTimes) {
    const slot = slots.find((x) => x.start === t);
    if (!slot) {
      res.status(400);
      throw new Error(`${t} — maydonning ish vaqtiga to'g'ri kelmaydi`);
    }
    if (slotPassed(date, t, firstStart)) {
      res.status(400);
      throw new Error(`${t} vaqti o'tib ketgan`);
    }
    tanlangan.push(slot);
  }
  return tanlangan;
}

const bandXato = (e) => e && e.code === 11000;

// @desc    Berilgan sana uchun bo'sh va band slotlarni ko'rsatish
// @route   GET /api/bookings/availability?stadiumId=...&date=2026-08-31
// @access  Public
const getAvailability = asyncHandler(async (req, res) => {
  const { stadiumId, date } = req.query;
  if (!stadiumId || !date || !/^[a-f0-9]{24}$/i.test(String(stadiumId))) {
    res.status(400);
    throw new Error('stadiumId va date kiritilishi shart');
  }

  const stadium = await Stadium.findById(stadiumId);
  if (!stadium) {
    res.status(404);
    throw new Error('Stadion topilmadi');
  }

  const slots = slotsForDate(stadium, date);
  const existingBookings = await Booking.find(busyQuery(stadiumId, date)).select('startTime');
  const bookedTimes = new Set(existingBookings.map((b) => b.startTime));
  const firstStart = slots.length ? slots[0].start : '00:00';

  const result = slots.map((s) => {
    const h = Number(s.start.split(':')[0]);
    const free = !bookedTimes.has(s.start) && !slotPassed(date, s.start, firstStart);
    return {
      startTime: s.start,
      endTime: s.end,
      isAvailable: free,
      available: free,
      price: getPriceForHour(stadium, h),
    };
  });

  res.json(result);
});

// @desc    Yangi bron yaratish (o'yinchi). Bir necha ketma-ket soat bo'lishi mumkin.
// @route   POST /api/bookings   { stadiumId, date, startTimes: ['19:00','20:00'], paymentMethod }
//          (eski ilovalar uchun startTime ham qabul qilinadi)
// @access  Private
const createBooking = asyncHandler(async (req, res) => {
  const { stadiumId, date } = req.body;
  const startTimes = Array.isArray(req.body.startTimes)
    ? req.body.startTimes.map(String)
    : req.body.startTime
    ? [String(req.body.startTime)]
    : [];

  if (!stadiumId || !date || !startTimes.length || !/^[a-f0-9]{24}$/i.test(String(stadiumId))) {
    res.status(400);
    throw new Error("Barcha maydonlar to'ldirilishi shart");
  }
  if (startTimes.length > 8 || new Set(startTimes).size !== startTimes.length) {
    res.status(400);
    throw new Error("Bir bronda 8 soatgacha tanlash mumkin");
  }

  const stadium = await Stadium.findById(stadiumId);
  if (!stadium || stadium.isActive === false) {
    res.status(404);
    throw new Error('Maydon topilmadi yoki vaqtincha yopiq');
  }

  const ochilish = (slotsForDate(stadium, date)[0] || {}).start || '00:00';
  const slots = tekshirSlotlar(res, stadium, date, startTimes, PLAYER_MAX_DAYS).sort(
    (x, y) => slotStartMs(date, x.start, ochilish) - slotStartMs(date, y.start, ochilish)
  );
  // Soatlar ketma-ket bo'lishi shart (19:00, 20:00, 21:00)
  for (let i = 1; i < slots.length; i++) {
    if (slots[i].start !== slots[i - 1].end) {
      res.status(400);
      throw new Error('Faqat ketma-ket soatlarni tanlash mumkin');
    }
  }

  // Onlayn to'lov faqat Payme/Click haqiqatan ulangan bo'lsa
  const { paymeYoqilgan, clickYoqilgan } = require('./paymentController');
  let paymentMethod = 'cash';
  if (req.body.paymentMethod === 'payme' && paymeYoqilgan()) paymentMethod = 'payme';
  if (req.body.paymentMethod === 'click' && clickYoqilgan()) paymentMethod = 'click';

  // Bitta odam cheksiz bron qilib, vaqtlarni band qilib qo'ymasligi uchun
  const faol = await Booking.countDocuments({
    user: req.user._id,
    source: { $ne: 'owner' },
    date: { $gte: todayTashkent() },
    status: { $in: ['pending_payment', 'confirmed'] },
  });
  if (faol + slots.length > MAX_ACTIVE_PER_USER) {
    res.status(400);
    throw new Error(
      `Oldindagi faol bronlaringiz ${MAX_ACTIVE_PER_USER} soatdan oshmasligi kerak (hozir ${faol} soat)`
    );
  }

  await expirePending(stadiumId, date);
  const band = await Booking.find({
    ...busyQuery(stadiumId, date),
    startTime: { $in: slots.map((x) => x.start) },
  }).select('startTime');
  if (band.length) {
    res.status(409);
    throw new Error(`Kechirasiz, band bo'lib qoldi: ${band.map((b) => b.startTime).join(', ')}`);
  }

  const groupId = require('crypto').randomBytes(8).toString('hex');
  const yaratilgan = [];
  try {
    for (const slot of slots) {
      yaratilgan.push(
        await Booking.create({
          stadium: stadiumId,
          user: req.user._id,
          date,
          startTime: slot.start,
          endTime: slot.end,
          price: getPriceForHour(stadium, parseInt(slot.start.split(':')[0], 10)),
          source: 'app',
          groupId,
          paymentMethod,
          status: paymentMethod === 'cash' ? 'confirmed' : 'pending_payment',
          paymentStatus: 'unpaid',
        })
      );
    }
  } catch (e) {
    await Booking.deleteMany({ _id: { $in: yaratilgan.map((b) => b._id) } });
    if (bandXato(e)) {
      res.status(409);
      throw new Error('Kechirasiz, bu vaqt hozirgina band qilindi');
    }
    throw e;
  }

  // Naqd to'lov bo'lsa, darhol daromad sifatida yozib qo'yamiz.
  // Payme/Click bo'lsa, to'lov tasdiqlangandan keyin yoziladi (paymentController).
  if (paymentMethod === 'cash') {
    await Transaction.insertMany(
      yaratilgan.map((b) => ({
        stadium: stadiumId,
        type: 'income',
        source: 'booking',
        booking: b._id,
        category: 'bron',
        amount: b.price,
      }))
    );
  }

  const jami = yaratilgan.reduce((n, b) => n + b.price, 0);

  // Bildirishnomalar: o'yinchiga tasdiq, egasiga yangi bron
  const vaqt = `${qisqaSana(date)} ${yaratilgan[0].startTime}–${yaratilgan[yaratilgan.length - 1].endTime}`;
  const joyNomi = stadium.parent
    ? `${(await Stadium.findById(stadium.parent).select('name'))?.name || stadium.name} · ${stadium.fieldName}`
    : stadium.name;
  if (paymentMethod === 'cash') {
    await bildir(req.user._id, {
      type: 'booking_confirmed',
      title: 'Bron tasdiqlandi',
      body: `${joyNomi} · ${vaqt}`,
      data: { screen: 'MyBookings' },
    });
  }
  await bildir(stadium.owner, {
    type: 'booking_new',
    title: 'Yangi bron',
    body: `${req.user.fullName} · ${joyNomi} · ${vaqt}`,
    data: { screen: 'OwnerBookings', venueId: String(stadium.parent || stadium._id) },
  });

  res.status(201).json({
    ...yaratilgan[0].toObject(),
    endTime: yaratilgan[yaratilgan.length - 1].endTime,
    groupId,
    hours: yaratilgan.length,
    totalPrice: jami,
    bookings: yaratilgan,
  });
});

// @desc    Foydalanuvchining o'z bronlari
// @route   GET /api/bookings/my
// @access  Private
const getMyBookings = asyncHandler(async (req, res) => {
  const bookings = await Booking.find({
    user: req.user._id,
    status: { $ne: 'blocked' },
    source: { $ne: 'owner' },
  })
    .populate('stadium', 'name fieldName address photos location parent')
    .sort({ date: -1, startTime: -1 });
  res.json(bookings);
});

// @desc    Bronni bekor qilish (egasi bloklangan vaqtni ham shu bilan ochadi)
// @route   PUT /api/bookings/:id/cancel
// @access  Private
const cancelBooking = asyncHandler(async (req, res) => {
  const booking = await Booking.findById(req.params.id).populate('stadium');
  if (!booking) {
    res.status(404);
    throw new Error('Bron topilmadi');
  }

  const isOwnerOfStadium = isOwner(booking.stadium, req.user);
  const isBookingUser = booking.user.toString() === req.user._id.toString();

  if (!isOwnerOfStadium && !isBookingUser) {
    res.status(403);
    throw new Error("Ruxsat yo'q");
  }

  // Bloklangan vaqtni ochish — shunchaki o'chiramiz
  if (booking.status === 'blocked') {
    if (!isOwnerOfStadium) {
      res.status(403);
      throw new Error("Ruxsat yo'q");
    }
    await booking.deleteOne();
    return res.json({ _id: booking._id, removed: true });
  }

  if (!['pending_payment', 'confirmed'].includes(booking.status)) {
    res.status(400);
    throw new Error("Bu bronni bekor qilib bo'lmaydi");
  }

  // Ilova orqali qilingan bronni egasi o'zi bekor qilmaydi — adminga so'rov yuboradi
  if (isOwnerOfStadium && !isBookingUser && booking.source === 'app' && req.user.role !== 'admin') {
    res.status(403);
    throw new Error("Ilova orqali qilingan bronni bekor qilish uchun adminga so'rov yuboring");
  }

  // O'yinchi boshlangan yoki o'tib ketgan o'yinni bekor qila olmaydi
  if (!isOwnerOfStadium) {
    const slots = slotsForDate(booking.stadium, booking.date);
    const first = slots.length ? slots[0].start : '00:00';
    if (slotPassed(booking.date, booking.startTime, first)) {
      res.status(400);
      throw new Error("O'yin vaqti boshlangan — endi bekor qilib bo'lmaydi");
    }
  }

  // Bir necha soatlik bron — o'yinchi bekor qilsa hammasi birga bekor bo'ladi
  let royxat = [booking];
  if (isBookingUser && !isOwnerOfStadium && booking.groupId && booking.source === 'app') {
    royxat = await Booking.find({
      groupId: booking.groupId,
      user: req.user._id,
      status: { $in: ['pending_payment', 'confirmed'] },
    });
  }
  for (const b of royxat) {
    b.status = 'cancelled';
    b.cancelledBy = isOwnerOfStadium ? 'owner' : 'user';
    b.cancelReason = req.body.reason || '';
    await b.save();
  }

  // Naqd bron bekor bo'lsa, oldindan yozilgan daromadni olib tashlaymiz
  await Transaction.deleteMany({ booking: { $in: royxat.map((b) => b._id) }, source: 'booking' });

  // O'yinchi bekor qilsa — egasiga xabar
  if (isBookingUser && !isOwnerOfStadium && booking.source === 'app') {
    const tartib = royxat.map((b) => b.startTime).sort();
    const oxiri = royxat.map((b) => b.endTime).sort();
    await bildir(booking.stadium.owner, {
      type: 'booking_cancelled',
      title: "O'yinchi bronni bekor qildi",
      body: `${req.user.fullName} · ${qisqaSana(booking.date)} ${tartib[0]}–${oxiri[oxiri.length - 1]}`,
      data: { screen: 'OwnerBookings', venueId: String(booking.stadium.parent || booking.stadium._id) },
    });
  }

  res.json({ ...booking.toObject(), status: 'cancelled', cancelled: royxat.length });
});

// @desc    Stadion egasi uchun: berilgan maydondagi barcha bronlar
// @route   GET /api/bookings/stadium/:stadiumId
// @access  Private/Owner
const getStadiumBookings = asyncHandler(async (req, res) => {
  const stadium = await Stadium.findById(req.params.stadiumId);
  if (!stadium) {
    res.status(404);
    throw new Error('Stadion topilmadi');
  }
  if (!isOwner(stadium, req.user)) {
    res.status(403);
    throw new Error("Ruxsat yo'q");
  }

  const { date } = req.query;
  const filter = { stadium: req.params.stadiumId };
  if (date) filter.date = date;

  const bookings = await Booking.find(filter)
    .populate('user', 'fullName phone')
    .sort({ date: -1, startTime: -1 });

  res.json(bookings);
});

// @desc    Egasi uchun: joydagi barcha maydonlarning bronlari (bir kun)
// @route   GET /api/bookings/venue/:venueId?date=2026-09-25
// @access  Private/Owner
const getVenueBookings = asyncHandler(async (req, res) => {
  const root = await Stadium.findById(req.params.venueId);
  if (!root) {
    res.status(404);
    throw new Error('Joy topilmadi');
  }
  if (!isOwner(root, req.user)) {
    res.status(403);
    throw new Error("Ruxsat yo'q");
  }
  const venueId = root.parent || root._id;
  const fields = await Stadium.find({ $or: [{ _id: venueId }, { parent: venueId }] }).select(
    '_id fieldName'
  );

  const date = req.query.date || todayTashkent();
  const bookings = await Booking.find({
    stadium: { $in: fields.map((f) => f._id) },
    date,
    status: { $ne: 'cancelled' },
  })
    .populate('user', 'fullName phone')
    .populate('stadium', 'fieldName')
    .sort({ startTime: 1 });

  res.json({ date, today: todayTashkent(), bookings });
});

// @desc    Egasi vaqtni yopib qo'yadi (ta'mir, o'z o'yini va h.k.)
// @route   POST /api/bookings/block  { stadiumId, date, startTime, endTime, note }
// @access  Private/Owner
const blockSlot = asyncHandler(async (req, res) => {
  const { stadiumId, date, startTime, note } = req.body;
  if (!stadiumId || !date || !startTime) {
    res.status(400);
    throw new Error('Maydon, sana va vaqt kiritilishi shart');
  }
  const stadium = /^[a-f0-9]{24}$/i.test(String(stadiumId)) ? await Stadium.findById(stadiumId) : null;
  if (!isOwner(stadium, req.user)) {
    res.status(403);
    throw new Error("Ruxsat yo'q");
  }
  const [slot] = tekshirSlotlar(res, stadium, date, [startTime], OWNER_MAX_DAYS);
  await expirePending(stadiumId, date);
  if (await Booking.exists({ ...busyQuery(stadiumId, date), startTime: slot.start })) {
    res.status(409);
    throw new Error('Bu vaqt allaqachon band');
  }
  try {
    const booking = await Booking.create({
      stadium: stadiumId,
      user: req.user._id,
      date,
      startTime: slot.start,
      endTime: slot.end,
      price: 0,
      status: 'blocked',
      source: 'owner',
      note: String(note || '').slice(0, 200),
    });
    res.status(201).json(booking);
  } catch (e) {
    if (bandXato(e)) {
      res.status(409);
      throw new Error('Bu vaqt allaqachon band');
    }
    throw e;
  }
});

// @desc    Egasi o'yinchi keldi/kelmadi deb belgilaydi. "Kelmadi" faqat o'sha kuni.
// @route   PUT /api/bookings/:id/attendance  { status: 'completed' | 'no_show' }
// @access  Private/Owner
const setAttendance = asyncHandler(async (req, res) => {
  const { status } = req.body;
  if (!['completed', 'no_show'].includes(status)) {
    res.status(400);
    throw new Error("Holat noto'g'ri");
  }
  const booking = await Booking.findById(req.params.id).populate('stadium');
  if (!booking) {
    res.status(404);
    throw new Error('Bron topilmadi');
  }
  if (!isOwner(booking.stadium, req.user)) {
    res.status(403);
    throw new Error("Ruxsat yo'q");
  }
  if (booking.source === 'owner' || !['confirmed', 'completed', 'no_show'].includes(booking.status)) {
    res.status(400);
    throw new Error('Bu bronni belgilab bo‘lmaydi');
  }
  if (status === 'no_show' && booking.date !== todayTashkent()) {
    res.status(400);
    throw new Error('"Kelmadi" belgisini faqat o‘yin kuni qo‘yish mumkin');
  }
  booking.status = status;
  await booking.save();
  res.json(booking);
});

// @desc    Egasi o'zi bron yozadi (telefon orqali yoki joyida kelishilgan o'yin).
//          Narxni o'zi belgilaydi. TEZZ BOLL bu bronlardan hech qanday pul olmaydi:
//          ular naqd hisoblanadi — komissiyaga ham, balansga ham kirmaydi.
// @route   POST /api/bookings/owner
//          { stadiumId, date, startTimes: ['19:00','20:00'], pricePerHour, customerName, customerPhone, note }
// @access  Private/Owner
const createOwnerBooking = asyncHandler(async (req, res) => {
  const { stadiumId, date, startTimes, customerName, customerPhone, note } = req.body;
  const narx = Math.round(Number(req.body.pricePerHour));

  if (!stadiumId || !date || !Array.isArray(startTimes) || !startTimes.length) {
    res.status(400);
    throw new Error('Maydon, sana va vaqtni tanlang');
  }
  if (!Number.isFinite(narx) || narx < 0 || narx > 100000000) {
    res.status(400);
    throw new Error("Narx noto'g'ri");
  }
  if (startTimes.length > 24 || new Set(startTimes).size !== startTimes.length) {
    res.status(400);
    throw new Error("Vaqtlar noto'g'ri tanlangan");
  }

  const stadium = /^[a-f0-9]{24}$/i.test(String(stadiumId)) ? await Stadium.findById(stadiumId) : null;
  if (!isOwner(stadium, req.user)) {
    res.status(403);
    throw new Error("Ruxsat yo'q");
  }

  const slots = tekshirSlotlar(res, stadium, date, startTimes, OWNER_MAX_DAYS);
  await expirePending(stadiumId, date);

  const band = await Booking.find({
    ...busyQuery(stadiumId, date),
    startTime: { $in: slots.map((x) => x.start) },
  }).select('startTime');
  if (band.length) {
    res.status(409);
    throw new Error(`Band vaqtlar: ${band.map((b) => b.startTime).join(', ')}`);
  }

  // Ketma-ket soatlar bitta guruh bo'ladi; oraliq bo'lsa (14:00 va 20:00) — alohida bronlar
  const yangiGuruh = () => require('crypto').randomBytes(8).toString('hex');
  const ochilish = slotsForDate(stadium, date)[0].start;
  const tartibli = [...slots].sort(
    (x, y) => slotStartMs(date, x.start, ochilish) - slotStartMs(date, y.start, ochilish)
  );
  const yaratilgan = [];
  const guruhlar = [];
  let groupId = null;
  let oldingiOxiri = null;
  try {
    for (const slot of tartibli) {
      if (slot.start !== oldingiOxiri) {
        groupId = yangiGuruh();
        guruhlar.push(groupId);
      }
      oldingiOxiri = slot.end;
      const b = await Booking.create({
        stadium: stadiumId,
        user: req.user._id,
        date,
        startTime: slot.start,
        endTime: slot.end,
        price: narx,
        status: 'confirmed',
        source: 'owner',
        groupId,
        paymentMethod: 'cash',
        customerName: String(customerName || '').trim().slice(0, 60),
        customerPhone: String(customerPhone || '').trim().slice(0, 20),
        note: String(note || '').slice(0, 200),
      });
      yaratilgan.push(b);
    }
  } catch (e) {
    // Biror soat band bo'lib qolsa — hammasini qaytaramiz
    await Booking.deleteMany({ _id: { $in: yaratilgan.map((b) => b._id) } });
    if (bandXato(e)) {
      res.status(409);
      throw new Error('Tanlangan vaqtlardan biri hozirgina band bo‘ldi');
    }
    throw e;
  }

  // Statistikada kirim sifatida ko'rinadi
  if (narx > 0) {
    await Transaction.insertMany(
      yaratilgan.map((b) => ({
        stadium: stadiumId,
        type: 'income',
        source: 'booking',
        booking: b._id,
        category: 'bron',
        amount: narx,
        date: new Date(`${date}T12:00:00+05:00`),
      }))
    );
  }

  res.status(201).json({ groupId: guruhlar[0], groupIds: guruhlar, bookings: yaratilgan });
});

// @desc    Egasi o'zi yozgan bronni o'chiradi (vaqt yana bo'shaydi, kirim ham olib tashlanadi)
// @route   DELETE /api/bookings/owner/:groupId
// @access  Private/Owner
const deleteOwnerBooking = asyncHandler(async (req, res) => {
  const bookings = await Booking.find({ groupId: req.params.groupId, source: 'owner' }).populate(
    'stadium',
    'owner'
  );
  if (!bookings.length) {
    res.status(404);
    throw new Error('Bron topilmadi');
  }
  if (!bookings.every((b) => isOwner(b.stadium, req.user))) {
    res.status(403);
    throw new Error("Ruxsat yo'q");
  }
  const ids = bookings.map((b) => b._id);
  await Transaction.deleteMany({ booking: { $in: ids } });
  await Booking.deleteMany({ _id: { $in: ids } });
  res.json({ removed: ids.length });
});

// Bir nechta maydon uchun band vaqtlar (qidiruv uchun)

// @desc    Egasi paneli: bugungi bronlar, daromad, bandlik foizi va keyingi o'yinlar
// @route   GET /api/bookings/owner/today
// @access  Private/Owner
const ownerToday = asyncHandler(async (req, res) => {
  const fields = await Stadium.find({ owner: req.user._id }).select(
    'name fieldName parent workingHours slotDurationMinutes'
  );
  const date = todayTashkent();
  if (!fields.length) return res.json({ date, count: 0, income: 0, busyPercent: 0, next: [] });

  const rootName = {};
  fields.filter((f) => !f.parent).forEach((f) => (rootName[String(f._id)] = f.name));
  const byId = Object.fromEntries(fields.map((f) => [String(f._id), f]));

  let jamiSlot = 0;
  fields.forEach((f) => (jamiSlot += slotsForDate(f, date).length));

  const bs = await Booking.find({
    stadium: { $in: fields.map((f) => f._id) },
    date,
    status: { $in: ['pending_payment', 'confirmed', 'completed', 'no_show'] },
  })
    .populate('user', 'fullName phone')
    .lean();

  const guruhlar = new Map();
  let income = 0;
  for (const b of bs) {
    income += b.price || 0;
    const k = b.groupId || String(b._id);
    if (!guruhlar.has(k)) guruhlar.set(k, []);
    guruhlar.get(k).push(b);
  }

  const hozir = Date.now();
  const next = [];
  for (const [, g] of guruhlar) {
    const f = byId[String(g[0].stadium)];
    const ochilish = (slotsForDate(f, date)[0] || {}).start || '00:00';
    g.sort((x, y) => slotStartMs(date, x.startTime, ochilish) - slotStartMs(date, y.startTime, ochilish));
    const oxiri = slotStartMs(date, g[g.length - 1].startTime, ochilish) + 3600000;
    if (oxiri < hozir || !['pending_payment', 'confirmed'].includes(g[0].status)) continue;
    next.push({
      _id: g[0]._id,
      startTime: g[0].startTime,
      endTime: g[g.length - 1].endTime,
      hours: g.length,
      name: g[0].source === 'owner' ? g[0].customerName || 'Mijoz' : g[0].user?.fullName || "O'yinchi",
      source: g[0].source,
      field: f?.parent ? f.fieldName : '',
      venue: f?.parent ? rootName[String(f.parent)] || f.name : f?.name,
      venueId: String(f?.parent || f?._id),
      sortKey: slotStartMs(date, g[0].startTime, ochilish),
    });
  }
  next.sort((a, b) => a.sortKey - b.sortKey);

  res.json({
    date,
    count: guruhlar.size,
    income,
    busyPercent: jamiSlot ? Math.min(100, Math.round((bs.length / jamiSlot) * 100)) : 0,
    next: next.slice(0, 5).map(({ sortKey, ...x }) => x),
  });
});

async function busyQueryMany(stadiumIds, date) {
  const cutoff = new Date(Date.now() - PENDING_TTL_MIN * 60000);
  return Booking.find({
    stadium: { $in: stadiumIds },
    date,
    status: { $in: BUSY },
    $or: [{ status: { $ne: 'pending_payment' } }, { createdAt: { $gt: cutoff } }],
  }).select('stadium startTime');
}

module.exports = {
  busyQueryMany,
  slotPassedPublic: (d, t, f) => slotPassed(d, t, f),
  createOwnerBooking,
  deleteOwnerBooking,
  getAvailability,
  createBooking,
  getMyBookings,
  cancelBooking,
  getStadiumBookings,
  getVenueBookings,
  ownerToday,
  blockSlot,
  setAttendance,
  generateSlots,
  slotsForDate,
  todayTashkent,
};
