# SB Stock

Aplikasi stok berbasis HTML dengan Google Spreadsheet sebagai database. Tidak perlu instalasi: buka `index.html` di Chrome atau Edge.

## Memasang

1. Unduh ZIP repo ini, ekstrak, lalu simpan foldernya di tempat tetap. Setelan tersimpan di browser, bukan di folder ini. Riwayat diambil dari tab `TEMP_LOGS` di spreadsheet.
2. Buka `index.html`, masuk ke **Pengaturan**, lalu ikuti **Cara menghubungkan**.
3. Tambahkan nama PIC di **Pengaturan**.

## Memperbarui

Khusus admin: buka **Pengaturan** dengan password. Pembaruan diperiksa otomatis, dan bila ada versi baru muncul tombol **Perbarui ke …**. Pertama kali, browser meminta memilih folder aplikasi. Berikutnya cukup menekan tombol dan mengizinkan.

Script di spreadsheet tidak ikut diperbarui. Bila perlu, peringatannya muncul di tempat yang sama beserta langkahnya.

## Merilis versi baru

1. Jalankan `node alat/rilis.mjs 1.1.0 "Catatan perubahan"`.
2. Commit, lalu push ke branch `main`. Versi baru terlihat admin saat membuka Pengaturan, paling lama sekitar 5 menit setelah push.

Bila script spreadsheet berubah, naikkan `VERSI` di `js/apps-script.js` dan `VERSI_SCRIPT` di `js/backend.js` sebelum merilis.

Jangan pernah menaruh alamat web app, kode akses, atau data spreadsheet di repo ini.
