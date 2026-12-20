const trim = (value, limit = 320) => typeof value === 'string'
  ? value.normalize('NFKC').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, limit) : '';
const words = value => trim(value, 1800).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const testMessage = /^(?:tes|test)(?: komentar| dm)? nxa$/;
const optOut = /\b(?:berhenti|unsubscribe|spam|stop|abaikan|blokir|jangan (?:hubungi|balas|kirim|promosi)|tidak (?:tertarik|berminat|butuh|usah))\b/;
const support = /\b(?:refund|retur|pengembalian dana|komplain|keluhan|gagal login|akun diblokir|sudah bayar|bukti transfer|error)\b/;
const closing = /^(?:makasih|terima kasih|thanks|oke|ok|siap)(?: kak| ya)?$/;
const intents = new Set(['PRICE','DEMO','SCHEDULE','PRODUCT_INFO','ORDER','FOLLOW_UP','GREETING','IGNORE']);

export function redactInstagramText(value, length = 500) {
  return trim(value, length * 3)
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[email disamarkan]')
    .replace(/(?:\+?\d[\s().-]?){8,15}\d/g, '[nomor disamarkan]')
    .replace(/\b(?:EAA|IGAA|AIza|sk-)[A-Za-z0-9_-]{20,}/g, '[kredensial disamarkan]')
    .replace(/\b(?:password|sandi|kata sandi|pin|otp|token|api key|bearer)\s*[:=]?\s*[^\s,]+/gi, '[kredensial disamarkan]')
    .replace(/https?:\/\/\S+/gi, '[tautan disamarkan]').slice(0,length);
}

export function inferInstagramIntent(value) {
  const text = words(value);
  if (!text || optOut.test(text) || support.test(text)) return 'IGNORE';
  if (testMessage.test(text)) return 'TEST';
  if (/\b(?:jadwal(?:nya)?|besok|lusa|jam berapa|kapan|hari (?:ini|senin|selasa|rabu|kamis|jumat|sabtu|minggu))\b/.test(text)) return 'SCHEDULE';
  if (/\b(?:harga\w*|biaya\w*|tarif|bulanan|tahunan|per bulan|per tahun|setahun)\b/.test(text) ||
      /^berapa(?:an)?(?: kak| ya)?$/.test(text)) return 'PRICE';
  if (/\b(?:demo\w*|uji coba|trial|coba lihat|lihat langsung|lihat cara|lihat tampilan\w*)\b/.test(text)) return 'DEMO';
  if (/\b(?:pesan|beli|daftar|berlangganan|order|langganan)\b/.test(text)) return 'ORDER';
  if (/\b(?:fitur\w*|fungsi\w*|cara kerja|cara pakai|kegunaan|info\w*|detail|produk\w*|beda\w*|pakai di|dipakai|cocok buat|restoran|karyawan|kasir|hrd)\b/.test(text)) return 'PRODUCT_INFO';
  if (/^(?:(?:halo|hai|hi|hello|permisi|selamat (?:pagi|siang|sore|malam))(?: kak)?)$/.test(text)) return 'GREETING';
  if (closing.test(text)) return 'IGNORE';
  if (/\b(?:yang tadi|yang ini|lanjut|boleh|bisa|link\w*|tautan|tertarik|penasaran|pengen|mau|gimana|bagaimana)\b/.test(text) || trim(value).endsWith('?')) return 'FOLLOW_UP';
  return 'IGNORE';
}

export function acceptsInstagramProductReply(value, channel, inThread = false) {
  const text = words(value);
  if (!text || optOut.test(text) || support.test(text) || closing.test(text)) return false;
  const intent = inferInstagramIntent(value);
  if (channel==='dm') return intent!=='IGNORE' || text.includes(' ');
  return intent!=='GREETING' && (intent!=='IGNORE' || (inThread && text.includes(' ')));
}

function cleanProduct(product) {
  const name = trim(product?.name, 140);
  if (name.length < 3) return null;
  const price = trim(product.price, 260);
  let url = '';
  try {
    const u = new URL(trim(product.cta, 400));
    if (u.protocol === 'https:' && !u.username && !u.password && !u.port && u.hostname.includes('.') &&
        !u.search && !u.hash && !/^[\d.]+$|\.(?:localhost|local|internal)$/i.test(u.hostname)) url = u.href;
  } catch {}
  return {name,price,url};
}

