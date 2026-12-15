export const limits = Object.freeze({
  appointments: [1, 10000], days: [1, 31], rate: [0, 100], fee: [0, 100000000]
});
function number(field, value) {
  const [min, max] = limits[field];
  const valid = typeof value === 'number' || (typeof value === 'string' &&
    (field === 'rate' ? /^\d+(?:\.\d{1,2})?$/ : /^\d+$/).test(value.trim()));
  const n = valid ? Number(value) : NaN;
  if (!Number.isFinite(n) || n < min || n > max ||
      (field === 'rate' ? Math.abs(n * 100 - Math.round(n * 100)) > 1e-8 : !Number.isInteger(n))) {
    throw new RangeError(field);
  }
  return n;
}

export function estimate(input) {
  const appointments = number('appointments', input.appointments);
  const days = number('days', input.days);
  const rate = number('rate', input.rate);
  const fee = number('fee', input.fee);
  const missed = appointments * days * Math.round(rate * 100) / 10000;
  return { missed, revenue: Math.round(missed * fee) };
}

export function auditDraft({ clinic, city, phone }) {
  const name = clinic.trim(), location = city.trim();
  const rawPhone = phone.trim();
  const digits = rawPhone.replace(/[ ()-]/g, '');
  if (!name || name.length > 100 || /[\r\n]/.test(name)) throw new RangeError('clinic');
  if (!location || location.length > 80 || /[\r\n]/.test(location)) throw new RangeError('city');
  if (!/^(?:\+?62|0)8\d{7,11}$/.test(digits)) throw new RangeError('phone');
  return ['Halo NexaFlow, saya ingin menjadwalkan audit alur reservasi dan pengingat janji.',
    'Nama klinik: ' + name, 'Kota: ' + location,
    'WhatsApp bisnis: +' + digits.replace(/^(?:\+?62|0)/, '62')].join('\n');
}
