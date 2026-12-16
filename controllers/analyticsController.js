const asyncHandler = require('express-async-handler');
const Booking = require('../models/Booking');
const Transaction = require('../models/Transaction');
const Stadium = require('../models/Stadium');
const { slotsForDate, todayTashkent } = require('./bookingController');

// ---------- Sana yordamchilari (Toshkent vaqti, "YYYY-MM-DD") ----------
const iso = (d) => d.toISOString().slice(0, 10);
const parse = (s) => new Date(`${s}T00:00:00Z`);
const addDays = (s, n) => {
  const d = parse(s);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};
const OY = ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'Iyn', 'Iyl', 'Avg', 'Sen', 'Okt', 'Noy', 'Dek'];
const HAFTA = ['Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh', 'Ya'];

// Davr chegaralari: hafta (Du–Ya), oy, yil. offset = -1 — oldingi davr.
function periodRange(period, today, offset = 0) {
  const t = parse(today);
  if (period === 'week') {
    const dow = (t.getUTCDay() + 6) % 7; // Dushanba = 0
    const start = addDays(today, -dow + offset * 7);
    return { start, end: addDays(start, 6) };
  }
  if (period === 'year') {
    const y = t.getUTCFullYear() + offset;
    return { start: `${y}-01-01`, end: `${y}-12-31` };
  }
  const m = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + offset, 1));
  const last = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 0));
  return { start: iso(m), end: iso(last) };
}

// Grafik ustunlari: hafta — 7 kun, oy — haftalar, yil — 12 oy
function buckets(period, range) {
  const out = [];
  if (period === 'week') {
    for (let i = 0; i < 7; i++) {
      const d = addDays(range.start, i);
      out.push({ label: HAFTA[i], start: d, end: d });
    }
  } else if (period === 'year') {
    const y = range.start.slice(0, 4);
    for (let i = 0; i < 12; i++) {
      const s = `${y}-${String(i + 1).padStart(2, '0')}-01`;
      const e = iso(new Date(Date.UTC(Number(y), i + 1, 0)));
      out.push({ label: OY[i], start: s, end: e });
    }
  } else {
    let s = range.start;
    let n = 1;
    while (s <= range.end) {
      let e = addDays(s, 6);
      if (e > range.end) e = range.end;
      out.push({ label: `${n}-h`, start: s, end: e });
      s = addDays(e, 1);
      n += 1;
    }
  }
  return out;
}

// Joy va tanlangan maydon(lar)ni topadi, egalikni tekshiradi
async function resolveVenue(req, res) {
  const any = await Stadium.findById(req.params.venueId);
  if (!any) {
    res.status(404);
    throw new Error('Joy topilmadi');
  }
  if (any.owner.toString() !== req.user._id.toString()) {
    res.status(403);
    throw new Error("Ruxsat yo'q");
  }
  const rootId = any.parent || any._id;
  const fields = await Stadium.find({ $or: [{ _id: rootId }, { parent: rootId }] }).sort({
    createdAt: 1,
  });
  return { rootId, fields };
}

// Bir davr uchun jami ko'rsatkichlar
async function summarize({ fields, single, range, today }) {
  const ids = fields.map((f) => f._id);
  const txFilter = {
    stadium: { $in: ids },
    date: {
      $gte: new Date(`${range.start}T00:00:00+05:00`),
      $lte: new Date(`${range.end}T23:59:59+05:00`),
    },
  };
  // Bitta maydon tanlansa, umumiy (joy bo'yicha) xarajatlar kirmaydi
  if (single) txFilter.shared = { $ne: true };

  const [transactions, bookings] = await Promise.all([
    Transaction.find(txFilter),
    Booking.find({
      stadium: { $in: ids },
      date: { $gte: range.start, $lte: range.end },
      status: { $in: ['confirmed', 'completed', 'no_show'] },
    }),
  ]);

  const income = transactions.filter((t) => t.type === 'income').reduce((a, t) => a + t.amount, 0);
  const expense = transactions
    .filter((t) => t.type === 'expense')
    .reduce((a, t) => a + t.amount, 0);

  const expenseByCategory = {};
  transactions
    .filter((t) => t.type === 'expense')
    .forEach((t) => {
      expenseByCategory[t.category] = (expenseByCategory[t.category] || 0) + t.amount;
    });

  // Band bo'lganlik: davr boshidan bugungacha bo'lgan kunlar bo'yicha
  let available = 0;
  const lastDay = range.end < today ? range.end : today;
  for (let d = range.start; d <= lastDay; d = addDays(d, 1)) {
    fields.forEach((f) => {
      available += slotsForDate(f, d).length;
    });
  }
  const bookedUntilToday = bookings.filter((b) => b.date <= lastDay).length;
  const occupancy = available > 0 ? Math.round((bookedUntilToday / available) * 100) : 0;

  return { income, expense, net: income - expense, bookings: bookings.length, occupancy, expenseByCategory, transactions };
}

