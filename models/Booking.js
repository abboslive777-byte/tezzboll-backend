const mongoose = require('mongoose');

const bookingSchema = new mongoose.Schema(
  {
    stadium: { type: mongoose.Schema.Types.ObjectId, ref: 'Stadium', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },

    date: { type: String, required: true }, // "2026-08-31"
    startTime: { type: String, required: true }, // "18:00"
    endTime: { type: String, required: true }, // "19:00"

    price: { type: Number, required: true },
    status: {
      type: String,
      // blocked — egasi vaqtni yopib qo'ygan (ta'mir, o'zining o'yini va h.k.)
      enum: ['pending_payment', 'confirmed', 'cancelled', 'completed', 'no_show', 'blocked'],
      default: 'pending_payment',
    },
    note: { type: String, default: '' }, // bloklash sababi va boshqa izohlar

    // app — o'yinchi ilovadan qilgan; owner — egasi o'zi yozgan (TEZZ BOLL pul olmaydi)
    source: { type: String, enum: ['app', 'owner'], default: 'app' },
    customerName: { type: String, default: '' },
    customerPhone: { type: String, default: '' },
    // Bir necha soatlik bron bitta guruh bo'lib ko'rinadi va birga o'chiriladi
    groupId: { type: String, default: null, index: true },

    paymentMethod: { type: String, enum: ['payme', 'click', 'cash'], default: 'cash' },
    paymentStatus: {
      type: String,
      enum: ['unpaid', 'paid', 'refunded'],
      default: 'unpaid',
    },
    paymentTransactionId: { type: String, default: null },

    cancelledBy: { type: String, enum: ['user', 'owner', 'admin', null], default: null },
    reminded: { type: Boolean, default: false }, // "1 soat qoldi" eslatmasi yuborildimi
    cancelReason: { type: String, default: '' },
  },
  { timestamps: true }
);

// Vaqtni band qiladigan holatlar
const BUSY = ['pending_payment', 'confirmed', 'blocked', 'completed', 'no_show'];

// active = vaqtni band qiladimi. Har saqlashda avtomatik hisoblanadi.
bookingSchema.add({ active: { type: Boolean, default: true } });
bookingSchema.pre('save', function (next) {
  this.active = BUSY.includes(this.status);
  next();
});

// Bir maydonda bir vaqtga ikkita faol bron bo'lishi baza darajasida taqiqlanadi
// (ikki kishi bir vaqtda bosib qolsa ham).
bookingSchema.index(
  { stadium: 1, date: 1, startTime: 1 },
  { unique: true, name: 'bir_vaqtga_bitta_bron', partialFilterExpression: { active: true } }
);

const Booking = mongoose.model('Booking', bookingSchema);
Booking.BUSY = BUSY;
module.exports = Booking;
