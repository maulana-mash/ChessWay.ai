import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';

import {
  FILES,
  analyzeFrameForMove,
  calibrateFromStartingBoard,
  gridToSquare,
  isStockfishSafeFen,
  reconstructFenFromScores,
  smartResyncFromFrame,
} from '../src/core/vision.js';
import {
  buildRecommendations,
  detectBrilliantMove,
  expandPvToSteps,
  gradePlayedMove,
  parseUciInfoLine,
  summarizeGameStudy,
} from '../src/core/analysis.js';
import {
  buildAnnotatedPgn,
  deleteGameFromArchive,
  loadSavedGames,
  saveGameToArchive,
} from '../src/core/storage.js';
import {
  buildReplayTimeline,
  renderReplayBoardHtml,
} from '../src/core/replay.js';

// --- Synthetic Chessboard Renderer for Vision Testing (with Chess.com-like highlight squares!) ---
function renderSyntheticBoard(chess, { size = 512, orientation = 'w', highlights = [] } = {}) {
  const rgba = new Uint8ClampedArray(size * size * 4);
  const sqSize = size / 8;
  const highlightSet = new Set(highlights);

  const LIGHT_BG = [235, 236, 208];
  const DARK_BG = [115, 149, 82];
  const HIGHLIGHT_LIGHT = [245, 246, 130];
  const HIGHLIGHT_DARK = [185, 202, 67];

  const setPx = (x, y, r, g, b) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || iy < 0 || ix >= size || iy >= size) return;
    const i = (iy * size + ix) * 4;
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = 255;
  };

  const fillRect = (x0, y0, w, h, rgb) => {
    for (let y = Math.floor(y0); y < Math.floor(y0 + h); y++) {
      for (let x = Math.floor(x0); x < Math.floor(x0 + w); x++) {
        setPx(x, y, rgb[0], rgb[1], rgb[2]);
      }
    }
  };

  const fillCircle = (cx, cy, rad, rgb) => {
    const r2 = rad * rad;
    for (let y = Math.floor(cy - rad); y <= Math.ceil(cy + rad); y++) {
      for (let x = Math.floor(cx - rad); x <= Math.ceil(cx + rad); x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 <= r2) setPx(x, y, rgb[0], rgb[1], rgb[2]);
      }
    }
  };

  const drawPieceSilhouette = (x0, y0, s, piece) => {
    const fg = piece.color === 'w' ? [248, 248, 245] : [38, 38, 42];
    const outline = piece.color === 'w' ? [45, 45, 50] : [20, 20, 22];

    const drawShape = (scalePad, rgb) => {
      const m = s * scalePad;
      const w = s - m * 2;
      const h = s - m * 2;
      const bx = x0 + m;
      const by = y0 + m;

      switch (piece.type) {
        case 'p': // Pawn: round top + narrow stem + wide base
          fillCircle(bx + w * 0.5, by + h * 0.34, w * 0.17, rgb);
          fillRect(bx + w * 0.38, by + h * 0.45, w * 0.24, h * 0.32, rgb);
          fillRect(bx + w * 0.24, by + h * 0.74, w * 0.52, h * 0.16, rgb);
          break;
        case 'r': // Rook: crenellated wide flat top + thick tower
          fillRect(bx + w * 0.18, by + h * 0.14, w * 0.16, h * 0.18, rgb);
          fillRect(bx + w * 0.42, by + h * 0.14, w * 0.16, h * 0.18, rgb);
          fillRect(bx + w * 0.66, by + h * 0.14, w * 0.16, h * 0.18, rgb);
          fillRect(bx + w * 0.22, by + h * 0.28, w * 0.56, h * 0.50, rgb);
          fillRect(bx + w * 0.16, by + h * 0.76, w * 0.68, h * 0.14, rgb);
          break;
        case 'n': // Knight: asymmetric L-head pointing left
          fillRect(bx + w * 0.16, by + h * 0.22, w * 0.54, h * 0.24, rgb);
          fillRect(bx + w * 0.42, by + h * 0.34, w * 0.34, h * 0.44, rgb);
          fillRect(bx + w * 0.20, by + h * 0.76, w * 0.60, h * 0.14, rgb);
          break;
        case 'b': // Bishop: tall diamond/miter + small finial
          fillCircle(bx + w * 0.5, by + h * 0.15, w * 0.08, rgb);
          fillCircle(bx + w * 0.5, by + h * 0.42, w * 0.22, rgb);
          fillRect(bx + w * 0.34, by + h * 0.58, w * 0.32, h * 0.20, rgb);
          fillRect(bx + w * 0.22, by + h * 0.78, w * 0.56, h * 0.12, rgb);
          break;
        case 'q': // Queen: wide 3-spike crown + flared body
          fillCircle(bx + w * 0.20, by + h * 0.20, w * 0.08, rgb);
          fillCircle(bx + w * 0.50, by + h * 0.14, w * 0.08, rgb);
          fillCircle(bx + w * 0.80, by + h * 0.20, w * 0.08, rgb);
          fillRect(bx + w * 0.20, by + h * 0.28, w * 0.60, h * 0.48, rgb);
          fillRect(bx + w * 0.14, by + h * 0.76, w * 0.72, h * 0.14, rgb);
          break;
        case 'k': // King: top cross + broad royal body
          fillRect(bx + w * 0.44, by + h * 0.06, w * 0.12, h * 0.24, rgb);
          fillRect(bx + w * 0.34, by + h * 0.12, w * 0.32, h * 0.09, rgb);
          fillRect(bx + w * 0.22, by + h * 0.32, w * 0.56, h * 0.44, rgb);
          fillRect(bx + w * 0.14, by + h * 0.76, w * 0.72, h * 0.14, rgb);
          break;
      }
    };

    drawShape(0.11, outline);
    drawShape(0.15, fg);
  };

  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const sq = gridToSquare(row, col, orientation);
      const fileIdx = FILES.indexOf(sq[0]);
      const rankNum = parseInt(sq[1], 10);
      const isLight = (fileIdx + rankNum) % 2 === 1;
      const isHl = highlightSet.has(sq);
      const bg = isHl ? (isLight ? HIGHLIGHT_LIGHT : HIGHLIGHT_DARK) : (isLight ? LIGHT_BG : DARK_BG);

      fillRect(col * sqSize, row * sqSize, sqSize, sqSize, bg);
      const piece = chess.get(sq);
      if (piece) {
        drawPieceSilhouette(col * sqSize, row * sqSize, sqSize, piece);
      }
    }
  }

  return rgba;
}

