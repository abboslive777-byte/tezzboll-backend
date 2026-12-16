const mongoose = require('mongoose');

// Maydon egasining ilova orqali qilingan o'yinni bekor qilish so'rovi.
// Admin tasdiqlamaguncha bron o'z holicha qoladi.
const cancelRequestSchema = new mongoose.Schema(
  {
    booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true },
    groupId: { type: String, default: null },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    player: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    stadium: { type: mongoose.Schema.Types.ObjectId, ref: 'Stadium', default: null },
    venueName: { type: String, default: '' },
    date: { type: String, default: '' },
    startTime: { type: String, default: '' },
    endTime: { type: String, default: '' },
    reason: { type: String, default: '' },
    note: { type: String, default: '' },

    status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index: true },
    adminNote: { type: String, default: '' },
    resolvedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('CancelRequest', cancelRequestSchema);
