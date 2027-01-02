/* Barcode Code 128 untuk label, dan pembaca scanner USB/Bluetooth. Scanner dikenali komputer sebagai keyboard yang mengetik sangat cepat. */
(function () {
  'use strict';
  // Lebar garis dan celah untuk nilai 0 sampai 102 (standar Code 128). Tanda mulai dan selesai ditulis terpisah di bawahnya.
  const POLA = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 '
    + '212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 '
    + '431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 '
    + '131141 114113 114311 411113 411311 113141 114131 311141 411131').split(' ');
  const KE_C = 99, KE_B = 100, MULAI_B = 104, MULAI_C = 105, TANDA = { [MULAI_B]: '211214', [MULAI_C]: '211232' }, SELESAI = '2331112';
  const TEPI = 10; // ruang putih wajib di kiri dan kanan
  // Deretan angka ditulis dua angka sekaligus (susunan C), supaya SKU yang panjang tetap muat di label.
  function susun(teks) {
    if (!/^[\x20-\x7e]+$/.test(teks)) throw new Error('SKU ini kosong atau memuat huruf khusus, jadi tidak bisa dijadikan barcode.');
    const nilai = []; let c = false;
    for (let i = 0; i < teks.length;) {
      const n = /^\d*/.exec(teks.slice(i))[0].length;
      if (!c && n >= 4 && n % 2 === 0) { nilai.push(nilai.length ? KE_C : MULAI_C); c = true; }
      else if (c && n < 2) { nilai.push(KE_B); c = false; }
      else if (!nilai.length) nilai.push(MULAI_B);
      if (c) { nilai.push(Number(teks.slice(i, i + 2))); i += 2; } else { nilai.push(teks.charCodeAt(i) - 32); i++; }
    }
    return nilai;
  }
  function pola(teks) {
    const n = susun(teks), periksa = n.reduce((t, x, i) => t + x * (i || 1), 0) % 103;
    return TANDA[n[0]] + n.slice(1).map(x => POLA[x]).join('') + POLA[periksa] + SELESAI;
  }
  const garis = p => [...p].reduce((t, n) => t + Number(n), 0) + TEPI * 2;
  function gambar(teks, lebar = 4) {
    const p = pola(teks), total = garis(p);
    const c = document.createElement('canvas'), g = c.getContext('2d');
    c.width = total * lebar; c.height = 210;
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#000';
    let x = TEPI;
    [...p].forEach((n, i) => { if (i % 2 === 0) g.fillRect(x * lebar, 12, n * lebar, 146); x += Number(n); });
    g.font = '600 36px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    g.fillText(teks, c.width / 2, 196, c.width - 20);
    return c;
  }

  const JEDA = 250, HENTI = 400;   // jeda terlama antar huruf, dan tanda ketikan selesai bila tanpa Enter (milidetik)
  /* Membedakan scan dari ketikan orang lewat rata-rata jeda antar huruf. Scanner Bluetooth mode HID-Slow bisa di atas 50 ms,
     jadi batasnya lebih longgar bila kodenya memang SKU yang terdaftar dan diakhiri Enter. Kode pendek mudah terketik cepat, jadi lebih ketat. */
  const wajar = (kode, rata, enter, dikenal) => rata <= (kode.length < 4 ? 25 : enter && dikenal ? 90 : 50);
  /* terima(kode, pulihkan, rata, enter) dipanggil sekali setelah ketikan beruntun selesai; rata adalah rata-rata jeda antar huruf. pulihkan() mengembalikan isian yang sempat terketik oleh scanner.
     Bila terima mengembalikan false, semuanya dibiarkan seperti ketikan biasa. */
  function pasang(terima) {
    let isi = '', lama = 0, akhir = 0, siap = 0, asal = null, timer = 0, telan = 0;
    const ulang = () => { isi = ''; asal = null; clearTimeout(timer); };
    const pulihkan = a => () => {
      if (!a || a.el.value === a.nilai) return;
      a.el.value = a.nilai;
      a.el.dispatchEvent(new Event('input', { bubbles: true }));
      if (a.el.tagName === 'SELECT') a.el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    function selesai(enter) {
      const kode = isi.trim(), a = asal, rata = lama / Math.max(1, isi.length - 1);
      ulang();
      return kode.length > 1 && terima(kode, pulihkan(a), rata, enter) !== false;
    }
    window.addEventListener('keydown', e => {
      const t = e.timeStamp;
      if (['Shift', 'CapsLock', 'NumLock'].includes(e.key)) return; // ditekan sebagian scanner di sela huruf
      if (e.key === 'Enter' || e.key === 'Tab') {
        const terpakai = isi && t - akhir <= HENTI ? selesai(true) : false;
        // Enter tidak boleh sampai ke tombol atau formulir yang sedang aktif.
        if (terpakai || t < telan) { e.preventDefault(); e.stopImmediatePropagation(); }
        // Sebagian scanner mengirim Enter dua kali. Yang kedua tidak boleh menyimpan penjualan di popup yang terbuka.
        telan = terpakai ? t + 300 : t < telan ? telan : 0; ulang();
        return;
      }
      if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.isComposing) { ulang(); return; }
      // Huruf pertama bisa menahan halaman sebentar (misalnya suara baru dinyalakan). Waktu tertahan itu tidak dihitung sebagai jeda.
      const jeda = Math.max(0, t - (isi.length === 1 ? Math.max(akhir, siap) : akhir));
      if (isi && jeda > JEDA) ulang();
      if (!isi) {
        const el = document.activeElement;
        lama = siap = 0; setTimeout(() => { siap = performance.now(); });
        asal = el?.matches('input:not([type=radio],[type=checkbox]),textarea,select') ? { el, nilai: el.value } : null;
      }
      // Spasi di tengah SKU tidak boleh menekan tombol atau centang yang sedang aktif, atau menggeser halaman.
      if (isi && e.key === ' ' && !asal) e.preventDefault();
      if (isi) lama += jeda;
      isi += e.key; akhir = t; telan = 0;
      // Sebagian scanner tidak mengirim Enter di akhir.
      clearTimeout(timer);
      timer = setTimeout(() => { if (selesai(false)) telan = performance.now() + 1000; }, HENTI);
    }, true);
  }
  /* lebar(teks): lebar minimal di label dalam cm, dengan garis tertipis 0,25 mm. */
  // Lebar tampil di layar: setiap garis tepat 2 atau 4 piksel, supaya tajam dan bisa di-scan dari layar.
  const tampil = teks => { const n = garis(pola(teks)); return n * (n * 4 <= 500 ? 4 : 2); };
  window.Barcode = { gambar, tampil, pasang, wajar, lebar: teks => Math.ceil(garis(pola(teks)) * 0.25 / 5) / 2 };
})();
