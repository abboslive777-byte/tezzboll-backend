const express = require('express');
const router = express.Router();
const { paymeWebhook, clickPrepare, clickComplete } = require('../controllers/paymentController');

router.post('/payme', paymeWebhook);
router.post('/click/prepare', clickPrepare);
router.post('/click/complete', clickComplete);

module.exports = router;
