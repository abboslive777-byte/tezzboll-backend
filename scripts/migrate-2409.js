// Bir martalik yangilash (1-bosqich): bronlar jadvalini yangi qoidalarga moslaydi.
// Ishga tushirish: node scripts/migrate-2409.js
require('dotenv').config();
const mongoose = require('mongoose');
const Booking = require('../models/Booking');
const Payout = require('../models/Payout');

(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  const col = mongoose.connection.collection('bookings');

  // 1) Eski oddiy indeksni olib tashlaymiz (o'rniga "bir_vaqtga_bitta_bron" keladi)
  const indexes = await col.indexes().catch(() => []);
  if (indexes.some((i) => i.name === 'stadium_1_date_1_startTime_1')) {
    await col.dropIndex('stadium_1_date_1_startTime_1');
    console.log("• eski indeks o'chirildi");
  }

  // 2) Har bir bron uchun "active" belgisini hisoblaymiz
  const a = await col.updateMany({ status: { $in: Booking.BUSY } }, { $set: { active: true } });
  const b = await col.updateMany({ status: { $nin: Booking.BUSY } }, { $set: { active: false } });
  await col.updateMany({ source: { $exists: false } }, { $set: { source: 'app' } });
  console.log(`• active: ${a.modifiedCount} ta faol, ${b.modifiedCount} ta nofaol`);

  // 3) Bir vaqtga ikkita faol bron bo'lsa — keyingisini bekor qilamiz (indeks qurilishi uchun)
  const dup = await col
    .aggregate([
      { $match: { active: true } },
      { $group: { _id: { s: '$stadium', d: '$date', t: '$startTime' }, ids: { $push: '$_id' }, n: { $sum: 1 } } },
      { $match: { n: { $gt: 1 } } },
    ])
    .toArray();
  for (const g of dup) {
    const [, ...ortiqcha] = g.ids;
    await col.updateMany(
      { _id: { $in: ortiqcha } },
      { $set: { status: 'cancelled', active: false, cancelReason: 'Takroriy bron' } }
    );
  }
  if (dup.length) console.log(`• ${dup.length} ta takroriy bron bekor qilindi`);

  // 4) Yangi indekslarni quramiz
  await Booking.syncIndexes();
  const names = (await col.indexes()).map((i) => i.name);
  console.log('• indekslar:', names.join(', '));

  // 5) Hal qilingan to'lov so'rovlarida karta raqamini yashiramiz
  const payouts = await Payout.find({ status: { $ne: 'pending' }, cardNumber: /^\d{12,19}$/ });
  for (const p of payouts) {
    p.cardNumber = `•••• ${p.cardNumber.slice(-4)}`;
    await p.save();
  }
  if (payouts.length) console.log(`• ${payouts.length} ta karta raqami yashirildi`);

  console.log('✅ Tayyor');
  await mongoose.disconnect();
})().catch((e) => {
  console.error('❌', e.message);
  process.exit(1);
});
