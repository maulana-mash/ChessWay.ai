@echo off
title ChessWay.ai — Local Server
cd /d "%~dp0"
echo [ChessWay.ai] Menyiapkan Stockfish 19 WASM dan menjalankan server lokal...
start "" http://localhost:5173
call npm.cmd run dev
pause