test('Vision Option A: 1-click auto-calibration & highlight-invariant move detection (1-ply + 2-ply + castling)', () => {
  const chess = new Chess();
  const size = 512;
  const roi = { x: 0, y: 0, width: size, height: size };

  // 1. Calibrate at startpos
  const startRgba = renderSyntheticBoard(chess, { size, orientation: 'w' });
  const cal = calibrateFromStartingBoard(startRgba, size, size, roi, 'w');
  assert.equal(cal.quality.ok, true, 'Starting board calibration should succeed cleanly');
  assert.ok(cal.quality.confidence >= 70, `Expected high calibration confidence, got ${cal.quality.confidence}`);

  // 2. Play 1. e4 WITH yellow highlight squares on e2 and e4 (just like Chess.com!)
  const boardAfterE4 = new Chess();
  boardAfterE4.move('e4');
  const frameE4 = renderSyntheticBoard(boardAfterE4, { size, orientation: 'w', highlights: ['e2', 'e4'] });

  const res1 = analyzeFrameForMove(chess, frameE4, size, size, cal);
  assert.ok(res1.match, 'Should detect 1. e4 even with Chess.com yellow highlights');
  assert.equal(res1.match.moves.length, 1);
  assert.equal(res1.match.moves[0].san, 'e4');
  chess.move(res1.match.moves[0]);

  // 3. Fast 2-ply catch-up test: Black replies e5 AND White instantly plays Nf3 before next scan!
  const boardAfter2Ply = new Chess(chess.fen());
  boardAfter2Ply.move('e5');
  boardAfter2Ply.move('Nf3');
  const frame2Ply = renderSyntheticBoard(boardAfter2Ply, { size, orientation: 'w', highlights: ['g1', 'f3'] });

  const res2 = analyzeFrameForMove(chess, frame2Ply, size, size, cal);
  assert.ok(res2.match, 'Should catch up 2 plies (e5 + Nf3) when bot replies rapidly');
  assert.equal(res2.match.moves.length, 2);
  assert.deepEqual(res2.match.moves.map((m) => m.san), ['e5', 'Nf3']);
  for (const m of res2.match.moves) chess.move(m);

  // 4. Castling test (4 squares change at once!)
  const preCastle = new Chess('r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4');
  const postCastle = new Chess(preCastle.fen());
  postCastle.move('O-O');
  const frameCastle = renderSyntheticBoard(postCastle, { size, orientation: 'w', highlights: ['e1', 'g1'] });
  const resCastle = analyzeFrameForMove(preCastle, frameCastle, size, size, cal);
  assert.ok(resCastle.match, 'Should detect kingside castling O-O cleanly');
  assert.equal(resCastle.match.moves[0].san, 'O-O');
});

