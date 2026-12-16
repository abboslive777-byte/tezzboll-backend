const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const { getMine, unreadCount, readAll, savePushToken } = require('../controllers/notificationController');

router.use(protect);
router.get('/', getMine);
router.get('/unread', unreadCount);
router.put('/read-all', readAll);
router.put('/push-token', savePushToken);

module.exports = router;
