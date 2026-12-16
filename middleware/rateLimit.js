// Oddiy urinishlar cheklovi (bitta server jarayoni uchun yetarli).
// cheklov('login', 10, 15) — 15 daqiqada 10 tadan ortiq so'rov bo'lsa 429 qaytaradi.
const hisob = new Map();

function cheklov(nom, max, daqiqa, qoshimchaKalit) {
  const oyna = daqiqa * 60 * 1000;
  return (req, res, next) => {
    const kalit = `${nom}|${req.ip}|${qoshimchaKalit ? qoshimchaKalit(req) : ''}`;
    const hozir = Date.now();
    const yozuv = hisob.get(kalit);
    if (!yozuv || hozir - yozuv.boshi > oyna) {
      hisob.set(kalit, { boshi: hozir, soni: 1 });
      return next();
    }
    yozuv.soni += 1;
    if (yozuv.soni > max) {
      const qoldi = Math.ceil((oyna - (hozir - yozuv.boshi)) / 60000);
      res.status(429);
      return next(new Error(`Juda ko'p urinish. ${qoldi} daqiqadan keyin qayta urinib ko'ring`));
    }
    next();
  };
}

// Eski yozuvlarni vaqti-vaqti bilan tozalaymiz
setInterval(() => {
  const hozir = Date.now();
  for (const [k, v] of hisob) if (hozir - v.boshi > 60 * 60 * 1000) hisob.delete(k);
}, 10 * 60 * 1000).unref();

module.exports = { cheklov };
