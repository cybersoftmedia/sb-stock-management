// Membuat rilis baru: node alat/rilis.mjs 1.1.0 "Catatan pertama" "Catatan kedua"
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const [versi, ...catatan] = process.argv.slice(2);
const gagal = t => { console.error('Batal: ' + t); process.exit(1); };
const baca = f => readFileSync(f, 'utf8');
const angka = v => v.split('.').reduce((t, n) => t * 1000 + Number(n), 0);

if (!/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(versi || '') || !catatan.length) gagal('tulis versi dan catatan, misalnya: node alat/rilis.mjs 1.1.0 "Perbaikan koreksi"');
const lama = existsSync('versi.json') ? JSON.parse(baca('versi.json')) : { versi: '0.0.0', riwayat: [] };
if (angka(versi) <= angka(lama.versi)) gagal('versi harus lebih besar dari ' + lama.versi);

const script = /const VERSI = (\d+)/.exec(baca('js/apps-script.js'))[1], perlu = /VERSI_SCRIPT = (\d+)/.exec(baca('js/backend.js'))[1];
if (script !== perlu) gagal(`VERSI di apps-script.js (${script}) berbeda dengan VERSI_SCRIPT di backend.js (${perlu})`);

const daftar = ['index.html', ...['css', 'js'].flatMap(d => readdirSync(d).filter(f => /^[\w-]+\.(css|js)$/.test(f)).map(f => d + '/' + f))];
for (const f of daftar) if (/macros\/s\/[\w-]{20,}|spreadsheets\/d\/[\w-]{20,}/.test(baca(f))) gagal('ada alamat spreadsheet atau web app di ' + f);

writeFileSync('js/versi.js', baca('js/versi.js').replace(/VERSI_APP = '[^']*'/, `VERSI_APP = '${versi}'`));
writeFileSync('index.html', baca('index.html').replace(/\?v=[\w.]+/g, '?v=' + versi));
const berkas = Object.fromEntries(daftar.map(f => [f, createHash('sha256').update(readFileSync(f)).digest('hex')]));
const tanggal = new Date().toLocaleDateString('en-CA');
writeFileSync('versi.json', JSON.stringify({ versi, script: Number(script), berkas, riwayat: [{ versi, tanggal, catatan }, ...lama.riwayat] }, null, 2) + '\n');
console.log(`Versi ${versi} siap (script versi ${script}). Lanjutkan dengan commit dan push.`);
if (!/REPO_GITHUB = '[\w.-]+\/[\w.-]+'/.test(baca('js/versi.js'))) console.log('Perhatian: REPO_GITHUB di js/versi.js belum diisi, jadi tombol pembaruan belum aktif.');
