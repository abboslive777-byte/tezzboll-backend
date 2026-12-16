const asyncHandler = require('express-async-handler');
const User = require('../models/User');
const Stadium = require('../models/Stadium');
const Booking = require('../models/Booking');
const Transaction = require('../models/Transaction');
const Notification = require('../models/Notification');
const Message = require('../models/Message');
const CancelRequest = require('../models/CancelRequest');
const Verification = require('../models/Verification');
const { slotsForDate, slotPassedPublic, todayTashkent } = require('./bookingController');
const { hisoblaBalans } = require('./payoutController');
const { bildir, qisqaSana } = require('../services/notify');

const FAOL = ['pending_payment', 'confirmed'];

// Hali boshlanmagan faol bronlar (yarim tundan keyingi soatlar ham hisobga olinadi)
function boshlanmagan(bookings) {
  const ochilish = {};
  return bookings.filter((b) => {
    const st = b.stadium;
    const key = String(st?._id || st);
    if (!(key in ochilish)) ochilish[key] = st?.workingHours ? (slotsForDate(st, b.date)[0] || {}).start || '00:00' : '00:00';
    return !slotPassedPublic(b.date, b.startTime, ochilish[key]);
  });
}

// Ko'p soatlik bronlarni bitta qatorga yig'ish
function guruhla(bookings) {
  const m = new Map();
  for (const b of bookings) {
    const k = b.groupId || String(b._id);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(b);
  }
  return [...m.values()].map((g) => {
    g.sort((x, y) => String(x.createdAt).localeCompare(String(y.createdAt)));
    const st = g[0].stadium || {};
    return {
      _id: g[0].groupId || String(g[0]._id),
      venue: st.parent?.name || st.name || '',
      field: st.parent ? st.fieldName : '',
      date: g[0].date,
      startTime: g[0].startTime,
      endTime: g[g.length - 1].endTime,
      user: g[0].user,
      ids: g.map((b) => b._id),
    };
  });
}

async function malumot(user) {
  const bugun = todayTashkent();
  const populate = {
    path: 'stadium',
    select: 'name fieldName parent owner workingHours slotDurationMinutes',
    populate: { path: 'parent', select: 'name' },
  };
  const res = { role: user.role, myBookings: [], venues: 0, venueBookings: [], balance: 0 };

  // O'yinchi sifatida qilgan kelgusi bronlari
  const mine = await Booking.find({ user: user._id, source: 'app', status: { $in: FAOL }, date: { $gte: addDays(bugun, -1) } })
    .populate(populate)
    .lean();
  res.myBookings = guruhla(boshlanmagan(mine));

  if (user.role === 'owner' || user.role === 'admin') {
    const stads = await Stadium.find({ owner: user._id }).select('_id parent').lean();
    res.venues = stads.filter((s) => !s.parent).length;
    const others = await Booking.find({
      stadium: { $in: stads.map((s) => s._id) },
      source: 'app',
      status: { $in: FAOL },
      date: { $gte: addDays(bugun, -1) },
      user: { $ne: user._id },
    })
      .populate(populate)
      .populate('user', 'fullName')
      .lean();
    res.venueBookings = guruhla(boshlanmagan(others));
    const b = await hisoblaBalans(user._id);
    res.balance = (b.mavjud || 0) + (b.kutilmoqda || 0);
  }
  return res;
}

function addDays(iso, n) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// @desc    Hisobni o'chirishdan oldin: nima yo'qoladi
// @route   GET /api/auth/delete-preview
const deletePreview = asyncHandler(async (req, res) => {
  const m = await malumot(req.user);
  res.json({
    role: m.role,
    venues: m.venues,
    balance: m.balance,
    myBookings: m.myBookings.map(({ ids, user, ...x }) => x),
    venueBookingsCount: m.venueBookings.length,
  });
});

// @desc    Hisobni butunlay o'chirish (parol bilan tasdiqlanadi)
// @route   POST /api/auth/delete-me   { password }
const deleteMe = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id);
  if (user.role === 'admin') {
    res.status(400);
    throw new Error("Admin hisobini ilovadan o'chirib bo'lmaydi");
  }
  if (!(await user.matchPassword(String(req.body.password || '')))) {
    res.status(400);
    throw new Error("Parol noto'g'ri");
  }
  const m = await malumot(user);
  if (m.balance > 0) {
    res.status(400);
    throw new Error("Balansda pul bor. Avval uni yechib oling");
  }

  // 1) O'zining kelgusi bronlari bekor bo'ladi, egalariga xabar
  for (const g of m.myBookings) {
    await Booking.updateMany(
      { _id: { $in: g.ids } },
      { status: 'cancelled', active: false, cancelledBy: 'user', cancelReason: "Hisob o'chirildi" }
    );
    await Transaction.deleteMany({ booking: { $in: g.ids }, source: 'booking' });
    const b = await Booking.findById(g.ids[0]).populate('stadium', 'owner parent');
    if (b?.stadium?.owner) {
      await bildir(b.stadium.owner, {
        type: 'booking_cancelled',
        title: "O'yinchi bronni bekor qildi",
        body: `${user.fullName} · ${qisqaSana(g.date)} ${g.startTime}–${g.endTime}`,
        data: { screen: 'OwnerBookings', venueId: String(b.stadium.parent || b.stadium._id) },
      });
    }
  }

  // 2) Maydon egasi: maydonlar ro'yxatdan olinadi, o'yinchilar bronlari bekor bo'ladi
  if (user.role === 'owner') {
    for (const g of m.venueBookings) {
      await Booking.updateMany(
        { _id: { $in: g.ids } },
        { status: 'cancelled', active: false, cancelledBy: 'owner', cancelReason: 'Maydon ilovadan olib tashlandi' }
      );
      await Transaction.deleteMany({ booking: { $in: g.ids }, source: 'booking' });
      await bildir(g.user?._id || g.user, {
        type: 'booking_cancelled',
        title: 'Bron bekor qilindi',
        body: `${g.venue}${g.field ? ` · ${g.field}` : ''} · ${qisqaSana(g.date)} ${g.startTime}–${g.endTime}. Maydon ilovadan olib tashlandi. Uzr so'raymiz.`,
        data: { screen: 'MyBookings' },
      });
    }
    await Stadium.updateMany({ owner: user._id }, { isActive: false });
    // Egasining o'zi yozgan va bloklagan kelgusi soatlari
    const ids = (await Stadium.find({ owner: user._id }).select('_id').lean()).map((s) => s._id);
    await Booking.updateMany(
      { stadium: { $in: ids }, status: { $in: ['confirmed', 'blocked'] }, source: 'owner', date: { $gte: todayTashkent() } },
      { status: 'cancelled', active: false }
    );
    await Booking.deleteMany({ stadium: { $in: ids }, status: 'blocked' });
    await CancelRequest.updateMany(
      { owner: user._id, status: 'pending' },
      { status: 'rejected', adminNote: "Hisob o'chirildi", resolvedAt: new Date() }
    );
    await Message.deleteMany({ thread: user._id });
  }

  // 3) Shaxsiy ma'lumotlar o'chiriladi
  await Notification.deleteMany({ user: user._id });
  await Verification.deleteMany({ phone: user.phone });
  await User.deleteOne({ _id: user._id });

  res.json({ deleted: true });
});

module.exports = { deletePreview, deleteMe };