// @desc    Joy bo'yicha statistika: hafta / oy / yil, hammasi yoki bitta maydon
// @route   GET /api/analytics/venue/:venueId?period=month&field=all
// @access  Private/Owner
const getVenueAnalytics = asyncHandler(async (req, res) => {
  const { fields: allFields } = await resolveVenue(req, res);
  const period = ['week', 'month', 'year'].includes(req.query.period) ? req.query.period : 'month';
  const fieldId = req.query.field && req.query.field !== 'all' ? req.query.field : null;

  const fields = fieldId ? allFields.filter((f) => f._id.toString() === fieldId) : allFields;
  if (!fields.length) {
    res.status(404);
    throw new Error('Maydon topilmadi');
  }

  const today = todayTashkent();
  const range = periodRange(period, today, 0);
  const prevRange = periodRange(period, today, -1);

  const cur = await summarize({ fields, single: !!fieldId, range, today });
  const prev = await summarize({ fields, single: !!fieldId, range: prevRange, today });

  const changePercent =
    prev.net !== 0 ? Math.round(((cur.net - prev.net) / Math.abs(prev.net)) * 100) : null;

  // Grafik: har ustun uchun sof foyda
  const series = buckets(period, range).map((b) => {
    const from = new Date(`${b.start}T00:00:00+05:00`).getTime();
    const to = new Date(`${b.end}T23:59:59+05:00`).getTime();
    let net = 0;
    cur.transactions.forEach((t) => {
      const ts = new Date(t.date).getTime();
      if (ts >= from && ts <= to) net += t.type === 'income' ? t.amount : -t.amount;
    });
    return { label: b.label, net };
  });

  res.json({
    period,
    range,
    fields: allFields.map((f) => ({ _id: f._id, fieldName: f.fieldName || '1-maydon' })),
    totals: {
      income: cur.income,
      expense: cur.expense,
      net: cur.net,
      bookings: cur.bookings,
      occupancy: cur.occupancy,
    },
    previousNet: prev.net,
    changePercent,
    expenseByCategory: cur.expenseByCategory,
    series,
  });
});

// @desc    Berilgan oy uchun analitika (eski ekranlar uchun saqlab qo'yilgan)
// @route   GET /api/analytics/stadium/:stadiumId?year=2026&month=8
// @access  Private/Owner
const getMonthlyAnalytics = asyncHandler(async (req, res) => {
  const stadium = await Stadium.findById(req.params.stadiumId);
  if (!stadium) {
    res.status(404);
    throw new Error('Stadion topilmadi');
  }
  if (stadium.owner.toString() !== req.user._id.toString()) {
    res.status(403);
    throw new Error("Ruxsat yo'q");
  }
  const year = parseInt(req.query.year, 10) || new Date().getFullYear();
  const month = parseInt(req.query.month, 10) || new Date().getMonth() + 1;
  const start = `${year}-${String(month).padStart(2, '0')}-01`;
  const end = iso(new Date(Date.UTC(year, month, 0)));
  const s = await summarize({
    fields: [stadium],
    single: false,
    range: { start, end },
    today: todayTashkent(),
  });
  res.json({
    period: { year, month },
    bookings: { totalBookingsCount: s.bookings, occupancyRatePercent: s.occupancy },
    finance: {
      totalIncome: s.income,
      totalExpense: s.expense,
      netProfit: s.net,
      expenseByCategory: s.expenseByCategory,
    },
  });
});

// @desc    Qo'lda daromad/xarajat kiritish (masalan svet to'lovi, ta'mirlash)
// @route   POST /api/analytics/transaction
//          { stadiumId, type, category, amount, note, date, shared }
//          shared = true — joyning barcha maydonlariga tegishli (Umumiy)
// @access  Private/Owner
const addManualTransaction = asyncHandler(async (req, res) => {
  const { stadiumId, type, category, amount, note, date, shared } = req.body;

  const stadium = await Stadium.findById(stadiumId);
  if (!stadium) {
    res.status(404);
    throw new Error('Stadion topilmadi');
  }
  if (stadium.owner.toString() !== req.user._id.toString()) {
    res.status(403);
    throw new Error("Ruxsat yo'q");
  }

  const sum = Number(amount);
  if (!type || !['income', 'expense'].includes(type) || !sum || sum <= 0) {
    res.status(400);
    throw new Error("Turi va summa to'g'ri kiritilishi shart");
  }

  const transaction = await Transaction.create({
    stadium: shared ? stadium.parent || stadium._id : stadium._id,
    type,
    source: 'manual',
    category: category || 'boshqa',
    shared: !!shared,
    amount: sum,
    note: note || '',
    date: date ? new Date(`${date}T12:00:00+05:00`) : new Date(),
  });

  res.status(201).json(transaction);
});

module.exports = { getVenueAnalytics, getMonthlyAnalytics, addManualTransaction };
