# NexaFlow Solusi Digital · Klinik Bogor

Paket ini menambah landing page statis, kalkulator no-show, dan pembuat
draf permintaan audit. Tidak ada backend formulir, tracker, perubahan skema,
data pasien, atau perubahan pada worker. Kalkulasi berlangsung di browser.

## Struktur

- `public/klinik-bogor/index.html`: landing page dan formulir kontak bisnis.
- `styles.css`, `calculator.mjs`, `page.mjs`: aset di direktori yang sama.
- `tests/clinic-noshow.test.mjs`: unit test kalkulator dan validasi kontak.
- `test_clinic_noshow.py`: adapter untuk profil `python-test` NXA yang memakai
  discovery unittest dari root. Image test harus menyediakan Node.js 18+.

Jalankan dari root:
```sh
node --test tests/clinic-noshow.test.mjs
python3 -B -m unittest -v test_clinic_noshow
python3 -m http.server 8080 --bind 127.0.0.1 --directory public
```

Buka `http://127.0.0.1:8080/klinik-bogor/`. Contoh 20 janji/hari, 26 hari,
15% no-show, Rp250.000/janji menghasilkan 78 slot dan Rp19.500.000 per bulan.
Angka tersebut bukan klaim hasil penjualan atau pemulihan omzet.

## Worker VPS dan merge

Gunakan antrean NXA yang sudah ada (`nxa_dev_goals`), profil `python-test`,
dan goal JSON terlampir `goal-klinik-bogor.json` (isinya `summary`, `files`,
dan `auto_merge: true`). `files` berisi tepat enam file aplikasi dan tes.
Jangan jadikan installer, credential, atau perintah shell sebagai isi Goal.
Jangan jalankan di repo Kas atau HRD. Pertahankan Docker worker yang sekarang
dan gunakan checkout NXA `/opt/nexaflow-workspace`. Tidak perlu perubahan
systemd, sandbox, DB, atau akses root.

Pastikan image Docker yang sudah ditetapkan menyediakan Python dan Node
agar tes kalkulator tidak terlewat. Jika tidak, job harus gagal tanpa merge.
Verifikasi ID job menunjukkan `COMPLETED`, profil tes exit 0 dan tiga tes
adapter benar-benar berjalan, serta SHA kandidat masuk riwayat `main` VPS.
Jika `merge_pending`, rekonsiliasi job yang sama; jangan kirim duplikat.
Merge VPS bukan deploy web dan tidak otomatis berarti GitHub main berubah.
Biarkan worker melakukan fast-forward terverifikasi; jangan force-push.
Rollback dengan revert commit modul setelah review, bukan reset main.

## Sebelum membuka halaman ke publik

Tetapkan nomor WhatsApp **bisnis NexaFlow yang disetujui** (format 628…,
angka saja) di atribut `data-business-whatsapp` pada elemen body. Jika
kosong, halaman hanya membuat/menyalin draf secara lokal. Jika terisi,
tautan membuka draf di WhatsApp sesudah pengunjung memilih untuk membukanya;
tidak ada pesan yang dikirim otomatis. Jangan memasang tujuan dummy. Pastikan
harga yang ditampilkan masih sesuai paket. Layani dari HTTPS. Jangan
publikasikan testimoni, persentase peningkatan, atau kelangkaan tanpa bukti.
