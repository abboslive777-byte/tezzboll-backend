const asyncHandler = require('express-async-handler');
const Stadium = require('../models/Stadium');

const SHARED = Stadium.SHARED_FIELDS;

// Joyning maydonlari haqida qisqa ma'lumot (o'yinchi va egasi uchun)
const fieldSummary = (s) => ({
  _id: s._id,
  fieldName: s.fieldName || '1-maydon',
  size: s.size,
  surfaceType: s.surfaceType,
  pricePerHour: s.pricePerHour,
  isActive: s.isActive,
});

// Joylar ro'yxatiga (parent = null) ularning maydonlarini qo'shib beradi.
// onlyActive = true bo'lsa, o'chirilgan maydonlar o'yinchiga ko'rsatilmaydi.
async function attachFields(roots, { onlyActive = false } = {}) {
  if (!roots.length) return [];
  const ids = roots.map((r) => r._id);
  const filter = { parent: { $in: ids } };
  if (onlyActive) filter.isActive = true;
  const children = await Stadium.find(filter).sort({ createdAt: 1 });

  return roots.map((r) => {
    const obj = typeof r.toObject === 'function' ? r.toObject() : r;
    const own = children.filter((c) => c.parent.toString() === obj._id.toString());
    const fields = [obj, ...own]
      .filter((f) => !onlyActive || f.isActive !== false)
      .map(fieldSummary);
    const prices = fields.map((f) => f.pricePerHour).filter((p) => p != null);
    return {
      ...obj,
      fields,
      fieldsCount: fields.length,
      minPrice: prices.length ? Math.min(...prices) : obj.pricePerHour,
    };
  });
}

// @desc    Foydalanuvchiga eng yaqin joylarni topish (har joy — bitta karta)
// @route   GET /api/stadiums/nearby?lat=41.31&lng=69.28&maxDistanceKm=10
// @access  Public
const getNearbyStadiums = asyncHandler(async (req, res) => {
  const { lat, lng, maxDistanceKm = 15 } = req.query;

  if (!lat || !lng) {
    res.status(400);
    throw new Error('Lokatsiya (lat, lng) kiritilishi shart');
  }

  // Birinchi maydon vaqtincha o'chirilgan bo'lsa ham, joyning boshqa maydonlari
  // faol bo'lsa, joy ro'yxatda qoladi. Shuning uchun isActive bu yerda tekshirilmaydi.
  const stadiums = await Stadium.find({
    parent: null,
    location: {
      $near: {
        $geometry: {
          type: 'Point',
          coordinates: [parseFloat(lng), parseFloat(lat)],
        },
        $maxDistance: parseFloat(maxDistanceKm) * 1000, // metrga o'tkazish
      },
    },
  }).populate('owner', 'fullName phone');

  const withFields = await attachFields(stadiums, { onlyActive: true });

  // Har bir joy uchun foydalanuvchidan masofani hisoblash (km).
  // Kartada eng arzon maydon narxi ko'rsatiladi.
  const result = withFields.filter((s) => s.fieldsCount > 0).map((s) => {
    const distanceKm = haversineDistance(
      parseFloat(lat),
      parseFloat(lng),
      s.location.coordinates[1],
      s.location.coordinates[0]
    );
    return {
      ...s,
      pricePerHour: s.minPrice,
      distanceKm: Math.round(distanceKm * 10) / 10,
    };
  });

  res.json(result);
});

// Ikki geografik nuqta orasidagi masofani km da hisoblovchi formula
function haversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// @desc    Bitta joy haqida to'liq ma'lumot va uning maydonlari.
//          Yonma-yon maydonning id si berilsa ham, butun joy qaytadi.
// @route   GET /api/stadiums/:id
// @access  Public
const getStadiumById = asyncHandler(async (req, res) => {
  let stadium = await Stadium.findById(req.params.id).populate('owner', 'fullName phone');
  if (!stadium) {
    res.status(404);
    throw new Error('Stadion topilmadi');
  }
  const requestedFieldId = stadium._id.toString();
  if (stadium.parent) {
    stadium = await Stadium.findById(stadium.parent).populate('owner', 'fullName phone');
    if (!stadium) {
      res.status(404);
      throw new Error('Stadion topilmadi');
    }
  }
  const [withFields] = await attachFields([stadium], { onlyActive: true });
  res.json({ ...withFields, requestedFieldId });
});

// Umumiy ma'lumotlarni birinchi maydondan yonma-yon maydonlarga ko'chiradi
async function syncChildren(root) {
  const update = {};
  SHARED.forEach((f) => {
    if (root[f] !== undefined) update[f] = root[f];
  });
  await Stadium.updateMany({ parent: root._id }, { $set: update });
}

