const asyncHandler = require('express-async-handler');
const mongoose = require('mongoose');
const CancelRequest = require('../models/CancelRequest');
const Booking = require('../models/Booking');
const Stadium = require('../models/Stadium');
const Transaction = require('../models/Transaction');
const Message = require('../models/Message');
const { bildir, adminlargaBildir, qisqaSana } = require('../services/notify');

const FAOL = ['pending_payment', 'confirmed'];

// Guruhdagi hali bekor qilinmagan soatlar
async function guruhBronlari(booking) {
  if (!booking.groupId) return [booking];
  return Booking.find({ groupId: booking.groupId, status: { $in: FAOL } }).sort({ startTime: 1 });
}

// @desc  Egasi: ilova orqali qilingan o'yinni bekor qilish so'rovi
// @route POST /api/cancel-requests  { bookingId, reason, note }
const createRequest = asyncHandler(async (req, res) => {
  const { bookingId } = req.body;
  const reason = String(req.body.reason || '').trim().slice(0, 100);
  const note = String(req.body.note || '').trim().slice(0, 500);
  if (!mongoose.isValidObjectId(bookingId) || !reason) {
    res.status(400);
    throw new Error('Bron va sabab kiritilishi shart');
  }
  const booking = await Booking.findById(bookingId).populate('stadium');
  if (!booking || booking.stadium?.owner?.toString() !== req.user._id.toString()) {
    res.status(404);
    throw new Error('Bron topilmadi');
  }
  if (booking.source !== 'app' || !FAOL.includes(booking.status)) {
    res.status(400);
    throw new Error("Bu bron uchun so'rov yuborib bo'lmaydi");
  }
  const kalit = booking.groupId ? { groupId: booking.groupId } : { booking: booking._id };
  const bor = await CancelRequest.findOne({ ...kalit, status: 'pending' });
  if (bor) {
    res.status(409);
    throw new Error("Bu o'yin uchun so'rov allaqachon yuborilgan");
  }

  const guruh = await guruhBronlari(booking);
  const root = booking.stadium.parent ? await Stadium.findById(booking.stadium.parent).select('name') : booking.stadium;
  const nom = `${root?.name || booking.stadium.name}${booking.stadium.parent ? ` · ${booking.stadium.fieldName}` : ''}`;
  const cr = await CancelRequest.create({
    booking: guruh[0]._id,
    groupId: booking.groupId,
    owner: req.user._id,
    player: booking.user,
    stadium: booking.stadium._id,
    venueName: nom,
    date: booking.date,
    startTime: guruh[0].startTime,
    endTime: guruh[guruh.length - 1].endTime,
    reason,
    note,
  });
  // Chatda karta bo'lib ko'rinadi
  await Message.create({
    thread: req.user._id,
    from: req.user._id,
    fromAdmin: false,
    text: '',
    cancelRequest: cr._id,
    readByOwner: true,
  });
  await adminlargaBildir({
    type: 'cancel_request',
    title: "Yangi bekor qilish so'rovi",
    body: `${nom} · ${qisqaSana(cr.date)} ${cr.startTime}–${cr.endTime} · ${reason}`,
    data: { screen: 'AdminRequests' },
  });
  res.status(201).json(cr);
});

// @route GET /api/cancel-requests/mine  (egasi)
const getMine = asyncHandler(async (req, res) => {
  const list = await CancelRequest.find({ owner: req.user._id }).sort({ createdAt: -1 }).limit(100).lean();
  res.json(list);
});

// @route GET /api/cancel-requests?status=pending|done  (admin)
const getAll = asyncHandler(async (req, res) => {
  const q = req.query.status === 'done' ? { status: { $ne: 'pending' } } : { status: 'pending' };
  const list = await CancelRequest.find(q)
    .sort({ createdAt: req.query.status === 'done' ? -1 : 1 })
    .limit(200)
    .populate('owner', 'fullName phone')
    .populate('player', 'fullName phone')
    .lean();
  const pending = await CancelRequest.countDocuments({ status: 'pending' });
  res.json({ pending, list });
});

// @route PUT /api/cancel-requests/:id  { action: 'approve'|'reject', note }  (admin)
const resolve = asyncHandler(async (req, res) => {
  const { action } = req.body;
  const adminNote = String(req.body.note || '').trim().slice(0, 500);
  if (!['approve', 'reject'].includes(action) || !mongoose.isValidObjectId(req.params.id)) {
    res.status(400);
    throw new Error("Noto'g'ri so'rov");
  }
  // Ikki admin bir vaqtda bossa ham bir marta hal qilinadi
  const cr = await CancelRequest.findOneAndUpdate(
    { _id: req.params.id, status: 'pending' },
    { status: action === 'approve' ? 'approved' : 'rejected', adminNote, resolvedAt: new Date() },
    { new: true }
  );
  if (!cr) {
    res.status(409);
    throw new Error("So'rov allaqachon hal qilingan");
  }

  const vaqt = `${qisqaSana(cr.date)} ${cr.startTime}–${cr.endTime}`;
  if (action === 'approve') {
    const booking = await Booking.findById(cr.booking);
    const guruh = booking ? await guruhBronlari(booking) : [];
    const ids = guruh.map((b) => b._id);
    await Booking.updateMany(
      { _id: { $in: ids } },
      { status: 'cancelled', active: false, cancelledBy: 'admin', cancelReason: cr.reason }
    );
    await Transaction.deleteMany({ booking: { $in: ids }, source: 'booking' });
    await bildir(cr.player, {
      type: 'booking_cancelled',
      title: 'Bron bekor qilindi',
      body: `${cr.venueName} · ${vaqt}. Sabab: ${cr.reason}. Uzr so'raymiz.`,
      data: { screen: 'MyBookings' },
    });
    await bildir(cr.owner, {
      type: 'cancel_resolved',
      title: "So'rov tasdiqlandi",
      body: `${cr.venueName} · ${vaqt} bekor qilindi, soat yana bo'sh`,
      data: { screen: 'Chat' },
    });
  } else {
    await bildir(cr.owner, {
      type: 'cancel_resolved',
      title: "So'rov rad etildi",
      body: `${cr.venueName} · ${vaqt}${adminNote ? `. ${adminNote}` : ''}`,
      data: { screen: 'Chat' },
    });
  }
  await Message.create({
    thread: cr.owner,
    from: req.user._id,
    fromAdmin: true,
    text: action === 'approve' ? `✅ Tasdiqlandi: ${vaqt}` : `❌ Rad etildi: ${vaqt}${adminNote ? ` — ${adminNote}` : ''}`,
    readByAdmin: true,
  });
  res.json(cr);
});

module.exports = { createRequest, getMine, getAll, resolve };
