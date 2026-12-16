const jwt = require('jsonwebtoken');
const asyncHandler = require('express-async-handler');
const User = require('../models/User');

// Foydalanuvchi tizimga kirganligini tekshiradi
const protect = asyncHandler(async (req, res, next) => {
  let token;

  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    try {
      token = req.headers.authorization.split(' ')[1];
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      req.user = await User.findById(decoded.id).select('-password');
      if (!req.user) {
        res.status(401);
        throw new Error('Foydalanuvchi topilmadi');
      }
      return next();
    } catch (error) {
      res.status(401);
      throw new Error('Token yaroqsiz, qayta kiring');
    }
  }

  res.status(401);
  throw new Error('Token topilmadi, tizimga kiring');
});

// Faqat stadion egalari uchun ruxsat
const ownerOnly = (req, res, next) => {
  if (req.user && (req.user.role === 'owner' || req.user.role === 'admin')) {
    return next();
  }
  res.status(403);
  throw new Error('Faqat stadion egalari uchun ruxsat berilgan');
};

// Faqat admin uchun ruxsat
const adminOnly = (req, res, next) => {
  if (req.user && req.user.role === 'admin') {
    return next();
  }
  res.status(403);
  throw new Error('Faqat admin uchun ruxsat berilgan');
};

module.exports = { protect, ownerOnly, adminOnly };
