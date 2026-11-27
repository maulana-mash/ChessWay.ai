<p align="center">
  <a href="https://github.com/maulana-mash/ChessWay.ai">
    <img src="public/icon-512.png" alt="Logo ChessWay.ai" width="140" />
  </a>
</p>

<h1 align="center">ChessWay.ai</h1>

<p align="center">
  <strong>Asisten Belajar Catur Browser-Native Berbasis Computer Vision &amp; Stockfish 19 WASM</strong><br />
  Pelatih catur lokal di peramban dengan deteksi papan Sobel Edge, auto-kalibrasi 1 klik, prediksi balasan bot MultiPV 3, detektor langkah Brilian, dan panel melayang Picture-in-Picture tanpa instalasi Python.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/ENGINE-STOCKFISH%2019%20WASM-18181b?style=for-the-badge&labelColor=333333" alt="Stockfish 19 WASM" />
  <img src="https://img.shields.io/badge/VISION-SOBEL%20EDGE%20CV-18181b?style=for-the-badge&labelColor=333333" alt="Sobel Edge CV" />
  <img src="https://img.shields.io/badge/STACK-VITE%208%20%2B%20CHESS.JS-18181b?style=for-the-badge&logo=vite&logoColor=white&labelColor=333333" alt="Vite 8 + chess.js" />
  <img src="https://img.shields.io/badge/MODE-100%25%20LOKAL-18181b?style=for-the-badge&labelColor=333333" alt="100% Lokal" />
  <img src="https://img.shields.io/badge/LISENSI-MIT-18181b?style=for-the-badge&labelColor=333333" alt="Lisensi MIT" />
</p>

<p align="center">
  <a href="#pratinjau-antarmuka">Pratinjau</a> &bull;
  <a href="#fitur-utama">Fitur Utama</a> &bull;
  <a href="#arsitektur--tech-stack">Arsitektur</a> &bull;
  <a href="#cara-menjalankan">Cara Menjalankan</a> &bull;
  <a href="#catatan-etika-fair-play">Etika Fair Play</a> &bull;
  <a href="#lisensi">Lisensi</a>
</p>

---

## Pratinjau Antarmuka

<p align="center">
  <img src="assets/screenshots/chessway-main.png" alt="Pratinjau Antarmuka ChessWay.ai dengan Saran Langkah Stockfish 19" width="840" />
</p>

<p align="center">
  <sub>Tampilan utama ChessWay.ai: kalibrasi tangkapan layar papan 8x8 di sisi kiri serta evaluasi Stockfish 19, saran langkah terbaik, dan jalur prediksi balasan bot di sisi kanan.</sub>
</p>

---

## Fitur Utama

1. **100% Browser-Native & Lokal:**
   - Berjalan sepenuhnya di dalam peramban tanpa instalasi Python dan tanpa menyuntikkan skrip apa pun ke halaman Chess.com (menggunakan API standar `getDisplayMedia()`).
2. **Auto-Kalibrasi 1 Klik di Posisi Awal:**
   - Cukup tarik kotak persegi melingkupi papan 8x8 pada posisi awal — seluruh 12 template bidak dan warna petak kosong dipanen otomatis menyesuaikan tingkat zoom serta tema papan.
3. **Deteksi Vision Tahan *Highlight* & Animasi:**
   - Menggabungkan pencocokan tepi Sobel (*highlight-invariant*), analisis kecerahan bidak Putih/Hitam, *debounce* animasi, serta validasi langkah legal `chess.js` termasuk *2-ply catch-up* saat bot membalas sangat cepat.
4. **Analisis Stockfish 19 WASM (`MultiPV 3`):**
   - Menyajikan tiga kandidat langkah terbaik lengkap dengan prediksi balasan bot dan langkah lanjutan, input manual/FEN kustom untuk bedah taktik, serta **Detektor Langkah `BRILLIANT (!!)`**.
5. **Panel Pelatih Melayang (*Document Picture-in-Picture*):**
   - Lepaskan panel rekomendasi menjadi jendela kecil *always-on-top* di samping papan latihan (Chrome/Edge terbaru).
6. **Riwayat, Akurasi, & Ekspor PGN:**
   - Menyimpan skor akurasi (%), klasifikasi kualitas langkah (`!!`, `!`, `?!`, `?`, `??`), sorotan Momen Kritis, arsip lokal peramban, dan ekspor **PGN ber-anotasi** (`.pgn`).

---

## Arsitektur & Tech Stack

```mermaid
flowchart LR
    C["Tangkapan Layar<br/>getDisplayMedia()"] --> V["Sobel Edge Vision<br/>Auto-Kalibrasi 8x8"]
    V --> M["Validator Langkah<br/>chess.js + 2-Ply Catch-Up"]
    M --> E["Stockfish 19 WASM<br/>MultiPV 3 & Evaluasi"]
    E --> UI["Panel Analisis &<br/>Document Picture-in-Picture"]
```

- **Build & Runtime:** Vite 8 + Vanilla JavaScript (ES Modules)
- **Aturan & Validasi Catur:** `chess.js` v1.4
- **Engine Catur Lokal:** `stockfish` v19 WASM (`public/engine/stockfish-19-lite-single.wasm`)
- **Pengujian:** Node.js native test runner (`node --test tests/*.test.js`)

---

## Cara Menjalankan

### Prasyarat
- Node.js 20+
- Chrome atau Microsoft Edge versi terbaru (untuk dukungan `getDisplayMedia` dan *Document Picture-in-Picture*)

### Instalasi & Menjalankan Lokal
```powershell
git clone https://github.com/maulana-mash/ChessWay.ai.git
cd ChessWay.ai
npm.cmd install
npm.cmd run dev
```
*(Di Windows, Anda juga dapat menjalankan langsung lewat klik ganda `start-chessway.bat`.)*

1. Buka `http://localhost:5173` di Chrome atau Edge.
2. Pilih warna bidak (`Putih` / `Hitam`) dan tingkat *Depth* analisis.
3. Klik **Tangkap Layar**, pilih tab/jendela latihan melawan bot, tarik kotak 8x8 tepat pada papan posisi awal, lalu klik **Kalibrasi Posisi Awal**.
4. Klik **Panel Melayang** agar saran pelatih selalu terlihat di tepi layar.

### Build & Pengujian
```powershell
npm.cmd test     # Menjalankan seluruh unit test
npm.cmd run build
```

---

## Catatan Etika (*Fair Play*)

Alat ini dibangun khusus untuk **latihan melawan bot** dan analisis pembelajaran pasca-permainan. Selalu matikan atau tutup ChessWay.ai saat bermain melawan pemain manusia di pertandingan *rated/live*.

---

## Lisensi

Proyek ini dirilis di bawah lisensi **MIT**.
