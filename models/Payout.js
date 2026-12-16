const mongoose = require('mongoose');

// Maydon egasining pul yechish so'rovi.
const payoutSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    amount: { type: Number, required: true },

    // Karta raqami saqlanmaydi — faqat oxirgi 4 raqam ko'rsatish uchun
    // va to'lov paytida admin ko'rishi uchun vaqtincha turadi.
    cardNumber: { type: String, required: true },
    cardHolder: { type: String, default: '' },

    status: {
      type: String,
      enum: ['pending', 'paid', 'rejected'],
      default: 'pending',
    },

    adminNote: { type: String, default: '' },
    paidAt: { type: Date, default: null },
  },
  { timestamps: true }
);

payoutSchema.index({ owner: 1, createdAt: -1 });

module.exports = mongoose.model('Payout', payoutSchema);
