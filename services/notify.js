const Notification = require('../models/Notification');
const User = require('../models/User');

const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Expo push xizmati (token faqat ilova o'rnatilgan telefonda bo'ladi)
async function pushYubor(tokens, title, body, data) {
  const toza = tokens.filter((t) => /^Expo(nent)?PushToken\[/.test(t || ''));
  if (!toza.length || typeof fetch !== 'function') return;
  for (let i = 0; i < toza.length; i += 100) {
    const bolak = toza.slice(i, i + 100).map((to) => ({ to, title, body, data, sound: 'default' }));
    try {
      await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(bolak),
      });
    } catch (e) {
      console.error('Push xatosi:', e.message);
    }
  }
}

// Bitta yoki bir nechta foydalanuvchiga bildirishnoma. Xato bo'lsa asosiy ishni to'xtatmaydi.
async function bildir(userIds, { type = 'info', title, body = '', data = {} }) {
  try {
    const ids = [...new Set([].concat(userIds).filter(Boolean).map(String))];
    if (!ids.length || !title) return;
    await Notification.insertMany(ids.map((user) => ({ user, type, title, body, data })));
    const users = await User.find({
      _id: { $in: ids },
      $or: [{ pushToken: { $ne: '' } }, { telegramChatId: { $ne: '' } }],
    }).select('pushToken telegramChatId');
    await pushYubor(users.filter((u) => u.pushToken).map((u) => u.pushToken), title, body, { ...data, type });
    // Telegram orqali ham (telefonga darhol keladi)
    const { xabarYubor } = require('./telegramBot');
    const matn = `<b>${esc(title)}</b>${body ? `\n${esc(body)}` : ''}`;
    for (const u of users.filter((x) => x.telegramChatId)) {
      // Ketma-ket, Telegram cheklovidan oshmaslik uchun
      await xabarYubor(u.telegramChatId, matn);
    }
  } catch (e) {
    console.error('Bildirishnoma xatosi:', e.message);
  }
}

async function adminlargaBildir(payload) {
  const adminlar = await User.find({ role: 'admin' }).select('_id');
  return bildir(adminlar.map((a) => a._id), payload);
}

// "24-sen" ko'rinishi
const OY = ['yan', 'fev', 'mar', 'apr', 'may', 'iyn', 'iyl', 'avg', 'sen', 'okt', 'noy', 'dek'];
const qisqaSana = (iso) => {
  const [, m, d] = String(iso).split('-');
  return `${Number(d)}-${OY[Number(m) - 1] || ''}`;
};

module.exports = { bildir, adminlargaBildir, pushYubor, qisqaSana };