test('Vision Option A: Black orientation (flipped board) calibration & move detection', () => {
  const chess = new Chess();
  const size = 512;
  const roi = { x: 0, y: 0, width: size, height: size };

  const startBlackRgba = renderSyntheticBoard(chess, { size, orientation: 'b' });
  const calB = calibrateFromStartingBoard(startBlackRgba, size, size, roi, 'b');
  assert.equal(calB.quality.ok, true);

  const afterD4 = new Chess();
  afterD4.move('d4');
  const frameD4 = renderSyntheticBoard(afterD4, { size, orientation: 'b', highlights: ['d2', 'd4'] });
  const res = analyzeFrameForMove(chess, frameD4, size, size, calB);
  assert.ok(res.match);
  assert.equal(res.match.moves[0].san, 'd4');
});

test('Analysis: Brilliant (!!) detector identifies real sacrifices and rejects normal moves', () => {
  // 1. Opera Game Queen Sacrifice: 16. Qb8+!! (forces 16... Nxb8 17. Rd8#)
  const operaFen = '4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 1 16';
  const operaRes = detectBrilliantMove({
    fen: operaFen,
    candidateUci: 'b3b8',
    pvUci: ['b3b8', 'd7b8', 'd1d8'],
    moverCp: 9980,
    secondBestMoverCp: 120,
    prevMoverCp: 450,
    scoreType: 'mate',
    scoreVal: 2,
  });
  assert.equal(operaRes.isBrilliant, true, 'Opera Game Qb8+!! must be detected as Brilliant');

  // 2. Classic Greek Gift Bishop Sacrifice: Bxh7+!!
  const greekGiftFen = 'r1bq1rk1/pppn1ppp/4pn2/3p4/1b1P4/2NBPN2/PPP2PPP/R1BQ1RK1 w - - 0 8';
  // Use standard Greek Gift setup where h7 is defended only by King and f6 is empty
  const greekGiftCleanFen = 'r1bq1rk1/pppn1ppp/4p3/3pP3/3P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 0 8';
  const greekRes = detectBrilliantMove({
    fen: greekGiftCleanFen,
    candidateUci: 'd3h7',
    pvUci: ['d3h7', 'g8h7', 'f3g5', 'h7g8', 'd1h5'],
    moverCp: 320,
    secondBestMoverCp: 80,
    prevMoverCp: 160,
    scoreType: 'cp',
    scoreVal: 320,
  });
  assert.equal(greekRes.isBrilliant, true, 'Greek Gift Bxh7+!! must be detected as Brilliant');

  // 3. Normal opening move 1. e4 must NOT be falsely labeled Brilliant
  const startFen = new Chess().fen();
  const normalRes = detectBrilliantMove({
    fen: startFen,
    candidateUci: 'e2e4',
    pvUci: ['e2e4', 'e7e5', 'g1f3'],
    moverCp: 35,
    secondBestMoverCp: 30,
    prevMoverCp: 25,
    scoreType: 'cp',
    scoreVal: 35,
  });
  assert.equal(normalRes.isBrilliant, false, 'Routine 1. e4 must NOT be Brilliant');
});

