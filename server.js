require('dotenv').config();
const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const connectDB = require('./config/db');
const { notFound, errorHandler } = require('./middleware/errorHandler');

connectDB();

// Telegram bot — token bo'lsa ishga tushadi
require('./services/telegramBot').ishgaTushir();
// "1 soat qoldi" eslatmalari
require('./services/reminder').ishgaTushir();

const app = express();
// Nginx orqasida ishlaydi — haqiqiy IP manzil X-Forwarded-For dan olinadi
app.set('trust proxy', 1);

app.use(cors());
app.use(express.json());
app.use(morgan('dev'));

// Maxfiylik siyosati va foydalanish shartlari (App Store / Play Market talabi)
const path = require('path');
const pub = path.join(__dirname, 'public');
app.get('/legal.css', (req, res) => res.sendFile(path.join(pub, 'legal.css')));
// Aloqa (e-pochta, Telegram) admin sozlamalaridan olinadi
const fs = require('fs');
const legal = (file) => async (req, res, next) => {
  try {
    const s = await require('./models/Settings').get();
    const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const parts = [];
    if (s.supportTelegram) parts.push(`Telegram <a href="https://t.me/${esc(s.supportTelegram)}">@${esc(s.supportTelegram)}</a>`);
    if (s.supportEmail) parts.push(`e-pochta <a href="mailto:${esc(s.supportEmail)}">${esc(s.supportEmail)}</a>`);
    parts.push("ilovadagi «Yordam» bo'limi");
    const html = fs.readFileSync(path.join(pub, file), 'utf8').replace(/{{KONTAKT}}/g, parts.join(', '));
    res.type('html').send(html);
  } catch (e) {
    next(e);
  }
};
app.get(['/privacy', '/maxfiylik'], legal('privacy.html'));
app.get(['/terms', '/shartlar'], legal('terms.html'));

app.get('/', (req, res) => {
  res.json({ message: 'Futbol Stadion Bron API ishlamoqda ✅' });
});

app.use('/api/auth', require('./routes/authRoutes'));
app.use('/api/verify', require('./routes/verifyRoutes'));
app.use('/api/stadiums', require('./routes/stadiumRoutes'));
app.use('/api/bookings', require('./routes/bookingRoutes'));
app.use('/api/analytics', require('./routes/analyticsRoutes'));
app.use('/api/payments', require('./routes/paymentRoutes'));
app.use('/api/admin', require('./routes/adminRoutes'));
app.use('/api/payouts', require('./routes/payoutRoutes'));
app.use('/api/settings', require('./routes/settingsRoutes'));
app.use('/api/notifications', require('./routes/notificationRoutes'));
app.use('/api/chat', require('./routes/chatRoutes'));
app.use('/api/cancel-requests', require('./routes/cancelRequestRoutes'));

app.use(notFound);
app.use(errorHandler);

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`🚀 Server ${PORT}-portda ishlamoqda`));
