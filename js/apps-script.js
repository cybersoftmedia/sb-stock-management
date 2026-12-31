/* Isi script untuk Google Apps Script. Disalin lewat tombol "Salin script" di Pengaturan.
   Jangan memakai tanda backtick atau dolar-kurawal di dalam script ini. */
window.APPS_SCRIPT = String.raw`/** SB Stock - penghubung aplikasi dengan spreadsheet ini. */
const TAB = { stock: 'Stock', custom: 'Stok Custom', keluar: 'Barang Keluar', kosong: 'Barang Kosong', turnover: 'Turnover', baru: 'Barang Baru', masuk: 'Barang Masuk', notes: 'Notes', log: 'TEMP_LOGS' };
const STATUS = ['PUBLISH', 'PENDING REVIEW', 'DIHAPUS'];
const KOLOM = { tgl: 1, toko: 2, sku: 3, nama: 4, kode: 5, harga: 6, rumah: 7, stok: 8, min: 9, status: 10, id: 11, luna: 12, label: 13, update: 14 };
const VERSI = 19; // samakan dengan VERSI_SCRIPT di js/backend.js
const LEBAR = 14; // jumlah kolom tab Stock dan Stok Custom yang dipakai aplikasi
const JUDUL_TAMBAHAN = ['STOK MINIMAL', 'STATUS', 'ID', 'TAMBAH LUNA', 'CEK LABEL', 'UPDATE LUNA'], SUDAH_BELUM = ['Sudah', 'Belum'];
const JUDUL_LAMA = { 'IS LUNA': 'TAMBAH LUNA', 'IS UPDATE LUNA': 'UPDATE LUNA', 'IS LABELED': 'CEK LABEL' }; // nama kolom sebelum versi 19
const JUDUL_MASUK = ['SKU', 'NAMA BARANG', 'KODE LAMA', 'HARGA LAMA', 'STOK LAMA', 'KODE BARU', 'HARGA BARU', 'STOK MASUK', 'SUDAH CEK', 'SUDAH UPDATE'];
const MASUK = { kodeBaru: 6, cek: 9, update: 10 }; // nomor kolom di tab Barang Masuk
const JUDUL_NOTES = ['CATATAN', 'UNTUK', 'MULAI TAMPIL', 'STATUS', 'BALASAN', 'PIC', 'WAKTU SELESAI'];
const KOSONG = { stok: 8, saran: 9, pic: 10, beli: 11 }; // nomor kolom di tab Barang Kosong
const JUDUL_KOSONG = 'SARAN ORDER', JUDUL_BELI = 'SUDAH BELI', KUNING = '#ffff00';
const MAKS_MASUK = 150; // baris Barang Masuk per kiriman, samakan dengan js/app.js
const MAKS_CEPAT = 150; // barang per aksi cepat di menu Stock, samakan dengan js/app.js
const ZONA_TOKO = 'Asia/Jakarta'; // WITA: Asia/Makassar, WIT: Asia/Jayapura
const BATAS_KOREKSI = 7; // hari
const FMT_TGL = 'd mmm yyyy', FMT_RP = '"Rp"#,##0';
const FMT_LOG = ['dd-mm-yyyy hh:mm', '@', '@', '@', '@', '@', '@'];

/* ---------- Menu dan persiapan ---------- */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('SB Stock')
    .addItem('Siapkan spreadsheet', 'menuSiapkan')
    .addItem('Lihat kode akses', 'menuKode')
    .addItem('Ganti kode akses', 'menuGantiKode')
    .addToUi();
}
function menuSiapkan() { SpreadsheetApp.getUi().alert(siapkan()); }
function menuKode() { SpreadsheetApp.getUi().alert('Kode akses: ' + kodeAkses_()); }
function menuGantiKode() {
  PropertiesService.getScriptProperties().deleteProperty('KODE');
  SpreadsheetApp.getUi().alert('Kode akses baru: ' + kodeAkses_() + '\n\nMasukkan kode ini di Pengaturan pada setiap komputer.');
}

/** Jalankan satu kali. Aman dijalankan ulang: kolom yang sudah ada tidak dibuat lagi. */
function siapkan() {
  return kunci_(function () {
    // Versi lama menambahkan kolom PIC di Stock. PIC cukup dicatat di Barang Keluar dan log.
    if (tab_('stock').getRange(1, 9, 1, 3).getDisplayValues()[0].join('|') === 'STATUS|PIC|ID') tab_('stock').deleteColumn(10);
    gantiJudulLama_(); // harus sebelum sisipKolom_, supaya kolomnya tidak dibuat dua kali
    sisipKolom_(tab_('stock'), KOLOM.min, ['STOK MINIMAL']);
    sisipKolom_(tab_('stock'), KOLOM.status, ['STATUS', 'ID']);
    sisipKolom_(tab_('stock'), KOLOM.luna, ['TAMBAH LUNA', 'CEK LABEL']);
    if (SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TAB.custom)) sisipKolom_(tab_('custom'), KOLOM.min, ['STOK MINIMAL']);
    // Barang yang sudah ada dianggap sudah sesuai di Luna. Hanya diisi saat kolomnya baru dibuat.
    ['stock', 'custom'].forEach(function (k) {
      if (!SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TAB[k]) || !sisipKolom_(tab_(k), KOLOM.update, ['UPDATE LUNA'])) return;
      const v = isiTab_(k);
      if (v.length) tab_(k).getRange(2, KOLOM.update, v.length, 1).setValues(v.map(function (r) { return [r[3] === '' ? '' : 'Sudah']; }));
    });
    sisipKolom_(tab_('keluar'), 9, ['QTY', 'PIC', 'ID']);
    siapkanCustom_();
    siapkanMasuk_();
    siapkanKosong_();
    const judul = tab_('turnover').getRange(1, 5);
    if (judul.getValue() === '') judul.setValue('ID TRANSAKSI');
    if (judul.getValue() !== 'ID TRANSAKSI') throw new Error('Kolom E di tab Turnover sudah terisi. Kosongkan dulu kolom itu.');
    lengkapiStok_();
    awalSudah_();
    ['stock', 'custom'].forEach(function (k) {
      const sh = tab_(k), n = sh.getMaxRows() - 1;
      sh.getRange(1, KOLOM.min).setNote('Isi sendiri: jumlah paling sedikit yang harus ada, stok rumah dan toko digabung. Dipakai untuk saran order di menu Barang Kosong. Boleh dikosongkan.');
      // Pilihan STATUS bisa ikut tersalin saat kolomnya disisipkan, jadi diganti dengan aturan angka.
      sh.getRange(2, KOLOM.min, n, 1).setNumberFormat('0').setDataValidation(SpreadsheetApp.newDataValidation().requireNumberGreaterThanOrEqualTo(0).setAllowInvalid(false).build());
      sh.getRange(2, KOLOM.status, n, 1).setDataValidation(pilihan_(STATUS));
      sh.getRange(2, KOLOM.luna, n, 3).setDataValidation(pilihan_(SUDAH_BELUM));
      sh.getRange(1, KOLOM.update).setNote('Belum: perubahan barang ini belum diperbarui di Luna POS. Otomatis menjadi Belum bila nama, SKU, kode, atau harga berubah, atau stok toko bertambah.');
    });
    gabungLogLama_();
    siapkanNotes_();
    const pesan = 'Spreadsheet siap.\nTanggal hari ini: ' + Utilities.formatDate(new Date(), ZONA_TOKO, 'dd-MM-yyyy HH:mm') + '\nKode akses: ' + kodeAkses_();
    Logger.log(pesan);
    return pesan;
  });
}

function pilihan_(isi) { return SpreadsheetApp.newDataValidation().requireValueInList(isi, true).setAllowInvalid(false).build(); }

/** Mengganti judul kolom lama di tempatnya. Isi kolomnya tidak disentuh. */
function gantiJudulLama_() {
  ['stock', 'custom'].forEach(function (k) {
    const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TAB[k]);
    if (!sh) return;
    sh.getRange(1, 1, 1, sh.getMaxColumns()).getDisplayValues()[0].forEach(function (j, i) {
      if (!Object.prototype.hasOwnProperty.call(JUDUL_LAMA, j)) return;
      sh.getRange(1, i + 1).setValue(JUDUL_LAMA[j]);
      sh.setColumnWidth(i + 1, 130);
    });
  });
}

function sisipKolom_(sh, mulai, judul) {
  const n = judul.length, kurang = mulai + n - 1 - sh.getMaxColumns(), diUjung = mulai > sh.getMaxColumns();
  if (kurang > 0) sh.insertColumnsAfter(sh.getMaxColumns(), kurang);
  if (sh.getRange(1, mulai, 1, n).getDisplayValues()[0].join('|') === judul.join('|')) return false;
  if (!diUjung) sh.insertColumnsBefore(mulai, n);
  const baris = sh.getMaxRows();
  // Format disalin dari kolom STOK TOKO, jadi garis dan baris biru ikut menyambung.
  sh.getRange(1, 8, baris, 1).copyTo(sh.getRange(1, mulai, baris, n), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  sh.getRange(1, mulai, 1, n).setValues([judul]);
  judul.forEach(function (j, i) { sh.setColumnWidth(mulai + i, j === 'STATUS' || j === 'STOK MINIMAL' || j === 'TAMBAH LUNA' || j === 'UPDATE LUNA' || j === 'CEK LABEL' ? 130 : j === 'PIC' || j === JUDUL_KOSONG || j === JUDUL_BELI ? 110 : 80); });
  return true;
}

/** Tab untuk barang yang dijual sebelum terdaftar. Susunan kolomnya sama persis dengan Stock. */
function siapkanCustom_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet(), stock = tab_('stock');
  if (ss.getSheetByName(TAB.custom)) return;
  const sh = ss.insertSheet(TAB.custom, stock.getIndex());
  stock.getRange(1, 1, 1, LEBAR).copyTo(sh.getRange(1, 1, 1, LEBAR));
  if (stock.getMaxRows() > 1) stock.getRange(2, 1, 1, LEBAR).copyTo(sh.getRange(2, 1, sh.getMaxRows() - 1, LEBAR), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  for (let i = 1; i <= LEBAR; i++) sh.setColumnWidth(i, stock.getColumnWidth(i));
  sh.setFrozenRows(1);
}

/** Pemasangan pertama: barang yang sudah ada di Stock dianggap sudah di Luna dan sudah berlabel. Hanya berjalan satu kali. */
function awalSudah_() {
  const p = PropertiesService.getScriptProperties();
  if (p.getProperty('AWAL_SUDAH')) return;
  const v = isiTab_('stock');
  if (v.length) tab_('stock').getRange(2, KOLOM.luna, v.length, 2).setValues(v.map(function (r) { return r[3] === '' ? [r[11], r[12]] : ['Sudah', 'Sudah']; }));
  p.setProperty('AWAL_SUDAH', '1');
}

function judulMasuk_(sh) { return sh.getRange(1, 1, 1, JUDUL_MASUK.length).getDisplayValues()[0].join('|'); }
/** Menyusun ulang kolom menurut judulnya: versi lama belum punya KODE LAMA dan KODE BARU. Semua isian ikut pindah ke kolom yang benar. */
function susunMasuk_(sh) {
  const lebar = sh.getLastColumn(), akhir = sh.getLastRow(), v = sh.getRange(1, 1, akhir, lebar).getValues();
  const judul = v[0].map(function (j) { j = String(j).trim().toUpperCase(); return j === 'KODE' ? 'KODE LAMA' : j; });
  const asing = judul.filter(function (j, i) { return (j === '' ? v.some(function (r) { return r[i] !== ''; }) : JUDUL_MASUK.indexOf(j) < 0) || (j && judul.indexOf(j) !== i); });
  const kurang = JUDUL_MASUK.filter(function (j) { return j !== 'KODE BARU' && judul.indexOf(j) < 0; });
  if (asing.length || kurang.length) return; // tidak dikenali: dibiarkan, lalu ditolak dengan pesan yang jelas
  const kolom = Math.max(lebar, JUDUL_MASUK.length), semua = sh.getRange(1, 1, sh.getMaxRows(), JUDUL_MASUK.length);
  semua.clearDataValidations();
  const isi = v.map(function (r, no) {
    return Array.from({ length: kolom }, function (_, i) { const k = judul.indexOf(JUDUL_MASUK[i]); return i >= JUDUL_MASUK.length ? '' : no === 0 ? JUDUL_MASUK[i] : k < 0 ? '' : r[k]; });
  });
  sh.getRange(1, 1, 1, 1).copyTo(sh.getRange(1, 1, 1, kolom), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  if (akhir > 1) formatMasuk_(sh, akhir - 1);
  sh.getRange(1, 1, akhir, kolom).setValues(isi);
}
function formatMasuk_(sh, baris) {
  [['@', 3], [FMT_RP, 1], ['0', 1], ['@', 1], [FMT_RP, 1], ['0', 1], ['@', 2]].reduce(function (k, f) { sh.getRange(2, k, baris, f[1]).setNumberFormat(f[0]); return k + f[1]; }, 1);
}
function siapkanMasuk_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet(), n = JUDUL_MASUK.length;
  let sh = ss.getSheetByName(TAB.masuk);
  if (!sh) {
    sh = ss.insertSheet(TAB.masuk, tab_('custom').getIndex());
    tab_('stock').getRange(1, 1).copyTo(sh.getRange(1, 1, 1, n), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
    sh.getRange(1, 1, 1, n).setNumberFormat('@').setValues([JUDUL_MASUK]);
    sh.setFrozenRows(1);
  }
  if (judulMasuk_(sh) !== JUDUL_MASUK.join('|')) susunMasuk_(sh);
  if (judulMasuk_(sh) !== JUDUL_MASUK.join('|')) throw new Error('Judul kolom di tab Barang Masuk berbeda. Seharusnya: ' + JUDUL_MASUK.join(', ') + '.');
  const baris = sh.getMaxRows() - 1;
  sh.getRange(1, 1, 1, n).setNotes([['Ketik SKU. Bila sudah ada di tab Stock, nama, kode, harga lama, dan stok lama terisi sendiri.', 'Isi sendiri hanya untuk barang baru.', 'Terisi sendiri.', 'Terisi sendiri.', 'Terisi sendiri.', 'Isi sendiri. Kosongkan bila kodenya tetap. Wajib untuk barang baru.', 'Isi sendiri. Kosongkan bila harganya tetap. Wajib untuk barang baru.', 'Isi sendiri: jumlah yang datang.', 'Dicentang lewat menu Barang Masuk di SB Stock.', 'Terisi sendiri setelah digabungkan ke Stock.']]);
  [130, 380, 100, 120, 100, 110, 120, 110, 110, 130].forEach(function (w, i) { sh.setColumnWidth(i + 1, w); });
  formatMasuk_(sh, baris);
  sh.getRange(2, MASUK.kodeBaru, baris, 1).clearDataValidations();
  sh.getRange(2, MASUK.cek, baris, 2).setDataValidation(pilihan_(SUDAH_BELUM));
}

function judulNotes_(sh) { return sh.getRange(1, 1, 1, JUDUL_NOTES.length).getDisplayValues()[0].join('|'); }
/** Tugas singkat dari admin. Admin mengisi CATATAN; balasan dan statusnya diisi lewat SB Stock. */
function siapkanNotes_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet(), n = JUDUL_NOTES.length;
  let sh = ss.getSheetByName(TAB.notes);
  if (!sh) sh = ss.insertSheet(TAB.notes, tab_('masuk').getIndex());
  if (sh.getLastRow() === 0) {
    tab_('stock').getRange(1, 1).copyTo(sh.getRange(1, 1, 1, n), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
    sh.getRange(1, 1, 1, n).setNumberFormat('@').setValues([JUDUL_NOTES]);
    sh.setFrozenRows(1);
  }
  if (judulNotes_(sh) !== JUDUL_NOTES.join('|')) throw new Error('Tab Notes sudah dipakai untuk hal lain. Ganti dulu nama tab itu, lalu jalankan siapkan lagi.');
  const baris = sh.getMaxRows() - 1;
  sh.getRange(1, 1, 1, n).setNotes([['Tulis tugasnya di sini. Untuk tugas baru, pakai baris baru.', 'Boleh dikosongkan bila untuk semua karyawan.', 'Terisi hari ini. Ganti dengan tanggal lain bila tugasnya baru boleh tampil nanti.', 'Terisi sendiri. Ubah kembali ke Belum bila tugasnya harus dikerjakan ulang.', 'Diisi karyawan lewat SB Stock.', 'Terisi sendiri.', 'Terisi sendiri.']]);
  [420, 120, 130, 100, 360, 100, 150].forEach(function (w, i) { sh.setColumnWidth(i + 1, w); });
  ['@', '@', FMT_TGL, '@', '@', '@', 'dd-mm-yyyy hh:mm'].forEach(function (f, i) { sh.getRange(2, i + 1, baris, 1).setNumberFormat(f); });
  sh.getRange(2, 1, baris, n).setVerticalAlignment('top').setWrap(true);
  sh.getRange(2, 3, baris, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(false).build());
  sh.getRange(2, 4, baris, 1).setDataValidation(pilihan_(['Belum', 'Selesai']));
}
/** Catatan yang baru diketik langsung mendapat tanggal hari ini dan status Belum. */
function editNotes_(r) {
  const sh = r.getSheet(), atas = Math.max(2, r.getRow()), n = Math.min(r.getRow() + r.getNumRows() - 1, sh.getLastRow()) - atas + 1;
  if (n < 1 || r.getColumn() > 1 || judulNotes_(sh) !== JUDUL_NOTES.join('|')) return;
  sh.getRange(atas, 1, n, 4).getValues().forEach(function (x, i) {
    if (String(x[0]).trim() === '') return;
    if (x[2] === '') sh.getRange(atas + i, 3).setValue(hariIni_());
    if (x[3] === '') sh.getRange(atas + i, 4).setValue('Belum');
  });
}

/** Menambah SARAN ORDER di kanan STOK TOKO dan SUDAH BELI di kanan nama PIC. Kolom lain hanya bergeser.
    Pemasangan pertama: baris berlatar kuning dianggap sudah dibeli. Hanya satu kali; setelah itu yang berlaku isi kolomnya. */
function siapkanKosong_() {
  const sh = tab_('kosong'), p = PropertiesService.getScriptProperties(), awal = !p.getProperty('AWAL_AMBIL');
  if (sh.getRange(1, KOSONG.saran).getDisplayValue() !== JUDUL_KOSONG) {
    const lama = sh.getRange(1, KOSONG.beli - 1);
    if (lama.getDisplayValue() === 'SUDAH AMBIL') lama.setValue(JUDUL_BELI); // nama kolom sebelum versi 15
    sisipKolom_(sh, KOSONG.beli - 1, [JUDUL_BELI]);
    sisipKolom_(sh, KOSONG.saran, [JUDUL_KOSONG]);
  }
  const baris = sh.getMaxRows() - 1, sel = sh.getRange(2, KOSONG.beli, baris, 1), nama = sh.getRange(2, 4, baris, 1).getValues();
  const warna = sh.getRange(2, 1, baris, 4).getBackgrounds();
  const isi = sel.getValues().map(function (r, i) {
    if (nama[i][0] === '') return [r[0]];
    return [awal && warna[i].some(kuning_) ? 'Sudah' : rapiYa_(r[0])];
  });
  sel.setNumberFormat('@').setValues(isi);
  sel.setDataValidation(pilihan_(SUDAH_BELUM));
  sh.getRange(1, KOSONG.saran).setNote('Terisi sendiri: stok minimal dikurangi stok total (rumah + toko) di tab Stock. 0 berarti stoknya cukup. Kosong bila stok minimal belum diisi.');
  p.setProperty('AWAL_AMBIL', '1');
  // Baris yang sudah dibeli tetapi belum kuning ikut dikuningkan. Warna yang sudah ada tidak dihapus di sini.
  warnaiBeli_(sh, 2, isi.map(function (r, i) { return nama[i][0] !== '' && r[0] === 'Sudah' && !warna[i].some(kuning_) ? true : null; }));
  segarkanSaran_();
}
/** Sudah dibeli (true): satu baris penuh kuning. Belum (false): hanya warna kuningnya yang dihapus, warna lain dibiarkan.
    sudah berisi satu nilai per baris mulai dari atas; null berarti baris itu tidak disentuh. */
function warnaiBeli_(sh, atas, sudah) {
  if (!sudah.some(function (x) { return x !== null; })) return;
  const r = sh.getRange(atas, 1, sudah.length, sh.getMaxColumns());
  r.setBackgrounds(r.getBackgrounds().map(function (w, i) {
    return sudah[i] === null ? w : w.map(function (x) { return sudah[i] ? KUNING : kuning_(x) ? null : x; });
  }));
}

/** Mengisi SARAN ORDER untuk semua baris yang belum dibeli: stok minimal dikurangi stok total (rumah + toko).
    Barang yang sama bisa tercatat di beberapa tanggal, jadi angkanya hanya di catatan terbaru supaya tidak terbeli dua kali.
    Baris yang sudah dibeli dibiarkan, supaya angka saat dibeli tetap terlihat. */
function segarkanSaran_() {
  const sh = tab_('kosong'), n = sh.getLastRow() - 1;
  if (n < 1 || sh.getRange(1, KOSONG.saran).getDisplayValue() !== JUDUL_KOSONG) return;
  const peta = {}, pasang = function (k, r) { peta[k] = peta[k] === undefined || peta[k] === r ? r : null; }; // null: dipakai lebih dari satu barang
  isiTab_('stock').concat(isiTab_('custom')).forEach(function (r) {
    if (r[3] === '' || rapiStatus_(r[9]) === 'DIHAPUS') return;
    const sku = rapiSku_(r[2]), nama = rapiNama_(r[3]);
    pasang('dua|' + sku + '|' + nama, r); pasang('nama|' + nama, r);
    if (sku) pasang('sku|' + sku, r);
  });
  const v = sh.getRange(2, 1, n, KOSONG.beli).getValues(), sudah = {}, hasil = [];
  let beda = false;
  for (let i = n - 1; i >= 0; i--) {
    const x = v[i], lama = x[KOSONG.saran - 1], sku = rapiSku_(x[2]), nama = rapiNama_(x[3]);
    let isi = lama;
    if (x[3] !== '' && rapiYa_(x[KOSONG.beli - 1]) !== 'Sudah') {
      const r = peta['dua|' + sku + '|' + nama] || (sku && peta['sku|' + sku]) || peta['nama|' + nama];
      if (!r || typeof r[8] !== 'number') isi = '';
      else if (sudah[r[10]]) isi = 'Lihat ' + sudah[r[10]];
      else { isi = Math.max(0, r[8] - (Number(r[6]) || 0) - (Number(r[7]) || 0)); sudah[r[10]] = x[0] instanceof Date ? tglTeks_(x[0]) : String(x[0]) || 'baris ' + (i + 2); }
    }
    if (isi !== lama) beda = true;
    hasil[i] = [isi];
  }
  if (beda) sh.getRange(2, KOSONG.saran, n, 1).setNumberFormat('0').setValues(hasil);
}
/** Dipanggil saat aplikasi mengambil stok, jadi penjualan tidak perlu menunggu. Hanya bekerja bila stoknya berubah. */
function saranBilaBerubah_(sidik) {
  sidik = VERSI + ' ' + sidik; // rumusnya bisa berubah di versi baru
  const p = PropertiesService.getScriptProperties();
  if (p.getProperty('SIDIK_SARAN') === sidik) return;
  const l = LockService.getScriptLock();
  if (!l.tryLock(500)) return; // ada yang sedang menyimpan, dicoba lagi pada pengambilan berikutnya
  try { segarkanSaran_(); SpreadsheetApp.flush(); p.setProperty('SIDIK_SARAN', sidik); }
  catch (e) { Logger.log(e); } // saran tidak boleh menggagalkan data stok
  finally { l.releaseLock(); }
}
/** Mengubah SUDAH BELI mengatur warna barisnya. Perubahan pada barang atau tanggal menghitung ulang sarannya. */
function editKosong_(r) {
  const sh = r.getSheet(), dari = r.getColumn(), sampai = dari + r.getNumColumns() - 1;
  const atas = Math.max(2, r.getRow()), n = Math.min(r.getRow() + r.getNumRows() - 1, sh.getLastRow()) - atas + 1;
  if (n < 1 || dari > KOSONG.beli || sh.getRange(1, KOSONG.beli).getDisplayValue() !== JUDUL_BELI) return;
  if (sampai >= KOSONG.beli) warnaiBeli_(sh, atas, sh.getRange(atas, 1, n, KOSONG.beli).getValues().map(function (x) {
    return x[3] === '' ? null : rapiYa_(x[KOSONG.beli - 1]) === 'Sudah';
  }));
  segarkanSaran_();
}
/** Kuning terang, termasuk yang sedikit berbeda. Oranye, krem, dan putih tidak termasuk. */
function kuning_(w) {
  const m = /^#(..)(..)(..)$/.exec(String(w).toLowerCase());
  return !!m && parseInt(m[1], 16) >= 240 && parseInt(m[2], 16) >= 230 && parseInt(m[3], 16) <= 130;
}

/** Tab log dengan nama lama bisa muncul lagi bila deployment lama masih dipakai. Catatannya dipindah dulu, baru tabnya dihapus. */
function gabungLogLama_() {
  const sh = log_(), ss = SpreadsheetApp.getActiveSpreadsheet(), lama = ss.getSheetByName('TEMP_PREFIX_LOG');
  if (!lama) return;
  const n = lama.getLastRow() - 1, akhir = sh.getLastRow(), ada = {};
  if (n > 0) {
    const kini = akhir > 1 ? sh.getRange(2, 1, akhir - 1, 7).getValues() : [];
    kini.forEach(function (r) { ada[r[4]] = true; });
    const pindah = lama.getRange(2, 1, n, 7).getValues().filter(function (r) { return r.join('') !== '' && !ada[r[4]]; });
    if (pindah.length) {
      // Diurutkan menurut waktu, karena koreksi harus berada di bawah penjualannya.
      const semua = kini.concat(pindah).map(function (r, i) { return { r: r, i: i, t: r[0] instanceof Date ? r[0].getTime() : 0 }; });
      semua.sort(function (a, b) { return a.t && b.t ? a.t - b.t || a.i - b.i : a.i - b.i; });
      if (semua.length + 1 > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), semua.length + 1 - sh.getMaxRows());
      sh.getRange(2, 1, semua.length, 7).setNumberFormats(semua.map(function () { return FMT_LOG; })).setValues(semua.map(function (x) { return x.r; }));
      SpreadsheetApp.flush();
    }
  }
  ss.deleteSheet(lama);
}

/** Berjalan setiap kali sel diedit langsung di spreadsheet. */
function onEdit(e) {
  const nama = e.range.getSheet().getName();
  if (nama === TAB.masuk) editMasuk_(e.range);
  else if (nama === TAB.notes) editNotes_(e.range);
  else if (nama === TAB.kosong) editKosong_(e.range);
  else if (nama === TAB.stock || nama === TAB.custom) {
    editStok_(e);
    if (susunanStok_() && e.range.getColumn() <= KOLOM.status && e.range.getColumn() + e.range.getNumColumns() - 1 >= KOLOM.sku) segarkanSaran_();
  }
}

/** Label harga perlu dicetak lagi dan Luna perlu diperbarui bila stok ditambah atau isi labelnya (SKU, nama, kode, harga) berubah langsung di spreadsheet.
    Berlaku juga saat menempel banyak sel sekaligus, kecuali kolom statusnya ikut ditempel. */
function editStok_(e) {
  const r = e.range, sh = r.getSheet(), dari = r.getColumn(), sampai = dari + r.getNumColumns() - 1;
  const atas = Math.max(2, r.getRow()), n = Math.min(r.getRow() + r.getNumRows() - 1, sh.getLastRow()) - atas + 1;
  if (n < 1 || sampai >= KOLOM.update || sh.getMaxColumns() < LEBAR) return;
  const satu = r.getNumRows() === 1 && dari === sampai;
  if (satu && e.value !== undefined && e.value === e.oldValue) return;
  const isiLabel = [KOLOM.sku, KOLOM.nama, KOLOM.kode, KOLOM.harga].some(function (k) { return k >= dari && k <= sampai; });
  // Google hanya memberi tahu angka lama bila yang diedit satu sel, jadi kenaikan stok hanya bisa dikenali di situ.
  const naik = satu && dari === KOLOM.stok && Number(e.value) > (Number(e.oldValue) || 0);
  if (!isiLabel && !naik) return;
  if (sh.getRange(1, KOLOM.label, 1, 2).getDisplayValues()[0].join('|') !== 'CEK LABEL|UPDATE LUNA') return;
  const mulai = sampai >= KOLOM.label ? KOLOM.update : KOLOM.label, sel = sh.getRange(atas, mulai, n, KOLOM.update - mulai + 1), v = sel.getValues();
  const sudah = function (x) { return rapiYa_(x) === 'Sudah'; };
  if (v.some(function (r) { return r.some(sudah); })) sel.setValues(v.map(function (r) { return r.map(function (x) { return sudah(x) ? 'Belum' : x; }); }));
}

/** SKU yang diketik di Barang Masuk dicari di Stock. Isian yang berubah setelah dicek harus dicek ulang. */
function editMasuk_(r) {
  const sh = r.getSheet(), dari = r.getColumn(), sampai = dari + r.getNumColumns() - 1;
  const atas = Math.max(2, r.getRow()), n = Math.min(r.getRow() + r.getNumRows() - 1, Math.max(sh.getLastRow(), atas)) - atas + 1;
  if (n < 1 || dari >= MASUK.cek || judulMasuk_(sh) !== JUDUL_MASUK.join('|')) return;
  const v = sh.getRange(atas, 1, n, MASUK.update).getValues(), peta = dari === 1 ? petaSku_(isiTab_('stock')) : null;
  v.forEach(function (x, i) {
    if (rapiYa_(x[MASUK.update - 1]) === 'Sudah') return;
    if (peta) {
      const ada = hidup_(peta[rapiSku_(x[0])]);
      if (ada.length === 1) sh.getRange(atas + i, 2, 1, 4).setValues([[ada[0].v[3], ada[0].v[4], ada[0].v[5], ada[0].v[7]]]);
      // SKU tidak dikenal: isian lama dikosongkan, kecuali nama barunya ikut ditempel bersamaan.
      else if (sampai < 2) sh.getRange(atas + i, 2, 1, 4).setValues([['', '', '', '']]);
    }
    if (sampai < MASUK.cek && rapiYa_(x[MASUK.cek - 1]) === 'Sudah') sh.getRange(atas + i, MASUK.cek).setValue('Belum');
  });
}

function kodeAkses_() {
  const p = PropertiesService.getScriptProperties();
  let k = p.getProperty('KODE');
  if (!k) { k = Utilities.getUuid().replace(/-/g, '').slice(0, 20); p.setProperty('KODE', k); }
  return k;
}

/* ---------- Pintu masuk aplikasi ---------- */
function doGet() { return ContentService.createTextOutput('SB Stock aktif. Tempel alamat ini di Pengaturan aplikasi.'); }

function doPost(e) {
  let hasil;
  try {
    const m = JSON.parse(e.postData.contents);
    if (m.kode !== kodeAkses_()) throw new Error('Kode akses salah. Periksa Pengaturan.');
    const aksi = { tes: tes_, stok: stok_, cek: cek_, jual: jual_, kosong: kosong_, tambah: tambah_, ubah: ubah_, status: status_, koreksi: koreksi_, pindah: pindah_, masuk: masuk_, daftarKosong: daftarKosong_, cekMasuk: cekMasuk_, gabungMasuk: gabungMasuk_, kosongkanMasuk: kosongkanMasuk_, riwayat: riwayat_, notes: notes_, selesaiNote: selesaiNote_, rumahKeToko: rumahKeToko_, luna: luna_ };
    if (!Object.prototype.hasOwnProperty.call(aksi, m.aksi)) throw new Error('Aksi tidak dikenal.');
    hasil = { ok: true, versi: VERSI, data: aksi[m.aksi](m.data || {}, m.trx) };
  } catch (err) {
    hasil = { ok: false, versi: VERSI, pesan: err.message };
  }
  return ContentService.createTextOutput(JSON.stringify(hasil)).setMimeType(ContentService.MimeType.JSON);
}

/** Kolom Stock dan Stok Custom harus sesuai sebelum dibaca maupun ditulis, supaya isinya tidak masuk ke kolom yang salah. */
function susunanStok_() {
  return tab_('kosong').getRange(1, KOSONG.saran, 1, 3).getDisplayValues()[0].filter(function (_, i) { return i !== 1; }).join('|') === JUDUL_KOSONG + '|' + JUDUL_BELI && ['stock', 'custom'].every(function (k) { return tab_(k).getMaxColumns() >= LEBAR && tab_(k).getRange(1, KOLOM.min, 1, JUDUL_TAMBAHAN.length).getDisplayValues()[0].join('|') === JUDUL_TAMBAHAN.join('|'); });
}
function tes_() {
  const ss0 = SpreadsheetApp.getActiveSpreadsheet(), masuk = ss0.getSheetByName(TAB.masuk);
  const judul = function (k, mulai, n) { return tab_(k).getRange(1, mulai, 1, n).getDisplayValues()[0].join('|'); };
  const siap = ss0.getSheetByName(TAB.custom) && masuk && judulMasuk_(masuk) === JUDUL_MASUK.join('|') && susunanStok_()
    && judul('keluar', 9, 3) === 'QTY|PIC|ID' && judul('turnover', 5, 1) === 'ID TRANSAKSI';
  if (!siap) throw new Error('Spreadsheet belum disiapkan. Jalankan fungsi siapkan di Apps Script.');
  return { nama: ss0.getName(), url: ss0.getUrl() };
}

/* ---------- Membaca stok ---------- */
function stok_(d) {
  tes_();
  let s = bacaStok_();
  if (s.perluId) { kunci_(lengkapiStok_); s = bacaStok_(); }
  const isi = JSON.stringify(s.baris);
  const sidik = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, isi, Utilities.Charset.UTF_8));
  saranBilaBerubah_(sidik);
  return sidik === d.sidik ? { sama: true } : { sidik: sidik, baris: s.baris };
}

/** Isi tab Stock lalu Stok Custom. Angka terakhir tiap baris: 1 bila dari Stok Custom. */
function bacaStok_() {
  const baris = [], dipakai = {};
  let perluId = false;
  ['stock', 'custom'].forEach(function (k) {
    const v = isiTab_(k), tgl = v.length ? tab_(k).getRange(2, 1, v.length, 1).getDisplayValues() : [];
    v.forEach(function (r, i) {
      if (r[3] === '') return;
      if (!r[10] || dipakai[r[10]]) perluId = true;
      dipakai[r[10]] = true;
      baris.push(objek_(r, tgl[i][0], k));
    });
  });
  return { baris: baris, perluId: perluId };
}
function isiTab_(k) {
  const sh = tab_(k), n = sh.getLastRow() - 1;
  return n < 1 ? [] : sh.getRange(2, 1, n, LEBAR).getValues();
}

function objek_(r, tgl, k) {
  return [String(r[10]), tgl, String(r[1]), String(r[2]), String(r[3]), String(r[4]), r[5], r[6], r[7], rapiStatus_(r[9]), rapiYa_(r[11]), rapiYa_(r[12]), k === 'custom' ? 1 : 0, r[8], rapiYa_(r[13])];
}
function rapiYa_(s) { return String(s).trim().toLowerCase() === 'sudah' ? 'Sudah' : 'Belum'; }
function rapiStatus_(s) { return String(s).trim().toUpperCase() || 'PUBLISH'; }

/** Memberi ID dan status pada baris yang belum punya, termasuk baris yang diketik admin sendiri. */
function lengkapiStok_() {
  const dipakai = {}, isi = { stock: isiTab_('stock'), custom: isiTab_('custom') };
  let no = idTerakhir_(isi.stock.concat(isi.custom));
  ['stock', 'custom'].forEach(function (k) {
    if (!isi[k].length) return;
    const baru = isi[k].map(function (r) {
      if (r[3] === '') return [r[9], r[10], r[11], r[12], r[13]];
      const kode = !r[10] || dipakai[r[10]] ? formatId_(++no) : r[10];
      dipakai[kode] = true;
      return [r[9] === '' ? 'PUBLISH' : r[9], kode, rapiYa_(r[11]), rapiYa_(r[12]), rapiYa_(r[13])];
    });
    tab_(k).getRange(2, KOLOM.status, baru.length, 5).setValues(baru);
  });
  PropertiesService.getScriptProperties().setProperty('ID', String(no));
}
function formatId_(no) { return 'B' + ('0000' + no).slice(-Math.max(5, String(no).length)); }
function idTerakhir_(v) {
  let no = Number(PropertiesService.getScriptProperties().getProperty('ID')) || 0;
  v.forEach(function (r) { const m = /^B(\d+)$/.exec(r[10]); if (m) no = Math.max(no, Number(m[1])); });
  return no;
}

/** Mencari baris lewat ID di Stock dan Stok Custom. sh dan tab memberi tahu di mana barangnya berada. */
function cariBaris_(ids) {
  if (!ids.length) return [];
  const peta = {}, banyak = ids.length > 10; // barangnya banyak: isi tab dibaca sekaligus, bukan satu per satu
  ['custom', 'stock'].forEach(function (k) {
    const sh = tab_(k), n = sh.getLastRow() - 1;
    if (n > 0) sh.getRange(2, banyak ? 1 : KOLOM.id, n, banyak ? LEBAR : 1).getValues().forEach(function (r, i) { const id = r[banyak ? KOLOM.id - 1 : 0]; if (id) peta[id] = { no: i + 2, sh: sh, tab: k, v: r }; });
  });
  return ids.map(function (id) {
    const b = peta[id];
    if (!b) throw new Error('Barang tidak ditemukan di spreadsheet. Muat ulang data stok.');
    return { no: b.no, sh: b.sh, tab: b.tab, v: banyak ? b.v : b.sh.getRange(b.no, 1, 1, LEBAR).getValues()[0] };
  });
}

/* ---------- Penjualan ---------- */
function jual_(d, trx) {
  return sekali_(trx, d, function () {
    const pic = pic_(d.pic), total = Number(d.total);
    if (!d.items || !d.items.length) throw new Error('Belum ada barang.');
    if (!isFinite(total) || total < 0) throw new Error('Total tidak valid.');
    const hari = hariIni_(), daftar = daftarBaru_(d.baru || [], hari);
    const lamaS = cariBaris_(d.items.map(function (x) { return x.id; }).filter(function (id) { return !daftar[id]; }));
    const baris = d.items.map(function (x) { return daftar[x.id] || lamaS.shift(); });
    const kurang = [];
    const items = baris.map(function (b, i) {
      const qty = d.items[i].qty, id = b.id || d.items[i].id, dari = Number(b.v[7]) || 0;
      if (rapiStatus_(b.v[9]) !== 'PUBLISH') throw new Error(b.v[3] + ' belum berstatus PUBLISH.');
      if (Math.floor(qty) !== qty || qty < 1) throw new Error('Jumlah ' + b.v[3] + ' tidak valid.');
      // Stok kurang hanya diterima bila kasir sudah melihat angka stok yang sama dan menyetujuinya.
      if (b.no && qty > dari && (d.setuju || {})[id] !== dari) kurang.push({ id: id, stok: dari });
      return { no: b.no, sh: b.sh, custom: b.custom, v: b.v, id: id, qty: qty, dari: dari, sisa: dari - qty };
    });
    if (kurang.length) return { kurang: kurang };

    const shK = tab_('keluar'), shT = tab_('turnover');
    const blokK = blokHariIni_(shK, 11, 3), blokT = blokHariIni_(shT, 5, 1);
    const baru = [], gabung = [];
    items.forEach(function (x) {
      const lama = blokK.baris.filter(function (b) { return b.v[10] === x.id; })[0];
      if (lama) gabung.push({ no: lama.no, isi: [x.sisa, (Number(lama.v[8]) || 0) + x.qty, gabungPic_(lama.v[9], pic)] });
      else baru.push([hari].concat(x.v.slice(1, 7), [x.sisa, x.qty, pic, x.id]));
    });
    const nama = namaTurnover_(items.map(function (x) { return { nama: x.v[3], qty: x.qty }; }));

    const tambahan = items.filter(function (x) { return !x.no; });
    if (tambahan.length) {
      const sh = tab_('custom'), shB = tab_('baru'), akhir = sh.getLastRow(), akhirB = shB.getLastRow();
      PropertiesService.getScriptProperties().setProperty('ID', tambahan[tambahan.length - 1].id.slice(1));
      tambahBaris_(sh, { akhir: akhir, contoh: akhir > 1 ? akhir : 0, perluPemisah: false }, tambahan.map(function (x) { return x.v.slice(0, 7).concat([x.sisa], x.v.slice(8)); }), formatStok_);
      // Tab Barang Baru dipakai untuk menginput barang ke Luna POS, jadi stoknya stok awal sebelum terjual.
      tambahBaris_(shB, { akhir: akhirB, contoh: akhirB, perluPemisah: false }, tambahan.map(function (x) { return x.v.slice(0, 8); }), formatBarang_);
    }
    items.forEach(function (x) {
      if (!x.no) return;
      x.sh.getRange(x.no, KOLOM.tgl).setNumberFormat(FMT_TGL).setValue(hari);
      x.sh.getRange(x.no, KOLOM.stok).setNumberFormat('0').setValue(x.sisa);
      if (x.custom) x.sh.getRange(x.no, KOLOM.harga).setNumberFormat(FMT_RP).setValue(x.v[5]);
      if (x.custom) x.sh.getRange(x.no, KOLOM.label, 1, 2).setValues([[rapiYa_(x.v[12]), rapiYa_(x.v[13])]]);
    });
    gabung.forEach(function (g) { shK.getRange(g.no, 8, 1, 3).setValues([g.isi]); });
    tambahBaris_(shK, blokK, baru, formatKeluar_);
    tambahBaris_(shT, blokT, [[hari, nama, total, pic, trx]], formatTurnover_);

    const tgl = tglTeks_(hari);
    return {
      log: ['TERJUAL', pic, nama],
      hasil: items.map(function (x) {
        const h = { id: x.id, nama: String(x.v[3]), qty: x.qty, dari: x.dari, sisa: x.sisa, tgl: tgl };
        if (!x.no) h.baru = true;
        if (x.custom) h.baris = objek_(x.v.slice(0, 7).concat([x.sisa], x.v.slice(8)), tgl, 'custom');
        return h;
      })
    };
  });
}

/** Menyiapkan barang custom. Belum ada yang ditulis di sini; id sementara dari aplikasi diganti ID resmi.
    Bila namanya sudah ada di Stok Custom, baris itu dipakai lagi supaya tidak dobel. */
function daftarBaru_(baru, hari) {
  const hasil = {};
  if (!baru.length) return hasil;
  tab_('baru');
  const stock = isiTab_('stock'), lama = isiTab_('custom'), sh = tab_('custom'), ada = {}, pernah = {};
  const rapi = function (s) { return String(s).trim().replace(/\s+/g, ' ').toLowerCase(); };
  stock.forEach(function (r) { if (rapiStatus_(r[9]) === 'PUBLISH') ada[rapi(r[3])] = true; });
  lama.forEach(function (r, i) { if (r[3] !== '' && r[10] && rapiStatus_(r[9]) === 'PUBLISH') pernah[rapi(r[3])] = { no: i + 2, v: r }; });
  let no = idTerakhir_(stock.concat(lama));
  baru.forEach(function (b) {
    const x = isian_({ nama: b.nama, harga: b.harga, stok: b.stok }), kunci = rapi(x.nama || '');
    if (!x.nama) throw new Error('Nama barang wajib diisi.');
    if (typeof x.harga !== 'number' || x.harga < 0) throw new Error('Harga ' + x.nama + ' tidak valid.');
    if (typeof x.stok !== 'number' || x.stok < 0 || Math.floor(x.stok) !== x.stok) throw new Error('Stok ' + x.nama + ' tidak valid.');
    if (ada[kunci]) throw new Error(x.nama + ' ternyata sudah ada di tab Stock. Hapus dari daftar ini, muat ulang, lalu pilih barangnya dari Stock.');
    ada[kunci] = true;
    const p = pernah[kunci];
    if (p) {
      if (p.v[5] !== x.harga) p.v[12] = p.v[13] = 'Belum'; // harga berubah, label dan Luna perlu diperbarui
      p.v[0] = hari; p.v[5] = x.harga; p.v[7] = Math.max(Number(p.v[7]) || 0, x.stok);
      hasil[b.id] = { id: String(p.v[10]), no: p.no, sh: sh, custom: true, v: p.v };
      return;
    }
    const id = formatId_(++no);
    hasil[b.id] = { id: id, custom: true, v: [hari, '', '', x.nama, '', x.harga, '', x.stok, '', 'PUBLISH', id, 'Belum', 'Belum', 'Belum'] };
  });
  return hasil;
}

function namaTurnover_(items) {
  return items.map(function (x) { return x.nama + (x.qty > 1 ? ' x' + x.qty : ''); }).join(', ');
}

/** Membetulkan jumlah, total, atau tanggal penjualan. Tanggal diatur per barang. Jumlah 0 berarti barang itu batal terjual.
    Baris Turnover ikut pindah hanya bila semua barangnya bertanggal sama. Semua dicek dulu, baru ditulis. */
function koreksi_(d, trx) {
  return sekali_(trx, d, function () {
    const pic = pic_(d.pic), alasan = teks_(d.alasan || ''), total = Number(d.total), asal = penjualan_(d.asal);
    const tanggal = d.tanggal || {}, tanggalLama = d.tanggalLama || {}, kini = kunciTgl_(hariIni_()), batas = batasKoreksi_();
    if (!alasan) throw new Error('Alasan wajib diisi.');
    if (!isFinite(total) || total < 0) throw new Error('Total tidak valid.');
    const items = asal.items.map(function (x) {
      const qty = d.qty[x.id];
      if (d.tercatat[x.id] !== x.qty || (tanggalLama[x.id] && tanggalLama[x.id] !== x.tgl)) throw new Error(SUDAH_DIKOREKSI);
      if (typeof qty !== 'number' || Math.floor(qty) !== qty || qty < 0) throw new Error('Jumlah ' + x.nama + ' tidak valid.');
      const ke = qty > 0 && tanggal[x.id] ? String(tanggal[x.id]) : x.tgl, pindah = ke !== x.tgl;
      if (pindah) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(ke)) throw new Error('Tanggal ' + x.nama + ' tidak valid.');
        if (ke > kini) throw new Error('Tanggal ' + x.nama + ' tidak boleh melebihi hari ini.');
        if (ke < batas) throw new Error('Tanggal ' + x.nama + ' paling jauh ' + BATAS_KOREKSI + ' hari ke belakang.');
      }
      return { id: x.id, nama: x.nama, lama: x.qty, qty: qty, dari: x.tgl, ke: ke, pindah: pindah };
    });
    const terjual = items.filter(function (x) { return x.qty > 0; }), semuaNol = !terjual.length;
    const seragam = !semuaNol && terjual.every(function (x) { return x.ke === terjual[0].ke; });
    const tglNota = seragam ? terjual[0].ke : asal.tgl, notaPindah = tglNota !== asal.tgl;
    const berubah = items.filter(function (x) { return x.qty !== x.lama || (x.pindah && x.lama > 0); });
    const shK = tab_('keluar'), shT = tab_('turnover'), shB = tab_('kosong');
    const awal = items.reduce(function (t, x) { return [t, x.dari, x.ke].sort()[0]; }, asal.tgl);
    const ekorK = ekor_(shK, 11, 3, awal), ekorT = ekor_(shT, 5, 1, awal);
    const nota = ekorT.baris.filter(function (b) { return b.v[4] === d.asal; })[0], kurang = [];
    if (!nota) throw new Error('Baris penjualan ini tidak ada lagi di tab Turnover. Minta admin membetulkannya di spreadsheet.');
    if ((notaPindah && !adaTempat_(ekorT, tglNota)) || items.some(function (x) { return x.pindah && !adaTempat_(ekorK, x.ke); })) throw new Error('Tempat untuk tanggal itu tidak ditemukan. Minta admin memindahkannya di spreadsheet.');
    cariBaris_(berubah.map(function (x) { return x.id; })).forEach(function (b, i) {
      const x = berubah[i], stok = Number(b.v[7]) || 0;
      x.no = b.no; x.sh = b.sh; x.v = b.v; x.sisa = stok + x.lama - x.qty;
      if (x.lama && !ekorK.baris.some(function (k) { return k.t === x.dari && k.v[10] === x.id; })) throw new Error(x.nama + ' tidak ada lagi di tab Barang Keluar. Minta admin membetulkannya di spreadsheet.');
      if (x.qty > x.lama && x.sisa < 0 && (d.setuju || {})[x.id] !== stok) kurang.push({ id: x.id, stok: stok });
    });
    if (kurang.length) return { kurang: kurang };

    const picBaris = gabungPic_(asal.pic, pic), kosong = ekor_(shB, 9, 3, awal).baris;
    berubah.forEach(function (x) {
      const hari = tanggal_(x.ke), maju = x.ke > x.dari, beda = x.lama - x.qty, k = x.lama ? cariKeluar_(shK, x.id, x.dari) : null;
      let isi = [hari].concat(x.v.slice(1, 7), [x.sisa]);
      x.habis = true;
      if (k) {
        const stok = Number(k.v[7]) || 0, qty = (Number(k.v[8]) || 0) - x.lama + (x.pindah ? 0 : x.qty);
        isi = [hari].concat(k.v.slice(1, 7), [stok + beda]);
        x.habis = qty <= 0;
        // STOK TOKO adalah sisa pada tanggal baris itu, jadi hanya baris sebelum tanggal baru yang stoknya kembali penuh.
        if (qty > 0) shK.getRange(k.no, 8, 1, 3).setValues([[stok + (maju ? x.lama : beda), qty, gabungPic_(k.v[9], pic)]]);
        else hapusBaris_(shK, k.no);
      }
      if (x.qty > 0 && (x.pindah || !k)) {
        const t = cariKeluar_(shK, x.id, x.ke);
        if (t) shK.getRange(t.no, 8, 1, 3).setValues([[(Number(t.v[7]) || 0) + (maju ? beda : -x.qty), (Number(t.v[8]) || 0) + x.qty, gabungPic_(t.v[9], pic)]]);
        else sisipHari_(shK, 11, 3, hari, [isi.concat([x.qty, picBaris, x.id])], formatKeluar_);
      }
      x.sh.getRange(x.no, KOLOM.stok).setNumberFormat('0').setValue(x.sisa);
      if (x.pindah && kunciTgl_(x.v[0]) === x.dari && (x.habis || maju)) { x.sh.getRange(x.no, KOLOM.tgl).setNumberFormat(FMT_TGL).setValue(hari); x.tgl = tglTeks_(hari); }
      kosong.forEach(function (b) {
        if (b.t !== x.dari || String(b.v[2]) !== String(x.v[2]) || String(b.v[3]) !== String(x.v[3])) return;
        if (beda) shB.getRange(b.no, 8).setValue((Number(b.v[7]) || 0) + beda);
        if (x.pindah && x.habis) shB.getRange(b.no, 1).setNumberFormat(FMT_TGL).setValue(hari);
      });
    });
    const nama = namaTurnover_(terjual), picNota = gabungPic_(nota.v[3], pic);
    if (semuaNol || notaPindah) hapusBaris_(shT, nota.no);
    else shT.getRange(nota.no, 2, 1, 3).setValues([[nama, total, picNota]]);
    if (notaPindah) { const h = tanggal_(tglNota); sisipHari_(shT, 5, 1, h, [[h, nama, total, picNota, d.asal]], formatTurnover_); }

    const teks = function (t) { return tglTeks_(tanggal_(t)); }, catatan = [];
    items.forEach(function (x) {
      if (x.qty !== x.lama) catatan.push(x.nama + ': ' + x.lama + ' > ' + x.qty);
      if (x.pindah) catatan.push(x.nama + ': ' + teks(x.dari) + ' > ' + teks(x.ke));
    });
    return {
      log: ['KOREKSI', pic, catatan.concat(['Total: ' + (semuaNol ? 0 : total), 'Alasan: ' + alasan]).join(' | ')],
      hasil: {
        asal: d.asal, total: semuaNol ? 0 : total, tgl: teks(tglNota),
        items: items.map(function (x) { return { id: x.id, nama: x.nama, qty: x.qty, tgl: teks(x.ke), tglLama: teks(x.dari) }; }),
        stok: berubah.map(function (x) { return x.tgl ? { id: x.id, stok: x.sisa, tgl: x.tgl } : { id: x.id, stok: x.sisa }; })
      }
    };
  });
}
const SUDAH_DIKOREKSI = 'Penjualan ini sudah dikoreksi sebelumnya. Tutup, lalu buka lagi Riwayat.';

/** Isi penjualan terbaru, termasuk koreksi yang sudah pernah dilakukan. */
function penjualan_(trx) {
  const sh = log_(), akhir = sh.getLastRow(), mulai = Math.max(2, akhir - 2999);
  const v = akhir < 2 ? [] : sh.getRange(mulai, 1, akhir - mulai + 1, 6).getValues();
  let p = null;
  v.forEach(function (r) {
    if (r[1] === 'TERJUAL' && r[4] === trx) { const h = JSON.parse(r[5]); p = { items: isiTgl_(h, {}, ''), tgl: kunciTgl_(h[0].tgl), pic: r[2], waktu: kunciTgl_(r[0]) }; }
    if (r[1] === 'KOREKSI' && p) { const h = JSON.parse(r[5]); if (h.asal === trx) { p.items = isiTgl_(h.items, p.items, h.tgl); if (h.tgl) p.tgl = kunciTgl_(h.tgl); } }
  });
  if (!p || p.waktu < batasKoreksi_()) throw new Error('Hanya penjualan ' + BATAS_KOREKSI + ' hari terakhir yang bisa dikoreksi. Untuk yang lama, minta admin membetulkannya di spreadsheet.');
  return p;
}
/** Koreksi dari versi lama tidak mencatat tanggal per barang, jadi dipakai tanggal nota atau tanggal sebelumnya. */
function isiTgl_(items, lama, tglNota) {
  return items.map(function (x, i) { return { id: x.id, nama: x.nama, qty: x.qty, tgl: kunciTgl_(x.tgl) || kunciTgl_(tglNota) || lama[i].tgl }; });
}
function batasKoreksi_() { return Utilities.formatDate(new Date(Date.now() - BATAS_KOREKSI * 864e5), ZONA_TOKO, 'yyyy-MM-dd'); }
function cariKeluar_(sh, id, t) {
  return ekor_(sh, 11, 3, t).baris.filter(function (b) { return b.t === t && b.v[10] === id; })[0];
}

function kosong_(d, trx) {
  return sekali_(trx, d, function () {
    const pic = pic_(d.pic), hari = hariIni_(), sh = tab_('kosong');
    const blok = blokHariIni_(sh, KOSONG.beli, 3), baru = [], nama = [], gabung = [];
    cariBaris_(d.ids).forEach(function (b) {
      const lama = blok.baris.filter(function (x) { return String(x.v[2]) === String(b.v[2]) && String(x.v[3]) === String(b.v[3]); })[0];
      if (lama) gabung.push({ no: lama.no, isi: [b.v[7], '', gabungPic_(lama.v[KOSONG.pic - 1], pic), 'Belum'] }); // diminta lagi, jadi harus dibeli lagi
      else baru.push([hari].concat(b.v.slice(1, 8), ['', pic, 'Belum']));
      nama.push(b.v[3] + ' (sisa ' + b.v[7] + ')');
    });
    gabung.forEach(function (g) { sh.getRange(g.no, KOSONG.stok, 1, 4).setValues([g.isi]); });
    if (gabung.length) {
      const no = gabung.map(function (g) { return g.no; }), atas = Math.min.apply(null, no), putih = [];
      for (let i = atas; i <= Math.max.apply(null, no); i++) putih.push(no.indexOf(i) < 0 ? null : false);
      warnaiBeli_(sh, atas, putih);
    }
    blok.perluPemisah = false; // tab ini memang tidak memakai baris biru
    tambahBaris_(sh, blok, baru, function (r) { return formatBarang_(r).concat(['0', '@', '@']); });
    segarkanSaran_();
    return { log: ['BARANG KOSONG', pic, nama.join(', ')], hasil: true };
  });
}

/** Isi tab Barang Kosong untuk ditampilkan, yang terbaru lebih dulu. Statusnya hanya bisa diubah di spreadsheet. */
function daftarKosong_(d) {
  tes_();
  const sh = tab_('kosong'), n = sh.getLastRow() - 1, baris = [];
  if (n > 0) {
    const r = sh.getRange(2, 1, n, KOSONG.beli).getValues(), tgl = sh.getRange(2, 1, n, 1).getDisplayValues();
    r.forEach(function (v, i) { if (v[3] !== '') baris.push([tgl[i][0], String(v[1]), String(v[2]), String(v[3]), String(v[KOSONG.pic - 1]), rapiYa_(v[KOSONG.beli - 1]), v[KOSONG.saran - 1]]); });
  }
  const sidik = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(baris), Utilities.Charset.UTF_8));
  return sidik === d.sidik ? { sama: true } : { sidik: sidik, baris: baris.reverse() };
}

/* ---------- Kelola stok ---------- */
function tambah_(d, trx) {
  return sekali_(trx, d, function () {
    const pic = pic_(d.pic), x = isian_(d.isi), semua = isiTab_('stock').concat(isiTab_('custom'));
    if (!x.nama) throw new Error('Nama barang wajib diisi.');
    if (typeof x.stok !== 'number') throw new Error('Stok toko wajib diisi.');
    cekSku_(semua, x.sku, '');
    const no = idTerakhir_(semua) + 1;
    PropertiesService.getScriptProperties().setProperty('ID', String(no));
    return { log: ['TAMBAH', pic, x.nama], hasil: tulisStock_(x, formatId_(no)) };
  });
}
/** Menambah satu baris PENDING REVIEW di tab Stock. */
function tulisStock_(x, id) {
  const sh = tab_('stock'), akhir = sh.getLastRow(), hari = hariIni_(), isi = function (k) { return x[k] === undefined ? '' : x[k]; };
  const r = [hari, isi('toko'), isi('sku'), x.nama, isi('kode'), isi('harga'), isi('rumah'), x.stok, isi('min'), 'PENDING REVIEW', id, rapiYa_(x.luna), rapiYa_(x.label), rapiYa_(x.update)];
  tambahBaris_(sh, { akhir: akhir, contoh: akhir, perluPemisah: false }, [r], formatStok_);
  return objek_(r, tglTeks_(hari), 'stock');
}
/** Menolak bila data di spreadsheet sudah berbeda dengan yang dilihat pengguna saat membuka formulir. */
function cekAwal_(v, awal) {
  Object.keys(awal).forEach(function (k) {
    const kini = k === 'luna' || k === 'label' || k === 'update' ? rapiYa_(v[KOLOM[k] - 1]) : String(v[KOLOM[k] - 1]).trim();
    if (kini !== String(awal[k]).trim()) throw new Error('Data barang ini baru saja diubah orang lain. Tutup formulir, muat ulang, lalu coba lagi.');
  });
}

function ubah_(d, trx) {
  return sekali_(trx, d, function () {
    const pic = pic_(d.pic), baru = isian_(d.isi), b = cariBaris_([d.id])[0];
    const kunci = Object.keys(baru);
    if (!kunci.length) throw new Error('Belum ada yang diubah.');
    if (baru.nama === '') throw new Error('Nama barang wajib diisi.');
    cekAwal_(b.v, d.awal);
    if (baru.sku) cekSku_(isiTab_('stock').concat(isiTab_('custom')), baru.sku, d.id);
    const catatan = [];
    kunci.forEach(function (k) {
      const sel = b.sh.getRange(b.no, KOLOM[k]), angka = typeof baru[k] === 'number';
      sel.setNumberFormat(k === 'harga' && angka ? FMT_RP : angka || k === 'min' ? '0' : '@').setValue(baru[k]);
      catatan.push(k + ': ' + b.v[KOLOM[k] - 1] + ' > ' + baru[k]);
      b.v[KOLOM[k] - 1] = baru[k];
    });
    return { log: ['UBAH', pic, b.v[3] + ' | ' + catatan.join('; ')], hasil: objek_(b.v, b.sh.getRange(b.no, 1).getDisplayValue(), b.tab) };
  });
}

/** Memindahkan barang dari Stok Custom ke Stock. ID tetap, jadi penjualan lamanya masih bisa dikoreksi. */
function pindah_(d, trx) {
  return sekali_(trx, d, function () {
    const pic = pic_(d.pic), x = isian_(d.isi), b = cariBaris_([d.id])[0];
    if (b.tab !== 'custom' || rapiStatus_(b.v[9]) === 'DIHAPUS') throw new Error('Barang ini sudah tidak ada di Stok Custom. Muat ulang data stok.');
    [['nama', 'Nama'], ['sku', 'SKU'], ['kode', 'Kode'], ['harga', 'Harga'], ['stok', 'Stok toko']].forEach(function (w) {
      if (x[w[0]] === undefined || x[w[0]] === '') throw new Error(w[1] + ' wajib diisi untuk masuk ke tab Stock.');
    });
    if (typeof x.stok !== 'number') throw new Error('Stok toko harus berupa angka.');
    cekAwal_(b.v, d.awal);
    cekSku_(isiTab_('stock').concat(isiTab_('custom')), x.sku, d.id);
    const hasil = tulisStock_(x, d.id);
    b.sh.deleteRow(b.no);
    return { log: ['PINDAH KE STOCK', pic, x.nama], hasil: hasil };
  });
}

/** Aplikasi hanya boleh menghapus (soft delete) atau memulihkan. Barang Stock dipulihkan ke PENDING REVIEW, karena PUBLISH hanya lewat admin. */
function status_(d, trx) {
  return sekali_(trx, d, function () {
    const pic = pic_(d.pic), b = cariBaris_([d.id])[0], dari = rapiStatus_(b.v[9]);
    const boleh = (d.status === 'DIHAPUS' && dari !== 'DIHAPUS') || (d.status === (b.tab === 'custom' ? 'PUBLISH' : 'PENDING REVIEW') && dari === 'DIHAPUS');
    if (!boleh) throw new Error('Status barang ini sudah berubah. Muat ulang data stok.');
    if (d.status === 'DIHAPUS' && !d.alasan) throw new Error('Alasan wajib diisi.');
    b.sh.getRange(b.no, KOLOM.status).setValue(d.status);
    b.v[9] = d.status;
    return { log: [d.status === 'DIHAPUS' ? 'HAPUS' : 'PULIHKAN', pic, b.v[3] + (d.alasan ? ' | Alasan: ' + d.alasan : '')], hasil: objek_(b.v, b.sh.getRange(b.no, 1).getDisplayValue(), b.tab) };
  });
}

/** Mengubah TAMBAH LUNA atau UPDATE LUNA (d.kolom) beberapa barang sekaligus. Kolom lain tidak disentuh. */
function luna_(d, trx) {
  return sekali_(trx, d, function () {
    const pic = pic_(d.pic), kolom = {};
    if (d.kolom !== 'luna' && d.kolom !== 'update') throw new Error('Kolom tidak dikenal.');
    if (SUDAH_BELUM.indexOf(d.luna) < 0) throw new Error('Pilih Sudah atau Belum.');
    if (!d.ids || !d.ids.length) throw new Error('Belum ada barang.');
    if (d.ids.length > MAKS_CEPAT) throw new Error('Paling banyak ' + MAKS_CEPAT + ' barang sekali simpan.');
    const baris = cariBaris_(d.ids);
    baris.forEach(function (b) {
      if (rapiStatus_(b.v[9]) === 'DIHAPUS') throw new Error(b.v[3] + ' berstatus DIHAPUS. Muat ulang data stok.');
      (kolom[b.tab] = kolom[b.tab] || []).push('R' + b.no + 'C' + KOLOM[d.kolom]);
    });
    Object.keys(kolom).forEach(function (k) { tab_(k).getRangeList(kolom[k]).setValue(d.luna); });
    const items = baris.map(function (b) { return { id: String(b.v[10]), nama: String(b.v[3]) }; });
    return { log: ['LUNA POS', pic, (d.kolom === 'update' ? 'Update ' : '') + d.luna + ': ' + items.map(function (x) { return x.nama; }).join(', ')], hasil: { kolom: d.kolom, luna: d.luna, items: items } };
  });
}

/** Memindahkan stok rumah ke stok toko, di tab Stock maupun Stok Custom. */
function rumahKeToko_(d, trx) {
  return sekali_(trx, d, function () {
    const pic = pic_(d.pic), b = cariBaris_([d.id])[0], qty = d.qty, rumah = Number(b.v[6]) || 0, toko = Number(b.v[7]) || 0;
    if (rapiStatus_(b.v[9]) === 'DIHAPUS') throw new Error('Barang ini berstatus DIHAPUS.');
    if (typeof qty !== 'number' || Math.floor(qty) !== qty || qty < 1) throw new Error('Jumlah tidak valid.');
    cekAwal_(b.v, d.awal);
    if (qty > rumah) throw new Error('Stok rumah hanya ' + rumah + '.');
    b.v[6] = rumah - qty; b.v[7] = toko + qty; b.v[12] = b.v[13] = 'Belum'; // stok toko bertambah, jadi label dan Luna perlu diperbarui
    b.sh.getRange(b.no, KOLOM.rumah, 1, 2).setNumberFormat('0').setValues([[b.v[6], b.v[7]]]);
    b.sh.getRange(b.no, KOLOM.label, 1, 2).setValue('Belum');
    return { log: ['RUMAH KE TOKO', pic, b.v[3] + ' x' + qty], hasil: objek_(b.v, b.sh.getRange(b.no, 1).getDisplayValue(), b.tab) };
  });
}

/* ---------- Barang Masuk ---------- */
function rapiSku_(s) { return String(s).trim().toUpperCase(); }
function rapiNama_(s) { return String(s).trim().replace(/\s+/g, ' ').toLowerCase(); }
/** SKU ke daftar baris stok yang memakainya. no adalah nomor baris di spreadsheet. */
function petaSku_(v) {
  const peta = {};
  v.forEach(function (r, i) { const k = rapiSku_(r[2]); if (k && r[3] !== '') (peta[k] = peta[k] || []).push({ no: i + 2, v: r }); });
  return peta;
}
function hidup_(a) { return (a || []).filter(function (x) { return rapiStatus_(x.v[9]) !== 'DIHAPUS'; }); }

/** Semua baris Barang Masuk, dicocokkan dengan Stock lewat SKU. Dipakai untuk menampilkan maupun menggabungkan, jadi aturannya selalu sama. */
function bacaMasuk_() {
  const sh = tab_('masuk'), n = sh.getLastRow() - 1;
  if (judulMasuk_(sh) !== JUDUL_MASUK.join('|')) throw new Error('Spreadsheet belum disiapkan. Jalankan fungsi siapkan di Apps Script.');
  if (n < 1) return [];
  const stock = isiTab_('stock'), peta = petaSku_(stock), custom = petaSku_(isiTab_('custom')), namaStock = {}, pakaiSku = {}, pakaiNama = {};
  stock.forEach(function (r) { if (r[3] !== '' && rapiStatus_(r[9]) !== 'DIHAPUS') namaStock[rapiNama_(r[3])] = String(r[2]).trim() || 'kosong'; });
  const hasil = [];
  sh.getRange(2, 1, n, JUDUL_MASUK.length).getValues().forEach(function (r, i) {
    if (r.slice(0, 8).join('').trim() === '') return;
    const sku = rapiSku_(r[0]), ada = hidup_(peta[sku]), x = { no: i + 2, sku: String(r[0]).trim(), nama: String(r[1]).trim(), kode: String(r[2]).trim(), hargaLama: r[3], stokLama: r[4], kodeBaru: String(r[5]).trim(), harga: r[6], masuk: r[7], cek: rapiYa_(r[8]), update: rapiYa_(r[9]), stok: ada.length === 1 ? ada[0] : null, masalah: '' };
    hasil.push(x);
    if (x.update === 'Sudah') return;
    pakaiSku[sku] = (pakaiSku[sku] || 0) + 1;
    if (x.stok) { x.nama = String(x.stok.v[3]); x.kode = String(x.stok.v[4]); x.hargaLama = x.stok.v[5]; x.stokLama = x.stok.v[7]; }
    else { x.hargaLama = ''; x.stokLama = 0; x.kodeLama = x.kode; x.kode = x.kodeBaru || x.kode; x.kodeBaru = ''; // barang baru boleh mengisi KODE LAMA atau KODE BARU
      pakaiNama[rapiNama_(x.nama)] = (pakaiNama[rapiNama_(x.nama)] || 0) + 1; }
    x.banyak = ada.length; x.dihapus = !ada.length && !!peta[sku]; x.custom = hidup_(custom[sku]).length > 0;
  });
  hasil.forEach(function (x) { if (x.update === 'Belum') x.masalah = masalahMasuk_(x, pakaiSku, pakaiNama, namaStock); });
  return hasil;
}
function masalahMasuk_(x, pakaiSku, pakaiNama, namaStock) {
  if (!x.sku) return 'SKU belum diisi.';
  if (pakaiSku[rapiSku_(x.sku)] > 1) return 'SKU ini tertulis lebih dari satu kali. Jadikan satu baris.';
  if (x.banyak > 1) return 'SKU ini dipakai ' + x.banyak + ' barang di tab Stock. Bedakan dulu SKU-nya.';
  if (x.dihapus) return 'Barang dengan SKU ini berstatus DIHAPUS di tab Stock. Pulihkan dulu.';
  if (x.masuk === '') return 'Stok masuk belum diisi.';
  if (typeof x.masuk !== 'number' || x.masuk < 0 || Math.floor(x.masuk) !== x.masuk) return 'Stok masuk harus angka bulat, minimal 0.';
  if (x.harga !== '' && (typeof x.harga !== 'number' || x.harga <= 0)) return 'Harga baru harus berupa angka.';
  if (/^[=+]/.test(x.kodeBaru)) return 'Kode tidak boleh diawali tanda = atau +.';
  if (x.stok) {
    if (x.stokLama !== '' && !isFinite(Number(x.stokLama))) return 'Stok toko barang ini di tab Stock bukan angka.';
    return !x.masuk && x.harga === '' && (x.kodeBaru === '' || x.kodeBaru === x.kode) ? 'Stok masuk 0 serta harga dan kode tetap, jadi tidak ada yang diperbarui.' : '';
  }
  if (x.custom) return 'SKU ini ada di Stok Custom. Pindahkan dulu ke Stock.';
  if (!x.nama || !x.kode || x.harga === '') return 'Barang baru: lengkapi ' + [[x.nama, 'nama barang'], [x.kode, 'kode baru'], [x.harga, 'harga baru']].filter(function (w) { return w[0] === ''; }).map(function (w) { return w[1]; }).join(', ') + '.';
  if (/^[=+]/.test(x.sku + '') || /^[=+]/.test(x.nama) || /^[=+]/.test(x.kode)) return 'SKU, nama, dan kode tidak boleh diawali tanda = atau +.';
  if (namaStock[rapiNama_(x.nama)]) return 'Nama ini sudah ada di tab Stock dengan SKU ' + namaStock[rapiNama_(x.nama)] + '. Periksa SKU-nya.';
  return pakaiNama[rapiNama_(x.nama)] > 1 ? 'Nama barang baru ini tertulis lebih dari satu kali.' : '';
}
/** Isi baris yang dilihat pengguna. Bila berbeda dengan yang ada sekarang, kirimannya ditolak. */
function kunciMasuk_(x) { return JSON.stringify([x.sku, x.nama, x.kode, x.kodeBaru, x.harga, x.masuk]); }

function masuk_() {
  tes_();
  return bacaMasuk_().map(function (x) {
    return { no: x.no, sku: x.sku, nama: x.nama, kode: x.kode, kodeBaru: x.kodeBaru, hargaLama: x.hargaLama, stokLama: x.stokLama, harga: x.harga, masuk: x.masuk, cek: x.cek, update: x.update,
      baru: x.update === 'Belum' && !x.stok, masalah: x.masalah, kini: x.stok ? { stok: x.stok.v[7], harga: x.stok.v[5] } : null, kunci: kunciMasuk_(x) };
  });
}
function cocokMasuk_(items) {
  if (!items || !items.length) throw new Error('Belum ada barang yang dipilih.');
  if (items.length > MAKS_MASUK) throw new Error('Paling banyak ' + MAKS_MASUK + ' barang sekali simpan.');
  const ada = {}, dipakai = {};
  bacaMasuk_().forEach(function (x) { ada[x.no] = x; });
  return items.map(function (d) {
    const x = ada[d.no];
    if (!x || dipakai[d.no] || kunciMasuk_(x) !== d.kunci) throw new Error('Daftar Barang Masuk baru saja berubah di spreadsheet. Tutup, periksa daftar terbaru, lalu coba lagi.');
    dipakai[d.no] = true;
    return x;
  });
}

function cekMasuk_(d, trx) {
  return sekali_(trx, d, function () {
    const pic = pic_(d.pic), sh = tab_('masuk'), baris = cocokMasuk_(d.items);
    baris.forEach(function (x) { if (x.update === 'Sudah') throw new Error(x.nama + ' sudah digabungkan ke Stock, jadi tanda ceknya tidak bisa diubah.'); });
    baris.forEach(function (x, i) { if (x.cek === 'Sudah' && rapiYa_(d.items[i].cek) === 'Belum') throw new Error((x.nama || x.sku) + ' sudah dicek. Tandanya hanya bisa dibatalkan di spreadsheet.'); });
    const isi = baris.map(function (x, i) {
      const cek = rapiYa_(d.items[i].cek);
      sh.getRange(x.no, MASUK.cek).setValue(cek);
      return (x.nama || x.sku) + ' x' + x.masuk + ': ' + (cek === 'Sudah' ? 'sudah dicek' : 'batal dicek');
    });
    return { log: ['CEK BARANG MASUK', pic, baris.length + ' barang'], hasil: { baris: isi } };
  });
}

/** Menambahkan stok masuk ke Stock. Hanya baris yang SUDAH CEK = Sudah dan SUDAH UPDATE = Belum. Semua diperiksa dulu, baru ditulis. */
function gabungMasuk_(d, trx) {
  return sekali_(trx, d, function () {
    const pic = pic_(d.pic), sh = tab_('stock'), shM = tab_('masuk'), hari = hariIni_(), baris = cocokMasuk_(d.items);
    baris.forEach(function (x) {
      const n = x.nama || x.sku;
      if (x.update === 'Sudah') throw new Error(n + ' sudah pernah digabungkan ke Stock.');
      if (x.cek !== 'Sudah') throw new Error(n + ' belum dicek.');
      if (x.masalah) throw new Error(n + ': ' + x.masalah);
    });
    const baru = baris.filter(function (x) { return !x.stok; });
    if (baru.length) {
      // Barang baru didaftarkan dengan stok 0, lalu stoknya ditambahkan bersama yang lain. Bila terputus di tengah,
      // pengulangan menemukan barangnya lewat SKU, jadi tidak dobel.
      const akhir = sh.getLastRow();
      let no = idTerakhir_(isiTab_('stock').concat(isiTab_('custom')));
      const isi = baru.map(function (x, i) {
        x.stok = { no: akhir + 1 + i, v: [hari, '', x.sku, x.nama, x.kode, x.harga, '', 0, '', 'PUBLISH', formatId_(++no), 'Belum', 'Belum', 'Belum'] };
        x.baru = true;
        return x.stok.v;
      });
      PropertiesService.getScriptProperties().setProperty('ID', String(no));
      tambahBaris_(sh, { akhir: akhir, contoh: akhir, perluPemisah: false }, isi, formatStok_);
      SpreadsheetApp.flush();
    }
    // Mulai dari sini hanya menulis, tanpa membaca, supaya Google mengirim stok dan tanda SUDAH UPDATE bersamaan.
    const catatan = baris.map(function (x) {
      const no = x.stok.no, lama = Number(x.stokLama) || 0, jadi = lama + x.masuk, ganti = x.harga !== '' && x.harga !== x.hargaLama, gantiKode = x.kodeBaru !== '' && x.kodeBaru !== x.kode;
      sh.getRange(no, KOLOM.tgl).setNumberFormat(FMT_TGL).setValue(hari);
      sh.getRange(no, KOLOM.stok).setNumberFormat('0').setValue(jadi);
      if (ganti) sh.getRange(no, KOLOM.harga).setNumberFormat(FMT_RP).setValue(x.harga);
      if (gantiKode) sh.getRange(no, KOLOM.kode).setNumberFormat('@').setValue(x.kodeBaru);
      if (x.masuk || ganti || gantiKode) sh.getRange(no, KOLOM.label, 1, 2).setValue('Belum');
      // Angka lama dibekukan sesuai keadaan tepat sebelum digabungkan, supaya admin bisa memeriksa hitungannya.
      shM.getRange(x.no, 2, 1, 4).setValues([[x.nama, x.baru ? x.kodeLama : x.kode, x.hargaLama, lama]]);
      shM.getRange(x.no, MASUK.update).setValue('Sudah');
      return x.nama + (x.baru ? ' (barang baru)' : '') + ': stok ' + lama + ' + ' + x.masuk + ' = ' + jadi + (ganti ? ', harga ' + (x.hargaLama === '' ? '' : x.hargaLama + ' > ') + x.harga : '') + (gantiKode ? ', kode ' + (x.kode || '(kosong)') + ' > ' + x.kodeBaru : '');
    });
    return { log: ['GABUNG KE STOCK', pic, baris.length + ' barang masuk'], hasil: { baris: catatan } };
  });
}

/** Menghapus baris yang sudah dicek dan sudah digabungkan. Isinya tetap tersimpan di log. */
function kosongkanMasuk_(d, trx) {
  return sekali_(trx, d, function () {
    const pic = pic_(d.pic), sh = tab_('masuk'), baris = cocokMasuk_(d.items);
    baris.forEach(function (x) { if (x.cek !== 'Sudah' || x.update !== 'Sudah') throw new Error((x.nama || x.sku) + ' belum dicek atau belum digabungkan ke Stock.'); });
    const catatan = baris.map(function (x) { return [x.sku, x.nama, 'kode lama ' + x.kode, 'harga lama ' + x.hargaLama, 'stok lama ' + x.stokLama, 'kode baru ' + x.kodeBaru, 'harga baru ' + x.harga, 'stok masuk ' + x.masuk].join(' | '); });
    sh.insertRowsAfter(sh.getMaxRows(), baris.length); // jumlah baris kosong untuk diisi tetap sama
    baris.map(function (x) { return x.no; }).sort(function (a, b) { return b - a; }).forEach(function (no) { sh.deleteRow(no); });
    return { log: ['KOSONGKAN BARANG MASUK', pic, baris.length + ' barang'], hasil: { baris: catatan } };
  });
}

/* ---------- Notes ---------- */
function bacaNotes_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TAB.notes);
  if (!sh || judulNotes_(sh) !== JUDUL_NOTES.join('|')) throw new Error('Tab Notes belum disiapkan. Minta admin menjalankan fungsi siapkan di Apps Script.');
  const n = sh.getLastRow() - 1, hasil = [];
  if (n > 0) sh.getRange(2, 1, n, JUDUL_NOTES.length).getValues().forEach(function (r, i) {
    const catatan = String(r[0]).trim();
    if (!catatan) return;
    const x = { no: i + 2, catatan: catatan, untuk: String(r[1]).trim(), mulai: kunciTgl_(r[2]), status: String(r[3]).trim().toLowerCase() === 'selesai' ? 'Selesai' : 'Belum', balasan: String(r[4]).trim(), pic: String(r[5]).trim(),
      waktu: r[6] instanceof Date ? Utilities.formatDate(r[6], zona_(), 'yyyy-MM-dd HH:mm') : '' };
    x.kunci = JSON.stringify([x.catatan, x.untuk, x.mulai]);
    hasil.push(x);
  });
  return hasil;
}
/** Yang tanggal tampilnya belum tiba tidak dikirim. Yang sudah selesai cukup 100 terakhir. */
function notes_() {
  const kini = kunciTgl_(hariIni_()), semua = bacaNotes_();
  const selesai = semua.filter(function (x) { return x.status === 'Selesai'; }).sort(function (a, b) { return a.waktu < b.waktu ? 1 : a.waktu > b.waktu ? -1 : b.no - a.no; });
  const belum = semua.filter(function (x) { return x.status === 'Belum' && x.mulai <= kini; }).sort(function (a, b) { return a.mulai < b.mulai ? 1 : a.mulai > b.mulai ? -1 : b.no - a.no; });
  return belum.concat(selesai.slice(0, 100));
}
/** Balasan hanya satu kali: catatan yang sudah selesai tidak bisa ditimpa. */
function selesaiNote_(d, trx) {
  return sekali_(trx, d, function () {
    const pic = pic_(d.pic), balasan = teks_(d.balasan || '');
    if (balasan.length > 500) throw new Error('Balasan paling panjang 500 huruf.');
    const sama = bacaNotes_().filter(function (x) { return x.kunci === d.kunci; });
    // Nomor baris bisa bergeser bila admin menyisipkan baris, jadi isinya yang menentukan.
    const x = sama.filter(function (y) { return y.no === d.no; })[0] || (sama.length === 1 ? sama[0] : null);
    if (!x) throw new Error('Catatan ini baru saja diubah admin. Tutup, lalu baca lagi yang terbaru.');
    if (x.status === 'Selesai') throw new Error('Catatan ini sudah diselesaikan' + (x.pic ? ' oleh ' + x.pic : '') + '.');
    tab_('notes').getRange(x.no, 4, 1, 4).setNumberFormats([['@', '@', '@', 'dd-mm-yyyy hh:mm']]).setValues([['Selesai', balasan, pic, jamToko_()]]);
    return { log: ['NOTES', pic, x.catatan.slice(0, 200)], hasil: { catatan: x.catatan, balasan: balasan } };
  });
}

/* ---------- Alat bantu ---------- */
function tab_(k) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TAB[k]);
  if (!sh) throw new Error('Tab "' + TAB[k] + '" tidak ditemukan.');
  return sh;
}
let zonaFile_ = '';
function zona_() { return zonaFile_ || (zonaFile_ = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone()); }
/* Zona waktu file bisa berbeda dengan toko (file baru sering memakai zona Amerika). "Hari ini" selalu dihitung
   dengan jam toko, lalu ditulis sebagai tanggal menurut zona file supaya yang tampil di sel tetap benar. */
function hariIni_() { return tanggal_(Utilities.formatDate(new Date(), ZONA_TOKO, 'yyyy-MM-dd')); }
function tanggal_(s) { return Utilities.parseDate(s, zona_(), 'yyyy-MM-dd'); }
function jamToko_() { return Utilities.parseDate(Utilities.formatDate(new Date(), ZONA_TOKO, 'yyyy-MM-dd HH:mm'), zona_(), 'yyyy-MM-dd HH:mm'); }
/** Tanggal sebagai teks yyyy-MM-dd, jadi bisa langsung dibandingkan. Menerima tanggal asli maupun ketikan "28 Desember 2026". */
function kunciTgl_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, zona_(), 'yyyy-MM-dd');
  const m = /^\s*(\d{1,2})\s+([a-z]{3})[a-z]*\.?\s+(\d{4})\s*$/i.exec(String(v));
  if (!m) return '';
  const b = { jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, agu: 8, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, des: 12, dec: 12 }[m[2].toLowerCase()];
  return b ? m[3] + '-' + ('0' + b).slice(-2) + '-' + ('0' + m[1]).slice(-2) : '';
}
function tglTeks_(d) {
  const p = kunciTgl_(d).split('-');
  return Number(p[2]) + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sept', 'Okt', 'Nov', 'Des'][p[1] - 1] + ' ' + p[0];
}
function kunci_(fn) {
  const l = LockService.getScriptLock();
  if (!l.tryLock(25000)) throw new Error('Spreadsheet sedang dipakai kasir lain. Coba lagi sebentar.');
  try { const h = fn(); SpreadsheetApp.flush(); return h; } finally { l.releaseLock(); }
}
function pic_(p) {
  p = String(p || '').trim().toUpperCase();
  if (!p) throw new Error('PIC wajib dipilih.');
  return teks_(p);
}
function gabungPic_(lama, baru) {
  const a = String(lama || '').split(',').map(function (s) { return s.trim(); }).filter(String);
  if (a.indexOf(baru) < 0) a.push(baru);
  return a.join(', ');
}
function teks_(s) {
  s = String(s).trim();
  if (/^[=+]/.test(s)) throw new Error('Isian tidak boleh diawali tanda = atau +.');
  return s;
}
function isian_(d) {
  const x = {};
  ['nama', 'sku', 'kode', 'toko', 'harga', 'rumah', 'stok', 'min'].forEach(function (k) {
    if (!d || d[k] === undefined || d[k] === null) return;
    if (typeof d[k] === 'number' && !isFinite(d[k])) throw new Error('Angka tidak valid.');
    x[k] = typeof d[k] === 'number' ? d[k] : teks_(d[k]);
  });
  if (x.min !== undefined && x.min !== '' && (typeof x.min !== 'number' || x.min < 0)) throw new Error('Stok minimal harus berupa angka, paling kecil 0.');
  ['luna', 'label', 'update'].forEach(function (k) { if (d && d[k] !== undefined) x[k] = rapiYa_(d[k]); });
  return x;
}
function cekSku_(v, sku, id) {
  if (!sku) return;
  v.forEach(function (r) {
    if (r[10] !== id && String(r[2]).trim().toUpperCase() === sku.toUpperCase()) throw new Error('SKU ini sudah dipakai ' + r[3] + '.');
  });
}
function formatStok_(r) { return formatBarang_(r).concat(['0', '@', '@', '@', '@', '@']); }
function formatKeluar_(r) { return formatBarang_(r).concat(['0', '@', '@']); }
function formatTurnover_() { return [FMT_TGL, '@', FMT_RP, '@', '@']; }
function formatBarang_(r) {
  return [FMT_TGL, '@', '@', '@', '@', typeof r[5] === 'number' ? FMT_RP : '@', typeof r[6] === 'number' ? '0' : '@', typeof r[7] === 'number' ? '0' : '@'];
}

/** Membaca dari bawah sampai sebelum tanggal yang dicari, jadi tetap cepat walau datanya menumpuk.
    Baru berhenti setelah 30 baris berurutan lebih lama, supaya satu tanggal yang salah ketik tidak mengacaukan. */
function ekor_(sh, kolom, kNama, dari) {
  const akhir = sh.getLastRow(), baris = [];
  let atas = akhir + 1, contoh = 0, tglAkhir = '', lama = 0, sebelum = 0;
  while (atas > 2 && lama < 30) {
    const mulai = Math.max(2, atas - 200), v = sh.getRange(mulai, 1, atas - mulai, kolom).getValues();
    for (let i = v.length - 1; i >= 0 && lama < 30; i--) {
      if (v[i][kNama] === '') continue;
      if (!contoh) contoh = mulai + i;
      const t = kunciTgl_(v[i][0]);
      if (!t) continue;
      if (!tglAkhir) tglAkhir = t;
      if (t < dari) { if (!lama) sebelum = mulai + i; lama++; }
      else { lama = 0; baris.push({ no: mulai + i, v: v[i], t: t }); }
    }
    atas = mulai;
  }
  return { akhir: akhir, contoh: contoh, baris: baris, tglAkhir: tglAkhir, sebelum: sebelum };
}
function blokHariIni_(sh, kolom, kNama) {
  const hari = kunciTgl_(hariIni_()), e = ekor_(sh, kolom, kNama, hari);
  e.baris = e.baris.filter(function (b) { return b.t === hari; });
  e.perluPemisah = !!e.tglAkhir && e.tglAkhir !== hari;
  return e;
}
function adaTempat_(e, t) {
  return !!e.sebelum || !e.baris.some(function (b) { return b.t > t; }) || e.baris.some(function (b) { return b.t === t; });
}

/** Menaruh baris di blok tanggalnya. Bila blok itu belum ada, dibuatkan lengkap dengan baris birunya. */
function sisipHari_(sh, kolom, kNama, hari, isi, format) {
  const t = kunciTgl_(hari), e = ekor_(sh, kolom, kNama, t);
  if (!e.baris.some(function (b) { return b.t > t; })) {
    e.perluPemisah = !!e.tglAkhir && e.tglAkhir !== t;
    tambahBaris_(sh, e, isi, format);
    return;
  }
  const sama = e.baris.filter(function (b) { return b.t === t; })[0], acuan = sama ? sama.no : e.sebelum;
  sh.insertRowsAfter(acuan, isi.length + (sama ? 0 : 1));
  if (!sama) pasangPemisah_(sh, acuan + 1, acuan);
  isiBaris_(sh, acuan + (sama ? 1 : 2), acuan, isi, format);
}

/** Menghapus satu baris. Bila bloknya jadi kosong, baris biru yang dobel ikut dihapus. */
function hapusBaris_(sh, no) {
  sh.deleteRow(no);
  if (no > 2 && no <= sh.getMaxRows() && pemisah_(sh, no - 1) && pemisah_(sh, no)) sh.deleteRow(no);
}
function pemisah_(sh, no) {
  const r = sh.getRange(no, 1, 1, 4);
  return r.getValues()[0].join('') === '' && berwarna_(r.getBackground());
}

function tambahBaris_(sh, blok, isi, format) {
  if (!isi.length) return;
  let mulai = blok.akhir + 1;
  const butuh = mulai + isi.length - sh.getMaxRows();
  if (butuh > 0) sh.insertRowsAfter(sh.getMaxRows(), butuh);
  if (blok.perluPemisah) {
    if (!berwarna_(sh.getRange(mulai, 1).getBackground())) pasangPemisah_(sh, mulai, blok.akhir);
    mulai++;
  }
  isiBaris_(sh, mulai, blok.contoh, isi, format);
}
function pasangPemisah_(sh, no, akhir) {
  const lebar = sh.getMaxColumns(), p = barisPemisah_(sh, akhir), tujuan = sh.getRange(no, 1, 1, lebar);
  if (p) {
    sh.getRange(p, 1, 1, lebar).copyTo(tujuan, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
    sh.setRowHeight(no, sh.getRowHeight(p));
  } else tujuan.setBackground('#4a86e8');
}
function isiBaris_(sh, mulai, contoh, isi, format) {
  const semua = sh.getRange(mulai, 1, isi.length, sh.getMaxColumns());
  if (contoh) sh.getRange(contoh, 1, 1, sh.getMaxColumns()).copyTo(semua, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  semua.setBackground(null);
  sh.getRange(mulai, 1, isi.length, isi[0].length).setNumberFormats(isi.map(format)).setValues(isi);
}
function berwarna_(w) { return !!w && w.toLowerCase() !== '#ffffff'; }

/** Baris biru terakhir: baris kosong yang berwarna. */
function barisPemisah_(sh, akhir) {
  for (let bawah = akhir; bawah > 1; bawah -= 500) {
    const mulai = Math.max(2, bawah - 499), r = sh.getRange(mulai, 1, bawah - mulai + 1, 4), v = r.getValues(), w = r.getBackgrounds();
    for (let i = v.length - 1; i >= 0; i--) if (v[i].join('') === '' && berwarna_(w[i][0])) return mulai + i;
  }
  return 0;
}

/* ---------- Catatan dan pencegah data ganda ---------- */
function log_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(TAB.log);
  if (sh) return sh;
  sh = ss.getSheetByName('TEMP_PREFIX_LOG'); // nama lama
  if (sh) sh.setName(TAB.log);
  else {
    sh = ss.insertSheet(TAB.log, ss.getNumSheets());
    sh.getRange(1, 1, 1, 6).setValues([['WAKTU', 'JENIS', 'PIC', 'RINGKASAN', 'TRX', 'HASIL']]);
    sh.setFrozenRows(1);
  }
  sh.getRange(1, 7).setValue('DATA');
  return sh;
}

/** Catatan untuk tab Riwayat di aplikasi. Aplikasi mengirim baris terakhir yang sudah dimilikinya, jadi hanya yang baru yang dikirim. */
function riwayat_(d) {
  const sh = log_(), akhir = sh.getLastRow(), punya = Number(d.no) || 0;
  const lanjut = punya > 1 && punya <= akhir && String(sh.getRange(punya, 5).getValue()) === d.trx;
  let mulai = punya + 1;
  if (!lanjut) {
    const batas = Date.now() - 365 * 864e5;
    mulai = 2;
    if (akhir > 1) sh.getRange(2, 1, akhir - 1, 1).getValues().some(function (r) { if (r[0] instanceof Date && r[0].getTime() >= batas) return true; mulai++; return false; });
  }
  const n = Math.min(akhir - mulai + 1, 3000), hasil = { ulang: !lanjut, lagi: false, no: punya, trx: d.trx || '', baris: [] };
  if (n < 1) { if (!lanjut) { hasil.no = 0; hasil.trx = ''; } return hasil; }
  const v = sh.getRange(mulai, 1, n, 7).getValues();
  let total = null;
  hasil.baris = v.map(function (r, i) {
    const b = [mulai + i, r[0] instanceof Date ? Utilities.formatDate(r[0], zona_(), 'yyyy-MM-dd HH:mm') : '', String(r[1]), String(r[2]), String(r[3]), String(r[4]), String(r[5]), String(r[6])];
    if (r[1] === 'TERJUAL' && !r[6]) { // catatan versi lama tidak menyimpan total, jadi diambil dari Turnover
      total = total || totalTurnover_();
      b[7] = JSON.stringify({ total: total[r[4]] || 0 });
    }
    return b;
  });
  hasil.no = mulai + n - 1; hasil.trx = String(v[n - 1][4]); hasil.lagi = hasil.no < akhir;
  return hasil;
}
function totalTurnover_() {
  const sh = tab_('turnover'), n = sh.getLastRow() - 1, hasil = {};
  if (n > 0) sh.getRange(2, 3, n, 3).getValues().forEach(function (r) { if (r[2]) hasil[r[2]] = Number(r[0]) || 0; });
  return hasil;
}
function cariTrx_(trx) {
  const sh = log_(), akhir = sh.getLastRow(), mulai = Math.max(2, akhir - 499);
  if (akhir < 2) return null;
  const v = sh.getRange(mulai, 5, akhir - mulai + 1, 2).getValues();
  for (let i = v.length - 1; i >= 0; i--) if (v[i][0] === trx) return { hasil: JSON.parse(v[i][1]) };
  return null;
}
/** Kiriman ulang dengan nomor transaksi yang sama tidak diproses dua kali. */
function sekali_(trx, d, fn) {
  if (!trx) throw new Error('Nomor transaksi tidak ada.');
  return kunci_(function () {
    const lama = cariTrx_(trx);
    if (lama) return lama.hasil;
    if (!susunanStok_()) throw new Error('Spreadsheet belum disiapkan. Jalankan fungsi siapkan di Apps Script.');
    const h = fn();
    if (h.kurang) return h;
    const sh = log_(), no = sh.getLastRow() + 1;
    if (no > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 500);
    sh.getRange(no, 1, 1, 7).setNumberFormats([FMT_LOG]).setValues([[jamToko_()].concat(h.log, [trx, JSON.stringify(h.hasil), JSON.stringify(d)])]);
    return h.hasil;
  });
}
function cek_(d) { return kunci_(function () { return { tersimpan: cariTrx_(d.trx) }; }); }
`;
