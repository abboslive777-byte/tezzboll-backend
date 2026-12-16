const mongoose = require('mongoose');

// O'yin bekor qilinganda foydalanuvchiga beriladigan kupon.
// Zalog sifatida ishlatiladi, istalgan maydonda amal qiladi.
const couponSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    amount: { type: Number, required: true },

    // Qaysi bekor qilingan brondan kelib chiqqan
    sourceBooking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking' },

    status: { type: String, enum: ['active', 'used', 'expired'], default: 'active' },

    usedInBooking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', default: null },
    usedAt: { type: Date, default: null },

    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

couponSchema.index({ user: 1, status: 1 });

module.exports = mongoose.model('Coupon', couponSchema);