test('Analysis: UCI parsing, PV opponent predictions, grading, and study summary', () => {
  const parsed = parseUciInfoLine(
    'info depth 16 seldepth 22 multipv 1 score cp 185 nodes 42000 pv e2e4 e7e5 g1f3 b8c6'
  );
  assert.equal(parsed.depth, 16);
  assert.equal(parsed.multipv, 1);
  assert.equal(parsed.moverCp, 185);
  assert.deepEqual(parsed.pvUci, ['e2e4', 'e7e5', 'g1f3', 'b8c6']);

  const startFen = new Chess().fen();
  const steps = expandPvToSteps(startFen, parsed.pvUci, 'w', 4);
  assert.equal(steps.length, 4);
  assert.equal(steps[0].san, 'e4');
  assert.equal(steps[0].role, 'Saran Langkahmu');
  assert.equal(steps[1].san, 'e5');
  assert.equal(steps[1].role, 'Prediksi Balasan Bot');
  assert.equal(steps[2].san, 'Nf3');
  assert.equal(steps[2].role, 'Lanjutanmu');

  const recs = buildRecommendations(startFen, [parsed], 'w', 20);
  assert.equal(recs.length, 1);
  assert.equal(recs[0].tag, 'TERBAIK');

  const blunderGrade = gradePlayedMove({
    fenBefore: startFen,
    playedUci: 'f2f3',
    bestRecBefore: recs[0],
    evalWhiteBeforeCp: 185,
    evalWhiteAfterCp: -320,
    moverColor: 'w',
  });
  assert.equal(blunderGrade.code, 'blunder');
  assert.equal(blunderGrade.symbol, '??');

  const summary = summarizeGameStudy(
    [{ ply: 1, san: 'f3', color: 'w', grade: blunderGrade }],
    'w'
  );
  assert.equal(summary.counts.blunder, 1);
  assert.equal(summary.keyMoments.length, 1);
});

test('Storage: Annotated PGN export & archive persistence', () => {
  const mem = new Map();
  const mockStorage = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, v),
  };

  const moves = [
    {
      ply: 1,
      san: 'e4',
      uci: 'e2e4',
      color: 'w',
      evalAfterText: '+0.35',
      grade: { code: 'best', symbol: '', label: 'Terbaik', accuracy: 99, winDrop: 0.2, note: 'Akurat.' },
    },
    {
      ply: 2,
      san: 'h5',
      uci: 'h7h5',
      color: 'b',
      evalAfterText: '+1.60',
      grade: { code: 'mistake', symbol: '?', label: 'Kesalahan', accuracy: 64, winDrop: 12.5, note: 'Melewatkan e5.' },
    },
  ];

  const pgn = buildAnnotatedPgn({ moves, playerColor: 'w', botName: 'Bot Martin 250' });
  assert.match(pgn, /\[White "Player \(Kamu\)"\]/);
  assert.match(pgn, /\[Black "Bot Martin 250"\]/);
  assert.match(pgn, /1\. e4 \{ \[%eval \+0\.35\] \} h5\? \{ \[%eval \+1\.60\] Kesalahan: Melewatkan e5\. \}/);

  const saved = saveGameToArchive({ botName: 'Bot Martin 250', playerColor: 'w', moves }, mockStorage);
  assert.equal(loadSavedGames(mockStorage).length, 1);
  assert.equal(loadSavedGames(mockStorage)[0].id, saved.id);

  deleteGameFromArchive(saved.id, mockStorage);
  assert.equal(loadSavedGames(mockStorage).length, 0);
});

