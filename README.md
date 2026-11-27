<h1 align="center">ChessWay.ai</h1>

<hr />

<p align="center">
  <b>Browser-Native Computer Vision Chess Study Assistant &amp; Stockfish 19 WASM Coach</b><br />
  Asisten belajar catur lokal di peramban berbasis Computer Vision (Sobel Edge &amp; Auto-Kalibrasi 1 Klik) dan Stockfish 19 WASM, dirancang untuk latihan melawan bot dan analisis pasca-permainan.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/ENGINE-STOCKFISH%2019%20WASM-111111?style=for-the-badge&labelColor=333333" alt="Stockfish 19 WASM" />
  <img src="https://img.shields.io/badge/VISION-SOBEL%20EDGE%20CV-111111?style=for-the-badge&labelColor=333333" alt="Sobel Edge CV" />
  <img src="https://img.shields.io/badge/STACK-VITE%20%2B%20CHESS.JS-111111?style=for-the-badge&logo=vite&logoColor=white&labelColor=333333" alt="Vite" />
  <img src="https://img.shields.io/badge/LICENSE-MIT-111111?style=for-the-badge&labelColor=333333" alt="MIT License" />
</p>

<br />

---

## Fitur Utama

- **100% Browser-Native & Lokal:** Tanpa instalasi Python dan tanpa menyuntik kode apa pun ke halaman Chess.com (menggunakan `getDisplayMedia()` standar peramban).
- **Auto-Kalibrasi 1 Klik di Posisi Awal:** Cukup tandai kotak papan 8x8 pada posisi awal — seluruh template 12 bidak dan warna petak kosong dipanen otomatis sesuai zoom dan tema papan.
- **Tahan *Highlight* & Animasi:** Memadukan pencocokan tepi Sobel (*highlight-invariant*), deteksi kecerahan bidak Putih/Hitam, *debounce* animasi, serta filter langkah legal `chess.js` (termasuk *2-ply catch-up* saat bot membalas cepat).
- **Stockfish 19 WASM (`MultiPV 3`):** Menampilkan rekomendasi langkah terbaik, prediksi balasan bot beserta langkah lanjutan, serta detektor langkah `BRILLIANT (!!)` untuk pengorbanan taktis terhitung.
- **Panel Teks Melayang (*Document Picture-in-Picture*):** Panel pelatih dapat dilepas menjadi jendela *always-on-top* di samping papan (Chrome/Edge terbaru).
- **Riwayat Langkah & Arsip Belajar:** Skor akurasi (%), label kualitas langkah (`!!`, `!`, `?!`, `?`, `??`), sorotan Momen Kritis, arsip lokal di peramban, serta ekspor **PGN ber-anotasi** (`.pgn`).

---

## Cara Menjalankan

1. Pasang dependensi lalu jalankan server pengembangan (atau klik ganda `start-chessway.bat`):
   ```powershell
   npm.cmd install
   npm.cmd run dev
   ```
2. Buka `http://localhost:5173` di Chrome atau Edge.
3. Pilih warna bidak (`Putih` / `Hitam`), klik **Tangkap Layar**, pilih tab/jendela papan catur (saat latihan melawan bot), tarik kotak persegi 8x8 tepat pada papan, lalu klik **Kalibrasi Posisi Awal**.
4. Klik **Panel Melayang** untuk menampilkan panel pelatih secara *always-on-top* di pinggir layar.

### Pengujian
```powershell
npm.cmd test
```

---

## Catatan Etika (*Fair Play*)

Alat ini dibangun khusus untuk **latihan melawan bot** dan analisis pasca-permainan. Selalu matikan atau tutup saat bermain melawan pemain manusia di pertandingan *rated/live*.

---

## Lisensi

Proyek ini dirilis di bawah lisensi **MIT**.
