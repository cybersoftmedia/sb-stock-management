/* Suara notifikasi. Dibuat langsung oleh browser, jadi tidak perlu berkas audio. */
(function () {
  'use strict';
  const ULANG = 3, JEDA = { sirine: 4.6, bel: 4.7, nada: 1.1 }; // berapa kali berbunyi, dan jarak antar ulangan (detik)
  let konteks = null, saluran = null, tertunda = null, geser = 0;
  // Satu nada: frekuensi awal → akhir (Hz), mulai dan lama (detik).
  function nada(k, keluar, bentuk, dari, ke, mulai, lama, keras) {
    const o = k.createOscillator(), g = k.createGain(), t = k.currentTime + 0.05 + geser + mulai;
    o.type = bentuk; o.frequency.setValueAtTime(dari, t); o.frequency.linearRampToValueAtTime(ke, t + lama);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(keras, t + 0.02);
    g.gain.setValueAtTime(keras, t + lama * 0.6); g.gain.linearRampToValueAtTime(0.0001, t + lama);
    o.connect(g).connect(keluar); o.start(t); o.stop(t + lama);
    return o;
  }
  // Denting kotak musik: keras di awal lalu memudar, dengan nada tinggi tipis di atasnya.
  function denting(k, keluar, f, mulai) {
    const t = k.currentTime + 0.05 + geser + mulai;
    let akhir;
    for (const [kali, keras, lama] of [[4, 0.1, 0.25], [1, 0.62, 0.9]]) {
      const o = akhir = k.createOscillator(), g = k.createGain();
      o.type = 'sine'; o.frequency.value = f * kali;
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(keras, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + lama);
      o.connect(g).connect(keluar); o.start(t); o.stop(t + lama);
    }
    return akhir;
  }
  const JENIS = {
    sirine(k, keluar) { let o; for (let i = 0; i < 4; i++) { nada(k, keluar, 'sawtooth', 600, 1250, i, 0.52, 0.28); o = nada(k, keluar, 'sawtooth', 1250, 600, i + 0.5, 0.5, 0.28); } return o; },
    // Kotak musik gerobak es krim, melodi buatan sendiri: [nada (Hz), mulai (ketukan)].
    bel(k, keluar) {
      let o;
      for (const [f, m] of [[784, 0], [1047, 1], [988, 1.5], [1047, 2], [1319, 3], [1175, 4], [880, 5], [988, 5.5], [1175, 6], [1047, 7], [784, 8], [880, 8.5], [988, 9], [1175, 9.5], [1047, 10], [1319, 11], [1568, 11.5], [2093, 12]]) o = denting(k, keluar, f, m * 0.3);
      return o;
    },
    nada(k, keluar) { nada(k, keluar, 'square', 880, 880, 0, 0.14, 0.2); return nada(k, keluar, 'square', 880, 880, 0.22, 0.14, 0.2); }
  };
  /* Satu mesin suara dipakai terus selama halaman terbuka. Browser baru mengizinkannya setelah halaman diklik atau diketik,
     dan izin itu melekat pada mesin yang dinyalakan saat itu, jadi mesinnya tidak boleh dibuat ulang setiap berbunyi. */
  const tunggu = ms => new Promise(r => setTimeout(r, ms));
  let menyala = null;
  const nyala = () => menyala ||= nyalakan().finally(() => { menyala = null; }); // satu per satu, supaya klik beruntun tidak saling mematikan
  async function nyalakan() {
    if (!konteks || konteks.state === 'closed') konteks = new (window.AudioContext || window.webkitAudioContext)();
    const k = konteks;
    if (k.state !== 'running') await Promise.race([k.resume().catch(() => {}), tunggu(400)]);
    if (k.state !== 'running') return false;
    // Mesin bisa macet setelah laptop tidur atau speaker diganti: tertulis berjalan, tetapi waktunya diam.
    const t = k.currentTime;
    for (let i = 0; i < 40; i++) { if (k.currentTime > t) return true; await tunggu(40); }
    k.close().catch(() => {}); konteks = null;
    return false;
  }
  function putar(jenis) {
    saluran?.disconnect(); // suara sebelumnya dihentikan
    saluran = konteks.createGain(); saluran.connect(konteks.destination);
    for (let i = 0; i < ULANG; i++) { geser = i * JEDA[jenis]; JENIS[jenis](konteks, saluran); }
    geser = 0;
  }
  async function coba(minta) {
    try {
      if (!await nyala()) return false;
      if (!minta.mulai || minta.mulai() !== false) putar(minta.jenis);
      return true;
    } catch (e) { console.warn('Suara tidak bisa diputar', e); return false; }
  }
  // Klik atau ketikan pertama menyalakan mesin, lalu memutar suara yang tadi ditahan browser.
  for (const j of ['pointerup', 'click', 'keydown']) document.addEventListener(j, async () => {
    const minta = tertunda; tertunda = null;
    if (minta) { if (!await coba(minta)) tertunda ||= minta; }
    else if (konteks?.state !== 'running') nyala().catch(() => {});
  }, true);
  window.Suara = {
    /* Nada rendah singkat saat scan ditolak. Tidak menghentikan suara notifikasi. */
    async tolak() {
      try { if (await nyala()) { geser = 0; nada(konteks, konteks.destination, 'square', 240, 180, 0, 0.35, 0.25); } } catch (e) { console.warn('Suara tidak bisa diputar', e); }
    },
    berhenti() { saluran?.disconnect(); saluran = null; },
    /* mulai dipanggil tepat sebelum berbunyi; mengembalikan false berarti batal. Hasilnya false bila masih ditahan browser. */
    async bunyikan(jenis, mulai) {
      if (!JENIS[jenis]) { mulai?.(); return true; }
      const minta = { jenis, mulai };
      if (await coba(minta)) return true;
      tertunda = minta;
      return false;
    }
  };
})();
