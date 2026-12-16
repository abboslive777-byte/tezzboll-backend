const mongoose = require('mongoose');

// Admin ↔ maydon egasi yozishmasi. Har bir egasi bilan bitta suhbat (thread = egasi id).
const messageSchema = new mongoose.Schema(
  {
    thread: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    from: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    fromAdmin: { type: Boolean, default: false },
    text: { type: String, default: '', maxlength: 2000 },
    // Bekor qilish so'rovi karta bo'lib ko'rinadi
    cancelRequest: { type: mongoose.Schema.Types.ObjectId, ref: 'CancelRequest', default: null },
    readByAdmin: { type: Boolean, default: false },
    readByOwner: { type: Boolean, default: false },
  },
  { timestamps: true }
);

messageSchema.index({ thread: 1, createdAt: 1 });

module.exports = mongoose.model('Message', messageSchema);
