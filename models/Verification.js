const mongoose = require('mongoose');
const crypto = require('crypto');

// Telegram orqali telefon raqam egaligini tasdiqlash.
const verificationSchema = new mongoose.Schema(
  {
    phone: { type: String, required: true, index: true }, // "+998901234567"
    purpose: { type: String, enum: ['register', 'reset'], default: 'register' },
    fullName: { type: String, default: '' },
    startToken: { type: String, required: true, unique: true },
    code: { type: String, default: null },
    codeSentAt: { type: Date, default: null },
    telegramChatId: { type: String, default: null, index: true },
    telegramUserId: { type: String, default: null },
    telegramUsername: { type: String, default: '' },
    telegramPhone: { type: String, default: null }, // mos kelmagan holatda
    phoneConfirmed: { type: Boolean, default: false }, // kontakt raqami mos keldi
    failReason: { type: String, default: null }, // 'mismatch' | 'not_own'
    attempts: { type: Number, default: 0 },
    verified: { type: Boolean, default: false },
    verifyToken: { type: String, default: null },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

verificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

verificationSchema.statics.yarat = async function (phone, fullName, purpose = 'register') {
  await this.deleteMany({ phone, verified: false });
  return this.create({
    phone,
    purpose,
    fullName: fullName || '',
    startToken: crypto.randomBytes(12).toString('hex'),
    expiresAt: new Date(Date.now() + 15 * 60 * 1000),
  });
};

module.exports = mongoose.model('Verification', verificationSchema);
