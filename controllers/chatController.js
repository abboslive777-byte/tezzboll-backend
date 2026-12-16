const asyncHandler = require('express-async-handler');
const mongoose = require('mongoose');
const Message = require('../models/Message');
const User = require('../models/User');
const Stadium = require('../models/Stadium');
const { bildir, adminlargaBildir } = require('../services/notify');

const isAdmin = (u) => u.role === 'admin';

// Qaysi suhbat: egasi uchun — o'zi; admin uchun — :ownerId
async function threadId(req, res) {
  if (!isAdmin(req.user)) return req.user._id;
  const id = req.params.ownerId;
  if (!id || !mongoose.isValidObjectId(id)) {
    res.status(400);
    throw new Error('Suhbat topilmadi');
  }
  const owner = await User.findOne({ _id: id, role: { $in: ['owner', 'admin'] } }).select('_id');
  if (!owner) {
    res.status(404);
    throw new Error('Maydon egasi topilmadi');
  }
  return owner._id;
}

// @route GET /api/chat/me  (egasi)  |  GET /api/chat/:ownerId (admin)
const getThread = asyncHandler(async (req, res) => {
  const thread = await threadId(req, res);
  const msgs = await Message.find({ thread })
    .sort({ createdAt: -1 })
    .limit(200)
    .populate('cancelRequest')
    .lean();
  // O'qildi deb belgilaymiz
  if (isAdmin(req.user)) await Message.updateMany({ thread, readByAdmin: false }, { readByAdmin: true });
  else await Message.updateMany({ thread, readByOwner: false }, { readByOwner: true });
  res.json(msgs.reverse());
});

// @route POST /api/chat/me | /api/chat/:ownerId  { text }
const send = asyncHandler(async (req, res) => {
  const thread = await threadId(req, res);
  const text = String(req.body.text || '').trim().slice(0, 2000);
  if (!text) {
    res.status(400);
    throw new Error("Xabar bo'sh");
  }
  const admin = isAdmin(req.user);
  const msg = await Message.create({
    thread,
    from: req.user._id,
    fromAdmin: admin,
    text,
    readByAdmin: admin,
    readByOwner: !admin,
  });
  if (admin) {
    await bildir(thread, { type: 'chat', title: 'Admin', body: text.slice(0, 120), data: { screen: 'Chat' } });
  } else {
    await adminlargaBildir({
      type: 'chat',
      title: req.user.fullName,
      body: text.slice(0, 120),
      data: { screen: 'Chat', ownerId: String(thread) },
    });
  }
  res.status(201).json(msg);
});

// @route GET /api/chat/threads (admin) — barcha egalar bilan suhbatlar
const getThreads = asyncHandler(async (req, res) => {
  const owners = await User.find({ role: 'owner' }).select('fullName phone').lean();
  // Har suhbatdagi oxirgi xabar va o'qilmaganlar soni
  const xabarlar = await Message.find({})
    .sort({ createdAt: -1 })
    .limit(5000)
    .select('thread text fromAdmin cancelRequest createdAt readByAdmin')
    .lean();
  const oxirgi = [];
  const bor = {};
  for (const m of xabarlar) {
    const k = String(m.thread);
    if (!bor[k]) {
      bor[k] = { _id: k, text: m.text, fromAdmin: m.fromAdmin, cancelRequest: m.cancelRequest, at: m.createdAt, unread: 0 };
      oxirgi.push(bor[k]);
    }
    if (!m.readByAdmin) bor[k].unread += 1;
  }
  const map = Object.fromEntries(oxirgi.map((o) => [String(o._id), o]));
  const venues = await Stadium.find({ parent: null, owner: { $in: owners.map((o) => o._id) } })
    .select('name owner')
    .lean();
  const nomlar = {};
  venues.forEach((v) => {
    const k = String(v.owner);
    nomlar[k] = nomlar[k] ? `${nomlar[k]}, ${v.name}` : v.name;
  });
  const list = owners
    .map((o) => {
      const m = map[String(o._id)];
      return {
        ownerId: o._id,
        fullName: o.fullName,
        phone: o.phone,
        venues: nomlar[String(o._id)] || '',
        last: m
          ? { text: m.text || (m.cancelRequest ? "📋 Bekor qilish so'rovi" : ''), fromAdmin: m.fromAdmin, at: m.at }
          : null,
        unread: m?.unread || 0,
      };
    })
    .sort((a, b) => (b.unread - a.unread) || (new Date(b.last?.at || 0) - new Date(a.last?.at || 0)));
  res.json(list);
});

// @route GET /api/chat/unread — o'qilmagan xabarlar soni (panel belgisi uchun)
const unread = asyncHandler(async (req, res) => {
  const q = isAdmin(req.user) ? { readByAdmin: false } : { thread: req.user._id, readByOwner: false };
  res.json({ unread: await Message.countDocuments(q) });
});

module.exports = { getThread, send, getThreads, unread };
