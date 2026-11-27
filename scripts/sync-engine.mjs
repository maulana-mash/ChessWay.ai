import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const srcDir = join(rootDir, 'node_modules', 'stockfish', 'bin');
const outDir = join(rootDir, 'public', 'engine');

const FILES = [
  'stockfish-19-lite-single.js',
  'stockfish-19-lite-single.wasm',
];

mkdirSync(outDir, { recursive: true });

for (const file of FILES) {
  const src = join(srcDir, file);
  const dst = join(outDir, file);
  if (!existsSync(src)) {
    console.error(`[ChessWay.ai] Missing Stockfish binary: ${src}`);
    process.exit(1);
  }
  copyFileSync(src, dst);
}

console.log('[ChessWay.ai] Stockfish 19 WASM binaries synced to public/engine/');
