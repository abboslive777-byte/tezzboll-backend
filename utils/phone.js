// Telefon raqamni har doim bir xil ko'rinishga keltiradi: "+998901234567"
function raqamniTozala(phone) {
  return '+' + String(phone || '').replace(/\D/g, '');
}

// "+998901234567" -> "+998 90 *** ** 67"
function yashir(phone) {
  const d = String(phone || '').replace(/\D/g, '');
  if (d.length < 12) return phone;
  return `+${d.slice(0, 3)} ${d.slice(3, 5)} *** ** ${d.slice(-2)}`;
}

module.exports = { raqamniTozala, yashir };
