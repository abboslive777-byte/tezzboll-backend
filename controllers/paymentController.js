const asyncHandler = require('express-async-handler');
const crypto = require('crypto');
const Booking = require('../models/Booking');
const Transaction = require('../models/Transaction');

/**
 * TO'LOV TIZIMLARI (Payme, Click)
 *
 * XAVFSIZLIK: har bir so'rov to'lov tizimining maxfiy kaliti bilan tekshiriladi.
 * Kalit .env faylida qo'yilmagan bo'lsa, bu manzillar umuman ishlamaydi (503).
 * Shu tufayli hech kim o'zicha bronni "to'langan" qilib qo'ya olmaydi.
 *
 * Kalitlar olingach .env ga qo'yiladi:
 *   PAYME_SECRET_KEY=...
 *   CLICK_SECRET_KEY=...   CLICK_SERVICE_ID=...
 * Rasmiy hujjatlar: https://developer.help.paycom.uz/ , https://docs.click.uz/
 */

// Namuna qiymatlar ("sizning_...", "your_...") haqiqiy kalit hisoblanmaydi
const haqiqiy = (v) => !!v && String(v).length >= 8 && !/^(sizning|your|xxx|test_?key|change)/i.test(v);
const paymeYoqilgan = () => haqiqiy(process.env.PAYME_SECRET_KEY);
const clickYoqilgan = () =>
  haqiqiy(process.env.CLICK_SECRET_KEY) && /^\d+$/.test(String(process.env.CLICK_SERVICE_ID || ''));

// Bron uchun daromad yozuvi — faqat bir marta
async function daromadYoz(booking) {
  const bor = await Transaction.findOne({ booking: booking._id, source: 'booking' });
  if (bor) return;
  await Transaction.create({
    stadium: booking.stadium,
    type: 'income',
    source: 'booking',
    booking: booking._id,
    category: 'bron',
    amount: booking.price,
  });
}

