const asyncHandler = require('express-async-handler');
const Notification = require('../models/Notification');
const User = require('../models/User');

// @route GET /api/notifications
const getMine = asyncHandler(async (req, res) => {
  const list = await Notification.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(100).lean();
  const unread = await Notification.countDocuments({ user: req.user._id, read: false });
  res.json({ unread, list });
});

// @route GET /api/notifications/unread
const unreadCount = asyncHandler(async (req, res) => {
  const unread = await Notification.countDocuments({ user: req.user._id, read: false });
  res.json({ unread });
});

// @route PUT /api/notifications/read-all
const readAll = asyncHandler(async (req, res) => {
  await Notification.updateMany({ user: req.user._id, read: false }, { read: true });
  res.json({ ok: true });
});

// @route PUT /api/notifications/push-token  { token }
const savePushToken = asyncHandler(async (req, res) => {
  const token = String(req.body.token || '');
  if (token && !/^Expo(nent)?PushToken\[[^\]]{10,200}\]$/.test(token)) {
    res.status(400);
    throw new Error("Token noto'g'ri");
  }
  // Bir qurilma bitta hisobga bog'lanadi
  if (token) await User.updateMany({ pushToken: token, _id: { $ne: req.user._id } }, { pushToken: '' });
  await User.updateOne({ _id: req.user._id }, { pushToken: token });
  res.json({ ok: true });
});

module.exports = { getMine, unreadCount, readAll, savePushToken };
