const mongoose = require('mongoose');

// Ilova ichidagi bildirishnoma (🔔 ro'yxati). Push ham shu yozuvdan yuboriladi.
const notificationSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    // booking_new | booking_confirmed | booking_cancelled | reminder | cancel_request |
    // cancel_resolved | chat | broadcast
    type: { type: String, default: 'info' },
    title: { type: String, required: true },
    body: { type: String, default: '' },
    data: { type: Object, default: {} },
    read: { type: Boolean, default: false },
  },
  { timestamps: true }
);

notificationSchema.index({ user: 1, createdAt: -1 });

module.exports = mongoose.model('Notification', notificationSchema);
