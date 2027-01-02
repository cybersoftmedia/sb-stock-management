# SB Stock

Aplikasi stok berbasis HTML dengan Google Spreadsheet sebagai database. Tidak perlu instalasi: buka `index.html` di Chrome atau Edge.

## Memasang

1. Unduh ZIP repo ini, ekstrak, lalu simpan foldernya di tempat tetap. Setelan tersimpan di browser, bukan di folder ini. Riwayat diambil dari tab `TEMP_LOGS` di spreadsheet.
2. Buka `index.html`. Aplikasi mulai dalam **Mode Testing** (simulasi, ada pita kuning di atas). Masuk ke **Pengaturan**, lalu ikuti **Cara menghubungkan**. Mode Testing dan Mode Produksi memakai spreadsheet yang berbeda dan bisa diganti kapan saja di Pengaturan.
3. Tambahkan nama PIC di **Pengaturan**.

## Barang Masuk

1. Isi tab **Barang Masuk** di spreadsheet: SKU dan stok masuk, serta kode baru dan harga baru bila berubah. Nama, kode lama, harga lama, dan stok lama terisi sendiri bila SKU ada di tab Stock.
2. Karyawan menghitung barang, lalu mencentang yang cocok di menu **Barang Masuk**.
3. Admin menekan **Gabungkan ke Stock**. Hanya baris yang sudah dicek dan belum digabungkan yang diproses.
4. Setelah diperiksa, admin menekan **Kosongkan Barang Masuk**.

## Aksi cepat di Stock

Centang beberapa barang di menu **Stock**, lalu pilih **Tambah Luna** atau **Update Luna** untuk mengubah statusnya (Sudah atau Belum), atau **Masukkan ke Barang Kosong**. Paling banyak 150 barang sekali simpan. Centang ini terpisah dari jumlah Terjual, dan stok tidak berubah.

**TAMBAH LUNA** berarti barang sudah diinput ke Luna POS. **UPDATE LUNA** berarti perubahan terakhirnya sudah diperbarui di Luna POS. Status ini otomatis kembali Belum bila nama, SKU, kode, atau harga berubah, atau stok toko bertambah.

## Barcode dan scanner

Setiap barang di menu **Stock** yang SKU-nya terisi punya barcode berisi **SKU** itu. Tekan **Barcode** di samping SKU, pilih **Salin gambar**, lalu tempel di label. Bila SKU diganti, cetak ulang labelnya, karena label lama tidak akan dikenali lagi.

Satu kali scan menambah **Terjual** sebanyak 1, sama seperti menekan **+**. Barang baru tersimpan setelah **Periksa dan simpan**. Cara memasang dan mencoba scanner ada di **Pengaturan › Barcode scanner**.

## Barang Kosong

Menu **Barang Kosong** hanya menampilkan isi tab dengan nama yang sama. Status dibeli atau belum diubah di kolom **SUDAH BELI** pada spreadsheet, dan barisnya otomatis kuning bila sudah dibeli. **SARAN ORDER** terisi sendiri dari **STOK MINIMAL** di tab Stock dikurangi stok rumah dan stok toko saat ini, dan hanya sebagai rekomendasi.

## Notes

Admin menulis tugas di kolom **CATATAN** pada tab **Notes**. Tanggal tampil terisi hari ini dan bisa diganti ke tanggal nanti. Lonceng di kanan atas menampilkan jumlah catatan yang belum selesai. Karyawan membalas satu kali lewat menu **Notes**, dan balasannya masuk ke baris yang sama.

## Memperbarui

Khusus admin: buka **Pengaturan** dengan password. Pembaruan diperiksa otomatis, dan bila ada versi baru muncul tombol **Perbarui ke …**. Pertama kali, browser meminta memilih folder aplikasi. Berikutnya cukup menekan tombol dan mengizinkan.

Script di spreadsheet tidak ikut diperbarui. Bila perlu, peringatannya muncul di tempat yang sama beserta langkahnya.

## Merilis versi baru

1. Jalankan `node alat/rilis.mjs 1.1.0 "Catatan perubahan"`.
2. Commit, lalu push ke branch `master`. Versi baru terlihat admin saat membuka Pengaturan, paling lama sekitar 5 menit setelah push.

Bila script spreadsheet berubah, naikkan `VERSI` di `js/apps-script.js` dan `VERSI_SCRIPT` di `js/backend.js` sebelum merilis.

Jangan pernah menaruh alamat web app, kode akses, atau data spreadsheet di repo ini.
