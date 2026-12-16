const express = require('express');
const router = express.Router();
const { protect, ownerOnly, adminOnly } = require('../middleware/auth');
const { getThread, send, getThreads, unread } = require('../controllers/chatController');

router.use(protect, ownerOnly);
router.get('/threads', adminOnly, getThreads);
router.get('/unread', unread);
router.get('/me', getThread);
router.post('/me', send);
router.get('/:ownerId', adminOnly, getThread);
router.post('/:ownerId', adminOnly, send);

module.exports = router;
