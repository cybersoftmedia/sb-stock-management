/* Penghubung aplikasi dengan Apps Script, ditambah penyimpanan di browser:
   - localStorage: alamat koneksi dan daftar PIC
   - IndexedDB: salinan stok dan riwayat dari spreadsheet, supaya tampil dan dicari seketika */
(function () {
  'use strict';
  const RETENSI_HARI = 365;
  const KUNCI_SETELAN = 'sb-stock-setelan', KUNCI_GAGAL = 'sb-stock-belum-pasti';
  const FIELD = ['id', 'tgl', 'toko', 'sku', 'nama', 'kode', 'harga', 'rumah', 'stok', 'status', 'luna', 'label', 'tab', 'min', 'update']; // tab: 1 bila dari Stok Custom, min: stok minimal, update: UPDATE LUNA
  const VERSI_SCRIPT = 19, VERSI_RIWAYAT = 7, VERSI_KOREKSI = 3, VERSI_KOLOM = 8, VERSI_MASUK = 11, VERSI_NOTES = 13, VERSI_MIN = 14, VERSI_RUMAH = 15, VERSI_LUNA = 18; // samakan dengan VERSI di js/apps-script.js
  const SCRIPT_LAMA = 'Belum disimpan. Script di spreadsheet masih versi lama. Minta admin memperbaruinya: Pengaturan, bagian Memperbarui script.';
  let versiScript = 0;
  /* Mode testing (simulasi) dan produksi punya koneksi, salinan stok, dan riwayat sendiri-sendiri, supaya datanya tidak pernah bercampur. */
  const MODE = ['testing', 'produksi'];
  const akhiran = () => setelan.mode === 'produksi' ? '-produksi' : '', kunciGagal = () => KUNCI_GAGAL + akhiran();
  let idb = null, stok = [], sidik = '', versiTulis = 0, setelan = null;

  const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const tunggu = ms => new Promise(r => setTimeout(r, ms));
  const keObjek = r => Object.fromEntries(FIELD.map((f, i) => [f, r[i]]));
  const baca = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };

  function openIdb() {
    return new Promise((ok, no) => {
      const r = indexedDB.open('sb-stock' + akhiran(), 2);
      r.onupgradeneeded = e => {
        if (e.oldVersion < 1) {
          r.result.createObjectStore('kv');
          r.result.createObjectStore('history', { keyPath: 'no', autoIncrement: true }).createIndex('ts', 'ts'); // riwayat lama, hanya milik browser ini
        }
        r.result.createObjectStore('riwayat', { keyPath: 'trx' }).createIndex('ts', 'ts');
      };
      r.onblocked = () => no(new Error('SB Stock versi lama masih terbuka di tab lain. Tutup tab itu'));
      r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); ok(r.result); };
      r.onerror = () => no(r.error);
    });
  }
  /* Menulis ke penyimpanan browser. Kegagalan di sini tidak boleh terlihat sebagai "gagal menyimpan",
     karena datanya sudah masuk ke spreadsheet dan karyawan akan menyimpan dua kali. */
  async function tulisLokal(toko, fn) {
    for (let ke = 0; ke < 2; ke++) {
      try { await req(fn(idb.transaction(toko, 'readwrite').objectStore(toko))); return true; }
      catch (e) {
        console.warn('Penyimpanan browser gagal', e);
        try { idb = await openIdb(); } catch { return false; } // koneksi bisa ditutup browser setelah lama terbuka
      }
    }
    return false;
  }
  const simpanCache = () => tulisLokal('kv', t => t.put({ url: setelan.url, sidik, stok }, 'stok'));

  class GagalJaringan extends Error {}
  let sidikKosong = '';
  // Susunan kolom Barang Masuk berubah di versi ini, jadi script lama tidak boleh dibaca maupun ditulisi.
  async function bacaBaru(aksi, data, perlu = VERSI_MASUK) {
    if (!versiScript) await panggil('tes', {});
    if (versiScript < perlu) throw new Error('Script di spreadsheet masih versi lama. Minta admin memperbaruinya di Pengaturan.');
    return panggil(aksi, data);
  }

  async function panggil(aksi, data, trx, s = setelan) {
    if (!s.url || !s.kode) throw new Error('Belum terhubung ke spreadsheet. Buka Pengaturan.');
    let j;
    try {
      // text/plain supaya browser tidak mengirim preflight, yang tidak didukung Apps Script.
      const r = await fetch(s.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ kode: s.kode, aksi, data, trx }), signal: AbortSignal.timeout(60000) });
      j = await r.json();
    } catch {
      throw new GagalJaringan(navigator.onLine ? 'Spreadsheet tidak menjawab.' : 'Internet terputus.');
    }
    const versi = j.versi || 1;
    if (s === setelan) versiScript = versi;
    if (!j.ok) throw new Error(versi < VERSI_SCRIPT && /tidak dikenal|belum disiapkan/.test(j.pesan) ? 'Script di spreadsheet masih versi lama. Perbarui lewat Pengaturan, bagian Memperbarui script.' : j.pesan);
    return j.data;
  }

  /* Setiap penyimpanan punya nomor transaksi. Bila koneksi putus, kiriman diulang dengan nomor yang sama,
     sehingga spreadsheet tidak pernah mencatat dua kali. */
  async function tulis(aksi, data) {
    // Script lama mengabaikan tanggal koreksi tetapi tetap menyimpan, jadi versinya harus dicek sebelum mengirim.
    // Aksi lain tetap jalan dengan script lama selama susunan kolomnya masih cocok (dicek oleh 'tes').
    const perlu = aksi === 'koreksi' ? VERSI_KOREKSI : aksi === 'selesaiNote' ? VERSI_NOTES : aksi === 'rumahKeToko' ? VERSI_RUMAH : aksi === 'luna' || (aksi === 'ubah' && data.isi.update !== undefined) ? VERSI_LUNA : data.isi?.min !== undefined ? VERSI_MIN : /Masuk$/.test(aksi) ? VERSI_MASUK : data.baru || ['tambah', 'ubah', 'pindah', 'status'].includes(aksi) ? VERSI_KOLOM : 0;
    if (versiScript < Math.max(perlu, VERSI_KOREKSI)) {
      await panggil('tes', {});
      if (versiScript < perlu) throw new Error(SCRIPT_LAMA);
    }
    let trx = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    const isi = JSON.stringify([setelan.url, aksi, data]);
    const gagal = baca(kunciGagal());
    if (gagal && gagal.isi === isi) trx = gagal.trx;
    else if (gagal && JSON.parse(gagal.isi)[0] === setelan.url) {
      const c = await panggil('cek', { trx: gagal.trx });
      localStorage.removeItem(kunciGagal());
      if (c.tersimpan) {
        const [, aksiLama, dataLama] = JSON.parse(gagal.isi);
        await catat(aksiLama, c.tersimpan.hasil, dataLama, gagal.trx);
        await Backend.muat();
        throw new Error('Penyimpanan sebelumnya yang sempat terputus ternyata sudah masuk ke spreadsheet. Periksa dulu Riwayat, lalu simpan lagi bila ini memang transaksi baru.');
      }
    }
    versiTulis++;
    try {
      for (let ke = 0; ; ke++) {
        try {
          const h = await panggil(aksi, data, trx);
          localStorage.removeItem(kunciGagal());
          return { h, trx };
        } catch (e) {
          if (!(e instanceof GagalJaringan)) { localStorage.removeItem(kunciGagal()); throw e; }
          localStorage.setItem(kunciGagal(), JSON.stringify({ trx, isi }));
          if (ke === 2) throw new Error(e.message + ' Belum pasti tersimpan. Tekan simpan lagi tanpa mengubah isian; data tidak akan tercatat dua kali.');
          await tunggu(1500 * (ke + 1));
        }
      }
    } finally { versiTulis++; }
  }

  const BULAN = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, Mei: 5, Jun: 6, Jul: 7, Agu: 8, Sept: 9, Okt: 10, Nov: 11, Des: 12 };
  const isoTgl = t => { if (!t) return null; const [d, b, y] = t.split(' '); return `${y}-${String(BULAN[b]).padStart(2, '0')}-${d.padStart(2, '0')}`; };
  const uang = n => 'Rp' + (n || 0).toLocaleString('id-ID');
  const JENIS = { jual: 'TERJUAL', koreksi: 'KOREKSI', kosong: 'BARANG KOSONG', pindah: 'PINDAH KE STOCK', tambah: 'TAMBAH', ubah: 'UBAH',
    cekMasuk: 'CEK BARANG MASUK', gabungMasuk: 'GABUNG KE STOCK', kosongkanMasuk: 'KOSONGKAN BARANG MASUK', selesaiNote: 'NOTES', rumahKeToko: 'RUMAH KE TOKO', luna: 'LUNA POS' };
  const jenisDari = (aksi, d) => JENIS[aksi] || (d.status === 'DIHAPUS' ? 'HAPUS' : 'PULIHKAN');

  /* Menyusun satu catatan riwayat dari hasil (h) dan data kiriman (d). Dipakai untuk penyimpanan yang baru terjadi
     maupun untuk baris TEMP_LOGS. Baris versi lama tidak punya d yang lengkap, jadi memakai ringkasannya. */
  function susun(jenis, h, d, trx, ringkasan) {
    const isi = (ringkas, detail) => ({ ringkas, detail: { trx, ...detail } });
    if (jenis === 'TERJUAL') return isi(h.map(x => x.nama + ' x' + x.qty).join(', '), {
      total: d.total, items: h.map(({ id, nama, qty, tgl }) => ({ id, nama, qty, tgl: isoTgl(tgl) })),
      baris: h.map(x => x.nama + (x.baru ? ': barang custom baru, stok ' : ': stok ') + x.dari + ' → ' + x.sisa)
    });
    if (jenis === 'KOREKSI') {
      const nama = [], baris = [];
      if (d.tercatat) for (const x of h.items) {
        const jumlah = x.qty !== d.tercatat[x.id], tanggal = x.tgl !== x.tglLama;
        if (jumlah || tanggal) nama.push(x.nama);
        if (jumlah) baris.push(`${x.nama}: terjual ${d.tercatat[x.id]} → ${x.qty}`);
        if (tanggal) baris.push(`${x.nama}: tanggal ${x.tglLama} → ${x.tgl}`);
      }
      if (d.totalLama !== undefined && d.totalLama !== h.total) baris.push(`Total: ${uang(d.totalLama)} → ${uang(h.total)}`);
      if (d.alasan) baris.push('Alasan: ' + d.alasan);
      return isi(d.tercatat ? nama.join(', ') || 'Total penjualan' : ringkasan, {
        asal: h.asal, total: h.total, tgl: isoTgl(h.tgl), items: h.items.map(({ id, nama, qty, tgl }) => ({ id, nama, qty, tgl: isoTgl(tgl) })),
        baris
      });
    }
    if (/MASUK$|^GABUNG/.test(jenis) && Array.isArray(h.baris)) return isi(h.baris.length + ' barang', { baris: h.baris });
    if (jenis === 'NOTES') return isi(h.catatan, { baris: [h.balasan ? 'Balasan: ' + h.balasan : 'Selesai tanpa balasan'] });
    if (jenis === 'RUMAH KE TOKO') { const x = keObjek(h); return isi(x.nama + ' x' + d.qty, { baris: [`Stok rumah ${x.rumah + d.qty} → ${x.rumah}, stok toko ${x.stok - d.qty} → ${x.stok}`] }); }
    if (jenis === 'BARANG KOSONG') return Array.isArray(h) ? isi(h.map(x => x.nama + ' (sisa ' + x.sisa + ')').join(', '), {})
      : isi(ringkasan || d.ids.map(id => { const s = stok.find(x => x.id === id); return s ? s.nama + ' (sisa ' + s.stok + ')' : id; }).join(', '), {});
    if (jenis === 'LUNA POS' && h.items) return isi(h.items.map(x => x.nama).join(', '), { baris: [(h.kolom === 'update' ? 'Update Luna' : 'Tambah Luna') + ' menjadi ' + h.luna] });
    if (jenis === 'LUNA POS' && d.items) return isi(d.items.map(x => x.nama).join(', '), { // jenis lama, sekarang memakai kolom TAMBAH LUNA
      baris: d.items.map(x => x.nama + (x.luna ? ': sudah di Luna' : ': belum di Luna'))
    });
    if (jenis === 'TAMBAH' && d.isi) return isi(d.isi.nama, { baris: ['Stok awal ' + d.isi.stok + ', menunggu persetujuan admin'] });
    if (jenis === 'PINDAH KE STOCK' && d.isi) return isi(d.isi.nama, { baris: ['Dipindahkan dari Stok Custom, menunggu persetujuan admin'] });
    if (jenis === 'UBAH' && d.beda) return isi(keObjek(h).nama, { baris: d.beda });
    if (d.status) return isi(keObjek(h).nama, { baris: ['Status: ' + d.status].concat(d.alasan ? ['Alasan: ' + d.alasan] : []) });
    return isi(ringkasan, {});
  }
  // Ditampilkan langsung tanpa menunggu spreadsheet; nanti ditimpa baris TEMP_LOGS yang nomor transaksinya sama.
  async function catat(aksi, h, d, trx) {
    const ts = Date.now(), jenis = jenisDari(aksi, d);
    if (!await tulisLokal('riwayat', t => t.put({ trx, ts, urut: 1e9 + ts, jenis, pic: d.pic, ...susun(jenis, h, d, trx) }))) Backend.saatRiwayatGagal?.();
  }
  const kursorRiwayat = async () => { const k = await Backend.ambilKv('riwayat'); return k?.url === setelan.url ? k : null; };
  async function ambilRiwayat() {
    let berubah = false;
    for (;;) {
      const k = await kursorRiwayat(), versi = versiTulis, r = await panggil('riwayat', { no: k?.no || 0, trx: k?.trx || '' });
      if (versi !== versiTulis) return berubah;
      const baris = r.baris.flatMap(([urut, waktu, jenis, pic, ringkasan, trx, hasil, data]) => {
        const ts = new Date(waktu.replace(' ', 'T')).getTime();
        if (!trx || !(ts > Date.now() - RETENSI_HARI * 864e5)) return [];
        let isi;
        try { isi = susun(jenis, JSON.parse(hasil), data ? JSON.parse(data) : {}, trx, ringkasan); }
        catch { isi = { ringkas: ringkasan, detail: { baris: [] } }; } // baris yang pernah diedit tangan
        return [{ trx, ts, urut, jenis, pic, ...isi }];
      });
      if (!await tulisLokal('riwayat', t => { if (r.ulang) t.clear(); baris.forEach(b => t.put(b)); return t.count(); })) return berubah;
      await Backend.simpanKv('riwayat', { url: setelan.url, no: r.no, trx: r.trx });
      berubah = berubah || r.ulang || baris.length > 0;
      if (!r.lagi) return berubah;
    }
  }
  let jalanRiwayat = null, riwayatBersama = false;

  async function terapkan(baris) {
    for (const r of baris) {
      const i = stok.findIndex(s => s.id === r.id);
      if (i < 0) stok.push(r); else Object.assign(stok[i], r);
    }
    sidik = '';
    await simpanCache();
  }

  async function ubahStok(aksi, data) {
    const { h, trx } = await tulis(aksi, data);
    await terapkan([keObjek(h)]);
    await catat(aksi, h, data, trx);
  }

  function susunSetelan(s) {
    const k = m => ({ url: '', kode: '', sheet: null, ...s.koneksi?.[m] });
    const koneksi = { testing: k('testing'), produksi: k('produksi') };
    if (!s.koneksi && s.url) koneksi.testing = { url: s.url, kode: s.kode || '', sheet: s.sheet || null }; // setelan sebelum ada mode
    return { mode: MODE.includes(s.mode) ? s.mode : 'testing', koneksi, pic: Array.isArray(s.pic) ? s.pic : [], suara: typeof s.suara === 'string' ? s.suara : 'sirine',
      get url() { return this.koneksi[this.mode].url; }, get kode() { return this.koneksi[this.mode].kode; }, get sheet() { return this.koneksi[this.mode].sheet; } };
  }
  // Digabung dengan isi terakhir, karena tab lain bisa sudah mengubah bagian yang lain.
  function simpanSetelan(ubah) {
    const { mode, koneksi, pic, suara } = susunSetelan(baca(KUNCI_SETELAN) || {});
    localStorage.setItem(KUNCI_SETELAN, JSON.stringify({ mode, koneksi, pic, suara, ...ubah({ mode, koneksi, pic }) }));
  }

  const Backend = window.Backend = {
    async init() {
      setelan = susunSetelan(baca(KUNCI_SETELAN) || {});
      idb = await openIdb();
      const c = await req(idb.transaction('kv').objectStore('kv').get('stok'));
      if (c && c.url === setelan.url) { stok = c.stok; sidik = c.sidik; }
      // Yang dibuang hanya salinan di browser setelah lewat 1 tahun. Catatan di TEMP_LOGS tidak pernah dihapus aplikasi.
      for (const toko of ['history', 'riwayat']) {
        const kur = idb.transaction(toko, 'readwrite').objectStore(toko).index('ts').openCursor(IDBKeyRange.upperBound(Date.now() - RETENSI_HARI * 864e5));
        kur.onsuccess = () => { if (kur.result) { kur.result.delete(); kur.result.continue(); } };
      }
      riwayatBersama = !!await kursorRiwayat();
      if (navigator.storage?.persist) navigator.storage.persist();
    },
    stock: () => stok,
    setelan: () => setelan,
    versiScript: () => ({ kini: versiScript, perlu: VERSI_SCRIPT }),
    simpanKv: (kunci, nilai) => tulisLokal('kv', t => t.put(nilai, kunci)),
    ambilKv: kunci => req(idb.transaction('kv').objectStore('kv').get(kunci)).catch(() => null),
    terhubung: () => !!(setelan.url && setelan.kode),
    async history() {
      const semua = toko => req(idb.transaction(toko).objectStore(toko).getAll());
      // Sebelum pernah tersambung ke TEMP_LOGS, riwayat lama milik browser ini masih ditampilkan.
      const ambil = async () => (riwayatBersama ? [] : await semua('history')).concat((await semua('riwayat')).sort((a, b) => a.urut - b.urut));
      try { return await ambil(); } catch { idb = await openIdb(); return ambil(); }
    },
    riwayatBersama: () => riwayatBersama,
    /* Menyamakan riwayat dengan TEMP_LOGS. true bila ada yang berubah. */
    muatRiwayat() {
      if (versiScript && versiScript < VERSI_RIWAYAT) return Promise.resolve(false);
      return jalanRiwayat ||= ambilRiwayat().then(b => { if (!riwayatBersama) return kursorRiwayat().then(k => { riwayatBersama = !!k; return true; }); return b; }).finally(() => { jalanRiwayat = null; });
    },

    simpanPic(pic) { setelan.pic = pic; simpanSetelan(() => ({ pic })); },
    simpanSuara(suara) { setelan.suara = suara; simpanSetelan(() => ({ suara })); },
    async sambungkan(url, kode, mode = setelan.mode) {
      const lain = MODE.find(m => m !== mode), kl = setelan.koneksi[lain], nama = { testing: 'Testing', produksi: 'Produksi' }[lain];
      const sama = () => new Error(`Spreadsheet ini sudah dipakai untuk Mode ${nama}. Kedua mode harus memakai spreadsheet yang berbeda.`);
      if (url === kl.url) throw sama();
      const sheet = await panggil('tes', {}, null, { url, kode });
      if (kl.sheet?.url && sheet.url === kl.sheet.url) throw sama();
      if (mode === setelan.mode && url !== setelan.url) { stok = []; sidik = ''; riwayatBersama = false; versiScript = 0; }
      setelan.koneksi[mode] = { url, kode, sheet };
      simpanSetelan(s => ({ koneksi: { ...s.koneksi, [mode]: setelan.koneksi[mode] } }));
      return sheet;
    },
    /* Berlaku setelah halaman dimuat ulang, supaya tidak ada sisa data dari mode sebelumnya. */
    gantiMode(mode) {
      if (!setelan.koneksi[mode].sheet) throw new Error('Isi dan simpan dulu koneksi untuk mode ini.');
      simpanSetelan(() => ({ mode }));
    },

    /* true bila ada data baru. Hasil dibuang bila ada penyimpanan yang berjalan bersamaan, karena bisa sudah usang. */
    async muat() {
      const versi = versiTulis, h = await panggil('stok', { sidik });
      if (h.sama || versi !== versiTulis) return false;
      stok = h.baris.map(keObjek); sidik = h.sidik;
      await simpanCache();
      return true;
    },

    /* Mengembalikan { kurang } bila stok di spreadsheet tidak cukup dan perlu persetujuan kasir. */
    async jual({ pic, items, total, setuju, baru }) {
      const data = { pic, items, total, setuju, ...(baru?.length && { baru }) }, { h, trx } = await tulis('jual', data);
      if (h.kurang) { await terapkan(h.kurang); return h; }
      await terapkan(h.map(({ id, sisa, tgl, baris }) => baris ? keObjek(baris) : { id, stok: sisa, tgl }));
      await catat('jual', h, data, trx);
      return { hasil: h, trx };
    },
    /* qty dan tercatat: { id: jumlah }. Mengembalikan { kurang } dengan arti yang sama seperti jual. */
    async koreksi(data) {
      const { h, trx } = await tulis('koreksi', data);
      await terapkan(h.kurang || h.stok);
      if (!h.kurang) await catat('koreksi', h, data, trx);
      return h;
    },
    async tandaiKosong(data) {
      const { h, trx } = await tulis('kosong', data);
      await catat('kosong', h, data, trx);
    },
    /* Tambah Luna atau Update Luna untuk beberapa barang sekaligus: { pic, ids, kolom: 'luna' | 'update', luna: 'Sudah' | 'Belum' }. */
    async ubahLuna(data) {
      const { h, trx } = await tulis('luna', data);
      await terapkan(h.items.map(x => ({ id: x.id, [h.kolom]: h.luna })));
      await catat('luna', h, data, trx);
    },
    masuk: () => bacaBaru('masuk', {}),
    /* null bila tidak ada perubahan sejak terakhir diambil. */
    async daftarKosong() {
      const h = await bacaBaru('daftarKosong', { sidik: sidikKosong });
      if (h.sama) return null;
      sidikKosong = h.sidik;
      return h.baris.map(([tgl, toko, sku, nama, pic, ambil, saran]) => ({ tgl, toko, sku, nama, pic, ambil, saran }));
    },
    async simpanMasuk(aksi, data) {
      const { h, trx } = await tulis(aksi, data);
      await catat(aksi, h, data, trx);
      return h;
    },
    notes: () => bacaBaru('notes', {}, VERSI_NOTES),
    async selesaiNote(data) {
      const { h, trx } = await tulis('selesaiNote', data);
      await catat('selesaiNote', h, data, trx);
    },
    tambah: data => ubahStok('tambah', data),
    ubah: data => ubahStok('ubah', data),
    rumahKeToko: data => ubahStok('rumahKeToko', data),
    pindah: data => ubahStok('pindah', data),
    setStatus: data => ubahStok('status', data)
  };
})();
