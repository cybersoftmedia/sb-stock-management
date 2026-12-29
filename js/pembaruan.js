/* Memperbarui berkas aplikasi langsung di folder ini dari GitHub.
   Semua berkas diunduh dan dicocokkan dulu dengan sidik di versi.json, baru ditulis. */
(function () {
  'use strict';
  const versi = window.VERSI_APP, repo = window.REPO_GITHUB, KUNCI = 'folder-aplikasi';
  const mentah = nama => `https://raw.githubusercontent.com/${repo}/master/${nama}`;
  const BOLEH = /^(index\.html|css\/[\w-]+\.css|js\/[\w-]+\.js)$/;

  function lebihBaru(a, b) {
    const x = a.split('.').map(Number), y = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
    return false;
  }
  async function sha256(isi) {
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', isi))].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  async function unduh(nama) {
    let r;
    try { r = await fetch(mentah(nama), { cache: 'no-store', signal: AbortSignal.timeout(30000) }); }
    catch { throw new Error('GitHub tidak bisa dihubungi. Periksa internet, lalu coba lagi.'); }
    if (!r.ok) throw new Error('Berkas pembaruan tidak ditemukan di GitHub (' + nama + ').');
    return r;
  }
  const folder = () => decodeURIComponent(location.pathname).split('/').at(-2);

  async function periksaFolder(h) {
    try { await h.getFileHandle('index.html'); await (await h.getDirectoryHandle('js')).getFileHandle('apps-script.js'); }
    catch { return false; }
    return h.name === folder();
  }
  async function ambilFolder() {
    let h = await Backend.ambilKv(KUNCI);
    if (h && h.name !== folder()) h = null;
    if (!h) {
      try { h = await showDirectoryPicker({ id: 'sb-stock', mode: 'readwrite' }); }
      catch (e) { throw new Error(e.name === 'AbortError' ? 'Folder belum dipilih.' : 'Folder tidak bisa dibuka: ' + e.message); }
    }
    if (await h.requestPermission({ mode: 'readwrite' }) !== 'granted') throw new Error('Izin menyimpan ke folder belum diberikan.');
    if (!await periksaFolder(h)) { await Backend.simpanKv(KUNCI, null); throw new Error('Itu bukan folder aplikasi ini. Pilih folder "' + folder() + '" yang berisi index.html.'); }
    await Backend.simpanKv(KUNCI, h);
    return h;
  }
  async function tulis(akar, nama, isi) {
    const bagian = nama.split('/'), berkas = bagian.pop();
    let d = akar;
    for (const b of bagian) d = await d.getDirectoryHandle(b, { create: true });
    const w = await (await d.getFileHandle(berkas, { create: true })).createWritable();
    await w.write(isi); await w.close();
  }

  window.Pembaruan = {
    versi, folder, sha256,
    aktif: () => !!repo && location.protocol === 'file:',
    bisaOtomatis: () => typeof showDirectoryPicker === 'function',
    zip: () => `https://github.com/${repo}/archive/refs/heads/master.zip`,
    /* null bila sudah terbaru. */
    async cek() {
      const j = await (await unduh('versi.json')).json();
      if (!/^\d+\.\d+\.\d+$/.test(j.versi) || !lebihBaru(j.versi, versi)) return null;
      return { versi: j.versi, berkas: j.berkas, catatan: j.riwayat.filter(r => lebihBaru(r.versi, versi)).flatMap(r => r.catatan) };
    },
    async pasang({ berkas }) {
      const akar = await ambilFolder(); // harus paling awal, karena browser hanya mengizinkannya tepat setelah klik
      const nama = Object.keys(berkas);
      if (!nama.includes('index.html') || !nama.every(n => BOLEH.test(n))) throw new Error('Daftar berkas pembaruan tidak dikenali.');
      const isi = await Promise.all(nama.map(async n => {
        const b = await (await unduh(n)).arrayBuffer();
        if (await sha256(b) !== berkas[n]) throw new Error('Berkas di GitHub sedang diperbarui. Coba lagi 5 menit lagi.');
        return b;
      }));
      // Penanda versi ditulis belakangan: bila terputus di tengah, versinya masih lama dan tombolnya muncul lagi.
      const akhir = ['index.html', 'js/versi.js'], urut = nama.filter(n => !akhir.includes(n)).concat(akhir);
      try { for (const n of urut) await tulis(akar, n, isi[nama.indexOf(n)]); }
      catch (e) { throw new Error('Gagal menulis ke folder: ' + e.message + '. Tekan Perbarui sekarang sekali lagi.'); }
    }
  };
})();
