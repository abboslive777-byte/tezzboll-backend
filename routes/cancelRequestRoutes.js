const express = require('express');
const router = express.Router();
const { protect, ownerOnly, adminOnly } = require('../middleware/auth');
const { createRequest, getMine, getAll, resolve } = require('../controllers/cancelRequestController');

router.use(protect, ownerOnly);
router.post('/', createRequest);
router.get('/mine', getMine);
router.get('/', adminOnly, getAll);
router.put('/:id', adminOnly, resolve);

module.exports = router;
