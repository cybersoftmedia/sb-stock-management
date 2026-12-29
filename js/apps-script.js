/* Isi script untuk Google Apps Script. Disalin lewat tombol "Salin script" di Pengaturan.
   Jangan memakai tanda backtick atau dolar-kurawal di dalam script ini. */
window.APPS_SCRIPT = String.raw`/** SB Stock - penghubung aplikasi dengan spreadsheet ini. */
const TAB = { stock: 'Stock', keluar: 'Barang Keluar', kosong: 'Barang Kosong', turnover: 'Turnover', baru: 'Barang Baru', log: 'TEMP_LOGS' };
const STATUS = ['PUBLISH', 'PENDING REVIEW', 'DIHAPUS'];
const KOLOM = { tgl: 1, toko: 2, sku: 3, nama: 4, kode: 5, harga: 6, rumah: 7, stok: 8, status: 9, id: 10 };
const VERSI = 7; // samakan dengan VERSI_SCRIPT di js/backend.js
const LEBAR = 10; // jumlah kolom tab Stock yang dipakai aplikasi
const ZONA_TOKO = 'Asia/Jakarta'; // WITA: Asia/Makassar, WIT: Asia/Jayapura
const BATAS_KOREKSI = 7; // hari
const KUNING = '#ffff00'; // tanda di tab Barang Kosong: sudah diinput di Luna POS
const FMT_TGL = 'd mmm yyyy', FMT_RP = '"Rp"#,##0';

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
    sisipKolom_(tab_('stock'), ['STATUS', 'ID']);
    sisipKolom_(tab_('keluar'), ['QTY', 'PIC', 'ID']);
    const judul = tab_('turnover').getRange(1, 5);
    if (judul.getValue() === '') judul.setValue('ID TRANSAKSI');
    if (judul.getValue() !== 'ID TRANSAKSI') throw new Error('Kolom E di tab Turnover sudah terisi. Kosongkan dulu kolom itu.');
    const sh = tab_('stock');
    lengkapiStok_();
    const aturan = SpreadsheetApp.newDataValidation().requireValueInList(STATUS, true).setAllowInvalid(false).build();
    sh.getRange(2, KOLOM.status, sh.getMaxRows() - 1, 1).setDataValidation(aturan);
    log_();
    const pesan = 'Spreadsheet siap.\nTanggal hari ini: ' + Utilities.formatDate(new Date(), ZONA_TOKO, 'dd-MM-yyyy HH:mm') + '\nKode akses: ' + kodeAkses_();
    Logger.log(pesan);
    return pesan;
  });
}

function sisipKolom_(sh, judul) {
  const n = judul.length;
  if (sh.getRange(1, 9, 1, n).getDisplayValues()[0].join('|') === judul.join('|')) return;
  sh.insertColumnsBefore(9, n);
  const baris = sh.getMaxRows();
  // Format disalin dari kolom STOK TOKO, jadi garis dan baris biru ikut menyambung.
  sh.getRange(1, 8, baris, 1).copyTo(sh.getRange(1, 9, baris, n), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  sh.getRange(1, 9, 1, n).setValues([judul]);
  judul.forEach(function (j, i) { sh.setColumnWidth(9 + i, j === 'STATUS' ? 130 : j === 'PIC' ? 110 : 80); });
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
    const aksi = { tes: tes_, stok: stok_, cek: cek_, jual: jual_, kosong: kosong_, tambah: tambah_, ubah: ubah_, status: status_, koreksi: koreksi_, luna: luna_, riwayat: riwayat_ };
    if (!Object.prototype.hasOwnProperty.call(aksi, m.aksi)) throw new Error('Aksi tidak dikenal.');
    hasil = { ok: true, versi: VERSI, data: aksi[m.aksi](m.data || {}, m.trx) };
  } catch (err) {
    hasil = { ok: false, versi: VERSI, pesan: err.message };
  }
  return ContentService.createTextOutput(JSON.stringify(hasil)).setMimeType(ContentService.MimeType.JSON);
}

function tes_() {
  const j = tab_('stock').getRange(1, 9, 1, 2).getDisplayValues()[0].join('|');
  const k = tab_('keluar').getRange(1, 9, 1, 3).getDisplayValues()[0].join('|');
  if (j !== 'STATUS|ID' || k !== 'QTY|PIC|ID' || tab_('turnover').getRange(1, 5).getValue() !== 'ID TRANSAKSI') throw new Error('Spreadsheet belum disiapkan. Jalankan fungsi siapkan di Apps Script.');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return { nama: ss.getName(), url: ss.getUrl() };
}

/* ---------- Membaca stok ---------- */
function stok_(d) {
  tes_();
  let s = bacaStok_();
  if (s.perluId) { kunci_(lengkapiStok_); s = bacaStok_(); }
  const isi = JSON.stringify(s.baris);
  const sidik = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, isi, Utilities.Charset.UTF_8));
  return sidik === d.sidik ? { sama: true } : { sidik: sidik, baris: s.baris };
}

function bacaStok_() {
  const sh = tab_('stock'), n = sh.getLastRow() - 1;
  if (n < 1) return { baris: [], perluId: false };
  const v = sh.getRange(2, 1, n, LEBAR).getValues(), tgl = sh.getRange(2, 1, n, 1).getDisplayValues();
  const baris = [], dipakai = {};
  let perluId = false;
  v.forEach(function (r, i) {
    if (r[3] === '') return;
    if (!r[9] || dipakai[r[9]]) perluId = true;
    dipakai[r[9]] = true;
    baris.push(objek_(r, tgl[i][0]));
  });
  return { baris: baris, perluId: perluId };
}

function objek_(r, tgl) {
  return [String(r[9]), tgl, String(r[1]), String(r[2]), String(r[3]), String(r[4]), r[5], r[6], r[7], rapiStatus_(r[8])];
}
function rapiStatus_(s) { return String(s).trim().toUpperCase() || 'PUBLISH'; }

/** Memberi ID dan status pada baris yang belum punya, termasuk baris yang diketik admin sendiri. */
function lengkapiStok_() {
  const sh = tab_('stock'), n = sh.getLastRow() - 1;
  if (n < 1) return;
  const v = sh.getRange(2, 1, n, LEBAR).getValues(), dipakai = {};
  let no = idTerakhir_(v);
  const status = [], id = [];
  v.forEach(function (r) {
    const ada = r[3] !== '';
    let kode = r[9];
    if (ada && (!kode || dipakai[kode])) kode = formatId_(++no);
    if (kode) dipakai[kode] = true;
    status.push([ada && r[8] === '' ? 'PUBLISH' : r[8]]);
    id.push([kode]);
  });
  sh.getRange(2, KOLOM.status, n, 1).setValues(status);
  sh.getRange(2, KOLOM.id, n, 1).setValues(id);
  PropertiesService.getScriptProperties().setProperty('ID', String(no));
}
function formatId_(no) { return 'B' + ('0000' + no).slice(-Math.max(5, String(no).length)); }
function idTerakhir_(v) {
  let no = Number(PropertiesService.getScriptProperties().getProperty('ID')) || 0;
  v.forEach(function (r) { const m = /^B(\d+)$/.exec(r[r.length - 1]); if (m) no = Math.max(no, Number(m[1])); });
  return no;
}

function cariBaris_(ids) {
  if (!ids.length) return [];
  const sh = tab_('stock'), n = sh.getLastRow() - 1, peta = {};
  sh.getRange(2, KOLOM.id, n, 1).getValues().forEach(function (r, i) { if (r[0]) peta[r[0]] = i + 2; });
  return ids.map(function (id) {
    if (!peta[id]) throw new Error('Barang tidak ditemukan di spreadsheet. Muat ulang data stok.');
    return { no: peta[id], v: sh.getRange(peta[id], 1, 1, LEBAR).getValues()[0] };
  });
}

/* ---------- Penjualan ---------- */
function jual_(d, trx) {
  return sekali_(trx, d, function () {
    const pic = pic_(d.pic), total = Number(d.total);
    if (!d.items || !d.items.length) throw new Error('Belum ada barang.');
    if (!isFinite(total) || total < 0) throw new Error('Total tidak valid.');
    const hari = hariIni_(), sh = tab_('stock'), daftar = daftarBaru_(sh, d.baru || [], hari);
    const lamaS = cariBaris_(d.items.map(function (x) { return x.id; }).filter(function (id) { return !daftar[id]; }));
    const baris = d.items.map(function (x) { return daftar[x.id] || lamaS.shift(); });
    const kurang = [];
    const items = baris.map(function (b, i) {
      const qty = d.items[i].qty, id = b.id || d.items[i].id, dari = Number(b.v[7]) || 0;
      if (rapiStatus_(b.v[8]) !== 'PUBLISH') throw new Error(b.v[3] + ' belum berstatus PUBLISH.');
      if (Math.floor(qty) !== qty || qty < 1) throw new Error('Jumlah ' + b.v[3] + ' tidak valid.');
      // Stok kurang hanya diterima bila kasir sudah melihat angka stok yang sama dan menyetujuinya.
      if (b.no && qty > dari && (d.setuju || {})[id] !== dari) kurang.push({ id: id, stok: dari });
      return { no: b.no, v: b.v, id: id, qty: qty, dari: dari, sisa: dari - qty };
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
      const shB = tab_('baru'), akhir = sh.getLastRow(), akhirB = shB.getLastRow();
      PropertiesService.getScriptProperties().setProperty('ID', tambahan[tambahan.length - 1].id.slice(1));
      tambahBaris_(sh, { akhir: akhir, contoh: akhir, perluPemisah: false }, tambahan.map(function (x) { return x.v.slice(0, 7).concat([x.sisa, 'PUBLISH', x.id]); }), formatStok_);
      // Tab Barang Baru dipakai untuk menginput barang ke Luna POS, jadi stoknya stok awal sebelum terjual.
      tambahBaris_(shB, { akhir: akhirB, contoh: akhirB, perluPemisah: false }, tambahan.map(function (x) { return x.v.slice(0, 8); }), formatBarang_);
    }
    items.forEach(function (x) {
      if (!x.no) return;
      sh.getRange(x.no, KOLOM.tgl).setNumberFormat(FMT_TGL).setValue(hari);
      sh.getRange(x.no, KOLOM.stok).setNumberFormat('0').setValue(x.sisa);
    });
    gabung.forEach(function (g) { shK.getRange(g.no, 8, 1, 3).setValues([g.isi]); });
    tambahBaris_(shK, blokK, baru, formatKeluar_);
    tambahBaris_(shT, blokT, [[hari, nama, total, pic, trx]], formatTurnover_);

    const tgl = tglTeks_(hari);
    return {
      log: ['TERJUAL', pic, nama],
      hasil: items.map(function (x) {
        const h = { id: x.id, nama: String(x.v[3]), qty: x.qty, dari: x.dari, sisa: x.sisa, tgl: tgl };
        if (!x.no) { h.baru = true; h.harga = x.v[5]; }
        return h;
      })
    };
  });
}

/** Menyiapkan barang yang belum terdaftar. Belum ada yang ditulis di sini; id sementara dari aplikasi diganti ID resmi. */
function daftarBaru_(sh, baru, hari) {
  const hasil = {};
  if (!baru.length) return hasil;
  tab_('baru');
  const n = sh.getLastRow() - 1, v = n < 1 ? [] : sh.getRange(2, 1, n, LEBAR).getValues(), ada = {};
  const rapi = function (s) { return String(s).trim().replace(/\s+/g, ' ').toLowerCase(); };
  v.forEach(function (r) { if (rapiStatus_(r[8]) === 'PUBLISH') ada[rapi(r[3])] = true; });
  let no = idTerakhir_(v);
  baru.forEach(function (b) {
    const x = isian_({ nama: b.nama, harga: b.harga, stok: b.stok });
    if (!x.nama) throw new Error('Nama barang wajib diisi.');
    if (typeof x.harga !== 'number' || x.harga < 0) throw new Error('Harga ' + x.nama + ' tidak valid.');
    if (typeof x.stok !== 'number' || x.stok < 0 || Math.floor(x.stok) !== x.stok) throw new Error('Stok ' + x.nama + ' tidak valid.');
    if (ada[rapi(x.nama)]) throw new Error(x.nama + ' ternyata sudah ada di tab Stock. Ubah jumlah terjualnya menjadi 0, muat ulang, lalu pilih barangnya dari daftar.');
    ada[rapi(x.nama)] = true;
    const id = formatId_(++no);
    hasil[b.id] = { id: id, v: [hari, '', '', x.nama, '', x.harga, '', x.stok, 'PUBLISH', id] };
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
    const shK = tab_('keluar'), shT = tab_('turnover'), sh = tab_('stock'), shB = tab_('kosong');
    const awal = items.reduce(function (t, x) { return [t, x.dari, x.ke].sort()[0]; }, asal.tgl);
    const ekorK = ekor_(shK, 11, 3, awal), ekorT = ekor_(shT, 5, 1, awal);
    const nota = ekorT.baris.filter(function (b) { return b.v[4] === d.asal; })[0], kurang = [];
    if (!nota) throw new Error('Baris penjualan ini tidak ada lagi di tab Turnover. Minta admin membetulkannya di spreadsheet.');
    if ((notaPindah && !adaTempat_(ekorT, tglNota)) || items.some(function (x) { return x.pindah && !adaTempat_(ekorK, x.ke); })) throw new Error('Tempat untuk tanggal itu tidak ditemukan. Minta admin memindahkannya di spreadsheet.');
    cariBaris_(berubah.map(function (x) { return x.id; })).forEach(function (b, i) {
      const x = berubah[i], stok = Number(b.v[7]) || 0;
      x.no = b.no; x.v = b.v; x.sisa = stok + x.lama - x.qty;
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
      sh.getRange(x.no, KOLOM.stok).setNumberFormat('0').setValue(x.sisa);
      if (x.pindah && kunciTgl_(x.v[0]) === x.dari && (x.habis || maju)) { sh.getRange(x.no, KOLOM.tgl).setNumberFormat(FMT_TGL).setValue(hari); x.tgl = tglTeks_(hari); }
      kosong.forEach(function (b) {
        if (b.t !== x.dari || String(b.v[2]) !== String(x.v[2]) || String(b.v[3]) !== String(x.v[3])) return;
        if (beda) shB.getRange(b.no, 8).setValue((Number(b.v[7]) || 0) + beda);
        if (x.pindah && x.habis) { shB.getRange(b.no, 1).setNumberFormat(FMT_TGL).setValue(hari); x.kosong = true; }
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
        items: items.map(function (x) { return { id: x.id, nama: x.nama, qty: x.qty, tgl: teks(x.ke), tglLama: teks(x.dari), kosong: !!x.kosong }; }),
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
    const blok = blokHariIni_(sh, 9, 3), baru = [], nama = [], gabung = [], tgl = tglTeks_(hari), hasil = [];
    cariBaris_(d.ids).forEach(function (b) {
      const lama = blok.baris.filter(function (x) { return String(x.v[2]) === String(b.v[2]) && String(x.v[3]) === String(b.v[3]); })[0];
      if (lama) gabung.push({ no: lama.no, isi: [b.v[7], gabungPic_(lama.v[8], pic)] });
      else baru.push([hari].concat(b.v.slice(1, 8), [pic]));
      nama.push(b.v[3] + ' (sisa ' + b.v[7] + ')');
      hasil.push({ id: String(b.v[KOLOM.id - 1]), nama: String(b.v[3]), sku: String(b.v[2]), sisa: b.v[7], tgl: tgl, luna: !!lama && tandaLuna_(sh.getRange(lama.no, 4).getBackground()) === 1 });
    });
    gabung.forEach(function (g) { sh.getRange(g.no, 8, 1, 2).setValues([g.isi]); });
    blok.perluPemisah = false; // tab ini memang tidak memakai baris biru
    tambahBaris_(sh, blok, baru, function (r) { return formatBarang_(r).concat(['@']); });
    return { log: ['BARANG KOSONG', pic, nama.join(', ')], hasil: hasil };
  });
}

/** Tanda warna sebuah baris Barang Kosong: 0 belum di Luna POS, 1 sudah (kuning), 2 warna lain yang tidak boleh diubah aplikasi. */
function tandaLuna_(w) {
  w = String(w).toLowerCase();
  if (w === KUNING) return 1;
  // Putih dan abu-abu muda adalah warna selang-seling tabel, bukan tanda.
  const m = /^#(..)(..)(..)$/.exec(w);
  return !m || [m[1], m[2], m[3]].every(function (x) { return parseInt(x, 16) >= 235; }) ? 0 : 2;
}

/** Memberi atau menghapus tanda kuning. Barisnya dicari lewat tanggal, SKU, dan nama; bila kembar, yang paling bawah. */
function luna_(d, trx) {
  return sekali_(trx, d, function () {
    const pic = pic_(d.pic), sh = tab_('kosong'), lebar = sh.getMaxColumns();
    if (!d.items || !d.items.length) throw new Error('Belum ada yang diubah.');
    const awal = d.items.map(function (x) { return kunciTgl_(x.tgl); }).sort()[0], ada = ekor_(sh, 9, 3, awal).baris;
    const ubah = d.items.map(function (x) {
      const t = kunciTgl_(x.tgl);
      const b = ada.filter(function (k) { return k.t === t && String(k.v[2]) === x.sku && String(k.v[3]) === x.nama; }).sort(function (a, c) { return c.no - a.no; })[0];
      if (!b) throw new Error(x.nama + ' tanggal ' + x.tgl + ' tidak ada lagi di tab Barang Kosong. Periksa langsung di spreadsheet.');
      if (tandaLuna_(sh.getRange(b.no, 4).getBackground()) === 2) throw new Error(x.nama + ' punya tanda warna lain di spreadsheet. Ubah langsung di sana.');
      return { no: b.no, nama: x.nama, luna: !!x.luna };
    });
    ubah.forEach(function (x) {
      if (x.luna) { // KODE dan HARGA dibiarkan, sama seperti penandaan manual
        sh.getRange(x.no, 1, 1, 4).setBackground(KUNING);
        sh.getRange(x.no, 7, 1, lebar - 6).setBackground(KUNING);
        return;
      }
      const w = sh.getRange(x.no, 1, 1, lebar).getBackgrounds()[0];
      [[1, 4], [5, 1], [6, 1], [7, lebar - 6]].forEach(function (b) { if (tandaLuna_(w[b[0] - 1]) === 1) sh.getRange(x.no, b[0], 1, b[1]).setBackground(null); });
    });
    return { log: ['LUNA POS', pic, ubah.map(function (x) { return x.nama + (x.luna ? ': sudah' : ': belum'); }).join(', ')], hasil: true };
  });
}

/* ---------- Kelola stok ---------- */
function tambah_(d, trx) {
  return sekali_(trx, d, function () {
    const pic = pic_(d.pic), x = isian_(d.isi), sh = tab_('stock'), n = sh.getLastRow() - 1;
    if (!x.nama) throw new Error('Nama barang wajib diisi.');
    if (typeof x.stok !== 'number') throw new Error('Stok toko wajib diisi.');
    const v = sh.getRange(2, 1, n, LEBAR).getValues();
    cekSku_(v, x.sku, '');
    const no = idTerakhir_(v) + 1, id = formatId_(no), hari = hariIni_();
    const r = [hari, x.toko || '', x.sku || '', x.nama, x.kode || '', x.harga === undefined ? '' : x.harga, x.rumah === undefined ? '' : x.rumah, x.stok, 'PENDING REVIEW', id];
    PropertiesService.getScriptProperties().setProperty('ID', String(no));
    tambahBaris_(sh, { akhir: n + 1, contoh: n + 1, perluPemisah: false }, [r], formatStok_);
    return { log: ['TAMBAH', pic, x.nama], hasil: objek_(r, tglTeks_(hari)) };
  });
}

function ubah_(d, trx) {
  return sekali_(trx, d, function () {
    const pic = pic_(d.pic), baru = isian_(d.isi), sh = tab_('stock'), b = cariBaris_([d.id])[0];
    const kunci = Object.keys(baru);
    if (!kunci.length) throw new Error('Belum ada yang diubah.');
    if (baru.nama === '') throw new Error('Nama barang wajib diisi.');
    kunci.forEach(function (k) {
      if (String(b.v[KOLOM[k] - 1]).trim() !== String(d.awal[k]).trim()) throw new Error('Data barang ini baru saja diubah orang lain. Tutup formulir, muat ulang, lalu coba lagi.');
    });
    if (baru.sku) cekSku_(sh.getRange(2, 1, sh.getLastRow() - 1, LEBAR).getValues(), baru.sku, d.id);
    const catatan = [];
    kunci.forEach(function (k) {
      const sel = sh.getRange(b.no, KOLOM[k]), angka = typeof baru[k] === 'number';
      sel.setNumberFormat(k === 'harga' && angka ? FMT_RP : angka ? '0' : '@').setValue(baru[k]);
      catatan.push(k + ': ' + b.v[KOLOM[k] - 1] + ' > ' + baru[k]);
      b.v[KOLOM[k] - 1] = baru[k];
    });
    return { log: ['UBAH', pic, b.v[3] + ' | ' + catatan.join('; ')], hasil: objek_(b.v, sh.getRange(b.no, 1).getDisplayValue()) };
  });
}

/** Aplikasi hanya boleh menghapus (soft delete) atau memulihkan ke PENDING REVIEW. PUBLISH hanya lewat spreadsheet. */
function status_(d, trx) {
  return sekali_(trx, d, function () {
    const pic = pic_(d.pic), sh = tab_('stock'), b = cariBaris_([d.id])[0], dari = rapiStatus_(b.v[8]);
    const boleh = (d.status === 'DIHAPUS' && dari !== 'DIHAPUS') || (d.status === 'PENDING REVIEW' && dari === 'DIHAPUS');
    if (!boleh) throw new Error('Status barang ini sudah berubah. Muat ulang data stok.');
    if (d.status === 'DIHAPUS' && !d.alasan) throw new Error('Alasan wajib diisi.');
    sh.getRange(b.no, KOLOM.status).setValue(d.status);
    b.v[8] = d.status;
    return { log: [d.status === 'DIHAPUS' ? 'HAPUS' : 'PULIHKAN', pic, b.v[3] + (d.alasan ? ' | Alasan: ' + d.alasan : '')], hasil: objek_(b.v, sh.getRange(b.no, 1).getDisplayValue()) };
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
  ['nama', 'sku', 'kode', 'toko', 'harga', 'rumah', 'stok'].forEach(function (k) {
    if (!d || d[k] === undefined || d[k] === null) return;
    if (typeof d[k] === 'number' && !isFinite(d[k])) throw new Error('Angka tidak valid.');
    x[k] = typeof d[k] === 'number' ? d[k] : teks_(d[k]);
  });
  return x;
}
function cekSku_(v, sku, id) {
  if (!sku) return;
  v.forEach(function (r) {
    if (r[9] !== id && String(r[2]).trim().toUpperCase() === sku.toUpperCase()) throw new Error('SKU ini sudah dipakai ' + r[3] + '.');
  });
}
function formatStok_(r) { return formatBarang_(r).concat(['@', '@']); }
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
    const h = fn();
    if (h.kurang) return h;
    const sh = log_(), no = sh.getLastRow() + 1;
    if (no > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 500);
    sh.getRange(no, 1, 1, 7).setNumberFormats([['dd-mm-yyyy hh:mm', '@', '@', '@', '@', '@', '@']]).setValues([[jamToko_()].concat(h.log, [trx, JSON.stringify(h.hasil), JSON.stringify(d)])]);
    return h.hasil;
  });
}
function cek_(d) { return kunci_(function () { return { tersimpan: cariTrx_(d.trx) }; }); }
`;
