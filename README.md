# ♞ Gambit — Chess-Website

Situs catur lengkap yang berjalan sepenuhnya di browser: aturan catur resmi,
interaksi geser (drag & drop) dengan animasi angkat bidak, highlight langkah
legal, dan bot **Stockfish 19 Lite** (WASM) yang berjalan di Web Worker.

Repositori: <https://github.com/project-anonymous02/Chess-Website>  
Demo langsung: <https://chess-website-xi.vercel.app>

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
- **Detail lain** — suara langkah/tangkapan/skak (Web Audio, bisa dimatikan),
  preferensi tersimpan di localStorage, tata letak responsif, dan antarmuka
  berbahasa Indonesia.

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
| vercel.json | Header MIME .wasm, cache, dan header keamanan |

Level Stockfish:

| Level | Skill | Depth | Waktu |
| --- | --- | --- | --- |
| Pemula | 0 | 3 | 250 ms |
| Menengah | 5 | 6 | 500 ms |
| Mahir | 12 | 10 | 1000 ms |
| Ahli | 20 | 16 | 2000 ms |

## Deploy ke Vercel

Situs produksi berjalan di <https://chess-website-xi.vercel.app> pada proyek
Vercel bernama chess-website sebagai situs statis (tanpa build command, output
di root). Untuk deployment otomatis, hubungkan repositori GitHub ke proyek
Vercel melalui dashboard Vercel agar setiap push ke branch main dideploy ke
produksi. vercel.json memastikan:

- engine/stockfish-19-lite-single.wasm disajikan sebagai application/wasm dan
  engine/stockfish-19-lite-single.js sebagai text/javascript;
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
