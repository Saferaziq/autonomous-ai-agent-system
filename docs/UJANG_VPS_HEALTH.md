# Konektor kesehatan VPS Ubuntu UJANG

Versi pertama hanya CLI operator untuk satu VPS yang dipilih Owner. Belum
terhubung ke chat atau ke worker produksi. Tidak menerima perintah shell,
login password, akses sudo, transfer file, atau kontrol deployment.

1. Owner verifikasi public host key Ed25519 lewat konsol penyedia VPS yang
   sudah dipercaya. Pasang key itu di file known_hosts privat dengan alias
   `ujang-approved-vps`. Jangan menerima key baru dari koneksi pertama.
2. Di server, Owner membuat akun non-admin khusus `ujang-health`, tanpa sudo
   dan login password. Pasang `ops/ujang-vps-report.sh` di lokasi milik admin
   yang tidak dapat diubah oleh akun health. Daftarkan public key khusus pada
   akun tersebut dengan opsi OpenSSH `restrict,command="/path/ujang-vps-report.sh"`
   sehingga key tidak punya shell interaktif atau port forwarding. Jangan
   gunakan key akun admin Ubuntu yang sudah ada.
3. Isi di lingkungan operator, bukan di repo: `UJANG_VPS_HOST`,
   `UJANG_VPS_PORT`, `UJANG_VPS_HEALTH_IDENTITY` (jalur key privat khusus), dan
   `UJANG_VPS_KNOWN_HOSTS` (jalur file pin). Jalur absolut tanpa spasi.
   Private key tidak dikirim lewat chat atau ke GitHub.
4. `node scripts/ujang-vps-health.mjs --check-config` tidak membuat koneksi.
   Setelah Owner mengizinkan uji live dan setup kedua sisi sudah diverifikasi,
   jalankan satu `--check`. Hasil hanya uptime, load, memori tersedia, dan
   pemakaian disk root. Tolak jika key server berubah; jangan matikan verifikasi.

Uji fixture bukan bukti VPS terhubung. Menggunakan VPS sebagai staging atau
worker merupakan tahap baru yang memerlukan isolasi data dan keputusan Owner.
Tidak ada kredensial backup, akses produksi, Kas, atau HRD pada konektor ini.
