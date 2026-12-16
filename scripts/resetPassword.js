// Foydalanuvchi parolini qayta o'rnatish.
// Ishlatish:  node scripts/resetPassword.js +998901234567 yangiParol123
require('dotenv').config();
const mongoose = require('mongoose');
const User = require('../models/User');

const phone = process.argv[2];
const newPassword = process.argv[3];

if (!phone || !newPassword) {
  console.log('\nTelefon raqam va yangi parolni kiriting:');
  console.log('  node scripts/resetPassword.js +998901234567 yangiParol123\n');
  process.exit(1);
}

if (newPassword.length < 6) {
  console.log("\n❌ Parol kamida 6 ta belgi bo'lishi kerak\n");
  process.exit(1);
}

(async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    const user = await User.findOne({ phone });

    if (!user) {
      console.log(`\n❌ ${phone} raqamli foydalanuvchi topilmadi.\n`);
      console.log('Bazadagi barcha raqamlar:');
      const hammasi = await User.find({}).select('phone fullName role');
      hammasi.forEach((u) => console.log(`  ${u.phone}  —  ${u.fullName} (${u.role})`));
      console.log('');
      process.exit(1);
    }

    user.password = newPassword; // model o'zi shifrlaydi
    await user.save();

    console.log(`\n✅ ${user.fullName} (${phone}) paroli yangilandi`);
    console.log(`   Rol: ${user.role}`);
    console.log(`   Yangi parol: ${newPassword}\n`);
    process.exit(0);
  } catch (e) {
    console.log('\n❌ Xatolik:', e.message, '\n');
    process.exit(1);
  }
})();
