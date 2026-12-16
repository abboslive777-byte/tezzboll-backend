const crypto = require('crypto');
const TelegramBot = require('node-telegram-bot-api');
const Verification = require('../models/Verification');
const User = require('../models/User');
const { raqamniTozala, yashir } = require('../utils/phone');

let bot = null;

// Kriptografik tasodifiy 6 xonali kod
function kodYarat() {
  return String(crypto.randomInt(100000, 1000000));
}


const KONTAKT_TUGMA = {
  reply_markup: {
    keyboard: [[{ text: '📱 Raqamni yuborish', request_contact: true }]],
    resize_keyboard: true,
    one_time_keyboard: true,
  },
};
const TUGMANI_OLIB_TASHLA = { reply_markup: { remove_keyboard: true } };

// ------------------------------------------------------------------
// RAQAM EGALIGINI TASDIQLASH
//  1) Ilova raqamni yuboradi -> startToken bilan botga deep link beriladi.
//  2) /start <token>: bot "📱 Raqamni yuborish" tugmasini chiqaradi.
//  3) Telegram faqat shu hisobning o'z raqamini yuboradi (qo'lda yozib bo'lmaydi).
//  4) Kontakt shu odamniki va raqam ilovadagi bilan bir xil bo'lsagina kod yuboriladi.
// ------------------------------------------------------------------
function ishgaTushir() {
  const token = process.env.TELEGRAM_BOT_TOKEN;

  if (!token) {
    console.log("ℹ️  TELEGRAM_BOT_TOKEN yo'q — bot ishga tushmadi");
    return null;
  }

  bot = new TelegramBot(token, { polling: true });

  bot.onText(/^\/start(?:\s+(\S+))?/, async (msg, match) => {
    const chatId = msg.chat.id;
    const startToken = match[1];

    if (msg.chat.type !== 'private') return;

    // /start yoki /start ulash — bildirishnomalarni shu Telegram'ga ulash
    if (!startToken || startToken === 'ulash') {
      return bot.sendMessage(
        chatId,
        "Salom! 👋\n\nBu TEZZ BOLL boti. Bron, bekor qilish va chat xabarlari shu yerga keladi.\n\n" +
          'Ulash uchun pastdagi <b>«📱 Raqamni yuborish»</b> tugmasini bosing — ' +
          'ilovadagi hisobingiz raqami bilan bir xil bo‘lishi kerak.\n\n' +
          "Xabarlarni o'chirish: /stop",
        { parse_mode: 'HTML', ...KONTAKT_TUGMA }
      );
    }

    try {
      const v = await Verification.findOne({
        startToken,
        verified: false,
        expiresAt: { $gt: new Date() },
      });

      if (!v) {
        return bot.sendMessage(
          chatId,
          "So'rov topilmadi yoki muddati o'tgan.\n\nIlovada qaytadan urinib ko'ring."
        );
      }

      v.telegramChatId = String(chatId);
      v.telegramUserId = String(msg.from.id);
      v.telegramUsername = msg.from.username || '';
      v.code = null;
      v.failReason = null;
      await v.save();

      await bot.sendMessage(
        chatId,
        (v.purpose === 'reset' ? '🔑 <b>Parolni tiklash</b>\n\n' : '') +
          `Ilovada kiritilgan raqam: <b>${yashir(v.phone)}</b>\n\n` +
          'Bu raqam sizniki ekanini tasdiqlash uchun pastdagi ' +
          '<b>«📱 Raqamni yuborish»</b> tugmasini bosing.',
        { parse_mode: 'HTML', ...KONTAKT_TUGMA }
      );
    } catch (e) {
      console.error('Telegram /start xatosi:', e.message);
      bot.sendMessage(chatId, "Xatolik yuz berdi. Keyinroq urinib ko'ring.");
    }
  });

  // Ro'yxatdan o'tgan foydalanuvchi bildirishnomalarni ulaydi
  async function ulash(msg) {
    const chatId = msg.chat.id;
    if (!msg.contact || String(msg.contact.user_id) !== String(msg.from.id)) {
      return bot.sendMessage(chatId, 'Faqat o‘zingizning raqamingizni yuboring — pastdagi tugmani bosing.', KONTAKT_TUGMA);
    }
    const tel = raqamniTozala(msg.contact.phone_number);
    const user = await User.findOne({ phone: tel });
    if (!user) {
      return bot.sendMessage(
        chatId,
        `<b>${yashir(tel)}</b> raqami bilan TEZZ BOLL hisobi topilmadi.\n\nAvval ilovada ro'yxatdan o'ting.`,
        { parse_mode: 'HTML', ...TUGMANI_OLIB_TASHLA }
      );
    }
    // Bir chat faqat bitta hisobga ulanadi
    await User.updateMany({ telegramChatId: String(chatId), _id: { $ne: user._id } }, { telegramChatId: '' });
    user.telegramChatId = String(chatId);
    await user.save();
    return bot.sendMessage(
      chatId,
      `✅ Ulandi, ${user.fullName}!\n\nEndi bron, bekor qilish va chat xabarlari shu yerga ham keladi.\nO'chirish: /stop`,
      TUGMANI_OLIB_TASHLA
    );
  }

  bot.onText(/^\/stop/, async (msg) => {
    await User.updateMany({ telegramChatId: String(msg.chat.id) }, { telegramChatId: '' }).catch(() => {});
    bot.sendMessage(msg.chat.id, "🔕 Xabarlar o'chirildi. Qayta ulash: /start", TUGMANI_OLIB_TASHLA);
  });

  bot.on('contact', async (msg) => {
    const chatId = msg.chat.id;
    try {
      const v = await Verification.findOne({
        telegramChatId: String(chatId),
        verified: false,
        expiresAt: { $gt: new Date() },
      }).sort({ updatedAt: -1 });

      if (!v) return ulash(msg);

      // Boshqa odamning kontaktini ulashib bo'lmaydi
      if (!msg.contact || String(msg.contact.user_id) !== String(msg.from.id)) {
        v.failReason = 'not_own';
        await v.save();
        return bot.sendMessage(
          chatId,
          'Faqat o‘zingizning raqamingizni yuboring — pastdagi tugmani bosing.',
          KONTAKT_TUGMA
        );
      }

      const tgRaqam = raqamniTozala(msg.contact.phone_number);
      if (tgRaqam !== v.phone) {
        v.failReason = 'mismatch';
        v.telegramPhone = tgRaqam;
        await v.save();
        return bot.sendMessage(
          chatId,
          `❌ Raqam mos kelmadi.\n\nTelegram hisobingiz: <b>${yashir(tgRaqam)}</b>\n` +
            `Ilovada yozilgan: <b>${yashir(v.phone)}</b>\n\n` +
            'Ilovaga qaytib, Telegram ochilgan raqamingizni kiriting.',
          { parse_mode: 'HTML', ...TUGMANI_OLIB_TASHLA }
        );
      }

      const code = kodYarat();
      v.code = code;
      v.codeSentAt = new Date();
      v.failReason = null;
      v.phoneConfirmed = true;
      await v.save();
      // Hisob allaqachon bo'lsa (parolni tiklash), xabarlar shu chatga ulanadi
      await User.updateOne({ phone: v.phone }, { telegramChatId: String(chatId) }).catch(() => {});

      await bot.sendMessage(
        chatId,
        `✅ Raqam tasdiqlandi.\n\nKodingiz: <b>${code}</b>\n\n` +
          'Kodni ilovaga kiriting. Kod 15 daqiqa amal qiladi.\n' +
          'Hech kimga bu kodni aytmang.',
        { parse_mode: 'HTML', ...TUGMANI_OLIB_TASHLA }
      );
    } catch (e) {
      console.error('Telegram kontakt xatosi:', e.message);
      bot.sendMessage(chatId, "Xatolik yuz berdi. Keyinroq urinib ko'ring.");
    }
  });

  // Tugma o'rniga raqamni qo'lda yozsa — eslatamiz
  bot.on('message', async (msg) => {
    if (msg.contact || !msg.text || msg.text.startsWith('/')) return;
    const v = await Verification.findOne({
      telegramChatId: String(msg.chat.id),
      verified: false,
      code: null,
      expiresAt: { $gt: new Date() },
    }).catch(() => null);
    if (!v) return;
    bot.sendMessage(
      msg.chat.id,
      'Raqamni yozish shart emas — pastdagi «📱 Raqamni yuborish» tugmasini bosing.',
      KONTAKT_TUGMA
    );
  });

  bot.on('polling_error', (e) => {
    console.error('Telegram polling xatosi:', e.message);
  });

  console.log('🤖 Telegram bot ishga tushdi');
  return bot;
}

async function xabarYubor(chatId, matn) {
  if (!bot || !chatId) return false;
  try {
    await bot.sendMessage(chatId, matn, { parse_mode: 'HTML' });
    return true;
  } catch (e) {
    console.error('Telegram xabar xatosi:', e.message);
    return false;
  }
}

module.exports = { ishgaTushir, xabarYubor, kodYarat, raqamniTozala, yashir };