// @desc    Yangi joy (birinchi maydon) yoki yonma-yon maydon qo'shish
// @route   POST /api/stadiums
// @access  Private/Owner
//  • parentId berilsa — yonma-yon maydon: faqat fieldName, size, surfaceType, pricePerHour
//  • aks holda — yangi joy va uning birinchi maydoni
const createStadium = asyncHandler(async (req, res) => {
  const { parentId } = req.body;

  if (parentId) {
    const parent = await Stadium.findById(parentId);
    if (!parent) {
      res.status(404);
      throw new Error('Asosiy joy topilmadi');
    }
    if (parent.owner.toString() !== req.user._id.toString()) {
      res.status(403);
      throw new Error("Bu joyga maydon qo'shish huquqingiz yo'q");
    }
    const root = parent.parent ? await Stadium.findById(parent.parent) : parent;

    const { fieldName, size, surfaceType, pricePerHour } = req.body;
    if (!fieldName || !pricePerHour) {
      res.status(400);
      throw new Error('Maydon nomi va narxi kiritilishi shart');
    }

    const shared = {};
    SHARED.forEach((f) => {
      if (root[f] !== undefined) shared[f] = root[f];
    });

    const field = await Stadium.create({
      ...shared,
      owner: req.user._id,
      parent: root._id,
      fieldName,
      size: size || root.size,
      surfaceType: surfaceType || root.surfaceType,
      pricePerHour,
      isActive: true,
    });

    req.user.stadiums.push(field._id);
    await req.user.save();
    return res.status(201).json(field);
  }

  const {
    name,
    fieldName,
    description,
    descriptionI18n,
    address,
    district,
    landmark,
    lat,
    lng,
    photos,
    surfaceType,
    size,
    hasShower,
    hasParking,
    hasLighting,
    hasLockerRoom,
    hasBall,
    hasDrinks,
    pricePerHour,
    workingHours,
    slotDurationMinutes,
  } = req.body;

  if (!name || !address || !lat || !lng || !pricePerHour) {
    res.status(400);
    throw new Error("Majburiy maydonlar to'ldirilmagan");
  }

  const stadium = await Stadium.create({
    owner: req.user._id,
    parent: null,
    fieldName: fieldName || '1-maydon',
    name,
    description: description || descriptionI18n?.uz || '',
    descriptionI18n: descriptionI18n || {},
    address,
    district,
    landmark,
    location: { type: 'Point', coordinates: [parseFloat(lng), parseFloat(lat)] },
    photos: photos || [],
    surfaceType,
    size,
    hasShower,
    hasParking,
    hasLighting,
    hasLockerRoom,
    hasBall,
    hasDrinks,
    pricePerHour,
    workingHours: workingHours || [],
    slotDurationMinutes: slotDurationMinutes || 60,
  });

  req.user.stadiums.push(stadium._id);
  await req.user.save();

  res.status(201).json(stadium);
});

// @desc    Joyni yoki maydonni tahrirlash
// @route   PUT /api/stadiums/:id
// @access  Private/Owner
//  • Birinchi maydon tahrirlansa, umumiy ma'lumotlar yonma-yon maydonlarga ham o'tadi.
//  • Yonma-yon maydonda faqat o'ziga tegishlilar o'zgaradi.
const updateStadium = asyncHandler(async (req, res) => {
  const stadium = await Stadium.findById(req.params.id);
  if (!stadium) {
    res.status(404);
    throw new Error('Stadion topilmadi');
  }
  if (stadium.owner.toString() !== req.user._id.toString()) {
    res.status(403);
    throw new Error("Bu stadionni o'zgartirish huquqingiz yo'q");
  }

  const own = ['fieldName', 'surfaceType', 'size', 'pricePerHour', 'isActive', 'hourlyPriceOverrides'];
  const updatable = stadium.parent ? own : [...own, ...SHARED.filter((f) => f !== 'location')];

  updatable.forEach((field) => {
    if (req.body[field] !== undefined) stadium[field] = req.body[field];
  });

  if (!stadium.parent && req.body.descriptionI18n && req.body.description === undefined) {
    stadium.description = req.body.descriptionI18n.uz || stadium.description;
  }

  if (!stadium.parent && req.body.lat && req.body.lng) {
    stadium.location = {
      type: 'Point',
      coordinates: [parseFloat(req.body.lng), parseFloat(req.body.lat)],
    };
  }

  const updated = await stadium.save();
  if (!updated.parent) await syncChildren(updated);
  res.json(updated);
});

// @desc    O'zimga tegishli joylar va ularning maydonlari (owner uchun)
// @route   GET /api/stadiums/my
// @access  Private/Owner
const getMyStadiums = asyncHandler(async (req, res) => {
  const roots = await Stadium.find({ owner: req.user._id, parent: null }).sort({ createdAt: 1 });
  res.json(await attachFields(roots));
});

// @desc    Rasm yuklash (maydon rasmlari uchun)
// @route   POST /api/stadiums/upload   (multipart, maydon nomi: "photo")
// @access  Private/Owner
const uploadPhoto = asyncHandler(async (req, res) => {
  if (!req.file) {
    res.status(400);
    throw new Error('Rasm topilmadi');
  }
  const proto = (req.get('x-forwarded-proto') || req.protocol).split(',')[0];
  const url = `${proto}://${req.get('host')}/api/stadiums/files/${req.file.filename}`;
  res.status(201).json({ url });
});

