const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema(
  {
    fullName: { type: String, required: true, trim: true },
    phone: { type: String, required: true, unique: true }, // +998901234567
    password: { type: String, required: true, minlength: 6 },
    role: {
      type: String,
      enum: ['user', 'owner', 'admin'],
      default: 'user',
    },
    avatar: { type: String, default: '' },
    isPhoneVerified: { type: Boolean, default: false },
    // Stadion egasi bo'lsa, o'ziga tegishli stadionlar ro'yxati
    stadiums: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Stadium' }],
    // Telefonga push yuborish uchun Expo token (ilova o'rnatilgan qurilmadan keladi)
    pushToken: { type: String, default: '' },
    // Bildirishnomalar Telegram bot orqali ham boradi (raqam tasdiqlangan chat)
    telegramChatId: { type: String, default: '', index: true },
  },
  { timestamps: true }
);

userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
  next();
});

userSchema.methods.matchPassword = async function (enteredPassword) {
  return bcrypt.compare(enteredPassword, this.password);
};

module.exports = mongoose.model('User', userSchema);
