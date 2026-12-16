const mongoose = require('mongoose');

// Stadion egasi uchun daromad (booking'dan) va qo'lda kiritilgan xarajatlar
// (masalan: svet to'lovi, ta'mirlash, xodim maoshi) shu yerda saqlanadi.
const transactionSchema = new mongoose.Schema(
  {
    stadium: { type: mongoose.Schema.Types.ObjectId, ref: 'Stadium', required: true },
    type: { type: String, enum: ['income', 'expense'], required: true },
    source: {
      type: String,
      enum: ['booking', 'manual'],
      default: 'manual',
    },
    booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', default: null },
    category: {
      type: String,
      // masalan: 'bron', 'kommunal', "ta'mirlash", 'maosh', 'boshqa'
      default: 'boshqa',
    },
    // Joyning barcha maydonlariga tegishli umumiy xarajat (ijara, svet va h.k.)
    shared: { type: Boolean, default: false },
    amount: { type: Number, required: true },
    note: { type: String, default: '' },
    date: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Transaction', transactionSchema);