function productMatches(value, products, allowAlias) {
  const message = ` ${words(value)} `;
  return products.filter(product => {
    const name = words(product.name);
    if (message.includes(` ${name} `)) return true;
    if (!allowAlias) return false;
    const alias = name.replace(/^nexaflow /,'');
    return alias.length >= 4 && message.includes(` ${alias} `);
  });
}

export function instagramReplyContext({text,caption='',parent='',history=[],catalog=[]}) {
  const products = catalog.map(cleanProduct).filter(Boolean);
  for (const [value, aliases] of [[text,true],[caption,false],[parent,true],...history.map(value=>[value,false])]) {
    const matches = productMatches(value,products,aliases);
    if (matches.length) return {product:matches.length===1?matches[0]:null, names:products.map(p=>p.name)};
  }
  return {product:products.length===1?products[0]:null,names:products.map(p=>p.name)};
}

export function parseInstagramReplyPlan(raw) {
  try {
    const data = typeof raw === 'string' && raw.trim().replace(/^```(?:json)?\s*([\s\S]+?)\s*```$/i,'$1');
    const plan = JSON.parse(data);
    if (!intents.has(plan?.intent)) return null;
    const opening = trim(plan.opening, 100);
    // Free-form model output cannot supply links, product facts, or promises.
    const friendly = /^(?:Halo|Hai|Baik|Siap|Tentu|Boleh|Paham|Terima kasih (?:sudah bertanya|atas minatnya)|Senang bisa membantu)(?:,? Kak)?[.!]?$/i;
    return {intent:plan.intent,opening:friendly.test(opening)?opening:''};
  } catch { return null; }
}

export function buildInstagramProductReply({text,channel,context,history=[],plan}) {
  const prefix = 'Asisten NXA · ';
  const detected = inferInstagramIntent(text);
  if (detected === 'TEST') return prefix + (channel==='comment'?'Komentar uji Anda diterima.':'Pesan uji Anda diterima.');
  if (optOut.test(words(text)) || support.test(words(text)) || plan?.intent === 'IGNORE') return '';

  const previous = history.map(inferInstagramIntent).find(intent => !['IGNORE','FOLLOW_UP','TEST','GREETING'].includes(intent));
  const inferred = plan?.intent==='FOLLOW_UP'?null:plan?.intent;
  const intent = ['SCHEDULE','PRICE'].includes(detected) ? detected
    : inferred || (detected==='FOLLOW_UP' ? previous || 'PRODUCT_INFO' : detected);
  if (intent==='IGNORE' || (channel==='comment' && intent==='GREETING')) return '';
  const product = context.product;
  const opening = plan?.opening ? plan.opening.replace(/[.!]?$/,'.') + ' ' : '';
  if (!product) {
    const names = context.names.slice(0,3).join(', ');
    return prefix + opening + (names ? `Mau tahu lebih lanjut tentang ${names}? Sebutkan produknya ya.` :
      'Produk apa yang ingin Anda lihat lebih lanjut? Sebutkan nama produknya ya.');
  }

  const {name,price,url}=product;
  const link = url ? ` ${url}` : '';
  switch (intent) {
  case 'PRICE':
    return prefix + opening + (price ? `Paket ${name} ${price.replace(/[.!]$/,'')}.` :
      `Untuk harga ${name}, rincian paket perlu dikonfirmasi.`) + (url?` Lihat detail produknya di${link}`:'');
  case 'SCHEDULE':
    return prefix + opening + `Untuk demo ${name}, jadwalnya perlu dikonfirmasi dulu. Kapan waktu yang cocok untuk Anda?` +
      (url?` Lihat produknya di${link}`:'');
  case 'DEMO':
    return prefix + opening + `Mau lihat alur ${name}? Bagian mana yang ingin Anda lihat saat demo?` +
      (url?` Lihat produknya di${link}`:'');
  case 'ORDER':
    return prefix + opening + `Untuk memulai dengan ${name}, ` +
      (url?`silakan cek pilihan paket di${link}`:'paket yang tersedia bisa dikonfirmasi dulu.');
  default:
    return prefix + opening + `Bagian mana dari ${name} yang ingin Anda ketahui, cara kerja, paket, atau demo?` +
      (url?` Lihat produknya di${link}`:'');
  }
}
