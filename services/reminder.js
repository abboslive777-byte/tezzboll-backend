const Booking = require('../models/Booking');
require('../models/Stadium');
require('../models/User');
const { bildir } = require('./notify');

const TZ = 5 * 3600000;

// Har 5 daqiqada: 50–70 daqiqadan keyin boshlanadigan o'yinlar egalariga eslatma
async function tekshir() {
  const hozir = Date.now();
  const bugun = new Date(hozir + TZ).toISOString().slice(0, 10);
  const ertaga = new Date(hozir + TZ + 86400000).toISOString().slice(0, 10);
  const royxat = await Booking.find({
    date: { $in: [bugun, ertaga] },
    source: 'app',
    status: 'confirmed',
    reminded: { $ne: true },
  }).populate('stadium', 'name fieldName parent workingHours owner').populate('user', 'fullName');

  const guruhlar = new Map();
  for (const b of royxat) {
    // Toshkent vaqtidagi boshlanish (yarim tundan keyingi slotlar keyingi kunga tushadi)
    let boshi = Date.parse(`${b.date}T${b.startTime}:00Z`) - TZ;
    const ochilish = b.stadium?.workingHours?.[0]?.open || '06:00';
    if (b.startTime < ochilish) boshi += 86400000;
    const qoldi = (boshi - hozir) / 60000;
    if (qoldi < 50 || qoldi > 70) continue;
    const kalit = b.groupId || String(b._id);
    if (!guruhlar.has(kalit)) guruhlar.set(kalit, []);
    guruhlar.get(kalit).push(b);
  }

  for (const [kalit, topilgan] of guruhlar) {
    // Ko'p soatlik bronning hamma soatlari: eslatma faqat birinchi soat uchun, bir marta
    let bs = topilgan;
    if (topilgan[0].groupId) {
      bs = await Booking.find({ groupId: kalit, status: 'confirmed' })
        .populate('stadium', 'name fieldName parent workingHours owner')
        .populate('user', 'fullName');
    }
    const ochilish = bs[0].stadium?.workingHours?.[0]?.open || '06:00';
    const tartib = (t) => (t < ochilish ? `2${t}` : `1${t}`);
    bs.sort((x, y) => tartib(x.startTime).localeCompare(tartib(y.startTime)));
    await Booking.updateMany({ _id: { $in: bs.map((x) => x._id) } }, { reminded: true });
    if (String(bs[0]._id) !== String(topilgan.sort((x, y) => tartib(x.startTime).localeCompare(tartib(y.startTime)))[0]._id)) continue;
    const b = bs[0];
    const vaqt = `${b.startTime}–${bs[bs.length - 1].endTime}`;
    const maydon = b.stadium?.parent ? ` · ${b.stadium.fieldName}` : '';
    await bildir(b.user?._id || b.user, {
      type: 'reminder',
      title: "1 soatdan keyin o'yin",
      body: `${b.stadium?.name || 'Maydon'}${maydon} · ${vaqt}`,
      data: { screen: 'MyBookings' },
    });
    // Maydon egasiga ham
    if (b.stadium?.owner) {
      await bildir(b.stadium.owner, {
        type: 'reminder',
        title: "1 soatdan keyin o'yin",
        body: `${b.user?.fullName || "O'yinchi"} · ${vaqt}${maydon}`,
        data: { screen: 'OwnerBookings', venueId: String(b.stadium.parent || b.stadium._id) },
      });
    }
  }
}

function ishgaTushir() {
  setInterval(() => tekshir().catch((e) => console.error('Eslatma xatosi:', e.message)), 5 * 60000);
}

module.exports = { ishgaTushir, tekshir };
