(function () {
  'use strict';
  const SANDI_ADMIN = '1234567890!'; // password tab Pengaturan
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rp = n => 'Rp' + (n || 0).toLocaleString('id-ID');
  // Sebagian harga di spreadsheet berupa teks, misalnya "45000/30000". Ditampilkan apa adanya dan tidak ikut dihitung.
  const teksHarga = h => typeof h === 'number' ? rp(h) : h || 'Rp0';
  const nilai = x => Number(x) || 0;
  const angka = s => { const d = String(s).replace(/\D/g, ''); return d ? Number(d) : null; };
  const isoLokal = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const pilih = new Map();      // id → jumlah terjual yang sedang diisi di daftar
  const custom = new Map();     // barang belum terdaftar yang ikut dijual, id sementara → data barang
  let customNo = 0, revisiId = null;
  let filter = 'PUBLISH', batas = 50, tampil = [];
  let totalManual = null;       // null = ikut hitungan otomatis
  let nota = null;              // penjualan yang baru disimpan
  let koreksi = null;           // penjualan yang sedang dikoreksi
  let luna = null;              // barang di popup Luna: { pic, items }, pic null berarti harus dipilih
  let editId = null, editAsal = null, statusAksi = null, sibuk = false;

  const byId = id => custom.get(id) || Backend.stock().find(s => s.id === id);

  /* ---------- Alat bersama ---------- */
  function toast(t) {
    const el = $('#toast'); el.textContent = t; el.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, 3500);
  }
  function sync(t, jalan) { $('#sync').textContent = t; $('#sync').className = jalan ? 'busy' : ''; }

  // Menjalankan penyimpanan: cegah klik ganda, tampilkan pesan gagal di tempat pengguna bekerja.
  async function simpan(errSel, fn) {
    if (sibuk) return false;
    const err = $(errSel), dlg = err.closest('dialog'); err.textContent = '';
    sibuk = true;
    const kunci = dlg ? [...dlg.querySelectorAll('button,input')] : $$('button.primary'); kunci.forEach(b => { b.disabled = true; });
    sync('Menyimpan…', true);
    try { await fn(); sync('Tersimpan'); return true; }
    catch (e) { err.textContent = e.message; sync('Gagal menyimpan'); return false; }
    finally { sibuk = false; kunci.forEach(b => { b.disabled = false; }); }
  }

  let muatTerakhir = 0;
  async function muat(manual) {
    if (!Backend.terhubung() || sibuk || muat.jalan) return;
    muat.jalan = true; sync('Memuat stok…', true);
    try {
      const baru = await Backend.muat();
      muatTerakhir = Date.now(); renderVersi(); muatRiwayat();
      if (!sibuk) sync('Diperbarui ' + new Date().toTimeString().slice(0, 5));
      if (baru) { for (const id of pilih.keys()) if (byId(id)?.status !== 'PUBLISH') pilih.delete(id); renderSemua(); segarkanDialog(); }
    } catch (e) { if (!sibuk) sync('Stok gagal dimuat'); if (manual) toast(e.message); }
    finally { muat.jalan = false; }
  }

  // Data baru bisa datang saat dialog sudah terbuka. Angka yang tampil harus sama dengan yang akan disimpan.
  function segarkanDialog() {
    if ($('#dlg-tinjau').open) { if (pilih.size) renderTinjau(); else { $('#dlg-tinjau').close(); toast('Barang yang dipilih sudah tidak bisa dijual.'); } }
    if ($('#dlg-koreksi').open) renderKoreksi();
  }

  const ambilPic = name => $(`input[name="${name}"]:checked`)?.value || '';
  function pasangPic() {
    const pic = Backend.setelan().pic;
    $$('[data-pic-list]').forEach(el => {
      const name = el.dataset.picList;
      el.innerHTML = pic.map(p => `<label><input type="radio" name="${name}" value="${esc(p)}"><span>${esc(p)}</span></label>`).join('') || '<p class="hint">Tambahkan nama PIC di Pengaturan.</p>';
    });
  }
  function bukaDialog(sel) {
    $$(sel + ' .pic input').forEach(i => { i.checked = false; });
    $(sel + ' .err').textContent = '';
    if (!$(sel).open) $(sel).showModal();
  }
  const qtyHtml = (id, qty, nama, nol) => `<span class="qty" data-id="${id}"><button type="button" data-d="-1" aria-label="Kurangi">−</button><input inputmode="numeric" autocomplete="off" placeholder="0" value="${qty || (nol ? 0 : '')}" aria-label="Jumlah terjual ${esc(nama)}"><button type="button" data-d="1" aria-label="Tambah">+</button></span>`;

  // Satu penanganan untuk semua isian jumlah (daftar stok dan dialog koreksi).
  function pasangQty(wadah, ambil, ubah) {
    wadah.addEventListener('click', e => {
      const d = e.target.dataset.d, q = e.target.closest('.qty'); if (!d || sibuk) return;
      const n = Math.max(0, ambil(q.dataset.id) + Number(d));
      ubah(q.dataset.id, n); q.querySelector('input').value = n || (wadah.id === 'tabel' ? '' : 0);
    });
    wadah.addEventListener('input', e => {
      const q = e.target.closest('.qty'); if (!q) return;
      const n = angka(e.target.value); e.target.value = n ?? '';
      ubah(q.dataset.id, n || 0);
    });
  }

  /* ---------- Stock ---------- */
  function cariBarang() {
    const kata = $('#cari').value.toLowerCase().split(/\s+/).filter(Boolean);
    return Backend.stock().filter(s => s.status === filter && kata.every(k => (s.nama + ' ' + s.sku + ' ' + s.kode).toLowerCase().includes(k)));
  }
  function isiStok(s) {
    const q = pilih.get(s.id), stok = s.stok === '' ? '-' : s.stok;
    return q ? `<s>${esc(stok)} →</s> ${nilai(s.stok) - q}` : esc(stok);
  }
  function kelasBaris(s) {
    const q = pilih.get(s.id) || 0;
    return [q ? 'dipilih' : '', nilai(s.stok) - q <= 0 ? 'habis' : ''].join(' ').trim();
  }
  function barisHtml(s) {
    const jual = filter === 'PUBLISH', aksi = s.custom ? [['revisi', 'Revisi']] : filter === 'DIHAPUS' ? [['pulih', 'Pulihkan']] : [['ubah', 'Ubah'], ['hapus', 'Hapus']];
    return `<tr data-id="${s.id}" class="${kelasBaris(s)}">
          <td class="nama"><b>${esc(s.nama)}</b><small>${esc([s.sku, s.kode, s.toko].filter(Boolean).join(' · ') || (s.custom ? 'Barang baru, belum terdaftar' : 'Tanpa SKU'))}</small></td>
          <td class="tgl">${esc(s.tgl)}</td><td class="num harga">${esc(teksHarga(s.harga))}</td><td class="num stok">${isiStok(s)}</td>
          ${jual ? `<td class="num jual">${qtyHtml(s.id, pilih.get(s.id), s.nama)}</td>` : ''}
          <td class="aksi">${aksi.map(([a, t]) => `<button class="polos" data-aksi="${a}">${t}</button>`).join('')}</td></tr>`;
  }
  // Baris baru ditambahkan di bawah tanpa menggambar ulang, supaya isian yang sedang diketik tidak hilang.
  function muatLanjutan() {
    if (tampil.length <= batas) return;
    $('#tabel tbody').insertAdjacentHTML('beforeend', tampil.slice(batas, batas + 50).map(barisHtml).join(''));
    batas += 50;
    $('#lagi').hidden = tampil.length <= batas;
  }
  function renderTabel() {
    const pending = Backend.stock().filter(s => s.status === 'PENDING REVIEW').length;
    $('#n-pending').hidden = !pending; $('#n-pending').textContent = pending;
    $$('#filter button').forEach(b => b.setAttribute('aria-pressed', b.dataset.f === filter));
    tampil = cariBarang();
    const fokus = document.activeElement?.closest('#tabel .qty')?.dataset.id;
    const jual = filter === 'PUBLISH';
    const n = tampil.length.toLocaleString('id-ID') + ' barang';
    $('#info').textContent = !Backend.stock().length ? '' : jual ? n + '. Isi jumlah di kolom Terjual, bisa beberapa barang sekaligus untuk satu pembeli.'
      : filter === 'DIHAPUS' ? n + '. Barisnya tetap ada di spreadsheet dan bisa dipulihkan.' : n + '. Bisa dijual setelah admin mengubah kolom STATUS menjadi PUBLISH di spreadsheet.';
    const kosong = !Backend.terhubung() ? 'Belum terhubung ke spreadsheet. Buka tab Pengaturan untuk menghubungkan.'
      : !Backend.stock().length ? 'Data stok sedang diambil dari spreadsheet.' : 'Tidak ada barang yang cocok.';
    $('#tabel').innerHTML = `<thead><tr><th>Barang</th><th class="tgl">Tanggal</th><th class="num">Harga</th><th class="num">Stok</th>${jual ? '<th class="num">Terjual</th>' : ''}<th></th></tr></thead><tbody>`
      + (jual ? [...custom.values()].map(barisHtml).join('') : '') + (tampil.slice(0, batas).map(barisHtml).join('')
        || `<tr><td colspan="6" class="pesan">${kosong}</td></tr>`) + '</tbody>';
    if (fokus) $(`#tabel .qty[data-id="${fokus}"] input`)?.focus({ preventScroll: true });
    $('#lagi').hidden = tampil.length <= batas;
    renderBar();
  }
  function ubahPilih(id, qty) {
    if (qty) pilih.set(id, qty); else pilih.delete(id);
    if (custom.has(id)) custom.get(id).stok = qty; // stok barang custom selalu sama dengan yang terjual, jadi sisanya 0
    totalManual = null;
    const tr = $(`#tabel tr[data-id="${id}"]`), s = byId(id);
    if (tr) { tr.className = kelasBaris(s); tr.querySelector('.stok').innerHTML = isiStok(s); }
    renderBar();
  }
  function renderBar() {
    const pcs = [...pilih.values()].reduce((a, b) => a + b, 0);
    $('#dock').hidden = $('#view-stock').hidden || filter !== 'PUBLISH' || !Backend.terhubung();
    $('#bar').hidden = !pcs || $('#view-stock').hidden;
    $('#bar-teks').textContent = `${pilih.size} barang, ${pcs} pcs`;
  }

  /* ---------- Barang custom: belum terdaftar, didaftarkan bersama penjualannya ---------- */
  const rapi = s => s.trim().replace(/\s+/g, ' ');
  function isiCustom(x) {
    $('#c-nama').value = x?.nama ?? ''; $('#c-harga').value = x ? rp(x.harga) : ''; $('#c-qty').value = x ? pilih.get(x.id) || 1 : 1;
    revisiId = x?.id ?? null;
    $('#c-ok').textContent = x ? 'Simpan revisi' : 'Tambah';
    $('#err-custom').textContent = '';
  }
  function simpanCustom(e) {
    e.preventDefault();
    const nama = rapi($('#c-nama').value), harga = angka($('#c-harga').value), qty = angka($('#c-qty').value), err = $('#err-custom');
    const sama = x => rapi(String(x.nama)).toLowerCase() === nama.toLowerCase();
    err.textContent = !nama ? 'Isi nama barang.' : /^[=+]/.test(nama) ? 'Nama tidak boleh diawali tanda = atau +.' : harga === null ? 'Isi harga.' : !qty ? 'Isi jumlah terjual.'
      : [...custom.values()].some(x => x.id !== revisiId && sama(x)) ? 'Barang ini sudah ditambahkan. Ubah jumlahnya di daftar.' : '';
    if (err.textContent) { $(!nama ? '#c-nama' : harga === null ? '#c-harga' : !qty ? '#c-qty' : '#c-nama').focus(); return; }
    if (Backend.stock().some(x => x.status === 'PUBLISH' && sama(x))) {
      $('#cari').value = nama; batas = 50; renderTabel();
      err.textContent = 'Barang ini sudah terdaftar. Isi jumlah terjualnya di daftar.';
      return;
    }
    const id = revisiId || 'CUSTOM-' + ++customNo;
    custom.set(id, { id, custom: true, nama, harga, stok: qty, tgl: 'Baru', sku: '', kode: '', toko: '', status: 'PUBLISH' });
    pilih.set(id, qty);
    totalManual = null; isiCustom(null); renderTabel();
    window.scrollTo({ top: 0 }); $('#c-nama').focus({ preventScroll: true });
  }
  function kosongkan() { pilih.clear(); custom.clear(); totalManual = null; isiCustom(null); }

  /* ---------- Periksa lalu simpan ---------- */
  const totalOtomatis = () => [...pilih].reduce((t, [id, q]) => t + nilai(byId(id).harga) * q, 0);
  const kurangStok = () => [...pilih].filter(([id, q]) => q > nilai(byId(id).stok)).map(([id]) => id);

  function renderTotal() {
    const auto = totalOtomatis(), tanpa = [...pilih.keys()].filter(id => !nilai(byId(id).harga)).length;
    if (document.activeElement !== $('#total')) $('#total').value = rp(totalManual ?? auto);
    $('#total-info').textContent = tanpa && totalManual === null ? `${tanpa} barang tidak punya harga pasti. Isi total secara manual.`
      : totalManual !== null && totalManual !== auto ? 'Diubah manual. Hitungan dari harga: ' + rp(auto) : 'Dihitung dari harga. Bisa diubah bila ada potongan.';
  }
  function renderTinjau() {
    $('#tinjau-list').innerHTML = [...pilih].map(([id, q]) => {
      const s = byId(id), stok = nilai(s.stok);
      return `<div class="baris ${q > stok ? 'minus' : ''}"><b>${esc(s.nama)}</b><span class="num besar">${q}</span>
        <span class="hint">${s.custom ? 'Barang baru, akan didaftarkan. ' : ''}Stok ${stok} → ${stok - q}</span><span class="num hint">${esc(nilai(s.harga) ? rp(s.harga * q) : teksHarga(s.harga))}</span></div>`;
    }).join('');
    const kurang = kurangStok().length;
    $('#tinjau-kurang').hidden = !kurang;
    $('#tinjau-kurang').textContent = `${kurang} barang melebihi stok tercatat. Pastikan barangnya memang ada. Bila tetap disimpan, stoknya menjadi minus supaya admin tahu angkanya perlu diperbaiki.`;
    $('#tinjau-ok').textContent = kurang ? 'Tetap simpan' : 'Simpan';
    renderTotal();
  }
  async function simpanJual(e) {
    e.preventDefault();
    const pic = ambilPic('pj');
    if (!pic) { $('#err-tinjau').textContent = 'Pilih PIC terlebih dahulu.'; return; }
    let h;
    // "setuju" berisi angka stok yang dilihat karyawan. Bila di spreadsheet sudah berbeda, peringatannya ditampilkan ulang.
    const setuju = Object.fromEntries(kurangStok().map(id => [id, nilai(byId(id).stok)]));
    const ok = await simpan('#err-tinjau', async () => {
      h = await Backend.jual({ pic, items: [...pilih].map(([id, qty]) => ({ id, qty })), total: totalManual ?? totalOtomatis(), setuju,
        baru: [...custom.values()].filter(x => pilih.has(x.id)).map(({ id, nama, harga, stok }) => ({ id, nama, harga, stok })) });
    });
    if (!ok) { renderSemua(); renderTinjau(); return; }
    if (h.kurang) {
      renderTabel(); renderTinjau(); sync('Perlu diperiksa');
      $('#err-tinjau').textContent = 'Stok baru saja berubah di spreadsheet. Periksa lagi sebelum menyimpan.';
      return;
    }
    nota = { trx: h.trx, pic };
    kosongkan(); $('#cari').value = '';
    $('#dlg-tinjau').close(); renderSemua();
    $('#sisa-list').innerHTML = h.hasil.map(x => `<label class="baris cek"><input type="checkbox" value="${x.id}" ${x.sisa <= 0 ? 'checked' : ''}>
      <span><b>${esc(x.nama)}</b><br><span class="hint">Terjual ${x.qty}, stok sebelumnya ${x.dari}</span></span><span class="num">sisa <span class="besar">${x.sisa}</span></span></label>`).join('');
    labelSisa(); bukaDialog('#dlg-sisa');
  }
  const idCentang = () => $$('#sisa-list input:checked').map(i => i.value);
  function labelSisa() { const n = idCentang().length; $('#sisa-ok').textContent = n ? `Masukkan ${n} ke Barang Kosong` : 'Selesai'; }
  async function simpanSisa(e) {
    e.preventDefault();
    const ids = idCentang();
    let masuk = null;
    if (ids.length && !await simpan('#err-sisa', async () => { masuk = await Backend.tandaiKosong({ pic: nota.pic, ids }); })) return;
    $('#dlg-sisa').close(); renderRiwayat();
    if (masuk) { bukaLuna(masuk, nota.pic); return; }
    if (ids.length) toast(ids.length + ' barang masuk ke Barang Kosong. Tanda Luna perlu script versi baru.');
    $('#cari').focus();
  }

  /* ---------- Koreksi penjualan ---------- */
  // Keadaan terakhir sebuah penjualan, sesudah semua koreksinya.
  const petaKoreksi = semua => new Map(semua.filter(x => x.jenis === 'KOREKSI').map(x => [x.detail.asal, x]));
  function keadaan(peta, h) {
    const k = peta.get(h.detail.trx);
    const d = (k || h).detail;
    // Catatan dari versi lama tidak punya tanggal per barang. null berarti tanggalnya tidak diketahui.
    return { trx: h.detail.trx, items: d.items.map(x => ({ ...x, tgl: x.tgl || d.tgl || h.detail.tgl || null })), total: d.total, dikoreksi: !!k };
  }
  async function bukaKoreksi(trx) {
    const semua = await Backend.history(), h = semua.find(x => x.jenis === 'TERJUAL' && x.detail.trx === trx);
    if (!h) return;
    koreksi = keadaan(petaKoreksi(semua), h);
    koreksi.qty = Object.fromEntries(koreksi.items.map(x => [x.id, x.qty]));
    koreksi.totalManual = null; koreksi.kurang = [];
    const maks = isoLokal(new Date()), min = awalKoreksi();
    $('#koreksi-list').innerHTML = koreksi.items.map(x => `<div class="baris"><span><b>${esc(x.nama)}</b><br><span class="hint">Tercatat ${x.qty}</span>
      <label class="tgl-barang">Tanggal <input type="date" data-tgl="${x.id}" min="${min}" max="${maks}" value="${x.tgl || ''}"></label></span>${qtyHtml(x.id, x.qty, x.nama, true)}</div>`).join('');
    $('#k-alasan').value = '';
    bukaDialog('#dlg-koreksi'); renderKoreksi();
  }
  const totalKoreksi = () => {
    if (koreksi.items.every(x => !koreksi.qty[x.id])) return 0;
    return koreksi.totalManual ?? Math.max(0, koreksi.total + koreksi.items.reduce((t, x) => t + (koreksi.qty[x.id] - x.qty) * nilai(byId(x.id)?.harga), 0));
  };
  const tglKoreksi = () => Object.fromEntries($$('#koreksi-list [data-tgl]').map(i => [i.dataset.tgl, i.value || null]));
  const kurangKoreksi = () => koreksi.items.filter(x => koreksi.qty[x.id] > x.qty && nilai(byId(x.id)?.stok) + x.qty - koreksi.qty[x.id] < 0);
  function renderKoreksi() {
    const batal = koreksi.items.every(x => !koreksi.qty[x.id]), kurang = kurangKoreksi();
    if (document.activeElement !== $('#k-total')) $('#k-total').value = rp(totalKoreksi());
    const tgl = tglKoreksi(), dijual = koreksi.items.filter(x => koreksi.qty[x.id]);
    $$('#koreksi-list [data-tgl]').forEach(i => { i.disabled = !koreksi.qty[i.dataset.tgl]; });
    const kosong = dijual.some(x => !tgl[x.id]), beda = new Set(dijual.map(x => tgl[x.id])).size > 1;
    $('#k-tgl-info').hidden = !kosong && !beda;
    $('#k-tgl-info').textContent = kosong ? 'Tanggal yang kosong tidak akan diubah.' : 'Tanggal barangnya berbeda, jadi baris di Turnover tetap di tanggalnya yang sekarang.';
    $('#koreksi-kurang').hidden = !kurang.length;
    $('#koreksi-kurang').textContent = kurang.map(x => `${x.nama}: stok tercatat ${nilai(byId(x.id)?.stok)}, akan menjadi minus.`).join(' ');
    $('#koreksi-ok').textContent = batal ? 'Batalkan penjualan' : 'Simpan koreksi';
  }
  async function simpanKoreksi(e) {
    e.preventDefault();
    const pic = ambilPic('pk'), alasan = $('#k-alasan').value.trim(), total = totalKoreksi(), err = $('#err-koreksi');
    const tanggal = tglKoreksi(), pindah = koreksi.items.filter(x => koreksi.qty[x.id] && tanggal[x.id] !== x.tgl);
    if (pindah.some(x => !tanggal[x.id] || tanggal[x.id] > isoLokal(new Date()) || tanggal[x.id] < awalKoreksi())) { err.textContent = `Tanggal harus dalam ${BATAS_KOREKSI} hari terakhir.`; return; }
    if (total === koreksi.total && !pindah.length && koreksi.items.every(x => koreksi.qty[x.id] === x.qty)) { err.textContent = 'Belum ada yang diubah.'; return; }
    if (!alasan) { err.textContent = 'Alasan wajib diisi.'; return; }
    if (!pic) { err.textContent = 'Pilih PIC terlebih dahulu.'; return; }
    let h;
    const ok = await simpan('#err-koreksi', async () => {
      h = await Backend.koreksi({ pic, alasan, asal: koreksi.trx, tanggal, tanggalLama: Object.fromEntries(koreksi.items.map(x => [x.id, x.tgl])), total, totalLama: koreksi.total, qty: koreksi.qty,
        tercatat: Object.fromEntries(koreksi.items.map(x => [x.id, x.qty])), setuju: Object.fromEntries(kurangKoreksi().map(x => [x.id, nilai(byId(x.id).stok)])) });
    });
    renderTabel();
    if (!ok) { renderKoreksi(); return; }
    if (h.kurang) { renderKoreksi(); sync('Perlu diperiksa'); err.textContent = 'Stok di spreadsheet tidak cukup. Periksa lagi sebelum menyimpan.'; return; }
    $('#dlg-koreksi').close(); toast('Koreksi tersimpan di spreadsheet.'); renderRiwayat();
  }

  /* ---------- Tambah, ubah, hapus ---------- */
  const LABEL = { nama: 'Nama', sku: 'SKU', kode: 'Kode', toko: 'Toko', harga: 'Harga', stok: 'Stok toko', rumah: 'Stok rumah' };
  // "45.000" menjadi angka, "45000/30000" tetap teks.
  function nilaiIsian(k, t) {
    if (k === 'harga') { const a = t.replace(/^Rp\s*/i, ''); return /^\d+$|^\d{1,3}(\.\d{3})+$/.test(a) ? angka(a) : t; }
    if (k === 'stok' || k === 'rumah') return /^-?\d+$/.test(t) ? Number(t) : t;
    return t;
  }
  function bacaForm() {
    const f = $('#form-barang').elements;
    return Object.fromEntries(Object.keys(LABEL).map(k => [k, nilaiIsian(k, f[k].value.trim())]));
  }
  // Hanya isian yang benar-benar diubah yang dikirim, supaya nilai lain di spreadsheet tidak tersentuh.
  function kunciBeda() {
    const s = editAsal, d = bacaForm();
    return Object.keys(LABEL).filter(k => String(s[k]).trim() !== String(d[k]));
  }
  function hitungBeda() {
    if (!editId) return [];
    const s = editAsal, d = bacaForm(), t = x => x === '' ? '(kosong)' : x;
    return kunciBeda().map(k => `${LABEL[k]}: ${t(s[k])} → ${t(d[k])}`);
  }
  function renderBeda() {
    const b = hitungBeda();
    $('#beda').innerHTML = b.length ? '<b>Yang akan berubah</b><br>' + b.map(esc).join('<br>') : '';
    if (editId) $('#barang-ok').textContent = b.length ? `Simpan ${b.length} perubahan` : 'Simpan perubahan';
  }
  function bukaBarang(id) {
    editId = id;
    editAsal = id ? { ...byId(id) } : null; // nilai saat formulir dibuka, bukan nilai yang mungkin masuk belakangan
    const s = editAsal || {}, f = $('#form-barang').elements;
    Object.keys(LABEL).forEach(k => { f[k].value = s[k] ?? ''; });
    $('#barang-judul').textContent = id ? 'Ubah barang' : 'Tambah barang baru';
    $('#barang-ok').textContent = 'Kirim untuk review';
    renderBeda(); bukaDialog('#dlg-barang');
  }
  async function simpanBarang(e) {
    e.preventDefault();
    const data = bacaForm(), pic = ambilPic('pb'), beda = hitungBeda(), err = $('#err-barang');
    const kunci = editId ? kunciBeda() : Object.keys(LABEL);
    if (!data.nama) { err.textContent = 'Nama barang wajib diisi.'; return; }
    if (editId && !beda.length) { err.textContent = 'Belum ada yang diubah.'; return; }
    for (const k of ['stok', 'rumah']) if (kunci.includes(k) && data[k] !== '' && typeof data[k] !== 'number') { err.textContent = LABEL[k] + ' harus berupa angka.'; return; }
    if (kunci.includes('stok') && data.stok === '') { err.textContent = 'Stok toko wajib diisi.'; return; }
    if (!pic) { err.textContent = 'Pilih PIC terlebih dahulu.'; return; }
    const isi = Object.fromEntries(kunci.map(k => [k, data[k]]));
    const ok = await simpan('#err-barang', () => editId
      ? Backend.ubah({ pic, id: editId, isi, awal: Object.fromEntries(kunci.map(k => [k, editAsal[k]])), beda })
      : Backend.tambah({ pic, isi }));
    if (!ok) return;
    $('#dlg-barang').close();
    if (!editId) { filter = 'PENDING REVIEW'; $('#cari').value = ''; }
    toast(editId ? 'Perubahan tersimpan.' : 'Barang masuk ke Pending review.');
    renderSemua();
  }
  function bukaStatus(id, aksi) {
    const hapus = aksi === 'hapus';
    statusAksi = { id, status: hapus ? 'DIHAPUS' : 'PENDING REVIEW' };
    $('#status-judul').textContent = hapus ? 'Hapus barang?' : 'Pulihkan barang?';
    $('#status-teks').textContent = byId(id).nama + (hapus ? ' disembunyikan dari aplikasi. Barisnya tetap ada di spreadsheet dan bisa dipulihkan.' : ' akan masuk ke Pending review dan menunggu persetujuan admin.');
    $('#status-ok').textContent = hapus ? 'Hapus' : 'Pulihkan';
    $('#alasan-wrap').hidden = !hapus; $('#alasan').value = '';
    bukaDialog('#dlg-status');
  }
  async function simpanStatus(e) {
    e.preventDefault();
    const pic = ambilPic('ps'), alasan = $('#alasan').value.trim();
    if (statusAksi.status === 'DIHAPUS' && !alasan) { $('#err-status').textContent = 'Alasan wajib diisi.'; return; }
    if (!pic) { $('#err-status').textContent = 'Pilih PIC terlebih dahulu.'; return; }
    if (!await simpan('#err-status', () => Backend.setStatus({ ...statusAksi, pic, alasan }))) return;
    pilih.delete(statusAksi.id);
    $('#dlg-status').close(); toast('Status barang tersimpan.'); renderSemua();
  }

  /* ---------- Tanda Luna POS ---------- */
  // Status Luna terakhir untuk tiap barang yang pernah masuk Barang Kosong, disusun dari riwayat.
  // Barang dan tanggal yang sama memakai satu baris di spreadsheet, jadi statusnya juga satu.
  function keadaanKosong(semua) {
    const baris = new Map(), perTrx = new Map(), kunci = (id, tgl) => id + '|' + tgl;
    for (const { detail: d } of semua) {
      if (d?.kosong) perTrx.set(d.trx, d.kosong.map(x => {
        const k = kunci(x.id, x.tgl), b = baris.get(k) || { ...x };
        b.luna = x.luna; baris.set(k, b);
        return b;
      }));
      for (const x of d?.luna || []) { const b = baris.get(kunci(x.id, x.tgl)); if (b) b.luna = x.luna; }
      for (const x of d?.pindahKosong || []) {
        const b = baris.get(kunci(x.id, x.dari)); if (!b) continue;
        baris.delete(kunci(x.id, x.dari)); b.tgl = x.ke; baris.set(kunci(x.id, x.ke), b);
      }
    }
    return perTrx;
  }
  function bukaLuna(items, pic) {
    luna = { pic, items };
    $('#luna-list').innerHTML = items.map((x, i) => `<label class="baris cek"><input type="checkbox" value="${i}" ${x.luna ? 'checked' : ''}>
      <span><b>${esc(x.nama)}</b><br><span class="hint">${esc([x.sku, x.tgl].filter(Boolean).join(' · '))}</span></span><span class="num">sisa <span class="besar">${esc(x.sisa)}</span></span></label>`).join('');
    $('#luna-pic').hidden = $('#luna-kembali').hidden = !!pic;
    labelLuna(); bukaDialog('#dlg-luna');
  }
  const ubahLuna = () => $$('#luna-list input').map(i => ({ ...luna.items[i.value], luna: i.checked })).filter((x, i) => x.luna !== !!luna.items[i].luna);
  function labelLuna() { $('#luna-ok').textContent = luna.pic && !ubahLuna().length ? 'Belum, selesai' : 'Simpan'; }
  async function simpanLuna(e) {
    e.preventDefault();
    const items = ubahLuna(), pic = luna.pic || ambilPic('pl'), baru = !!luna.pic;
    if (!items.length && !baru) { $('#err-luna').textContent = 'Belum ada yang diubah.'; return; }
    if (!pic) { $('#err-luna').textContent = 'Pilih PIC terlebih dahulu.'; return; }
    if (items.length && !await simpan('#err-luna', () => Backend.tandaiLuna({ pic, items }))) return;
    $('#dlg-luna').close(); renderRiwayat();
    toast(items.length ? 'Tanda Luna tersimpan.' : 'Barang masuk ke Barang Kosong.');
    if (baru) $('#cari').focus();
  }
  async function koreksiLuna(trx) {
    const items = keadaanKosong(await Backend.history()).get(trx);
    if (items) bukaLuna(items, null);
  }

  /* ---------- Riwayat ---------- */
  const MAKS_RIWAYAT = 500, BATAS_KOREKSI = 7; // hari, samakan dengan script di spreadsheet
  const awalKoreksi = () => isoLokal(new Date(Date.now() - BATAS_KOREKSI * 864e5));
  // Dari TEMP_LOGS, jadi sama di semua komputer.
  function muatRiwayat() {
    if (!Backend.terhubung() || sibuk) return;
    Backend.muatRiwayat().then(b => { if (b) renderRiwayat(); }).catch(() => {}); // gagal: salinan terakhir tetap tampil
  }
  async function renderRiwayat() {
    const s = Backend.versiScript();
    $('#r-asal').textContent = Backend.riwayatBersama() ? 'Riwayat diambil dari spreadsheet, sama di semua komputer, dan tidak bisa dihapus dari sini. Yang tampil 1 tahun terakhir.'
      : s.kini && s.kini < s.perlu ? 'Riwayat masih dari browser ini saja, sampai admin memperbarui script di spreadsheet.' : 'Riwayat sedang diambil dari spreadsheet.';
    const semua = await Backend.history();
    const sel = $('#r-pic'), lama = sel.value, nama = new Set(Backend.setelan().pic.concat(semua.map(h => h.pic)));
    sel.innerHTML = '<option value="">Semua</option>' + [...nama].sort().map(p => `<option>${esc(p)}</option>`).join('');
    sel.value = lama;
    const tgl = $('#r-tgl').value, jenis = $('#r-jenis').value, pic = sel.value, batasKoreksi = awalKoreksi();
    const list = semua.filter(h => (!tgl || isoLokal(new Date(h.ts)) === tgl) && (!jenis || h.jenis === jenis) && (!pic || h.pic === pic)).reverse();
    const peta = petaKoreksi(semua), kosong = keadaanKosong(semua);
    let hari = '', html = '';
    for (const h of list.slice(0, MAKS_RIWAYAT)) {
      const d = new Date(h.ts), judul = d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
      if (judul !== hari) { html += (hari ? '</div>' : '') + `<h2 class="hari">${judul}</h2><div class="kartu">`; hari = judul; }
      let kanan = h.detail?.total != null ? `<span>${rp(h.detail.total)}</span>` : '';
      if (h.jenis === 'TERJUAL' && h.detail.trx) {
        const k = keadaan(peta, h), batal = k.items.every(x => !x.qty);
        if (k.dikoreksi) kanan += `<span class="hint">${batal ? 'Dibatalkan' : 'Sudah dikoreksi'}</span>`;
        if (!batal && isoLokal(d) >= batasKoreksi) kanan += `<button data-koreksi="${esc(h.detail.trx)}">Koreksi</button>`;
      }
      let baris = h.detail?.baris || [];
      const isiKosong = h.jenis === 'BARANG KOSONG' && kosong.get(h.detail?.trx);
      if (isiKosong) {
        baris = isiKosong.map(x => x.nama + (x.luna ? ': sudah di Luna' : ': belum di Luna'));
        kanan = `<button data-luna="${esc(h.detail.trx)}">Koreksi Luna</button>`;
      }
      html += `<div class="log"><span>${d.toTimeString().slice(0, 5)}</span><span class="jenis">${esc(h.jenis)}</span><span>${esc(h.pic)}</span><div>${esc(h.ringkas)}<ul>${baris.map(b => `<li>${esc(b)}</li>`).join('')}</ul></div><div class="kanan">${kanan}</div></div>`;
    }
    $('#r-list').innerHTML = html ? html + '</div>' + (list.length > MAKS_RIWAYAT ? `<p class="pesan">Menampilkan ${MAKS_RIWAYAT} catatan terbaru dari ${list.length.toLocaleString('id-ID')}. Pilih tanggal untuk melihat yang lebih lama.</p>` : '') : '<p class="kartu pesan">Belum ada riwayat untuk pilihan ini.</p>';
  }

  /* ---------- Pengaturan ---------- */
  function renderSetelan() {
    const s = Backend.setelan();
    pasangPic();
    $('#pic-daftar').innerHTML = s.pic.map(p => `<span>${esc(p)}<button type="button" data-pic="${esc(p)}" aria-label="Hapus ${esc(p)}">×</button></span>`).join('') || '<p class="hint">Belum ada PIC.</p>';
    $('#info-koneksi').textContent = s.sheet ? 'Terhubung ke spreadsheet "' + s.sheet.nama + '".' : 'Belum terhubung. Ikuti langkah di bawah.';
  }
  function tambahPic(e) {
    e.preventDefault();
    const nama = $('#pic-baru').value.trim().replace(/\s+/g, ' ').toUpperCase(), pic = Backend.setelan().pic, err = $('#err-pic');
    err.textContent = !nama ? 'Isi nama PIC.' : pic.includes(nama) ? nama + ' sudah ada.' : /[,=+]/.test(nama) ? 'Nama tidak boleh memakai koma, = atau +.' : '';
    if (err.textContent) return;
    Backend.simpanPic(pic.concat(nama).sort()); $('#pic-baru').value = ''; renderSetelan(); renderRiwayat();
  }
  async function simpanKoneksi(e) {
    e.preventDefault();
    const url = $('#k-url').value.trim(), kode = $('#k-kode').value.trim(), err = $('#err-koneksi');
    if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(url) && !/^http:\/\/localhost[:/]/.test(url)) { err.textContent = 'Alamat harus diawali https://script.google.com/ dan berakhiran /exec.'; return; }
    if (!kode) { err.textContent = 'Kode akses wajib diisi.'; return; }
    if (!await simpan('#err-koneksi', () => Backend.sambungkan(url, kode))) {
      if (/tidak menjawab/.test(err.textContent)) err.textContent = 'Tidak bisa terhubung. Periksa alamatnya, dan pastikan di Terapkan › Kelola deployment aksesnya diatur ke "Siapa saja".';
      return;
    }
    toast('Terhubung ke "' + Backend.setelan().sheet.nama + '".');
    renderSetelan(); renderSemua(); buka('stock'); await muat(true);
  }
  // Terkunci lagi setiap kali tab Pengaturan ditinggalkan.
  function kunciSetelan(terkunci) {
    $('#form-kunci').hidden = !terkunci; $('#isi-setelan').hidden = terkunci;
    $('#k-kode').value = terkunci ? '' : Backend.setelan().kode; // hanya ada di halaman saat terbuka
    $('#sandi').value = ''; $('#err-kunci').textContent = '';
  }
  function bukaKunci(e) {
    e.preventDefault();
    if ($('#sandi').value === SANDI_ADMIN) { kunciSetelan(false); renderVersi(); cekUpdate(); return; }
    $('#err-kunci').textContent = 'Password salah.'; $('#sandi').select();
  }
  async function salinScript() {
    try { await navigator.clipboard.writeText(window.APPS_SCRIPT); }
    catch {
      const t = document.createElement('textarea'); t.value = window.APPS_SCRIPT;
      document.body.append(t); t.select(); document.execCommand('copy'); t.remove();
    }
    $('#btn-salin').textContent = 'Script tersalin';
    setTimeout(() => { $('#btn-salin').textContent = 'Salin script'; }, 2500);
  }

  /* ---------- Versi dan pembaruan ---------- */
  // Hanya untuk admin: semuanya berada di dalam Pengaturan yang terkunci dan diperiksa saat kunci dibuka.
  let update = null;
  function renderVersi() {
    const s = Backend.versiScript();
    $('#versi-info').textContent = 'Aplikasi versi ' + Pembaruan.versi + '.';
    $('#versi-script').hidden = !s.kini || s.kini >= s.perlu;
    $('#versi-script').textContent = `Script di spreadsheet masih versi ${s.kini}, seharusnya versi ${s.perlu}. Ikuti bagian Memperbarui script di bawah.`;
    $('#btn-update').hidden = !update; $('#btn-update').textContent = update ? 'Perbarui ke ' + update.versi : '';
  }
  async function cekUpdate() {
    const hasil = $('#versi-hasil');
    if (!Pembaruan.aktif()) { hasil.textContent = 'Alamat GitHub belum diatur, jadi pembaruan belum bisa diperiksa.'; return; }
    hasil.textContent = 'Memeriksa pembaruan…';
    try { update = await Pembaruan.cek(); hasil.textContent = update ? 'Versi ' + update.versi + ' sudah tersedia.' : 'Ini sudah versi terbaru.'; }
    catch (e) { hasil.textContent = e.message; }
    renderVersi();
  }
  function bukaUpdate() {
    $('#update-judul').textContent = 'Perbarui ke versi ' + update.versi;
    $('#update-catatan').innerHTML = update.catatan.map(c => `<li>${esc(c)}</li>`).join('');
    const bisa = Pembaruan.bisaOtomatis();
    $('#update-cara').textContent = bisa ? `Bila diminta, pilih folder aplikasi ini (${Pembaruan.folder()}), lalu izinkan browser menyimpan perubahan. Setelan dan riwayat tidak berubah.`
      : 'Browser ini tidak bisa memperbarui otomatis. Pakai Chrome atau Edge, atau unduh ZIP lalu timpa isi folder aplikasi.';
    $('#update-ok').hidden = !bisa; $('#update-zip').hidden = bisa; $('#update-zip').href = Pembaruan.zip();
    bukaDialog('#dlg-update');
  }
  async function jalankanUpdate(e) {
    e.preventDefault();
    if (pilih.size || custom.size) { $('#err-update').textContent = 'Simpan atau kosongkan dulu barang yang sedang diisi di tab Stock.'; return; }
    if (!await simpan('#err-update', () => Pembaruan.pasang(update))) return;
    sessionStorage.setItem('sb-stock-diperbarui', update.versi);
    location.reload();
  }

  /* ---------- Umum ---------- */
  function renderSemua() { renderTabel(); return renderRiwayat(); }
  function buka(view) {
    $$('main>section').forEach(s => { s.hidden = s.id !== 'view-' + view; });
    $$('#nav button').forEach(b => b.dataset.view === view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
    kunciSetelan(true);
    renderBar(); window.scrollTo(0, 0);
    if (view === 'setelan') $('#sandi').focus();
    if (view === 'stock') $('#cari').focus();
    if (view === 'riwayat') { renderRiwayat(); muatRiwayat(); }
  }

  function pasangEvent() {
    $('#nav').onclick = e => { const b = e.target.closest('button'); if (b) buka(b.dataset.view); };
    $('#btn-muat').onclick = () => Backend.terhubung() ? muat(true) : buka('setelan');

    $('#cari').oninput = () => { batas = 50; renderTabel(); };
    $('#cari').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('#tabel .qty input')?.select(); } };
    $('#filter').onclick = e => { const b = e.target.closest('button'); if (b) { filter = b.dataset.f; batas = 50; renderTabel(); } };
    const pengamat = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      muatLanjutan();
      pengamat.unobserve(e.target); pengamat.observe(e.target); // cek lagi bila layarnya sangat tinggi
    }, { rootMargin: '800px' });
    pengamat.observe($('#lagi'));
    $('#btn-tambah').onclick = () => bukaBarang(null);
    pasangQty($('#tabel'), id => pilih.get(id) || 0, ubahPilih);
    $('#tabel').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.qty input')) { e.preventDefault(); $('#cari').select(); } });
    $('#tabel').addEventListener('click', e => {
      const a = e.target.dataset.aksi; if (!a) return;
      const id = e.target.closest('tr').dataset.id;
      if (a === 'revisi') { isiCustom(custom.get(id)); $('#c-nama').select(); return; }
      if (a === 'ubah') bukaBarang(id); else bukaStatus(id, a);
    });
    $('#bar-kosong').onclick = () => { kosongkan(); renderTabel(); };
    $('#form-custom').onsubmit = simpanCustom;
    $('#form-custom').oninput = e => {
      $('#err-custom').textContent = '';
      if (e.target.id === 'c-nama') return;
      const n = angka(e.target.value); e.target.value = n === null ? '' : e.target.id === 'c-harga' ? rp(n) : n;
    };
    // Bilah pilihan dan pesan singkat selalu berada tepat di atas isian barang custom.
    new ResizeObserver(() => document.documentElement.style.setProperty('--dock', $('#dock').offsetHeight + 'px')).observe($('#dock'));
    $('#bar-lanjut').onclick = () => { renderTinjau(); bukaDialog('#dlg-tinjau'); };

    $('#total').oninput = () => { totalManual = angka($('#total').value); renderTotal(); };
    $('#total').onblur = () => setTimeout(renderTotal);
    $('#k-total').oninput = () => { koreksi.totalManual = angka($('#k-total').value); };
    $('#k-total').onblur = () => setTimeout(renderKoreksi);
    $('#form-tinjau').onsubmit = simpanJual;
    $('#sisa-list').onchange = labelSisa;
    $('#form-sisa').onsubmit = simpanSisa;
    $('#sisa-koreksi').onclick = () => { $('#dlg-sisa').close(); bukaKoreksi(nota.trx); };
    $('#koreksi-list').addEventListener('change', e => { if (e.target.dataset.tgl) renderKoreksi(); });
    pasangQty($('#koreksi-list'), id => koreksi.qty[id], (id, q) => { koreksi.qty[id] = q; koreksi.totalManual = null; renderKoreksi(); });
    $('#form-koreksi').onsubmit = simpanKoreksi;
    $('#r-list').onclick = e => {
      const d = e.target.dataset;
      if (d.koreksi) bukaKoreksi(d.koreksi);
      if (d.luna) koreksiLuna(d.luna);
    };
    $('#form-barang').oninput = renderBeda;
    $('#form-barang').onsubmit = simpanBarang;
    $('#form-status').onsubmit = simpanStatus;
    $$('dialog form').forEach(f => f.addEventListener('input', () => { if (!sibuk) f.querySelector('.err[role=alert]').textContent = ''; }));
    $$('[data-close]').forEach(b => { b.onclick = () => b.closest('dialog').close(); });
    // Selama menyimpan, dialog tidak boleh ditutup. Popup sisa stok harus diputuskan lewat tombol.
    $$('dialog').forEach(d => { d.oncancel = e => { if (sibuk || d.id === 'dlg-sisa') e.preventDefault(); }; });

    $('#luna-list').onchange = labelLuna;
    $('#form-luna').onsubmit = simpanLuna;

    for (const s of ['#r-tgl', '#r-jenis', '#r-pic']) $(s).onchange = renderRiwayat;
    $('#r-semua').onclick = () => { $('#r-tgl').value = ''; renderRiwayat(); };

    $('#btn-update').onclick = bukaUpdate;
    $('#btn-cek').onclick = cekUpdate;
    $('#form-update').onsubmit = jalankanUpdate;

    $('#form-kunci').onsubmit = bukaKunci;
    $('#form-pic').onsubmit = tambahPic;
    $('#pic-daftar').onclick = e => {
      const p = e.target.dataset.pic; if (!p) return;
      Backend.simpanPic(Backend.setelan().pic.filter(x => x !== p)); renderSetelan();
    };
    $('#form-koneksi').onsubmit = simpanKoneksi;
    $('#btn-salin').onclick = salinScript;

    // Ambil perubahan dari komputer lain dan persetujuan admin tanpa perlu ditekan.
    // Ditunda selama karyawan sedang mengisi, tetapi paling lama 2 menit sejak ketikan terakhir.
    let sentuh = 0, hariIni = isoLokal(new Date());
    for (const j of ['input', 'click', 'keydown']) document.addEventListener(j, () => { sentuh = Date.now(); }, true);
    const mengisi = () => ($('dialog[open]') || document.activeElement?.closest('.qty')) && Date.now() - sentuh < 2 * 60e3;
    const otomatis = jeda => { if (!document.hidden && !mengisi() && Date.now() - muatTerakhir > jeda) muat(); };
    setInterval(() => {
      const kini = isoLokal(new Date());
      if (kini !== hariIni) { if ($('#r-tgl').value === hariIni) $('#r-tgl').value = kini; hariIni = kini; renderRiwayat(); }
      otomatis(5 * 60e3);
    }, 30e3);
    window.addEventListener('focus', () => otomatis(60e3));
  }

  (async () => {
    try {
      await Backend.init();
      Backend.saatRiwayatGagal = () => toast('Data sudah masuk ke spreadsheet, tetapi riwayat di browser ini belum bisa diperbarui.');
      const s = Backend.setelan();
      $('#k-url').value = s.url; $('#panduan').open = !s.sheet;
      $('#r-tgl').value = isoLokal(new Date());
      renderSetelan(); pasangEvent(); await renderSemua();
      buka(Backend.terhubung() ? 'stock' : 'setelan'); muat();
      const baru = sessionStorage.getItem('sb-stock-diperbarui');
      if (baru) { sessionStorage.removeItem('sb-stock-diperbarui'); toast(baru === Pembaruan.versi ? 'Aplikasi sudah diperbarui ke versi ' + baru + '.' : 'Pembaruan belum terpasang. Coba sekali lagi.'); }
    } catch (e) {
      $('#fatal').hidden = false;
      $('#fatal').textContent = 'Aplikasi gagal dibuka: ' + e.message + '. Pastikan browser tidak dalam mode penyamaran, lalu muat ulang.';
    }
  })();
})();
