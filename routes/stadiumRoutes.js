const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const router = express.Router();
const {
  listStadiums,
  searchStadiums,
  freeStadiums,
  getNearbyStadiums,
  getStadiumById,
  createStadium,
  updateStadium,
  getMyStadiums,
  uploadPhoto,
} = require('../controllers/stadiumController');
const { protect, ownerOnly } = require('../middleware/auth');

// Maydon rasmlari backend/uploads papkasida saqlanadi
const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (req, file, cb) => {
      const ext = (path.extname(file.originalname || '') || '.jpg').toLowerCase();
      cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`);
    },
  }),
  limits: { fileSize: 8 * 1024 * 1024 }, // 8 MB
  fileFilter: (req, file, cb) => {
    if (/^image\/(jpe?g|png|webp|heic|heif)$/.test(file.mimetype)) return cb(null, true);
    cb(new Error('Faqat rasm yuklash mumkin (jpg, png, webp)'));
  },
});

router.get('/nearby', getNearbyStadiums);
router.get('/list', listStadiums);
router.get('/search', searchStadiums);
router.get('/free', freeStadiums);
router.get('/my', protect, ownerOnly, getMyStadiums);
router.use('/files', express.static(UPLOAD_DIR, { maxAge: '30d', fallthrough: false }));
router.post('/upload', protect, ownerOnly, upload.single('photo'), uploadPhoto);
router.get('/:id', getStadiumById);
router.post('/', protect, ownerOnly, createStadium);
router.put('/:id', protect, ownerOnly, updateStadium);

module.exports = router;
