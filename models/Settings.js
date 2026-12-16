const mongoose = require('mongoose');

// Ilova sozlamalari — bitta hujjat, admin o'zgartiradi.
const settingsSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'main', unique: true },

    // Komissiya — har bir ONLAYN brondan ushlanadigan aniq summa (so'mda).
    commissionPerBooking: { type: Number, default: 10000 },

    // Pul yechish qoidalari
    minWithdrawal: { type: Number, default: 50000 },
    maxWithdrawalsPerDay: { type: Number, default: 2 },

    // Bron qoidalari
    depositPercent: { type: Number, default: 30 }, // eski, endi ishlatilmaydi
    // Zalog — har 1 soat uchun aniq summa (so'mda). 3 soat = 3 × shu summa
    depositPerHour: { type: Number, default: 20000 },
    cancelFee: { type: Number, default: 20000 },
    latePenaltyPercent: { type: Number, default: 50 },

    // Kupon amal qilish muddati (kunda)
    couponValidDays: { type: Number, default: 30 },

    // Foydalanuvchilar uchun yordam aloqasi (ilova, maxfiylik sahifasi, do'kon)
    supportEmail: { type: String, default: '' },
    supportTelegram: { type: String, default: 'TEZZBOLLBOT' },
  },
  { timestamps: true }
);

settingsSchema.statics.get = async function () {
  let s = await this.findOne({ key: 'main' });
  if (!s) s = await this.create({ key: 'main' });
  return s;
};

module.exports = mongoose.model('Settings', settingsSchema);