// Kalitlarni vaqt bo'yicha teng solishtirish (taxmin qilib topishga qarshi)
function tengmi(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// ------------------- PAYME -------------------
// Payme Merchant API — barcha metodlar bitta manzilga JSON-RPC bilan keladi
const paymeWebhook = asyncHandler(async (req, res) => {
  const { method, params = {}, id } = req.body || {};

  if (!paymeYoqilgan()) {
    return res.status(503).json({ error: { code: -32504, message: "Payme hali ulanmagan" }, id });
  }

  // Authorization: Basic base64("Paycom:SECRET_KEY")
  const expected =
    'Basic ' + Buffer.from(`Paycom:${process.env.PAYME_SECRET_KEY}`).toString('base64');
  if (!tengmi(req.headers.authorization, expected)) {
    return res.json({ error: { code: -32504, message: 'Ruxsat berilmagan' }, id });
  }

  try {
    const bronTop = async () => {
      const bid = params.account && params.account.booking_id;
      if (!bid || !/^[a-f0-9]{24}$/i.test(String(bid))) return null;
      return Booking.findById(bid);
    };

    switch (method) {
      case 'CheckPerformTransaction': {
        const booking = await bronTop();
        if (!booking) return res.json({ error: { code: -31050, message: 'Bron topilmadi' }, id });
        if (Number(params.amount) !== booking.price * 100) {
          return res.json({ error: { code: -31001, message: "Summa noto'g'ri" }, id });
        }
        if (booking.paymentStatus === 'paid' || booking.status === 'cancelled') {
          return res.json({ error: { code: -31008, message: "Bu bronni to'lab bo'lmaydi" }, id });
        }
        return res.json({ result: { allow: true }, id });
      }

      case 'CreateTransaction': {
        const booking = await bronTop();
        if (!booking) return res.json({ error: { code: -31050, message: 'Bron topilmadi' }, id });
        if (Number(params.amount) !== booking.price * 100) {
          return res.json({ error: { code: -31001, message: "Summa noto'g'ri" }, id });
        }
        if (booking.paymentTransactionId && booking.paymentTransactionId !== params.id) {
          return res.json({ error: { code: -31099, message: 'Bron boshqa to‘lovda' }, id });
        }
        booking.paymentTransactionId = params.id;
        await booking.save();
        return res.json({
          result: { create_time: booking.updatedAt.getTime(), transaction: params.id, state: 1 },
          id,
        });
      }

      case 'PerformTransaction': {
        const booking = await Booking.findOne({ paymentTransactionId: params.id });
        if (!booking) return res.json({ error: { code: -31003, message: 'Tranzaksiya topilmadi' }, id });
        if (booking.paymentStatus !== 'paid') {
          booking.status = 'confirmed';
          booking.paymentStatus = 'paid';
          await booking.save();
          await daromadYoz(booking);
        }
        return res.json({
          result: { transaction: params.id, perform_time: booking.updatedAt.getTime(), state: 2 },
          id,
        });
      }

      case 'CancelTransaction': {
        const booking = await Booking.findOne({ paymentTransactionId: params.id });
        if (booking) {
          booking.status = 'cancelled';
          booking.paymentStatus = booking.paymentStatus === 'paid' ? 'refunded' : 'unpaid';
          await booking.save();
          await Transaction.deleteMany({ booking: booking._id, source: 'booking' });
        }
        return res.json({
          result: { transaction: params.id, cancel_time: Date.now(), state: -1 },
          id,
        });
      }

      case 'CheckTransaction': {
        const booking = await Booking.findOne({ paymentTransactionId: params.id });
        if (!booking) return res.json({ error: { code: -31003, message: 'Tranzaksiya topilmadi' }, id });
        return res.json({
          result: { transaction: params.id, state: booking.paymentStatus === 'paid' ? 2 : 1 },
          id,
        });
      }

      default:
        return res.json({ error: { code: -32601, message: 'Metod topilmadi' }, id });
    }
  } catch (err) {
    return res.json({ error: { code: -32400, message: 'Ichki xatolik' }, id });
  }
});

// ------------------- CLICK -------------------
// Click Shop API: Prepare va Complete. Har so'rovda sign_string tekshiriladi.
function clickImzo(b, withPrepareId) {
  const parts = [
    b.click_trans_id,
    b.service_id,
    process.env.CLICK_SECRET_KEY,
    b.merchant_trans_id,
    withPrepareId ? b.merchant_prepare_id : '',
    b.amount,
    b.action,
    b.sign_time,
  ];
  return crypto.createHash('md5').update(parts.join('')).digest('hex');
}

function clickTekshir(req, res, withPrepareId) {
  const b = req.body || {};
  if (!clickYoqilgan()) {
    res.status(503).json({ error: -8, error_note: 'Click hali ulanmagan' });
    return false;
  }
  if (String(b.service_id) !== String(process.env.CLICK_SERVICE_ID)) {
    res.json({ error: -1, error_note: 'SIGN CHECK FAILED' });
    return false;
  }
  if (!tengmi(b.sign_string, clickImzo(b, withPrepareId))) {
    res.json({ error: -1, error_note: 'SIGN CHECK FAILED' });
    return false;
  }
  return true;
}

const clickPrepare = asyncHandler(async (req, res) => {
  if (!clickTekshir(req, res, false)) return;
  const { merchant_trans_id, amount, click_trans_id } = req.body;

  const booking = /^[a-f0-9]{24}$/i.test(String(merchant_trans_id))
    ? await Booking.findById(merchant_trans_id)
    : null;
  if (!booking) return res.json({ error: -5, error_note: 'Bron topilmadi' });
  if (Number(amount) !== booking.price) return res.json({ error: -2, error_note: "Summa noto'g'ri" });
  if (booking.paymentStatus === 'paid') return res.json({ error: -4, error_note: "Allaqachon to'langan" });
  if (booking.status === 'cancelled') return res.json({ error: -9, error_note: 'Bron bekor qilingan' });

  res.json({
    click_trans_id,
    merchant_trans_id,
    merchant_prepare_id: String(booking._id),
    error: 0,
    error_note: 'OK',
  });
});

const clickComplete = asyncHandler(async (req, res) => {
  if (!clickTekshir(req, res, true)) return;
  const { merchant_trans_id, click_trans_id, amount, error } = req.body;

  const booking = /^[a-f0-9]{24}$/i.test(String(merchant_trans_id))
    ? await Booking.findById(merchant_trans_id)
    : null;
  if (!booking) return res.json({ error: -5, error_note: 'Bron topilmadi' });
  if (Number(amount) !== booking.price) return res.json({ error: -2, error_note: "Summa noto'g'ri" });

  if (parseInt(error, 10) === 0 && booking.paymentStatus !== 'paid') {
    booking.status = 'confirmed';
    booking.paymentStatus = 'paid';
    booking.paymentTransactionId = String(click_trans_id);
    await booking.save();
    await daromadYoz(booking);
  }

  res.json({
    click_trans_id,
    merchant_trans_id,
    merchant_confirm_id: String(booking._id),
    error: 0,
    error_note: 'OK',
  });
});

module.exports = { paymeWebhook, clickPrepare, clickComplete, paymeYoqilgan, clickYoqilgan };
