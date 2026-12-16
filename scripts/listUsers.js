// Bazadagi barcha foydalanuvchilarni ko'rish.
// Ishlatish:  node scripts/listUsers.js
require('dotenv').config();
const mongoose = require('mongoose');
const User = require('../models/User');

(async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    const users = await User.find({}).select('phone fullName role createdAt').sort({ createdAt: 1 });

    if (users.length === 0) {
      console.log("\nBazada foydalanuvchi yo'q.\n");
      process.exit(0);
    }

    console.log(`\nJami ${users.length} ta foydalanuvchi:\n`);
    users.forEach((u, i) => {
      const sana = new Date(u.createdAt).toLocaleDateString('ru-RU');
      console.log(`${i + 1}. ${u.phone}`);
      console.log(`   Ism: ${u.fullName}`);
      console.log(`   Rol: ${u.role}`);
      console.log(`   Ro'yxatdan o'tgan: ${sana}\n`);
    });
    process.exit(0);
  } catch (e) {
    console.log('\n❌ Xatolik:', e.message, '\n');
    process.exit(1);
  }
})();
