import { estimate, auditDraft } from './calculator.mjs';
const calc = document.querySelector('#calc');
const form = document.querySelector('#audit-form');
const revenue = document.querySelector('#revenue');
const missed = document.querySelector('#missed');
const draft = document.querySelector('#draft');
const panel = document.querySelector('#draft-panel');
const wa = document.querySelector('#wa');
const status = document.querySelector('#audit-status');
const money = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
const qty = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const values = form => Object.fromEntries(new FormData(form));
const errors = {appointments:'janji terjadwal', days:'hari operasional', rate:'tingkat no-show', fee:'tarif rata-rata'};
function update() {
  try {
    const result = estimate(values(calc));
    revenue.textContent = money.format(result.revenue);
    missed.textContent = qty.format(result.missed) + ' perkiraan janji tidak dihadiri';
  } catch (error) {
    revenue.textContent = '—';
    missed.textContent = 'Periksa ' + (errors[error.message] ?? 'angka yang Anda masukkan') + '.';
  }
}
calc.addEventListener('input', update);
calc.addEventListener('submit', event => { event.preventDefault(); update(); });
function clearDraft() {
  panel.hidden = true; draft.value = ''; wa.hidden = true; wa.removeAttribute('href'); status.textContent = '';
  form.elements.phone.setCustomValidity('');
}
form.addEventListener('input', clearDraft);
form.addEventListener('submit', event => {
  event.preventDefault();
  clearDraft();
  try {
    draft.value = auditDraft(values(form));
    panel.hidden = false;
    const recipient = document.body.dataset.businessWhatsapp;
    if (/^628\d{7,11}$/.test(recipient)) {
      wa.href = 'https://wa.me/' + recipient + '?text=' + encodeURIComponent(draft.value);
      wa.hidden = false;
      status.textContent = 'Draf siap. Pesan belum dikirim.';
    } else {
      status.textContent = 'Draf siap disalin. Nomor tujuan NexaFlow belum dikonfigurasi; pesan belum dikirim.';
    }
  } catch (error) {
    if (error.message === 'phone') {
      form.elements.phone.setCustomValidity('Masukkan nomor bisnis Indonesia yang diawali 08 atau +628.');
      form.elements.phone.reportValidity();
    } else status.textContent = 'Periksa isi nama klinik dan kota.';
  }
});
document.querySelector('#copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(draft.value); status.textContent = 'Draf disalin. Pesan belum dikirim.'; }
  catch { draft.focus(); draft.select(); status.textContent = 'Pilih Salin pada teks yang disorot.'; }
});
document.querySelectorAll('.js').forEach(button => { button.disabled = false; });
update();
