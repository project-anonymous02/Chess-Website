# ♞ Gambit — Chess-Website

Situs catur lengkap yang berjalan sepenuhnya di browser: aturan catur resmi,
interaksi geser (drag & drop) dengan animasi angkat bidak, highlight langkah
legal, dan bot **Stockfish 19 Lite** (WASM) yang berjalan di Web Worker.

Repositori: <https://github.com/project-anonymous02/Chess-Website>  
Demo langsung: <https://chess-website-xi.vercel.app>  
CI: [![CI — Gambit](https://github.com/project-anonymous02/Chess-Website/actions/workflows/ci.yml/badge.svg)](https://github.com/project-anonymous02/Chess-Website/actions/workflows/ci.yml)

## Fitur

- **Aturan catur lengkap** melalui [chess.js](https://github.com/jhlywa/chess.js) 1.4.0:
  langkah legal, skak, skakmat, stalemate, castling, en passant, promosi pion,
  serta remis karena pengulangan tiga kali, aturan 50 langkah, dan materi tidak cukup.
- **Drag & drop beranimasi** — bidak terangkat tepat dari titik jari/kursor
  (transform-origin dinamis), mengikuti pointer, lalu mendarat dengan animasi.
  Klik-untuk-berjalan juga didukung: klik bidak, lalu klik kotak tujuan.
- **Highlight cerdas** — kotak terpilih, titik langkah legal, cincin tangkapan,
  langkah terakhir, raja yang diskak, dan kotak tujuan saat hover/geser.
- **Bot Stockfish 19 Lite** (WASM single-threaded, ±1,7 MB) di Web Worker:
  empat level (Pemula, Menengah, Mahir, Ahli), bar evaluasi, depth, nodes, dan
  baris variasi utama (PV) dalam notasi SAN.
- **Fitur permainan** — daftar langkah SAN, bidak tertangkap + selisih materi,
  batal langkah (Undo), menyerah, main lagi, salin PGN, salin FEN, putar papan,
  dialog promosi, dan dialog konfirmasi.
- **Review Game setelah game berakhir** — tombol **Review Game** di dialog
  skakmat/remis/menyerah (dan di panel aksi) menganalisis setiap posisi dengan
  Stockfish di latar belakang, menandai kualitas tiap langkah (★ Terbaik,
  ✓ Baik, ?! Kurang Tepat, ? Kesalahan, ?? Blunder), menampilkan langkah
  terbaik, ringkasan kualitas langkahmu, dan navigasi langkah (◀ ▶, klik langkah,
  atau tombol panah keyboard) langsung di papan.
- **Suara bidak Chess.com** — suara langkah dan tangkapan dari Myinstants
  disimpan lokal sebagai MP3 dan dinormalisasi agar terdengar jelas; bisa
  dimatikan lewat tombol **Suara**.
- **Detail lain** — preferensi tersimpan di localStorage, tata letak responsif,
  dan antarmuka berbahasa Indonesia.

## Cara Bermain

1. Geser bidak ke kotak tujuan, atau klik bidak lalu klik kotak bertanda.
2. Untuk promosi pion, pilih Ratu / Benteng / Gajah / Kuda pada dialog.
3. Tekan Esc saat menggeser untuk membatalkan langkah.
4. Pilih warna (Putih/Hitam) atau level Stockfish di panel Pengaturan. Mengganti
   warna akan memulai game baru.

## Menjalankan Secara Lokal

Situs ini statis tanpa langkah build. Karena memakai ES module dan Web Worker,
jalankan lewat server HTTP (bukan file://):

~~~bash
cd Chess-Website
python3 -m http.server 8080
~~~

Lalu buka <http://localhost:8080>. Pastikan server menyajikan .wasm sebagai
application/wasm dan .js sebagai text/javascript (server pengembangan Python
sudah melakukannya; untuk produksi, vercel.json mengatur header-nya).

## Pengujian di GitHub Actions

Pengujian browser dijalankan di GitHub Actions (`.github/workflows/ci.yml`),
bukan di mesin lokal. Workflow berjalan otomatis untuk setiap push/PR ke `main`
dan bisa dipicu manual lewat tab **Actions → CI — Gambit → Run workflow**.

Yang diuji (`tests/e2e.mjs`, Chromium headless via Playwright):

- pemuatan awal, 64 kotak, 32 bidak, engine Stockfish siap, header aset
  (HTML, JS, CSS, MP3, WASM);
- performa render langkah normal dan tangkapan: waktu sinkron, jumlah mutasi
  DOM, dan node kotak papan yang tetap sama;
- drag & drop nyata, hover legal, balasan bot, klik-untuk-jalan, dan undo;
- suara langkah/tangkapan, toggle suara mati/nyala, materi tertangkap;
- promosi pion, putar papan, konfirmasi game baru, menyerah, main lagi;
- review game setelah skakmat (Fool's mate): analisis Stockfish selesai,
  klasifikasi langkah, ringkasan, navigasi ◀ ▶ dan klik langkah, keluar review,
  serta pembatalan analisis saat game baru dimulai;
- giliran bot: total waktu, long task, depth/PV engine;
- layout mobile 390 px tanpa overflow horizontal dan tanpa error runtime/jaringan.

Untuk menguji situs yang sudah dideploy, jalankan workflow manual dengan input
`site_url` (misalnya `https://chess-website-xi.vercel.app`). Workflow juga
mengunggah laporan `test-results/report.json` serta screenshot sebagai artifact.

Menjalankan langsung di lokal bersifat opsional (butuh Node.js >= 20):

~~~bash
npm install
npx playwright install --with-deps chromium
npm test
# atau uji situs live:
SITE_URL=https://chess-website-xi.vercel.app npm test
~~~

## Teknologi & Struktur

| Path | Isi |
| --- | --- |
| index.html | Markup UI dan dialog |
| styles.css | Desain responsif, tema gelap, animasi |
| js/app.js | Logika UI, render papan, drag & drop, alur permainan |
| js/engine.js | Jembatan protokol UCI ke Web Worker Stockfish |
| vendor/chess.js | Aturan catur chess.js 1.4.0 (ESM) |
| vendor/chess.js.LICENSE | Lisensi BSD-3-Clause chess.js |
| engine/stockfish-19-lite-single.js | Worker engine Stockfish 19 Lite |
| engine/stockfish-19-lite-single.wasm | Biner WASM Stockfish 19 Lite |
| engine/Copying.txt | Lisensi GPLv3 Stockfish.js |
| pieces/*.svg | 12 bidak SVG (Cburnett, CC BY-SA 3.0) |
| pieces/LICENSE.md | Atribusi & lisensi bidak |
| audio/chess-move.mp3 | Suara langkah bidak (Chess.com Piece Move, Myinstants) |
| audio/chess-capture.mp3 | Suara tangkapan bidak (Chess.com Capture Piece Sound, Myinstants) |
| vercel.json | Header MIME .wasm, cache, dan header keamanan |
| package.json | Dependensi pengujian (Playwright) dan script `npm test` |
| tests/e2e.mjs | Pengujian E2E, fungsional, performa, dan layout mobile |
| .github/workflows/ci.yml | Workflow GitHub Actions untuk menjalankan pengujian |

Level Stockfish (level ramah pemula: depth rendah, waktu singkat, dan peluang
langkah acak agar tidak terlalu kuat):

| Level | Skill | Depth | Waktu | Langkah acak |
| --- | --- | --- | --- | --- |
| Pemula | 0 | 1 | 80 ms | 40% |
| Menengah | 1 | 2 | 140 ms | 20% |
| Mahir | 6 | 5 | 400 ms | 6% |
| Ahli | 14 | 9 | 900 ms | 0% |

## Deploy ke Vercel

Situs produksi berjalan di <https://chess-website-xi.vercel.app> pada proyek
Vercel bernama chess-website sebagai situs statis (tanpa build command, output
di root). Untuk deployment otomatis, hubungkan repositori GitHub ke proyek
Vercel melalui dashboard Vercel agar setiap push ke branch main dideploy ke
produksi. vercel.json memastikan:

- engine/stockfish-19-lite-single.wasm disajikan sebagai application/wasm dan
  engine/stockfish-19-lite-single.js sebagai text/javascript;
- aset suara disajikan sebagai audio/mpeg dan di-cache;
- aset engine di-cache jangka panjang (immutable);
- header keamanan dasar (nosniff, Referrer-Policy, X-Frame-Options,
  Permissions-Policy).

Repositori ini juga tersedia secara publik di GitHub dan siap dipakai sebagai
sumber deployment Vercel.

## Lisensi & Atribusi

- **Kode proyek ini:** MIT — lihat [LICENSE](./LICENSE).
- **chess.js 1.4.0:** BSD-3-Clause — lihat [vendor/chess.js.LICENSE](./vendor/chess.js.LICENSE).
- **Stockfish.js 19 / Stockfish 19 Lite:** GPLv3 — lihat [engine/Copying.txt](./engine/Copying.txt)
  dan <https://github.com/nmrugg/stockfish.js>. Biner engine disertakan apa adanya
  sesuai ketentuan GPLv3.
- **Bidak catur:** karya Cburnett (CC BY-SA 3.0), dikonversi dari komponen
  react-chessboard — lihat [pieces/LICENSE.md](./pieces/LICENSE.md).
- **Suara bidak:** Chess.com Piece Move dan Chess.com Capture Piece Sound via
  Myinstants, disimpan lokal di `audio/`.