test('Vision Smart Refresh: catches missed moves, takeback, startpos reset, in_sync, and 4-ply hard resync', () => {
  const size = 512;
  const roi = { x: 0, y: 0, width: size, height: size };

  const startBoard = new Chess();
  const startRgba = renderSyntheticBoard(startBoard, { size, orientation: 'w' });
  const cal = calibrateFromStartingBoard(startRgba, size, size, roi, 'w');

  // 1) In-sync check
  const inSyncRes = smartResyncFromFrame(startBoard, startRgba, size, size, cal);
  assert.equal(inSyncRes.status, 'in_sync');

  // 2) Missed 1-ply move caught by refresh
  const afterE4 = new Chess();
  afterE4.move('e4');
  const frameE4 = renderSyntheticBoard(afterE4, { size, orientation: 'w', highlights: ['e2', 'e4'] });
  const caughtRes = smartResyncFromFrame(startBoard, frameE4, size, size, cal);
  assert.equal(caughtRes.status, 'caught_up');
  assert.equal(caughtRes.moves[0].san, 'e4');

  // 3) Takeback detection: tracker thinks 1. e4 e5 happened, screen went back to after 1. e4!
  const trackerAfterE5 = new Chess();
  const fen0 = trackerAfterE5.fen();
  trackerAfterE5.move('e4');
  const fen1 = trackerAfterE5.fen();
  trackerAfterE5.move('e5');
  const recentHistory = [
    { ply: 1, san: 'e4', fenBefore: fen0 },
    { ply: 2, san: 'e5', fenBefore: fen1 },
  ];
  const takebackRes = smartResyncFromFrame(trackerAfterE5, frameE4, size, size, cal, { recentHistory });
  assert.equal(takebackRes.status, 'takeback');
  assert.equal(takebackRes.undoCount, 1);

  // 4) Reset startpos detection: tracker is mid-game, screen shows fresh starting board
  const midGame = new Chess('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3');
  const resetRes = smartResyncFromFrame(midGame, startRgba, size, size, cal);
  assert.equal(resetRes.status, 'reset_startpos');

  // 5) Hard 64-square resync when tracker fell 4 plies behind (1. e4 e5 2. Nf3 Nc6)
  const board4Ply = new Chess();
  board4Ply.move('e4');
  board4Ply.move('e5');
  board4Ply.move('Nf3');
  board4Ply.move('Nc6');
  const frame4Ply = renderSyntheticBoard(board4Ply, { size, orientation: 'w', highlights: ['b8', 'c6'] });
  const hardRes = smartResyncFromFrame(new Chess(), frame4Ply, size, size, cal);
  assert.equal(hardRes.status, 'hard_resync');
  assert.equal(
    hardRes.fen.split(' ')[0],
    board4Ply.fen().split(' ')[0],
    'Hard resync must reconstruct exact 64-square placement after 4 missed plies'
  );
});

