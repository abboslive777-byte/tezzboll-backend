const express = require('express');
const router = express.Router();
const { requestCode, checkStatus, confirmCode } = require('../controllers/verifyController');
const { cheklov } = require('../middleware/rateLimit');

router.post('/request', cheklov('verify', 8, 15), requestCode);
router.get('/status/:startToken', checkStatus);
router.post('/confirm', cheklov('confirm', 20, 15), confirmCode);

module.exports = router;
