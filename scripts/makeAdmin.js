// Foydalanuvchini admin qilish.
// Ishlatish:  node scripts/makeAdmin.js +998901234567
require('dotenv').config();
const mongoose = require('mongoose');
const User = require('../models/User');

const phone = process.argv[2];

if (!phone) {
  console.log('\nTelefon raqamni kiriting:');
  console.log('  node scripts/makeAdmin.js +998901234567\n');
  process.exit(1);
}

(async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    const user = await User.findOne({ phone });

    if (!user) {
      console.log(`\n❌ ${phone} raqamli foydalanuvchi topilmadi.`);
      console.log("Avval ilovada shu raqam bilan ro'yxatdan o'ting, keyin qayta urinib ko'ring.\n");
      process.exit(1);
    }

    user.role = 'admin';
    await user.save();
    console.log(`\n✅ ${user.fullName} (${phone}) endi ADMIN\n`);
    process.exit(0);
  } catch (e) {
    console.log('\n❌ Xatolik:', e.message, '\n');
    process.exit(1);
  }
})();