test('Replay Engine: builds step-by-step timeline, best-move arrow on mistakes, and renders pure SVG mini-board', () => {
  const savedMoves = [
    { ply: 1, san: 'e4', uci: 'e2e4', color: 'w', evalAfterText: '+0.30', bestSan: 'e4', grade: { code: 'best', symbol: '', label: 'Terbaik', note: 'Akurat.' } },
    { ply: 2, san: 'f6', uci: 'f7f6', color: 'b', evalAfterText: '+2.40', bestSan: 'e5', grade: { code: 'blunder', symbol: '??', label: 'Blunder', note: 'Melewatkan e5.' } },
    { ply: 3, san: 'Qh5+', uci: 'd1h5', color: 'w', evalAfterText: '+4.50', bestSan: 'Qh5+', grade: { code: 'great', symbol: '!', label: 'Krusial', note: 'Skak tajam.' } },
  ];

  const frames = buildReplayTimeline(savedMoves);
  assert.equal(frames.length, 4, 'Should have initial frame + 3 move frames');
  assert.equal(frames[0].ply, 0);
  assert.equal(frames[2].san, 'f6');
  assert.deepEqual(frames[2].bestArrow, { from: 'e7', to: 'e5', san: 'e5' }, 'Blunder frame should compute best-move arrow e7->e5');
  assert.equal(frames[1].bestArrow, null, 'Best move frame should not draw error correction arrow');

  const htmlW = renderReplayBoardHtml(frames[2], { orientation: 'w', showBestArrow: true });
  assert.equal((htmlW.match(/class="rb-sq /g) || []).length, 64, 'Mini-board must render all 64 squares');
  assert.match(htmlW, /class="replay-arrow-layer"/, 'Should render SVG best-move arrow overlay');
  assert.match(htmlW, /class="rb-grade-badge blunder"/, 'Should render circular blunder medallion on destination square');
  assert.match(htmlW, /<svg viewBox="0 0 45 45"/, 'Pieces must be rendered as pure inline SVG');

  const htmlB = renderReplayBoardHtml(frames[2], { orientation: 'b', showBestArrow: false });
  assert.ok(htmlB.indexOf('data-sq="h1"') < htmlB.indexOf('data-sq="a8"'), 'Flipped orientation should place h1 before a8');
});

test('Vision Safety: isStockfishSafeFen blocks crash FENs and reconstructFenFromScores caps excess pawns & adjacent kings', () => {
  // Dangerous FENs that chess.js accepts but Stockfish 19 WASM crashes on
  assert.equal(isStockfishSafeFen(Chess, 'r2qk1nr/pppppppp/pp6/8/8/PP6/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), false, '10 pawns must be rejected');
  assert.equal(isStockfishSafeFen(Chess, 'QQQQk1nr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), false, 'Illegal extra queens must be rejected');
  assert.equal(isStockfishSafeFen(Chess, '8/8/8/8/4kK2/8/8/8 w - - 0 1'), false, 'Adjacent kings must be rejected');
  assert.equal(isStockfishSafeFen(Chess, '4k3/4Q3/8/8/8/8/8/4K3 w - - 0 1'), false, 'Opponent king already in check must be rejected');
  assert.equal(isStockfishSafeFen(Chess, 'r2qk1nr/p5Qp/1pbp4/3N1p2/2P1P3/3B4/PP3PPP/R1B2RK1 b - - 0 1'), true, 'Valid midgame FEN must pass');

  // Extreme noisy score table where every square wants to be wP and both kings want e4/e5 (adjacent!)
  const noisyScores = {};
  for (let rank = 1; rank <= 8; rank++) {
    for (const f of FILES) {
      const sq = `${f}${rank}`;
      noisyScores[sq] = {
        empty: 0.2,
        wP: 0.9, wN: 0.1, wB: 0.1, wR: 0.1, wQ: 0.1, wK: sq === 'e4' ? 0.99 : sq === 'e1' ? 0.5 : 0.05,
        bP: 0.1, bN: 0.1, bB: 0.1, bR: 0.1, bQ: 0.1, bK: sq === 'e5' ? 0.99 : sq === 'e8' ? 0.8 : 0.05,
      };
    }
  }
  const recon = reconstructFenFromScores(Chess, noisyScores, { turn: 'w' });
  assert.ok(recon, 'Reconstructor should produce a valid fallback FEN even under extreme noise');
  assert.equal(isStockfishSafeFen(Chess, recon.fen), true, 'Reconstructed FEN must ALWAYS pass Stockfish safety check');
});



