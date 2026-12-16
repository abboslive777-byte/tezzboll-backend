const express = require('express');
const router = express.Router();
const {
  registerUser,
  loginUser,
  getMe,
  updateMe,
  changePassword,
  resetPassword,
} = require('../controllers/authController');
const { deletePreview, deleteMe } = require('../controllers/accountController');
const { cheklov } = require('../middleware/rateLimit');
const { protect } = require('../middleware/auth');

// Parolni terib topishga qarshi: 15 daqiqada 10 ta urinish
router.post('/register', cheklov('register', 10, 15), registerUser);
router.post('/login', cheklov('login', 10, 15, (req) => String(req.body?.phone || '').replace(/\D/g, '')), loginUser);
router.post('/reset-password', cheklov('reset', 10, 15), resetPassword);
router.get('/me', protect, getMe);
router.put('/me', protect, updateMe);
router.get('/delete-preview', protect, deletePreview);
router.post('/delete-me', protect, cheklov('delete', 5, 15), deleteMe);
router.put('/password', protect, cheklov('password', 10, 15), changePassword);

module.exports = router;
