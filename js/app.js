(function () {
  'use strict';
  const SANDI_ADMIN = '1234567890!'; // password Pengaturan dan tombol admin di Barang Masuk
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
  const MAKS_CEPAT = 150;       // samakan dengan script di spreadsheet
  const tandai = new Set();     // id barang yang dicentang untuk aksi cepat, terpisah dari penjualan
  let aksiCepat = '';           // 'luna', 'update', atau 'kosong'
  let customNo = 0, revisiId = null;
  let filter = 'PUBLISH', batas = 50, tampil = [];
  let totalManual = null;       // null = ikut hitungan otomatis
  let nota = null;              // penjualan yang baru disimpan
  let koreksi = null;           // penjualan yang sedang dikoreksi
  let editId = null, editAsal = null, modeForm = 'tambah', statusAksi = null, sibuk = false;

  const manual = new Set();     // status di formulir yang sudah dipilih sendiri: 'label', 'update'
  const byId = id => custom.get(id) || Backend.stock().find(s => s.id === id);

  /* ---------- Alat bersama ---------- */
  function toast(t, salah) {
    const el = $('#toast'); el.textContent = t; el.className = salah ? 'salah' : ''; el.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, salah ? 7000 : 3500);
  }
  function sync(t, jalan) { $('#sync').textContent = t; $('#sync').className = jalan ? 'busy' : ''; }

  // Menjalankan penyimpanan: cegah klik ganda, tampilkan pesan gagal di tempat pengguna bekerja.
  async function simpan(errSel, fn) {
    if (sibuk) return false;
    const err = $(errSel), dlg = err.closest('dialog'); err.textContent = '';
    sibuk = true;
    const kunci = dlg ? [...dlg.querySelectorAll('button,input,textarea')] : $$('button.primary'); kunci.forEach(b => { b.disabled = true; });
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
      muatTerakhir = Date.now(); renderVersi(); muatRiwayat(); muatMasuk(); muatKosong(); muatNotes();
      if (!sibuk) sync('Diperbarui ' + new Date().toTimeString().slice(0, 5));
      if (baru) { for (const id of pilih.keys()) if (byId(id)?.status !== 'PUBLISH') pilih.delete(id); for (const id of tandai) if (byId(id)?.status !== filter || byId(id).tab) tandai.delete(id); renderSemua(); segarkanDialog(); }
    } catch (e) { if (!sibuk) sync('Stok gagal dimuat'); if (manual) toast(e.message); }
    finally { muat.jalan = false; }
  }

  // Data baru bisa datang saat dialog sudah terbuka. Angka yang tampil harus sama dengan yang akan disimpan.
  function segarkanDialog() {
    if ($('#dlg-tinjau').open) { if (pilih.size) renderTinjau(); else { $('#dlg-tinjau').close(); toast('Barang yang dipilih sudah tidak bisa dijual.'); } }
    if ($('#dlg-koreksi').open) renderKoreksi();
    if ($('#dlg-barang').open) segarkanForm();
    if ($('#dlg-rumah').open) renderRumah();
    if ($('#dlg-cepat').open) renderCepat();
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
  const SARING = ['#f-luna', '#f-update', '#f-label'];
  function cariBarang() {
    const kata = $('#cari').value.toLowerCase().split(/\s+/).filter(Boolean);
    const luna = $('#f-luna').value, label = $('#f-label').value, update = $('#f-update').value;
    return Backend.stock().filter(s => !s.tab && s.status === filter && (!luna || s.luna === luna) && (!label || s.label === label) && (!update || s.update === update) && kata.every(k => (s.nama + ' ' + s.sku + ' ' + s.kode).toLowerCase().includes(k)));
  }
  function isiStok(s) {
    const q = pilih.get(s.id), stok = s.stok === '' ? '-' : s.stok;
    return q ? `<s>${esc(stok)} →</s> ${nilai(s.stok) - q}` : esc(stok);
  }
  function kelasBaris(s) {
    const q = pilih.get(s.id) || 0;
    return [q ? 'dipilih' : '', tandai.has(s.id) ? 'ditandai' : '', nilai(s.stok) - q <= 0 ? 'habis' : ''].join(' ').trim();
  }
  // Script lama belum mengirim status update, jadi tandanya tidak ditampilkan.
  const tanda = s => s.custom ? '' : '<div class="tanda-grup">' + [['luna', 'Tambah Luna'], ['update', 'Update Luna'], ['label', 'Cek Label']].filter(([k]) => s[k]).map(([k, t]) => `<span class="tanda${s[k] === 'Sudah' ? ' ya' : ''}">${t} ${s[k].toLowerCase()}</span>`).join('') + '</div>';
  const aksiRumah = s => nilai(s.rumah) > 0 ? [['rumah', 'Rumah ke toko']] : [];
  const selRumah = s => `<td class="num rumah">${esc((s.rumah ?? '') === '' ? '-' : s.rumah)}</td>`;
  function barisHtml(s) {
    const jual = filter === 'PUBLISH', aksi = s.custom ? [['revisi', 'Revisi']] : filter === 'DIHAPUS' ? [['pulih', 'Pulihkan']] : [...aksiRumah(s), ['ubah', 'Ubah'], ['hapus', 'Hapus']];
    return `<tr data-id="${s.id}" class="${kelasBaris(s)}">
          ${filter === 'DIHAPUS' ? '' : `<td class="pilih">${s.custom ? '' : `<input type="checkbox" data-tandai ${tandai.has(s.id) ? 'checked' : ''} aria-label="Pilih ${esc(s.nama)}">`}</td>`}<td class="nama"><b>${esc(s.nama)}</b><small>${esc([s.sku, s.kode, s.toko].filter(Boolean).join(' · ') || (s.custom ? 'Barang custom' : 'Tanpa SKU'))}</small>${s.custom || filter === 'DIHAPUS' || !rapiSku(s.sku) ? '' : `<button class="polos kode-batang" data-aksi="barcode" aria-label="Barcode ${esc(s.nama)}" title="Lihat dan salin barcode">${IKON_BARCODE}Barcode</button>`}${tanda(s)}</td>
          <td class="tgl">${esc(s.tgl)}</td><td class="num harga">${esc(teksHarga(s.harga))}</td>${selRumah(s)}<td class="num stok">${isiStok(s)}</td>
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
  // Daftar baru disaring setelah ketikan berhenti sebentar, supaya ketikan cepat dan scanner tidak tersendat.
  let jedaCari = 0, cariTampil = '';
  function terapkanCari() {
    clearTimeout(jedaCari);
    if ($('#cari').value !== cariTampil) { batas = 50; renderTabel(); }
  }
  function renderTabel() {
    cariTampil = $('#cari').value;
    const pending = Backend.stock().filter(s => !s.tab && s.status === 'PENDING REVIEW').length;
    $('#n-pending').hidden = !pending; $('#n-pending').textContent = pending;
    $$('#filter button').forEach(b => b.setAttribute('aria-pressed', b.dataset.f === filter));
    tampil = cariBarang();
    $('#f-reset').hidden = !SARING.some(f => $(f).value);
    const fokus = document.activeElement?.closest('#tabel .qty')?.dataset.id;
    const jual = filter === 'PUBLISH';
    const n = tampil.length.toLocaleString('id-ID') + ' barang';
    $('#info').textContent = !Backend.stock().length ? '' : jual ? n + '. Isi jumlah di kolom Terjual, bisa beberapa barang sekaligus untuk satu pembeli.'
      : filter === 'DIHAPUS' ? n + '. Barisnya tetap ada di spreadsheet dan bisa dipulihkan.' : n + '. Bisa dijual setelah admin mengubah kolom STATUS menjadi PUBLISH di spreadsheet.';
    const kosong = !Backend.terhubung() ? 'Belum terhubung ke spreadsheet. Buka tab Pengaturan untuk menghubungkan.'
      : !Backend.stock().length ? 'Data stok sedang diambil dari spreadsheet.' : 'Tidak ada barang yang cocok.';
    $('#tabel').classList.toggle('bisa-pilih', filter !== 'DIHAPUS');
    $('#tabel').innerHTML = `<thead><tr>${filter === 'DIHAPUS' ? '' : '<th class="pilih"><input type="checkbox" id="tandai-semua" aria-label="Pilih semua barang yang cocok"></th>'}<th>Barang</th><th class="tgl">Tanggal</th><th class="num">Harga</th><th class="num">Stok rumah</th><th class="num">Stok toko</th>${jual ? '<th class="num">Terjual</th>' : ''}<th></th></tr></thead><tbody>`
      + (jual ? [...custom.values()].map(barisHtml).join('') : '') + (tampil.slice(0, batas).map(barisHtml).join('')
        || `<tr><td colspan="8" class="pesan">${kosong}</td></tr>`) + '</tbody>';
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
    renderTandai();
  }

  /* ---------- Barcode untuk label, dan scan saat menjual ---------- */
  const IKON_BARCODE = '<svg viewBox="0 0 20 14" width="20" height="14" fill="currentColor" aria-hidden="true"><path d="M0 0h2v14H0zM3 0h1v14H3zM6 0h3v14H6zM10 0h1v14h-1zM13 0h2v14h-2zM16 0h1v14h-1zM18 0h2v14h-2z"/></svg>';
  let batang = null; // barcode yang sedang ditampilkan
  const rapiSku = s => String(s ?? '').trim().toUpperCase(); // sama dengan pencocokan SKU di script
  function bukaBarcode(id) {
    const s = byId(id), sku = String(s.sku).trim();
    try { batang = { sku, kanvas: Barcode.gambar(sku) }; } catch (e) { toast(e.message, true); return; }
    $('#barcode-nama').textContent = s.nama;
    $('#barcode-gambar').src = batang.kanvas.toDataURL('image/png'); $('#barcode-gambar').alt = 'Barcode ' + sku;
    const lebar = Barcode.tampil(sku);
    $('#barcode-gambar').style.width = lebar + 'px'; $('#dlg-barcode').style.width = `min(${Math.max(580, lebar + 80)}px, calc(100vw - 24px))`;
    $('#barcode-ukuran').textContent = Barcode.lebar(sku).toLocaleString('id-ID');
    $('#barcode-info').textContent = ''; bukaDialog('#dlg-barcode'); $('#barcode-salin').focus();
  }
  async function salinBarcode() {
    const info = $('#barcode-info'), err = $('#err-barcode');
    info.textContent = err.textContent = '';
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': new Promise((ok, gagal) => batang.kanvas.toBlob(b => b ? ok(b) : gagal(new Error('kosong')), 'image/png')) })]);
      info.textContent = 'Gambar tersalin. Tempel di label dengan Ctrl + V.';
    } catch { err.textContent = 'Browser tidak mengizinkan salin gambar. Pakai Simpan gambar.'; }
  }
  function simpanBarcode() {
    const a = document.createElement('a');
    a.href = batang.kanvas.toDataURL('image/png'); a.download = 'barcode-' + batang.sku.replace(/[^\w.-]+/g, '_') + '.png'; a.click();
  }
  function scanDitolak(teks) {
    const dlg = $('dialog[open]');
    if (dlg) dlg.querySelector('.err').textContent = teks; else toast(teks, true);
    if (Backend.setelan().suara !== 'mati') Suara.tolak();
  }
  // Satu kali scan sama dengan satu kali menekan + di kolom Terjual.
  function saatScan(kode, pulihkan, rata, enter) {
    const el = document.activeElement, dlg = $('dialog[open]');
    if (el?.type === 'password') return false;
    const sama = Backend.stock().filter(x => rapiSku(x.sku) === rapiSku(kode)), jual = sama.filter(x => !x.tab && x.status === 'PUBLISH');
    const s = jual[0] || sama.find(x => !x.tab) || sama[0];
    // Di isian teks, misalnya SKU barang baru atau pencarian di menu lain, scanner dipakai untuk mengetik. Enter-nya saja yang ditahan.
    const teks = el?.matches('textarea,input:not([inputmode=numeric],[type=radio],[type=checkbox],[type=date])');
    if (!teks && !dlg && !$('#view-setelan').hidden && !$('#isi-setelan').hidden) {
      $('#scan-hasil').textContent = !Barcode.wajar(kode, rata, enter, !!s) ? `Terbaca ${kode}, tetapi terlalu lambat untuk dikenali sebagai scan. Scan barcode HID-Fast di buku panduan scanner, lalu coba lagi.` : s ? `Terbaca ${kode}: ${s.nama}. Scanner siap dipakai.` : `Scanner tersambung dan membaca ${kode}, tetapi belum ada barang dengan SKU itu.`;
      return true;
    }
    // Scanner lambat dengan kode yang tidak cocok dengan barang mana pun juga dianggap scan, supaya pesannya tetap muncul.
    const asing = !s && !Backend.stock().some(x => `${x.nama} ${x.sku} ${x.kode}`.toLowerCase().includes(kode.toLowerCase()));
    // Di luar isian tidak ada yang mengetik, dan deretan angka panjang pasti barcode, jadi scanner yang sangat lambat pun diterima.
    const pasti = enter && (el?.id === 'cari' ? /^\d{8,}$/.test(kode) : kode.length > 3 && !el?.matches('textarea,select,input:not([type=radio],[type=checkbox])'));
    if (!pasti && !Barcode.wajar(kode, rata, enter, !!s || asing)) return false;
    if (teks && (dlg || $('#view-stock').hidden)) return true;
    pulihkan(); terapkanCari();
    const tolak = sibuk ? 'Masih menyimpan. Scan lagi setelah selesai.'
      : dlg && dlg.id !== 'dlg-tinjau' ? 'Scan belum masuk. Selesaikan atau tutup jendela ini, lalu scan lagi.'
      : !s ? `SKU ${kode} tidak ada di Stock. Bila barangnya baru ditambahkan, tekan Muat ulang.`
      : jual.length > 1 ? `SKU ${kode} dipakai ${jual.length} barang. Cari di daftar dan isi jumlahnya sendiri, lalu minta admin membedakan SKU-nya.`
      : s.tab ? `${s.nama} masih di Stok Custom. Pindahkan dulu ke Stock.`
      : s.status === 'PENDING REVIEW' ? `${s.nama} belum bisa dijual, masih menunggu review admin.`
      : s.status !== 'PUBLISH' ? `${s.nama} sudah dihapus dari Stock.` : '';
    if (tolak) { scanDitolak(tolak); return true; }
    if ($('#view-stock').hidden) buka('stock');
    if (filter !== 'PUBLISH') { tandai.clear(); filter = 'PUBLISH'; batas = 50; renderTabel(); }
    const q = (pilih.get(s.id) || 0) + 1, sisa = nilai(s.stok) - q;
    ubahPilih(s.id, q);
    const tr = $(`#tabel tr[data-id="${s.id}"]`);
    if (tr) { tr.querySelector('.qty input').value = q; if (!dlg) tr.scrollIntoView({ block: 'center' }); }
    if (dlg) { if (el?.id === 'total') el.blur(); $('#err-tinjau').textContent = ''; renderTinjau(); $(`#tinjau-list [data-buang="${s.id}"]`).scrollIntoView({ block: 'nearest' }); }
    else toast(`${s.nama}: terjual ${q}. ` + (sisa < 0 ? 'Melebihi stok toko yang tercatat.' : `Sisa stok toko ${sisa}.`));
    return true;
  }

  /* ---------- Aksi cepat untuk barang yang dicentang ---------- */
  function renderTandai() {
    $('#bar-cepat').hidden = !tandai.size || $('#view-stock').hidden;
    $('#bar-cepat-teks').textContent = `${tandai.size} dicentang`;
    const semua = $('#tandai-semua'); if (!semua) return;
    const n = tampil.filter(s => tandai.has(s.id)).length;
    semua.checked = n > 0 && n === tampil.length; semua.indeterminate = n > 0 && n < tampil.length; semua.disabled = !tampil.length;
  }
  function ubahTandai(e) {
    const el = e.target, semua = el.id === 'tandai-semua';
    if (!semua && !el.matches('[data-tandai]')) return;
    const ids = semua ? tampil.map(s => s.id) : [el.closest('tr').dataset.id];
    let penuh = false;
    for (const id of ids) {
      if (!el.checked) tandai.delete(id);
      else if (tandai.size < MAKS_CEPAT || tandai.has(id)) tandai.add(id);
      else { penuh = true; break; }
    }
    if (penuh) toast(`Paling banyak ${MAKS_CEPAT} barang sekali simpan.`);
    segarkanTandai();
  }
  // Hanya centang dan warna baris yang diperbarui, supaya isian jumlah yang sedang diketik tidak hilang.
  function segarkanTandai() {
    $$('#tabel [data-tandai]').forEach(i => { const tr = i.closest('tr'); i.checked = tandai.has(tr.dataset.id); tr.className = kelasBaris(byId(tr.dataset.id)); });
    renderTandai();
  }
  const NAMA_LUNA = { luna: 'Tambah Luna', update: 'Update Luna' };
  function renderCepat() {
    if (!tandai.size) { $('#dlg-cepat').close(); return; }
    const luna = NAMA_LUNA[aksiCepat], n = tandai.size;
    $('#cepat-judul').textContent = luna ? 'Ubah status ' + luna : 'Masukkan ke Barang Kosong';
    $('#cepat-teks').textContent = luna ? `Berlaku untuk ${n} barang di bawah ini.` : `${n} barang di bawah ini masuk ke tab Barang Kosong dengan status Belum order. Stoknya tidak berubah.`;
    $('#cepat-luna').hidden = !luna; $('#cepat-luna legend').textContent = luna + ' menjadi';
    $('#cepat-ok').textContent = luna ? `Ubah ${n} barang` : `Masukkan ${n} barang`;
    $('#cepat-list').innerHTML = [...tandai].map(id => {
      const s = byId(id);
      return `<div class="baris"><b>${esc(s.nama)}</b><span></span><button type="button" class="polos buang" data-buang="${esc(id)}" aria-label="Keluarkan ${esc(s.nama)}" title="Keluarkan">${IKON_HAPUS}</button>
        <span class="hint">${luna ? luna + ' ' + (s[aksiCepat] || 'Belum').toLowerCase() : `Stok toko ${esc(s.stok === '' ? '-' : s.stok)}, stok rumah ${esc((s.rumah ?? '') === '' ? '-' : s.rumah)}`}</span></div>`;
    }).join('');
  }
  function bukaCepat(aksi) {
    aksiCepat = aksi; renderCepat(); bukaDialog('#dlg-cepat');
    // Bila semuanya sama, tujuannya pasti kebalikannya. Bila campuran, dibiarkan dipilih sendiri.
    const kini = new Set([...tandai].map(id => byId(id)[aksi]));
    if (NAMA_LUNA[aksi] && kini.size === 1) $(`input[name="cepat-luna"][value="${kini.has('Sudah') ? 'Belum' : 'Sudah'}"]`).checked = true;
  }
  async function simpanCepat(e) {
    e.preventDefault();
    const pic = ambilPic('pc'), luna = ambilPic('cepat-luna'), ids = [...tandai], err = $('#err-cepat'), keLuna = NAMA_LUNA[aksiCepat];
    if (keLuna && !luna) { err.textContent = 'Pilih Sudah atau Belum.'; return; }
    if (!pic) { err.textContent = 'Pilih PIC terlebih dahulu.'; return; }
    if (!await simpan('#err-cepat', () => keLuna ? Backend.ubahLuna({ pic, ids, kolom: aksiCepat, luna }) : Backend.tandaiKosong({ pic, ids }))) return;
    tandai.clear(); $('#dlg-cepat').close(); renderSemua();
    toast(keLuna ? `${keLuna} ${ids.length} barang menjadi ${luna}.` : ids.length + ' barang masuk ke Barang Kosong.');
  }

  /* ---------- Barang custom: belum terdaftar, masuk ke tab Stok Custom bersama penjualannya ---------- */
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
    if (Backend.stock().some(x => !x.tab && x.status === 'PUBLISH' && sama(x))) {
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
      return `<div class="baris ${q > stok ? 'minus' : ''}"><b>${esc(s.nama)}</b><span class="num besar">${q}</span><button type="button" class="polos buang" data-buang="${esc(id)}" aria-label="Hapus ${esc(s.nama)}" title="Hapus">${IKON_HAPUS}</button>
        <span class="hint">${s.custom ? 'Masuk ke Stok Custom. ' : ''}Stok toko ${stok} → ${stok - q}</span><span class="num hint">${esc(nilai(s.harga) ? rp(s.harga * q) : teksHarga(s.harga))}</span></div>`;
    }).join('');
    const kurang = kurangStok().length;
    $('#tinjau-kurang').hidden = !kurang;
    $('#tinjau-kurang').textContent = `${kurang} barang melebihi stok tercatat. Pastikan barangnya memang ada. Bila tetap disimpan, stoknya menjadi minus supaya admin tahu angkanya perlu diperbaiki.`;
    $('#tinjau-ok').textContent = kurang ? 'Tetap simpan' : 'Simpan';
    renderTotal();
  }
  const IKON_HAPUS = '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg>';
  function buangTinjau(id) {
    pilih.delete(id); custom.delete(id); totalManual = null;
    renderTabel();
    if (!pilih.size) { $('#dlg-tinjau').close(); return; }
    renderTinjau(); $('#err-tinjau').textContent = ''; $('#tinjau-list button').focus();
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
    if (ids.length && !await simpan('#err-sisa', () => Backend.tandaiKosong({ pic: nota.pic, ids }))) return;
    $('#dlg-sisa').close(); renderRiwayat();
    if (ids.length) toast(ids.length + ' barang masuk ke Barang Kosong.');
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
  const LABEL = { nama: 'Nama', sku: 'SKU', kode: 'Kode', toko: 'Toko', harga: 'Harga', stok: 'Stok toko', min: 'Stok minimal', rumah: 'Stok rumah', luna: 'Tambah Luna', label: 'Cek Label', update: 'Update Luna' };
  const WAJIB_STOCK = ['nama', 'sku', 'kode', 'harga', 'stok'];
  // "45.000" menjadi angka, "45000/30000" tetap teks.
  function nilaiIsian(k, t) {
    if (k === 'harga') { const a = t.replace(/^Rp\s*/i, ''); return /^\d+$|^\d{1,3}(\.\d{3})+$/.test(a) ? angka(a) : t; }
    if (k === 'stok' || k === 'rumah' || k === 'min') return /^-?\d+$/.test(t) ? Number(t) : t;
    return t;
  }
  function bacaForm() {
    const f = $('#form-barang').elements;
    return Object.fromEntries(Object.keys(LABEL).map(k => [k, nilaiIsian(k, f[k].value.trim())]));
  }
  // Hanya isian yang benar-benar diubah yang dikirim, supaya nilai lain di spreadsheet tidak tersentuh.
  function kunciBeda() {
    const s = editAsal, d = bacaForm();
    return Object.keys(LABEL).filter(k => String(s[k] ?? '').trim() !== String(d[k]));
  }
  function hitungBeda() {
    if (modeForm !== 'ubah') return [];
    const s = editAsal, d = bacaForm(), t = x => (x ?? '') === '' ? '(kosong)' : x;
    return kunciBeda().map(k => `${LABEL[k]}: ${t(s[k])} → ${t(d[k])}`);
  }
  function renderBeda() {
    const b = hitungBeda();
    $('#beda').innerHTML = b.length ? '<b>Yang akan berubah</b><br>' + b.map(esc).join('<br>') : '';
    if (modeForm === 'ubah') $('#barang-ok').textContent = b.length ? `Simpan ${b.length} perubahan` : 'Simpan perubahan';
  }
  // Label harga harus dicetak lagi dan Luna harus diperbarui bila stok bertambah atau isi labelnya berubah. Pilihan manual tetap menang.
  function aturLabel() {
    const f = $('#form-barang').elements, s = editAsal, d = bacaForm();
    const berubah = modeForm !== 'tambah' && (nilai(d.stok) > nilai(s.stok) || ['nama', 'sku', 'kode', 'harga'].some(k => String(s[k]).trim() !== String(d[k])));
    const otomatis = ['label', 'update'].filter(k => !manual.has(k));
    if (modeForm !== 'tambah') for (const k of otomatis) f[k].value = berubah ? 'Belum' : s[k];
    const kembali = berubah ? otomatis.filter(k => s[k] === 'Sudah') : [];
    $('#label-info').hidden = !kembali.length;
    $('#label-info').textContent = kembali.map(k => LABEL[k]).join(' dan ') + ' otomatis menjadi Belum karena stok bertambah atau data barangnya berubah.';
  }
  function bukaBarang(id, mode) {
    editId = id; modeForm = mode || (id ? 'ubah' : 'tambah'); manual.clear();
    // nilai saat formulir dibuka, bukan nilai yang mungkin masuk belakangan
    editAsal = id ? { ...byId(id) } : {};
    for (const k of ['luna', 'label', 'update']) editAsal[k] = editAsal[k] || 'Belum';
    const f = $('#form-barang').elements;
    Object.keys(LABEL).forEach(k => { f[k].value = editAsal[k] ?? ''; });
    $('#barang-judul').textContent = { tambah: 'Tambah barang baru', ubah: 'Ubah barang', pindah: 'Pindahkan ke Stock' }[modeForm];
    $('#barang-info').hidden = modeForm !== 'pindah';
    $('#form-barang').classList.toggle('pindah', modeForm === 'pindah');
    $('#barang-ok').textContent = modeForm === 'pindah' ? 'Pindahkan ke Stock' : 'Kirim untuk review';
    aturLabel(); renderBeda(); bukaDialog('#dlg-barang');
  }
  // Isian yang belum disentuh mengikuti data terbaru. Yang sedang diubah pengguna dibiarkan dan tetap diperiksa saat disimpan.
  function segarkanForm() {
    const kini = editId && byId(editId); if (!kini) return;
    const f = $('#form-barang').elements, beda = modeForm === 'ubah' ? kunciBeda() : Object.keys(LABEL).filter(k => f[k].value.trim() !== String(editAsal[k] ?? '').trim());
    for (const k of Object.keys(LABEL)) if (!beda.includes(k)) { editAsal[k] = kini[k]; f[k].value = kini[k] ?? ''; }
    aturLabel(); renderBeda();
  }
  async function simpanBarang(e) {
    e.preventDefault();
    const data = bacaForm(), pic = ambilPic('pb'), beda = hitungBeda(), err = $('#err-barang');
    const kunci = modeForm === 'ubah' ? kunciBeda() : Object.keys(LABEL).filter(k => k !== 'min' || data.min !== '' || nilai(editAsal.min));
    if (!data.nama) { err.textContent = 'Nama barang wajib diisi.'; return; }
    const kurang = modeForm === 'pindah' ? WAJIB_STOCK.filter(k => data[k] === '') : [];
    if (kurang.length) { err.textContent = 'Lengkapi dulu: ' + kurang.map(k => LABEL[k]).join(', ') + '.'; $('#form-barang').elements[kurang[0]].focus(); return; }
    if (modeForm === 'ubah' && !beda.length) { err.textContent = 'Belum ada yang diubah.'; return; }
    for (const k of ['stok', 'rumah']) if (kunci.includes(k) && data[k] !== '' && typeof data[k] !== 'number') { err.textContent = LABEL[k] + ' harus berupa angka.'; return; }
    if (kunci.includes('min') && data.min !== '' && !(data.min >= 0)) { err.textContent = 'Stok minimal harus berupa angka, paling kecil 0.'; return; }
    if (kunci.includes('stok') && data.stok === '') { err.textContent = 'Stok toko wajib diisi.'; return; }
    if (!pic) { err.textContent = 'Pilih PIC terlebih dahulu.'; return; }
    const isi = Object.fromEntries(kunci.map(k => [k, data[k]]));
    const awal = Object.fromEntries(kunci.map(k => [k, editAsal[k] ?? '']));
    const ok = await simpan('#err-barang', () => modeForm === 'ubah' ? Backend.ubah({ pic, id: editId, isi, awal, beda })
      : modeForm === 'pindah' ? Backend.pindah({ pic, id: editId, isi, awal }) : Backend.tambah({ pic, isi }));
    if (!ok) return;
    $('#dlg-barang').close();
    if (modeForm === 'tambah') { if (filter !== 'PENDING REVIEW') tandai.clear(); filter = 'PENDING REVIEW'; $('#cari').value = $('#f-luna').value = $('#f-label').value = $('#f-update').value = ''; }
    toast({ tambah: 'Barang masuk ke Pending review.', ubah: 'Perubahan tersimpan.', pindah: 'Barang pindah ke Stock dan menunggu review admin.' }[modeForm]);
    renderSemua();
  }
  /* ---------- Stok rumah dipindah ke stok toko ---------- */
  let rumahId = null;
  function renderRumah() {
    const s = byId(rumahId), q = angka($('#rumah-qty').value) || 0, rumah = nilai(s.rumah), toko = nilai(s.stok);
    $('#rumah-nama').textContent = s.nama;
    $('#rumah-info').textContent = q > rumah ? `Stok rumah hanya ${rumah}.` : `Stok rumah ${rumah}${q ? ' → ' + (rumah - q) : ''}, stok toko ${toko}${q ? ' → ' + (toko + q) : ''}.`;
  }
  function bukaRumah(id) {
    rumahId = id; $('#rumah-qty').value = '';
    renderRumah(); bukaDialog('#dlg-rumah'); $('#rumah-qty').focus();
  }
  async function simpanRumah(e) {
    e.preventDefault();
    const s = byId(rumahId), qty = angka($('#rumah-qty').value), pic = ambilPic('pr'), err = $('#err-rumah');
    if (!qty) { err.textContent = 'Isi jumlah yang dipindahkan.'; return; }
    if (qty > nilai(s.rumah)) { err.textContent = `Stok rumah hanya ${nilai(s.rumah)}.`; return; }
    if (!pic) { err.textContent = 'Pilih PIC terlebih dahulu.'; return; }
    if (!await simpan('#err-rumah', () => Backend.rumahKeToko({ pic, id: s.id, qty, awal: { rumah: s.rumah, stok: s.stok } }))) return;
    $('#dlg-rumah').close(); toast(qty + ' dipindahkan dari rumah ke toko.'); renderSemua();
  }
  function bukaStatus(id, aksi) {
    const hapus = aksi === 'hapus', tabCustom = byId(id).tab;
    statusAksi = { id, status: hapus ? 'DIHAPUS' : tabCustom ? 'PUBLISH' : 'PENDING REVIEW' };
    $('#status-judul').textContent = hapus ? 'Hapus barang?' : 'Pulihkan barang?';
    $('#status-teks').textContent = byId(id).nama + (hapus ? ' disembunyikan dari aplikasi. Barisnya tetap ada di spreadsheet dan bisa dipulihkan.' : tabCustom ? ' akan tampil lagi di Stok Custom.' : ' akan masuk ke Pending review dan menunggu persetujuan admin.');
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
    pilih.delete(statusAksi.id); tandai.delete(statusAksi.id);
    $('#dlg-status').close(); toast('Status barang tersimpan.'); renderSemua();
  }

  /* ---------- Stok Custom ---------- */
  const MAKS_CUSTOM = 500;
  let hapusCustom = false; // true: menampilkan yang dihapus
  function renderStokCustom() {
    const kata = $('#sc-cari').value.toLowerCase().split(/\s+/).filter(Boolean);
    $$('#sc-filter button').forEach(b => b.setAttribute('aria-pressed', (b.dataset.h === '1') === hapusCustom));
    const list = Backend.stock().filter(s => s.tab && (s.status === 'DIHAPUS') === hapusCustom && kata.every(k => (s.nama + ' ' + s.sku + ' ' + s.kode).toLowerCase().includes(k))).reverse();
    const aksi = hapusCustom ? [['pulih', 'Pulihkan']] : [['pindah', 'Pindahkan ke Stock'], ['ubah', 'Ubah'], ['hapus', 'Hapus']];
    $('#sc-info').textContent = list.length.toLocaleString('id-ID') + ' barang' + (list.length > MAKS_CUSTOM ? `, ditampilkan ${MAKS_CUSTOM} terbaru. Pakai pencarian untuk yang lain.` : '. Terisi otomatis dari penjualan barang yang belum terdaftar.');
    $('#sc-tabel').innerHTML = '<thead><tr><th>Barang</th><th class="tgl">Tanggal</th><th class="num">Harga</th><th class="num">Stok rumah</th><th class="num">Stok toko</th><th></th></tr></thead><tbody>'
      + (list.slice(0, MAKS_CUSTOM).map(s => `<tr data-id="${s.id}" class="${nilai(s.stok) <= 0 ? 'habis' : ''}">
          <td class="nama"><b>${esc(s.nama)}</b><small>${esc([s.sku, s.kode, s.toko].filter(Boolean).join(' · ') || 'Tanpa SKU')}</small>${tanda(s)}</td>
          <td class="tgl">${esc(s.tgl)}</td><td class="num harga">${esc(teksHarga(s.harga))}</td>${selRumah(s)}<td class="num stok">${esc(s.stok === '' ? '-' : s.stok)}</td>
          <td class="aksi">${(hapusCustom ? aksi : [...aksiRumah(s), ...aksi]).map(([a, t]) => `<button class="polos" data-aksi="${a}">${t}</button>`).join('')}</td></tr>`).join('')
        || `<tr><td colspan="6" class="pesan">${kata.length ? 'Tidak ada barang yang cocok.' : hapusCustom ? 'Belum ada yang dihapus.' : 'Belum ada barang custom.'}</td></tr>`) + '</tbody>';
  }

  /* ---------- Barang Masuk ---------- */
  const MAKS_MASUK = 150; // samakan dengan script di spreadsheet
  let masuk = null, masukGagal = '', aksiMasuk = null; // aksiMasuk: isi dialog yang sedang terbuka
  const centang = new Map(); // kunci baris → tanda cek yang diubah tetapi belum disimpan
  const kunciBaris = x => x.no + x.kunci;
  const dicek = x => centang.get(kunciBaris(x)) ?? (x.cek === 'Sudah');
  const bisaCek = x => x.cek !== 'Sudah' && x.update === 'Belum'; // yang sudah dicek terkunci, hanya bisa dibatalkan di spreadsheet
  const kodeMasuk = x => x.kodeBaru && x.kodeBaru !== x.kode ? (x.kode ? x.kode + ' → ' : '') + x.kodeBaru : x.kode || '-';
  const hargaMasuk = x => x.hargaLama === '' && (x.harga === '' || x.baru || x.update === 'Sudah') ? (x.harga === '' ? 'Belum diisi' : teksHarga(x.harga)) : x.harga === '' || x.harga === x.hargaLama ? teksHarga(x.hargaLama) : teksHarga(x.hargaLama) + ' → ' + teksHarga(x.harga);

  async function muatMasuk() {
    if (!Backend.terhubung() || sibuk || $('#dlg-masuk').open || $('#view-masuk').hidden || muatMasuk.jalan) return;
    muatMasuk.jalan = true;
    try { terimaMasuk(await Backend.masuk()); masukGagal = ''; }
    catch (e) { masukGagal = e.message; }
    finally { muatMasuk.jalan = false; }
    renderMasuk();
  }
  function terimaMasuk(baris) {
    if (sibuk || $('#dlg-masuk').open) return; // daftar yang sedang diperiksa tidak boleh berubah
    masuk = baris;
    const ada = new Map(masuk.filter(bisaCek).map(x => [kunciBaris(x), x.cek === 'Sudah']));
    for (const [k, v] of centang) if (!ada.has(k) || ada.get(k) === v) centang.delete(k);
  }
  function tampilMasuk() {
    const kata = $('#m-cari').value.toLowerCase().split(/\s+/).filter(Boolean);
    return (masuk || []).filter(x => kata.every(k => (x.nama + ' ' + x.sku + ' ' + x.kode + ' ' + x.kodeBaru).toLowerCase().includes(k)));
  }
  function barisMasuk(x) {
    const sudah = x.update === 'Sudah', kunci = !bisaCek(x);
    // Bagiannya sudah menyebut dicek atau belum, jadi tandanya hanya untuk yang tidak terlihat dari situ.
    const tandanya = (x.baru ? '<span class="tanda baru">Barang baru</span>' : '') + (kunci ? (x.cek === 'Sudah' ? '' : '<span class="tanda">Belum dicek</span>') + `<span class="tanda${sudah ? ' ya' : ''}">${sudah ? 'Sudah update' : 'Belum update'}</span>` : '');
    return `<tr data-no="${x.no}" class="${centang.has(kunciBaris(x)) ? 'dipilih' : kunci ? 'terkunci' : ''}">
          <td class="pilih"><input type="checkbox" ${dicek(x) ? 'checked' : ''} ${kunci ? 'disabled' : ''} aria-label="Jumlah ${esc(x.nama || x.sku)} sudah cocok"></td>
          <td class="nama"><b>${esc(x.nama || '(tanpa nama)')}</b><small>${esc(x.sku || 'Tanpa SKU')}</small>${tandanya}${x.masalah ? `<p class="masalah">${esc(x.masalah)}</p>` : ''}</td>
          <td class="kode" data-label="Kode">${esc(kodeMasuk(x))}</td><td class="num harga" data-label="Harga">${esc(hargaMasuk(x))}</td><td class="num" data-label="Stok (lama + masuk)">${esc(nilai(x.stokLama))} + <b>${esc(x.masuk === '' ? '?' : x.masuk)}</b></td></tr>`;
  }
  function renderMasuk() {
    const list = tampilMasuk(), semua = masuk || [], bisa = list.filter(bisaCek), n = bisa.filter(dicek).length;
    const antre = semua.filter(x => x.cek === 'Sudah' && x.update === 'Belum').length, siap = semua.filter(x => x.cek === 'Sudah' && x.update === 'Belum' && !x.masalah).length, selesai = semua.filter(x => x.cek === 'Sudah' && x.update === 'Sudah').length;
    $('#m-info').textContent = masukGagal && masuk ? 'Daftar gagal diperbarui: ' + masukGagal : !masuk ? '' : `${semua.length} barang, ${siap} siap digabungkan, ${selesai} sudah digabungkan. Hitung barangnya, lalu centang yang jumlahnya cocok. Setelah disimpan, barangnya pindah ke bagian Sudah dicek dan terkunci.`;
    const pesan = !Backend.terhubung() ? 'Belum terhubung ke spreadsheet.' : !masuk ? masukGagal || 'Memuat Barang Masuk…' : semua.length ? 'Tidak ada barang yang cocok.' : 'Belum ada barang masuk. Isi daftarnya di tab Barang Masuk pada spreadsheet.';
    const belum = list.filter(bisaCek), sudah = list.filter(x => !bisaCek(x)).sort((a, b) => (a.update === 'Sudah') - (b.update === 'Sudah')); // yang belum digabungkan lebih dulu
    const judul = isi => `<thead><tr><th class="pilih">${isi}</th><th>Barang</th><th>Kode</th><th class="num">Harga</th><th class="num">Stok (lama + masuk)</th></tr></thead>`;
    $('#m-judul').hidden = !list.length; $('#m-n-belum').textContent = belum.length; $('#m-n-sudah').textContent = sudah.length; $('#m-sudah').hidden = !sudah.length;
    $('#m-tabel').innerHTML = judul(`<input type="checkbox" id="m-semua" aria-label="Centang semua" ${bisa.length ? '' : 'disabled'}>`)
      + '<tbody>' + (belum.map(barisMasuk).join('') || `<tr><td colspan="5" class="pesan">${esc(sudah.length ? ($('#m-cari').value.trim() ? 'Tidak ada yang cocok di bagian ini.' : 'Semua barang sudah dicek.') : pesan)}</td></tr>`) + '</tbody>';
    $('#m-tabel-sudah').innerHTML = judul('') + '<tbody>' + sudah.map(barisMasuk).join('') + '</tbody>';
    $('#m-semua').checked = !!bisa.length && n === bisa.length; $('#m-semua').indeterminate = n > 0 && n < bisa.length;
    $('#m-gabung').disabled = !antre; $('#m-kosong').disabled = !selesai;
    $('#bar-masuk').hidden = $('#view-masuk').hidden || !centang.size;
    $('#bar-masuk-teks').textContent = centang.size + ' perubahan belum disimpan';
  }
  function ubahCek(x, ya) { if (ya === (x.cek === 'Sudah')) centang.delete(kunciBaris(x)); else centang.set(kunciBaris(x), ya); }
  function bukaMasuk(aksi) {
    let items, lewat = [];
    if (aksi === 'cekMasuk') items = masuk.filter(x => centang.has(kunciBaris(x)));
    else {
      if (centang.size) { toast('Simpan atau batalkan dulu centang yang belum disimpan.'); return; }
      const sudah = aksi === 'gabungMasuk' ? 'Belum' : 'Sudah';
      items = masuk.filter(x => x.cek === 'Sudah' && x.update === sudah);
      if (aksi === 'gabungMasuk') { lewat = items.filter(x => x.masalah); items = items.filter(x => !x.masalah); }
    }
    const sisa = Math.max(0, items.length - MAKS_MASUK); items = items.slice(0, MAKS_MASUK);
    aksiMasuk = { aksi, items };
    const belum = masuk.filter(x => x.cek === 'Belum').length, n = items.length;
    $('#masuk-judul').textContent = { cekMasuk: 'Simpan hasil cek?', gabungMasuk: 'Gabungkan ke Stock?', kosongkanMasuk: 'Kosongkan Barang Masuk?' }[aksi];
    $('#masuk-teks').textContent = { cekMasuk: 'Pastikan jumlah barang yang datang sama dengan angka di bawah. Setelah disimpan, tanda cek tidak bisa dibatalkan dari sini.',
      gabungMasuk: `${n} barang yang sudah dicek akan mengubah stok dan harga di tab Stock.` + (belum ? ` ${belum} barang yang belum dicek tidak ikut.` : ''),
      kosongkanMasuk: `${n} barang yang sudah dicek dan sudah digabungkan akan dihapus dari daftar ini. Yang lain tetap ada, dan tab Stock tidak berubah.` }[aksi]
      + (sisa ? ` ${sisa} lainnya dilanjutkan setelah ini, karena paling banyak ${MAKS_MASUK} sekali proses.` : '');
    $('#masuk-list').innerHTML = items.map(x => {
      const kanan = aksi === 'cekMasuk' ? (dicek(x) ? 'Sudah dicek' : 'Batal dicek') : aksi === 'gabungMasuk' ? `Stok lama ${nilai(x.stokLama)} · Stok masuk <b>${x.masuk}</b>` : 'Sudah update';
      return `<div class="baris"><b>${esc(x.nama || x.sku)}</b><span class="num">${kanan}</span><span class="hint">${esc(aksi === 'gabungMasuk' ? (x.baru ? 'Barang baru · ' : '') + 'Kode ' + kodeMasuk(x) + ' · ' + hargaMasuk(x) : x.sku)}</span><span class="num hint">${aksi === 'gabungMasuk' ? '' : 'Stok masuk ' + esc(x.masuk === '' ? '-' : x.masuk)}</span></div>`;
    }).join('');
    $('#masuk-list').hidden = !n;
    $('#masuk-lewat').hidden = !lewat.length;
    $('#masuk-lewat').innerHTML = `<b>${lewat.length} barang belum bisa digabungkan</b>` + lewat.map(x => `<br>${esc(x.nama || x.sku || 'Baris ' + x.no)}: ${esc(x.masalah)}`).join('');
    $('#masuk-sandi-wrap').hidden = aksi === 'cekMasuk'; $('#masuk-sandi').value = '';
    $('#masuk-ok').textContent = { cekMasuk: 'Simpan', gabungMasuk: `Gabungkan ${n} barang`, kosongkanMasuk: `Hapus ${n} barang` }[aksi];
    bukaDialog('#dlg-masuk'); $('#masuk-ok').disabled = !n;
  }
  async function simpanMasuk(e) {
    e.preventDefault();
    const { aksi, items } = aksiMasuk, pic = ambilPic('pm'), err = $('#err-masuk');
    if (!items.length) return;
    if (!pic) { err.textContent = 'Pilih PIC terlebih dahulu.'; return; }
    if (aksi !== 'cekMasuk' && $('#masuk-sandi').value !== SANDI_ADMIN) { err.textContent = 'Password salah.'; $('#masuk-sandi').select(); return; }
    const data = { pic, items: items.map(x => ({ no: x.no, kunci: x.kunci, ...(aksi === 'cekMasuk' && { cek: dicek(x) ? 'Sudah' : 'Belum' }) })) };
    if (!await simpan('#err-masuk', () => Backend.simpanMasuk(aksi, data))) return;
    $('#masuk-sandi').value = ''; $('#dlg-masuk').close();
    if (aksi === 'cekMasuk') { for (const x of items) { x.cek = data.items.find(d => d.no === x.no).cek; centang.delete(kunciBaris(x)); } }
    else masuk = null; // nomor baris dan angkanya sudah berubah
    toast({ cekMasuk: 'Hasil cek tersimpan.', gabungMasuk: items.length + ' barang sudah digabungkan ke Stock.', kosongkanMasuk: items.length + ' barang dihapus dari Barang Masuk.' }[aksi]);
    renderMasuk(); renderRiwayat(); await muatMasuk();
    if (aksi === 'gabungMasuk') muat();
  }

  /* ---------- Barang Kosong ---------- */
  // Hanya untuk dilihat. Status SUDAH BELI diubah langsung di spreadsheet.
  let daftarKosong = null, kosongGagal = '', filterKosong = 'Belum', batasKosong = 100;
  async function muatKosong() {
    if (!Backend.terhubung() || sibuk || $('#view-kosong').hidden || muatKosong.jalan) return;
    muatKosong.jalan = true;
    try { const baru = await Backend.daftarKosong(); if (baru) daftarKosong = baru.map(siapkanKosong); kosongGagal = ''; }
    catch (e) { kosongGagal = e.message; }
    finally { muatKosong.jalan = false; }
    renderKosong();
  }
  // "30 Des 2026" menjadi 2026-12-30. Tanggal yang tidak terbaca ditaruh paling akhir.
  function isoTeks(t) {
    const m = /^\s*(\d{1,2})\s+([a-z]{3})[a-z]*\.?\s+(\d{4})/i.exec(t), b = m && ({ may: 5, aug: 8, oct: 10, dec: 12 }[m[2].toLowerCase()] || ['jan', 'feb', 'mar', 'apr', 'mei', 'jun', 'jul', 'agu', 'sep', 'okt', 'nov', 'des'].indexOf(m[2].toLowerCase()) + 1);
    return b ? `${m[3]}-${String(b).padStart(2, '0')}-${m[1].padStart(2, '0')}` : '';
  }
  const rapiBesar = t => t.trim().replace(/\s+/g, ' ').toUpperCase(), pecahPic = t => t.split(',').map(rapiBesar).filter(Boolean);
  const siapkanKosong = x => ({ ...x, iso: isoTeks(x.tgl), toko: rapiBesar(x.toko), pic: pecahPic(x.pic).join(', ') });
  const KOSONG = '(kosong)'; // pilihan untuk baris yang tokonya atau PIC-nya tidak diisi
  // Yang tidak diisi selalu di bawah, baik diurutkan naik maupun turun.
  const banding = (k, arah = 1) => (a, b) => a[k] === b[k] ? 0 : !a[k] ? 1 : !b[k] ? -1 : a[k].localeCompare(b[k], 'id') * arah;
  const URUT = { baru: banding('iso', -1), lama: banding('iso'), toko: banding('toko'), pic: banding('pic') };
  function isiPilihan(sel, nilai) {
    const el = $(sel), lama = el.value, ada = [...new Set(nilai)], isi = ada.filter(Boolean).sort((a, b) => a.localeCompare(b, 'id')).concat(ada.includes('') ? KOSONG : []);
    if (lama && !isi.includes(lama)) isi.push(lama); // pilihan yang sedang dipakai tidak boleh berubah diam-diam
    el.innerHTML = '<option value="">Semua</option>' + isi.map(x => `<option>${esc(x)}</option>`).join('');
    el.value = lama;
  }
  // Angkanya dihitung script di spreadsheet, kolom SARAN ORDER. Di sini hanya ditampilkan.
  const teksSaran = x => typeof x.saran === 'number' ? `<b>${x.saran || 'Cukup'}</b>` : x.saran ? `<small>${esc(x.saran)}</small>` : '-';
  function renderKosong() {
    const kata = $('#kg-cari').value.toLowerCase().split(/\s+/).filter(Boolean), semua = daftarKosong || [];
    isiPilihan('#kg-toko', semua.map(x => x.toko)); isiPilihan('#kg-pic', semua.flatMap(x => x.pic ? x.pic.split(', ') : ['']));
    const toko = $('#kg-toko').value, pic = $('#kg-pic').value, dari = $('#kg-dari').value, sampai = $('#kg-sampai').value, grup = $('#kg-grup').value, urut = $('#kg-urut').value;
    const saring = kata.length || toko || pic || dari || sampai;
    const list = semua.filter(x => (!filterKosong || x.ambil === filterKosong) && (!toko || (x.toko || KOSONG) === toko) && (!pic || (x.pic ? x.pic.split(', ') : [KOSONG]).includes(pic))
      && (!dari || x.iso >= dari) && (!sampai || (x.iso && x.iso <= sampai)) && kata.every(k => (x.nama + ' ' + x.sku + ' ' + x.toko + ' ' + x.pic).toLowerCase().includes(k))).sort(URUT[urut]);
    const jumlah = new Map();
    if (grup) { list.sort(grup === 'iso' && urut !== 'lama' ? URUT.baru : banding(grup)); for (const x of list) jumlah.set(x[grup], (jumlah.get(x[grup]) || 0) + 1); }
    const judulGrup = x => grup === 'iso' ? (x.iso ? new Date(x.iso + 'T00:00').toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : 'Tanpa tanggal') : x[grup] || (grup === 'toko' ? 'Tanpa toko' : 'Tanpa PIC');
    $$('#kg-filter button').forEach(b => b.setAttribute('aria-pressed', b.dataset.a === filterKosong));
    $('#kg-info').textContent = kosongGagal && daftarKosong ? 'Daftar gagal diperbarui: ' + kosongGagal : !daftarKosong ? '' : `${list.length.toLocaleString('id-ID')} barang. Status dan saran order diambil dari tab Barang Kosong di spreadsheet.`;
    const pesan = !Backend.terhubung() ? 'Belum terhubung ke spreadsheet.' : !daftarKosong ? kosongGagal || 'Memuat Barang Kosong…' : !semua.length ? 'Belum ada barang kosong.' : !saring && filterKosong === 'Belum' ? 'Semua barang sudah dibeli.' : 'Tidak ada barang yang cocok.';
    $('#kg-tabel').innerHTML = '<thead><tr><th>Tanggal</th><th>Barang</th><th>Toko</th><th>PIC</th><th class="num">Saran order</th><th>Status</th></tr></thead><tbody>'
      + (list.slice(0, batasKosong).map((x, i) => `${grup && (!i || list[i - 1][grup] !== x[grup]) ? `<tr class="grup"><td colspan="6">${esc(judulGrup(x))} <span>${jumlah.get(x[grup]).toLocaleString('id-ID')} barang</span></td></tr>` : ''}<tr><td class="kg-tgl">${esc(x.tgl)}</td><td class="nama"><b>${esc(x.nama)}</b><small>${esc(x.sku || 'Tanpa SKU')}</small></td>
          <td data-label="Toko">${esc(x.toko || '-')}</td><td data-label="PIC">${esc(x.pic || '-')}</td><td class="num kg-saran" data-label="Saran order">${teksSaran(x)}</td><td class="kg-status"><span class="tanda${x.ambil === 'Sudah' ? ' ya' : ' belum'}">${x.ambil === 'Sudah' ? 'Sudah beli' : 'Belum order'}</span></td></tr>`).join('')
        || `<tr><td colspan="6" class="pesan">${esc(pesan)}</td></tr>`) + '</tbody>';
    $('#kg-lagi').hidden = list.length <= batasKosong; $('#kg-lagi').textContent = 'Memuat barang berikutnya…';
  }

  /* ---------- Notes ---------- */
  // Catatan ditulis admin di spreadsheet. Selalu diambil, di halaman mana pun, karena angkanya tampil di lonceng.
  let notes = null, notesGagal = '', filterNotes = 'Belum', noteAktif = null;
  const belumSelesai = () => (notes || []).filter(x => x.status === 'Belum');
  /* Yang sudah berbunyi diingat di browser, jadi catatan yang masuk saat aplikasi tertutup tetap berbunyi ketika dibuka.
     Baru ditandai saat suaranya benar-benar keluar, supaya tidak hilang bila browser masih menahannya. */
  const kunciBunyi = () => 'sb-stock-notes-dilihat-' + Backend.setelan().mode;
  function belumBunyi() {
    let lama; try { lama = new Set(JSON.parse(localStorage.getItem(kunciBunyi()))); } catch { lama = new Set(); }
    return belumSelesai().filter(x => !lama.has(x.kunci));
  }
  const sudahPesan = new Set(); // catatan yang pesannya sudah muncul di halaman ini
  async function beriTahu() {
    const baru = belumBunyi(), pesan = baru.filter(x => !sudahPesan.has(x.kunci));
    // Catatan yang sudah selesai dilupakan, supaya berbunyi lagi bila admin membukanya kembali.
    const catat = () => localStorage.setItem(kunciBunyi(), JSON.stringify(belumSelesai().map(x => x.kunci)));
    for (const k of sudahPesan) if (!belumSelesai().some(x => x.kunci === k)) sudahPesan.delete(k);
    if (!baru.length) { catat(); return; }
    pesan.forEach(x => sudahPesan.add(x.kunci));
    const teks = pesan.length === 1 ? 'Catatan baru: ' + (pesan[0].catatan.length > 80 ? pesan[0].catatan.slice(0, 80) + '…' : pesan[0].catatan) : pesan.length + ' catatan baru di Notes.';
    if (pesan.length) toast(teks);
    // Diperiksa lagi tepat sebelum berbunyi, karena tab lain bisa sudah membunyikannya.
    const bunyi = await Suara.bunyikan(Backend.setelan().suara, () => { if (!belumBunyi().length) return false; catat(); });
    if (!bunyi && pesan.length) toast(teks + ' Klik di mana saja untuk menyalakan suara.');
  }
  let notesTerakhir = 0;
  async function muatNotes() {
    if (!Backend.terhubung() || sibuk || muatNotes.jalan) return;
    muatNotes.jalan = true; notesTerakhir = Date.now();
    try {
      const kiriman = muatNotes.kiriman, isi = await Backend.notes();
      if (kiriman === muatNotes.kiriman && !sibuk) {
        notes = isi; notesGagal = '';
        beriTahu();
      }
    } catch (e) { notesGagal = e.message; }
    finally { muatNotes.jalan = false; }
    renderNotes();
  }
  muatNotes.kiriman = 0; // bertambah setiap menyimpan, supaya daftar yang diambil sebelumnya tidak dipakai
  const tglPanjang = iso => iso ? new Date(iso + 'T00:00').toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : '';
  function renderNotes() {
    const n = belumSelesai().length;
    $('#n-notes').hidden = !n; $('#n-notes').textContent = n > 99 ? '99+' : n;
    $('#lonceng').classList.toggle('ada', n > 0);
    $('#lonceng').setAttribute('aria-label', n ? `Notes, ${n} belum selesai` : 'Notes'); $('#lonceng').title = n ? n + ' catatan belum selesai' : 'Tidak ada catatan baru';
    $$('#nt-filter button').forEach(b => b.setAttribute('aria-pressed', b.dataset.s === filterNotes));
    const list = (notes || []).filter(x => x.status === filterNotes);
    $('#nt-info').textContent = notesGagal && notes ? 'Daftar gagal diperbarui: ' + notesGagal : notes && filterNotes === 'Selesai' && list.length >= 100 ? 'Menampilkan 100 catatan terakhir. Yang lebih lama ada di tab Notes pada spreadsheet.' : '';
    const pesan = !Backend.terhubung() ? 'Belum terhubung ke spreadsheet.' : !notes ? notesGagal || 'Memuat Notes…' : filterNotes === 'Belum' ? 'Tidak ada catatan yang perlu dikerjakan.' : 'Belum ada catatan yang selesai.';
    $('#nt-list').innerHTML = list.map(x => {
      const selesai = x.status === 'Selesai', waktu = x.waktu ? tglPanjang(x.waktu.slice(0, 10)) + ' ' + x.waktu.slice(11) : '';
      return `<article class="kartu note${selesai ? ' selesai' : ''}"><p class="hint">${esc([tglPanjang(x.mulai), x.untuk && 'Untuk ' + x.untuk].filter(Boolean).join(' · '))}</p><p class="note-teks">${esc(x.catatan)}</p>`
        + (selesai ? `<div class="note-balas"><p class="note-teks">${x.balasan ? esc(x.balasan) : 'Selesai tanpa balasan.'}</p><p class="hint">${esc([x.pic, waktu].filter(Boolean).join(' · '))}</p></div>`
          : `<button class="primary" data-note="${x.no}">Balas dan selesaikan</button>`) + '</article>';
    }).join('') || `<p class="kartu pesan">${esc(pesan)}</p>`;
  }
  function bukaNote(no) {
    noteAktif = notes.find(x => x.no === no && x.status === 'Belum'); if (!noteAktif) return;
    $('#note-teks').textContent = noteAktif.catatan; $('#note-balasan').value = '';
    bukaDialog('#dlg-note'); $('#note-balasan').focus();
  }
  async function simpanNote(e) {
    e.preventDefault();
    const x = noteAktif, pic = ambilPic('pn');
    if (!pic) { $('#err-note').textContent = 'Pilih PIC terlebih dahulu.'; return; }
    muatNotes.kiriman++;
    if (!await simpan('#err-note', () => Backend.selesaiNote({ pic, no: x.no, kunci: x.kunci, balasan: $('#note-balasan').value.trim() }))) return;
    $('#dlg-note').close(); notes = notes.filter(y => y !== x);
    toast('Catatan selesai.'); renderNotes(); renderRiwayat(); muatNotes();
  }

  /* ---------- Riwayat ---------- */
  const MAKS_RIWAYAT = 500, BATAS_KOREKSI = 7; // hari, samakan dengan script di spreadsheet
  const awalKoreksi = () => isoLokal(new Date(Date.now() - BATAS_KOREKSI * 864e5));
  // Dari TEMP_LOGS, jadi sama di semua komputer.
  function muatRiwayat() {
    if (!Backend.terhubung() || sibuk) return;
    Backend.muatRiwayat().then(b => { if (b) renderRiwayat(); }).catch(() => {}); // gagal: salinan terakhir tetap tampil
  }
  const aturRentang = t => { $('#r-dari').value = $('#r-sampai').value = t; };
  async function renderRiwayat() {
    const s = Backend.versiScript();
    $('#r-asal').textContent = Backend.riwayatBersama() ? 'Riwayat diambil dari spreadsheet, sama di semua komputer, dan tidak bisa dihapus dari sini. Yang tampil 1 tahun terakhir.'
      : s.kini && s.kini < s.perlu ? 'Riwayat masih dari browser ini saja, sampai admin memperbarui script di spreadsheet.' : 'Riwayat sedang diambil dari spreadsheet.';
    const semua = await Backend.history();
    const sel = $('#r-pic'), lama = sel.value, nama = new Set(Backend.setelan().pic.concat(semua.map(h => h.pic)));
    sel.innerHTML = '<option value="">Semua</option>' + [...nama].sort().map(p => `<option>${esc(p)}</option>`).join('');
    sel.value = lama;
    const dari = $('#r-dari').value, sampai = $('#r-sampai').value, jenis = $('#r-jenis').value, pic = sel.value, batasKoreksi = awalKoreksi();
    const list = semua.filter(h => (!dari || isoLokal(new Date(h.ts)) >= dari) && (!sampai || isoLokal(new Date(h.ts)) <= sampai) && (!jenis || h.jenis === jenis) && (!pic || h.pic === pic)).reverse();
    const peta = petaKoreksi(semua);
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
      const baris = h.detail?.baris || [];
      html += `<div class="log"><span>${d.toTimeString().slice(0, 5)}</span><span class="jenis">${esc(h.jenis)}</span><span>${esc(h.pic)}</span><div>${esc(h.ringkas)}<ul>${baris.map(b => `<li>${esc(b)}</li>`).join('')}</ul></div><div class="kanan">${kanan}</div></div>`;
    }
    $('#r-list').innerHTML = html ? html + '</div>' + (list.length > MAKS_RIWAYAT ? `<p class="pesan">Menampilkan ${MAKS_RIWAYAT} catatan terbaru dari ${list.length.toLocaleString('id-ID')}. Persempit tanggalnya untuk melihat yang lain.</p>` : '') : '<p class="kartu pesan">Belum ada riwayat untuk pilihan ini.</p>';
  }

  /* ---------- Pengaturan ---------- */
  function renderSetelan() {
    const s = Backend.setelan();
    pasangPic();
    $('#suara').value = s.suara;
    $('#pic-daftar').innerHTML = s.pic.map(p => `<span>${esc(p)}<button type="button" data-pic="${esc(p)}" aria-label="Hapus ${esc(p)}">×</button></span>`).join('') || '<p class="hint">Belum ada PIC.</p>';
    $$('.form-koneksi').forEach(f => {
      const m = f.dataset.mode, k = s.koneksi[m], aktif = m === s.mode;
      f.querySelector('[data-info]').textContent = k.sheet ? 'Terhubung ke spreadsheet "' + k.sheet.nama + '".' : 'Belum terhubung. Ikuti Cara menghubungkan di bawah.';
      f.querySelector('[data-aktif]').hidden = !aktif;
      f.querySelector('[data-pakai]').hidden = aktif;
    });
    const uji = s.mode === 'testing';
    $('#mode-simulasi').hidden = !uji; document.title = (uji ? '[SIMULASI] ' : '') + 'SB Stock';
  }
  function tambahPic(e) {
    e.preventDefault();
    const nama = $('#pic-baru').value.trim().replace(/\s+/g, ' ').toUpperCase(), pic = Backend.setelan().pic, err = $('#err-pic');
    err.textContent = !nama ? 'Isi nama PIC.' : pic.includes(nama) ? nama + ' sudah ada.' : /[,=+]/.test(nama) ? 'Nama tidak boleh memakai koma, = atau +.' : '';
    if (err.textContent) return;
    Backend.simpanPic(pic.concat(nama).sort()); $('#pic-baru').value = ''; renderSetelan(); renderRiwayat();
  }
  const isianKoneksi = m => m === 'testing' ? { url: $('#k-url'), kode: $('#k-kode'), err: '#err-koneksi' } : { url: $('#p-url'), kode: $('#p-kode'), err: '#err-produksi' };
  async function simpanKoneksi(e) {
    e.preventDefault();
    const mode = e.target.dataset.mode, f = isianKoneksi(mode), url = f.url.value.trim(), kode = f.kode.value.trim(), err = $(f.err), aktif = mode === Backend.setelan().mode;
    err.textContent = '';
    if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(url) && !/^http:\/\/localhost[:/]/.test(url)) { err.textContent = 'Alamat harus diawali https://script.google.com/ dan berakhiran /exec.'; return; }
    if (!kode) { err.textContent = 'Kode akses wajib diisi.'; return; }
    if (aktif && url !== Backend.setelan().url && adaIsian()) { err.textContent = ADA_ISIAN; return; }
    if (!await simpan(f.err, () => Backend.sambungkan(url, kode, mode))) {
      if (/tidak menjawab/.test(err.textContent)) err.textContent = 'Tidak bisa terhubung. Periksa alamatnya, dan pastikan di Terapkan › Kelola deployment aksesnya diatur ke "Siapa saja".';
      return;
    }
    toast('Terhubung ke "' + Backend.setelan().koneksi[mode].sheet.nama + '".');
    renderSetelan();
    if (!aktif) return;
    masuk = daftarKosong = null; renderSemua(); buka('stock'); await muat(true);
  }
  const ADA_ISIAN = 'Simpan atau kosongkan dulu isian di tab Stock dan Barang Masuk.';
  const adaIsian = () => pilih.size || custom.size || centang.size;
  function gantiMode(mode) {
    const err = $(isianKoneksi(mode).err);
    if (sibuk) return;
    if (adaIsian()) { err.textContent = ADA_ISIAN; return; }
    try { Backend.gantiMode(mode); setTimeout(() => location.reload(), 300); /* beri waktu browser menyimpan pilihannya */ } catch (e) { err.textContent = e.message; }
  }
  // Terkunci lagi setiap kali tab Pengaturan ditinggalkan.
  function kunciSetelan(terkunci) {
    $('#form-kunci').hidden = !terkunci; $('#isi-setelan').hidden = terkunci;
    for (const [m, k] of Object.entries(Backend.setelan().koneksi)) { const f = isianKoneksi(m); f.url.value = k.url; f.kode.value = terkunci ? '' : k.kode; $(f.err).textContent = ''; } // kode hanya ada di halaman saat terbuka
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
    if (adaIsian()) { $('#err-update').textContent = ADA_ISIAN; return; }
    if (!await simpan('#err-update', () => Pembaruan.pasang(update))) return;
    sessionStorage.setItem('sb-stock-diperbarui', update.versi);
    location.reload();
  }

  /* ---------- Umum ---------- */
  function renderSemua() { renderTabel(); renderStokCustom(); if (!$('#view-kosong').hidden) renderKosong(); return renderRiwayat(); }
  function buka(view) {
    $$('main>section').forEach(s => { s.hidden = s.id !== 'view-' + view; });
    $$('#nav button').forEach(b => b.dataset.view === view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
    kunciSetelan(true);
    renderBar(); renderMasuk(); window.scrollTo(0, 0);
    if (view === 'setelan') $('#sandi').focus();
    if (view === 'stock') $('#cari').focus();
    if (view === 'masuk') muatMasuk();
    if (view === 'kosong') { batasKosong = 100; renderKosong(); muatKosong(); }
    if (view === 'notes') { Suara.berhenti(); renderNotes(); muatNotes(); }
    if (view === 'riwayat') { renderRiwayat(); muatRiwayat(); }
  }

  function pasangEvent() {
    $('#nav').onclick = e => { const b = e.target.closest('button'); if (b) buka(b.dataset.view); };
    $('#lonceng').onclick = () => { filterNotes = 'Belum'; buka('notes'); };
    $('#nt-filter').onclick = e => { const b = e.target.closest('button'); if (b) { filterNotes = b.dataset.s; renderNotes(); } };
    $('#nt-list').onclick = e => { const no = e.target.dataset.note; if (no) bukaNote(Number(no)); };
    $('#form-note').onsubmit = simpanNote;
    $('#dlg-note').addEventListener('close', () => { if (!sibuk && $('#err-note').textContent) muatNotes(); }); // ditolak karena catatannya berubah
    $('#btn-muat').onclick = () => Backend.terhubung() ? muat(true) : buka('setelan');

    $('#cari').oninput = () => { clearTimeout(jedaCari); jedaCari = setTimeout(terapkanCari, 120); };
    $('#cari').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); terapkanCari(); $('#tabel .qty input')?.select(); } };
    $('#btn-scan').onclick = () => { $('#cari').focus(); toast('Siap. Arahkan scanner ke barcode barang, lalu tekan tombolnya.'); };
    $('#filter').onclick = e => { const b = e.target.closest('button'); if (b) { if (filter !== b.dataset.f) tandai.clear(); filter = b.dataset.f; batas = 50; renderTabel(); } };
    const pengamat = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      muatLanjutan();
      pengamat.unobserve(e.target); pengamat.observe(e.target); // cek lagi bila layarnya sangat tinggi
    }, { rootMargin: '800px' });
    pengamat.observe($('#lagi'));
    const pengamatKosong = new IntersectionObserver(([e]) => { if (e.isIntersecting) { batasKosong += 100; renderKosong(); pengamatKosong.unobserve(e.target); pengamatKosong.observe(e.target); } }, { rootMargin: '800px' });
    pengamatKosong.observe($('#kg-lagi'));
    $('#kg-cari').oninput = () => { batasKosong = 100; renderKosong(); };
    const ulangKosong = () => { batasKosong = 100; renderKosong(); };
    for (const f of ['#kg-toko', '#kg-pic', '#kg-grup', '#kg-urut']) $(f).onchange = ulangKosong;
    $('#kg-reset').onclick = () => { for (const f of ['#kg-cari', '#kg-toko', '#kg-pic', '#kg-dari', '#kg-sampai']) $(f).value = ''; $('#kg-grup').value = 'iso'; $('#kg-urut').value = 'baru'; ulangKosong(); };
    $('#kg-filter').onclick = e => { const b = e.target.closest('button'); if (b) { filterKosong = b.dataset.a; batasKosong = 100; renderKosong(); } };
    $('#btn-tambah').onclick = () => bukaBarang(null);
    pasangQty($('#tabel'), id => pilih.get(id) || 0, ubahPilih);
    $('#tabel').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.qty input')) { e.preventDefault(); $('#cari').select(); } });
    const klikAksi = e => {
      const a = e.target.dataset.aksi; if (!a) return;
      const id = e.target.closest('tr').dataset.id;
      if (a === 'barcode') { bukaBarcode(id); return; }
      if (a === 'revisi') { isiCustom(custom.get(id)); $('#c-nama').select(); return; }
      if (a === 'rumah') bukaRumah(id); else if (a === 'ubah' || a === 'pindah') bukaBarang(id, a); else bukaStatus(id, a);
    };
    $('#tabel').addEventListener('click', klikAksi);
    $('#tabel').addEventListener('change', ubahTandai);
    $('#cepat-batal').onclick = () => { tandai.clear(); segarkanTandai(); };
    $('#cepat-ke-luna').onclick = () => bukaCepat('luna');
    $('#cepat-ke-update').onclick = () => bukaCepat('update');
    $('#cepat-ke-kosong').onclick = () => bukaCepat('kosong');
    $('#cepat-list').onclick = e => { const b = e.target.closest('[data-buang]'); if (b && !sibuk) { tandai.delete(b.dataset.buang); segarkanTandai(); renderCepat(); } };
    $('#form-cepat').onsubmit = simpanCepat;
    $('#sc-tabel').addEventListener('click', klikAksi);
    $('#sc-cari').oninput = renderStokCustom;
    $('#sc-filter').onclick = e => { const b = e.target.closest('button'); if (b) { hapusCustom = b.dataset.h === '1'; renderStokCustom(); } };
    $('#f-reset').onclick = () => { for (const f of SARING) $(f).value = ''; batas = 50; renderTabel(); $('#f-luna').focus(); };
    for (const f of SARING) $(f).onchange = () => { $('#cari').value = ''; batas = 50; renderTabel(); };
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
    };
    $('#form-barang').oninput = e => { if (['label', 'update'].includes(e.target.name)) manual.add(e.target.name); aturLabel(); renderBeda(); };
    $('#tinjau-list').onclick = e => { const b = e.target.closest('[data-buang]'); if (b && !sibuk) buangTinjau(b.dataset.buang); };
    $('#form-barang').onsubmit = simpanBarang;
    $('#form-status').onsubmit = simpanStatus;
    $('#form-rumah').onsubmit = simpanRumah;
    $('#rumah-qty').oninput = () => { $('#rumah-qty').value = angka($('#rumah-qty').value) ?? ''; renderRumah(); };
    $$('dialog form').forEach(f => f.addEventListener('input', () => { if (!sibuk) f.querySelector('.err[role=alert]').textContent = ''; }));
    $$('[data-close]').forEach(b => { b.onclick = () => b.closest('dialog').close(); });
    // Selama menyimpan, dialog tidak boleh ditutup. Popup sisa stok harus diputuskan lewat tombol.
    $$('dialog').forEach(d => { d.oncancel = e => { if (sibuk || d.id === 'dlg-sisa') e.preventDefault(); }; });

    for (const s of ['#r-jenis', '#r-pic']) $(s).onchange = renderRiwayat;
    // Rentang tanggal tidak pernah terbalik: isian satunya ikut menyesuaikan.
    const pasangRentang = (dari, sampai, fn) => {
      for (const [s, lain, terbalik] of [[dari, sampai, (a, b) => a > b], [sampai, dari, (a, b) => a < b]]) $(s).onchange = () => {
        const a = $(s).value, b = $(lain).value;
        if (a && b && terbalik(a, b)) $(lain).value = a;
        fn();
      };
    };
    pasangRentang('#r-dari', '#r-sampai', renderRiwayat);
    pasangRentang('#kg-dari', '#kg-sampai', ulangKosong);
    $('#r-kini').onclick = () => { aturRentang(isoLokal(new Date())); renderRiwayat(); };
    $('#r-semua').onclick = () => { aturRentang(''); renderRiwayat(); };

    $('#btn-update').onclick = bukaUpdate;
    $('#btn-cek').onclick = cekUpdate;
    $('#form-update').onsubmit = jalankanUpdate;

    $('#form-kunci').onsubmit = bukaKunci;
    $('#form-pic').onsubmit = tambahPic;
    $('#suara').onchange = () => { Backend.simpanSuara($('#suara').value); Suara.bunyikan($('#suara').value); };
    $('#btn-suara').onclick = async () => { if (!await Suara.bunyikan($('#suara').value)) toast('Suara masih ditahan browser. Klik sekali lagi, dan pastikan tab ini tidak dibisukan.'); };
    $('#pic-daftar').onclick = e => {
      const p = e.target.dataset.pic; if (!p) return;
      Backend.simpanPic(Backend.setelan().pic.filter(x => x !== p)); renderSetelan();
    };
    $$('.form-koneksi').forEach(f => { f.onsubmit = simpanKoneksi; f.querySelector('[data-pakai]').onclick = e => gantiMode(e.target.dataset.pakai); });
    $('#m-cari').oninput = renderMasuk;
    $('#m-tabel').onchange = e => {
      if (e.target.id === 'm-semua') tampilMasuk().filter(bisaCek).forEach(x => ubahCek(x, e.target.checked));
      else ubahCek(masuk.find(x => x.no === Number(e.target.closest('tr').dataset.no)), e.target.checked);
      const no = e.target.closest('tr').dataset.no;
      renderMasuk();
      (no ? $(`#m-tabel tr[data-no="${no}"] input`) : $('#m-semua'))?.focus({ preventScroll: true });
    };
    $('#m-batal').onclick = () => { centang.clear(); renderMasuk(); };
    $('#m-simpan').onclick = () => bukaMasuk('cekMasuk');
    $('#m-gabung').onclick = () => bukaMasuk('gabungMasuk');
    $('#m-kosong').onclick = () => bukaMasuk('kosongkanMasuk');
    $('#form-masuk').onsubmit = simpanMasuk;
    $('#dlg-masuk').addEventListener('close', () => { if (!sibuk && $('#err-masuk').textContent) muatMasuk(); }); // ditolak karena daftar berubah
    $('#btn-salin').onclick = salinScript;
    $('#barcode-salin').onclick = salinBarcode;
    $('#barcode-simpan').onclick = simpanBarcode;
    Barcode.pasang(saatScan);

    // Ambil perubahan dari komputer lain dan persetujuan admin tanpa perlu ditekan.
    // Ditunda selama karyawan sedang mengisi, tetapi paling lama 2 menit sejak ketikan terakhir.
    let sentuh = 0, hariIni = isoLokal(new Date());
    for (const j of ['input', 'click', 'keydown']) document.addEventListener(j, () => { sentuh = Date.now(); }, true);
    const mengisi = () => ($('dialog[open]') || document.activeElement?.closest('.qty')) && Date.now() - sentuh < 2 * 60e3;
    const otomatis = jeda => { if (!document.hidden && !mengisi() && Date.now() - muatTerakhir > jeda) muat(); };
    setInterval(() => {
      const kini = isoLokal(new Date());
      if (kini !== hariIni) { if ($('#r-sampai').value === hariIni) { if ($('#r-dari').value === hariIni) $('#r-dari').value = kini; $('#r-sampai').value = kini; } hariIni = kini; renderRiwayat(); }
      otomatis(60e3);
      if (Date.now() - notesTerakhir > 55e3) muatNotes(); // juga saat jendela tertutup aplikasi lain, supaya suaranya tetap terdengar
    }, 30e3);
    window.addEventListener('focus', () => otomatis(10e3));
  }

  (async () => {
    try {
      await Backend.init();
      Backend.saatRiwayatGagal = () => toast('Data sudah masuk ke spreadsheet, tetapi riwayat di browser ini belum bisa diperbarui.');
      const s = Backend.setelan();
      $('#panduan').open = !s.sheet;
      aturRentang(isoLokal(new Date()));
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
