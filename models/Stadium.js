const mongoose = require('mongoose');

// Har bir kun uchun ish vaqti. Yopilish ochilishdan kichik bo'lsa (masalan 08:00–02:00),
// maydon yarim tundan keyin ham ishlaydi deb hisoblanadi.
const workingHourSchema = new mongoose.Schema(
  {
    day: {
      type: String,
      enum: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
      required: true,
    },
    open: { type: String, required: true }, // "08:00"
    close: { type: String, required: true }, // "23:00" yoki "02:00"
  },
  { _id: false }
);

// ------------------------------------------------------------------
// BIR JOYDA BIR NECHTA MAYDON
// Har bir hujjat — bitta bron qilinadigan maydon.
//  • Joyning birinchi maydoni: parent = null. Joy nomi, manzil, rasmlar,
//    ish vaqti va sharoitlar shu hujjatda saqlanadi.
//  • Yonma-yon maydonlar: parent = birinchi maydonning _id si.
//    Umumiy ma'lumotlar birinchi maydondan avtomatik ko'chiriladi.
// O'yinchilar ro'yxatda faqat parent = null bo'lganlarni ko'radi (bitta karta).
// ------------------------------------------------------------------
const SHARED_FIELDS = [
  'name',
  'description',
  'descriptionI18n',
  'address',
  'district',
  'landmark',
  'location',
  'photos',
  'hasShower',
  'hasParking',
  'hasLighting',
  'hasLockerRoom',
  'hasBall',
  'hasDrinks',
  'workingHours',
  'slotDurationMinutes',
];

const stadiumSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },

    // Yonma-yon maydon bo'lsa — joyning birinchi maydoni
    parent: { type: mongoose.Schema.Types.ObjectId, ref: 'Stadium', default: null, index: true },
    fieldName: { type: String, default: '1-maydon', trim: true },

    name: { type: String, required: true, trim: true }, // joy nomi: "Chempion Arena"
    description: { type: String, default: '' },
    descriptionI18n: {
      uz: { type: String, default: '' },
      uzc: { type: String, default: '' },
      ru: { type: String, default: '' },
    },
    address: { type: String, required: true },
    district: { type: String, default: '' },
    landmark: { type: String, default: '' }, // mo'ljal

    // GeoJSON - "yaqin atrofdagi stadionlar" qidiruvi uchun
    location: {
      type: {
        type: String,
        enum: ['Point'],
        default: 'Point',
      },
      coordinates: {
        type: [Number], // [longitude, latitude]
        required: true,
      },
    },

    photos: [{ type: String }],
    surfaceType: {
      type: String,
      enum: ['sintetik', 'tabiiy', 'zal', 'parket'],
      default: 'sintetik',
    },
    size: { type: String, default: '40x20' }, // "40x20", "30x15" yoki erkin matn

    hasShower: { type: Boolean, default: false },
    hasParking: { type: Boolean, default: false },
    hasLighting: { type: Boolean, default: true },
    hasLockerRoom: { type: Boolean, default: false },
    hasBall: { type: Boolean, default: false },
    hasDrinks: { type: Boolean, default: false },

    pricePerHour: { type: Number, required: true }, // so'mda, standart narx
    // Soatlar bo'yicha maxsus narx (masalan kechqurun qimmatroq)
    hourlyPriceOverrides: [
      {
        hour: Number, // 0-23
        price: Number,
      },
    ],

    workingHours: [workingHourSchema],
    slotDurationMinutes: { type: Number, default: 60 },

    rating: { type: Number, default: 0 },
    reviewsCount: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

stadiumSchema.index({ location: '2dsphere' });

const Stadium = mongoose.model('Stadium', stadiumSchema);
Stadium.SHARED_FIELDS = SHARED_FIELDS;

module.exports = Stadium;