// Kartalar uchun: joyga masofa va eng arzon narxni qo'shadi
function kartaga(s, lat, lng) {
  const out = { ...s, pricePerHour: s.minPrice };
  if (lat != null && lng != null && s.location?.coordinates) {
    const km = haversineDistance(lat, lng, s.location.coordinates[1], s.location.coordinates[0]);
    out.distanceKm = Math.round(km * 10) / 10;
  }
  return out;
}

const sonmi = (v) => v !== undefined && v !== '' && Number.isFinite(parseFloat(v));

// Barcha faol joylar (joylashuv bo'lmasa ham). lat/lng berilsa — masofa bo'yicha tartiblanadi.
async function barchaJoylar(lat, lng) {
  const roots = await Stadium.find({ parent: null }).limit(300);
  const withFields = (await attachFields(roots, { onlyActive: true })).filter((s) => s.fieldsCount > 0);
  const list = withFields.map((s) => kartaga(s, lat, lng));
  if (lat != null) list.sort((a, b) => (a.distanceKm ?? 1e9) - (b.distanceKm ?? 1e9));
  return list;
}

// @desc    Barcha joylar ro'yxati (joylashuvga ruxsat berilmagan bo'lsa ham ishlaydi)
// @route   GET /api/stadiums/list?lat=&lng=
// @access  Public
const listStadiums = asyncHandler(async (req, res) => {
  const lat = sonmi(req.query.lat) ? parseFloat(req.query.lat) : null;
  const lng = sonmi(req.query.lng) ? parseFloat(req.query.lng) : null;
  res.json(await barchaJoylar(lat, lng));
});

// @desc    Nom, manzil, tuman yoki mo'ljal bo'yicha qidiruv (butun shahar bo'yicha)
// @route   GET /api/stadiums/search?q=Chilonzor&lat=&lng=
// @access  Public
const searchStadiums = asyncHandler(async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 60);
  if (!q) return res.json([]);
  const lat = sonmi(req.query.lat) ? parseFloat(req.query.lat) : null;
  const lng = sonmi(req.query.lng) ? parseFloat(req.query.lng) : null;
  // Kirill/lotin "o'" va "'" farqlarini yumshatamiz
  const norm = (t) => String(t || '').toLowerCase().replace(/[ʻʼ‘’`']/g, "'");
  const soz = norm(q);
  const list = (await barchaJoylar(lat, lng)).filter((s) =>
    [s.name, s.address, s.district, s.landmark].some((f) => norm(f).includes(soz))
  );
  res.json(list.slice(0, 50));
});

// @desc    Tanlangan kun va vaqt oralig'ida bo'sh maydonlar
// @route   GET /api/stadiums/free?date=2026-09-26&from=18&to=21&lat=&lng=
//          from/to — soat (0–30). 24 dan kattasi yarim tundan keyin: 25 = 01:00
// @access  Public
const freeStadiums = asyncHandler(async (req, res) => {
  const { slotsForDate, busyQueryMany, slotPassedPublic } = require('./bookingController');
  const date = String(req.query.date || '');
  const from = Math.max(0, Math.min(30, parseInt(req.query.from, 10) || 18));
  const to = Math.max(from + 1, Math.min(30, parseInt(req.query.to, 10) || from + 1));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    res.status(400);
    throw new Error("Sana noto'g'ri");
  }
  const lat = sonmi(req.query.lat) ? parseFloat(req.query.lat) : null;
  const lng = sonmi(req.query.lng) ? parseFloat(req.query.lng) : null;

  const venues = await barchaJoylar(lat, lng);
  const fieldIds = venues.flatMap((v) => v.fields.map((f) => f._id));
  const fieldDocs = await Stadium.find({ _id: { $in: fieldIds } });
  const busy = await busyQueryMany(fieldIds, date);
  const bandSet = new Set(busy.map((b) => `${b.stadium}|${b.startTime}`));

  // "HH:MM" -> oraliqdagi soat (yarim tundan keyingisi +24)
  const soati = (t, first) => {
    const h = Number(t.split(':')[0]);
    return t < first ? h + 24 : h;
  };

  const natija = [];
  for (const v of venues) {
    let eng = null;
    for (const f of v.fields) {
      const doc = fieldDocs.find((d) => String(d._id) === String(f._id));
      if (!doc) continue;
      const slots = slotsForDate(doc, date);
      if (!slots.length) continue;
      const first = slots[0].start;
      const bosh = slots
        .filter((s) => {
          const h = soati(s.start, first);
          return h >= from && h < to;
        })
        .filter((s) => !bandSet.has(`${doc._id}|${s.start}`) && !slotPassedPublic(date, s.start, first))
        .map((s) => s.start);
      if (bosh.length && (!eng || bosh.length > eng.freeSlots.length)) {
        eng = { fieldId: doc._id, fieldName: f.fieldName, freeSlots: bosh };
      }
    }
    if (eng) natija.push({ ...v, ...eng, freeCount: eng.freeSlots.length });
  }
  res.json(natija);
});

module.exports = {
  listStadiums,
  searchStadiums,
  freeStadiums,
  getNearbyStadiums,
  getStadiumById,
  createStadium,
  updateStadium,
  getMyStadiums,
  uploadPhoto,
  attachFields,
};
