# Konektor dan jalur uji UJANG

Tujuan: menaikkan omzet NexaFlow Digital Solution. Tool berikut tidak
mengubah produk, kode inti, kredensial, izin, atau data Kas/HRD.

| Jalur | Kemampuan | Batas |
|---|---|---|
| Web Search | Riset publik dari chat | Sumber perlu dicek; hasil bukan bukti eksekusi penjualan |
| Marketing Brief | Susun draf internal | Tidak menyimpan/mengirim ke luar |
| Task Summary | Hitung tugas UJANG milik Owner | Tidak mengeluarkan nama, isi, atau data pelanggan |
| Google Analytics 4 | Total sesi dan pengguna aktif untuk 7, 14, atau 30 hari terakhir, sampai kemarin | Satu properti NexaFlow tertentu, baca saja |
| Gmail | Jalur persetujuan Workspace dan metadata | Izin akun serta uji akses nyata terpisah |
| WhatsApp Business | Jalur webhook resmi untuk pesan masuk | Butuh akun bisnis, konfigurasi dan uji webhook; tidak mengirim otomatis |
| Telegram | Pemeriksaan akun, arsip bot lama baca saja | Bukan bukti akses pesan atau izin menjalankan akun; tidak mengirim otomatis |
| Instagram Professional, Facebook Pages, LinkedIn, TikTok | Belum ada adapter resmi dalam jalur baru | Formulir/token bukan bukti terhubung |

## Siapkan Google Analytics 4

Ikuti [panduan Google Analytics Data API](https://developers.google.com/analytics/devguides/reporting/data/v1/quickstart).
Aktifkan Analytics Data API dan beri identitas khusus akses **Viewer hanya di
properti GA4 NexaFlow**. Jangan menggunakan identitas dengan akses seluruh
kumpulan properti atau scope administrasi. Pada lingkungan pengujian yang
disetujui, simpan `UJANG_GA4_PROPERTY_ID`,
`UJANG_GA4_SERVICE_ACCOUNT_EMAIL`, dan `UJANG_GA4_PRIVATE_KEY` di Secret
server. Jangan menaruh kunci privat di chat, browser, atau Git. Adapter hanya
meminta scope `analytics.readonly` dan tidak menerima properti arbitrer dari
model. Gunakan penerbitan kredensial berumur pendek bila infrastruktur
mendukung; rotasi/hapus kunci yang sudah tidak diperlukan.

Setelah disiapkan, minta di chat AUTO: "Tampilkan sesi dan pengguna aktif
situs NexaFlow selama 7 hari terakhir". Catat keberhasilan hanya jika report
resmi memberi hasil valid. `CONFIGURED_NOT_TESTED` berbeda dari `VERIFIED`;
`NO_DATA` tidak boleh diubah menjadi angka perkiraan.

## Persetujuan pengujian terisolasi

Di Approval Center pilih satu paket uji (chat lokal, fixture konektor, atau
fixture worker), isi SHA Git 40 karakter, lalu ajukan. Owner meninjau dan
menyetujui rencana masing-masing. Backend menyimpan persetujuan terikat
paket, SHA, lingkungan `development_isolated`, kedaluwarsa, dan satu kali
penggunaan. Permintaan tidak menerima perintah shell, URL, kredensial,
target produksi, atau cabang bebas. Jalur pembacaan izin hanya mencatat
`AUTHORIZED_NOT_RUN`; bukan executor.

Jalankan paket yang cocok dari checkout Development terisolasi dengan
fixture dan catat hasil. Jangan pakai database produksi atau rahasia hidup
untuk fixture. Persetujuan uji bukan persetujuan deploy atau pengiriman
pesan. Kode/file inti, policy, Owner/STOP, Kas, dan HRD tetap terpisah.
