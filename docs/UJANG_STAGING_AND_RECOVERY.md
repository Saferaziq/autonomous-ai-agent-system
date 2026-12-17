# Staging UJANG dan syarat pemulihan

Staging tahap ini adalah checkout Git lokal dengan data fixture dan
PostgreSQL in-memory. Ia bukan Vercel Preview dan bukan Supabase produksi.
Jangan arahkan fixture ke database asli, gunakan akun pelanggan, mengaktifkan
connector live, atau mengirim pesan. Tidak ada perubahan ke Kas dan HRD.

## Jalankan satu paket yang disetujui Owner

Ajukan paket dan SHA lewat Approval Center. Pastikan Owner menyetujui
revisi dan paket yang sama. Jalankan dari checkout bersih pada SHA itu.
Runner lokal memeriksa SHA dan menghilangkan variabel rahasia dari proses uji;
persetujuan Owner tetap dicatat melalui Approval Center, bukan dibuat oleh
runner. Siapkan dependensi uji lokal (PGlite versi 0.3.14 untuk worker).
Jalur ini menjalankan tes yang sudah ditentukan, tidak menerima perintah bebas.

```text
node scripts/ujang-staging.mjs worker_fixture <SHA-40-karakter> <audit-ujang-baru.jsonl>
```

Paket tersedia: `chat_smoke`, `connector_fixture`, `worker_fixture`.
Paket chat menjalankan kontrak UI; pemeriksaan visual peramban merupakan
tes terpisah. Audit mencatat revisi, paket, hasil, durasi, dan bukti worker
membuat satu draf lalu tidak menduplikasi pada putaran kedua. Tidak ada prompt
mentah, token, atau data pelanggan. Bukti staging bukan bukti bahwa worker
dan Gemini produksi sudah siap. Pembuatan/aktivasi agen atau skill secara
otonom belum dirilis. Sebelum fitur itu aktif, catat alasan bisnis, referensi
versi, keputusan, hasil uji, dan metrik sebelum/sesudah; jangan klaim dampak
bila belum diukur.

## Syarat rilis dan rollback

- Pastikan ada backup data UJANG yang baru, terenkripsi, dan terpisah dari Kas
  maupun HRD. Catat lingkup, waktu, checksum, dan tempat simpan privat. Jika
  ada lampiran di Storage, backup objeknya secara terpisah; dump Postgres
  tidak menyimpan konten objek.
- Verifikasi isi dan uji pemulihan ke lingkungan disposable, bukan produksi.
  Untuk project bersama, jangan menggunakan restore seluruh project sebagai
  jalan pintas. Scope restore harus terbukti hanya UJANG.
- Snapshot JSON pada dashboard hanya menyalin data yang sudah dimuat
  saat itu. Ia bukan backup basis data lengkap, tidak terenkripsi, dan checksum
  bukan bukti bahwa data bisa dipulihkan. Jangan masukkan snapshot asli,
  dump, atau secret ke Git atau chat.
- Catat revisi stabil sebelumnya untuk Vercel dan Cloudflare secara
  terpisah. Siapkan rollback aplikasi tanpa menimpa data baru; pemulihan data
  adalah tindakan terpisah atas persetujuan Owner.
- Jangan deploy jika backup belum lolos pemulihan. Uji Preview dan promosi
  produksi merupakan langkah berbeda. Deploy tidak dibuka oleh persetujuan uji.

Referensi: [Backup Supabase](https://supabase.com/docs/guides/platform/backups).
