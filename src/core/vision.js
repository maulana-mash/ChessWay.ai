// Option A Computer Vision Engine for ChessWay.ai
// - 1-Click Auto-Calibration from starting position (works with any board zoom/theme)
// - Highlight-invariant Sobel Edge silhouette matching + foreground luminance classification
// - 1-ply & 2-ply chess.js legality filter (auto-filters animations, cursor occlusion, fast bot replies)

export const GRID_SIZE = 24;
export const INNER_SIZE = GRID_SIZE - 2; // 22x22 Sobel inner grid -> 484 features
export const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
export const PIECE_TYPES = ['p', 'n', 'b', 'r', 'q', 'k'];

const STARTING_PIECES = {
  a1: 'wR', b1: 'wN', c1: 'wB', d1: 'wQ', e1: 'wK', f1: 'wB', g1: 'wN', h1: 'wR',
  a2: 'wP', b2: 'wP', c2: 'wP', d2: 'wP', e2: 'wP', f2: 'wP', g2: 'wP', h2: 'wP',
  a7: 'bP', b7: 'bP', c7: 'bP', d7: 'bP', e7: 'bP', f7: 'bP', g7: 'bP', h7: 'bP',
  a8: 'bR', b8: 'bN', c8: 'bB', d8: 'bQ', e8: 'bK', f8: 'bB', g8: 'bN', h8: 'bR',
};

/**
 * Maps screen grid cell (row 0..7 top-to-bottom, col 0..7 left-to-right) to algebraic square (e.g. 'e4').
 */
export function gridToSquare(row, col, orientation = 'w') {
  if (orientation === 'w') {
    const file = FILES[col];
    const rank = 8 - row;
    return `${file}${rank}`;
  }
  const file = FILES[7 - col];
  const rank = row + 1;
  return `${file}${rank}`;
}

/**
 * Inverse mapping from algebraic square ('e4') to screen grid cell { row, col }.
 */
export function squareToGrid(square, orientation = 'w') {
  const fileIdx = FILES.indexOf(square[0]);
  const rankNum = parseInt(square[1], 10);
  if (orientation === 'w') {
    return { row: 8 - rankNum, col: fileIdx };
  }
  return { row: rankNum - 1, col: 7 - fileIdx };
}

/**
 * Extracts highlight-invariant features from one square region of an RGBA frame buffer.
 * Uses an inner 82% crop to ignore board grid borders and rank/file coordinate labels at corners.
 */
export function extractSquareDescriptor(rgba, frameWidth, frameHeight, sqX, sqY, sqW, sqH) {
  const padX = sqW * 0.09;
  const padY = sqH * 0.09;
  const startX = sqX + padX;
  const startY = sqY + padY;
  const innerW = Math.max(1, sqW - padX * 2);
  const innerH = Math.max(1, sqH - padY * 2);

  const gray = new Float32Array(GRID_SIZE * GRID_SIZE);
  const rArr = new Float32Array(GRID_SIZE * GRID_SIZE);
  const gArr = new Float32Array(GRID_SIZE * GRID_SIZE);
  const bArr = new Float32Array(GRID_SIZE * GRID_SIZE);

  // Sample 24x24 patch via bilinear-like nearest center sampling
  for (let gy = 0; gy < GRID_SIZE; gy++) {
    const py = Math.min(frameHeight - 1, Math.max(0, Math.floor(startY + ((gy + 0.5) / GRID_SIZE) * innerH)));
    for (let gx = 0; gx < GRID_SIZE; gx++) {
      const px = Math.min(frameWidth - 1, Math.max(0, Math.floor(startX + ((gx + 0.5) / GRID_SIZE) * innerW)));
      const idx = (py * frameWidth + px) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      const pIdx = gy * GRID_SIZE + gx;
      rArr[pIdx] = r;
      gArr[pIdx] = g;
      bArr[pIdx] = b;
      gray[pIdx] = 0.299 * r + 0.587 * g + 0.114 * b;
    }
  }

  // Estimate square background color from the 4 safe upper/outer corner strips (avoiding bottom-right/top-left coord text by using median-like trimmed mean across perimeter)
  const borderSamples = [];
  for (let i = 2; i < GRID_SIZE - 2; i++) {
    // Top border and right/left upper edges are cleanest on Chess.com
    borderSamples.push(i); // row 0
    borderSamples.push((GRID_SIZE - 1) * GRID_SIZE + i); // row 23
    borderSamples.push(i * GRID_SIZE); // col 0
    borderSamples.push(i * GRID_SIZE + (GRID_SIZE - 1)); // col 23
  }
  // Use median luminance border pixels to resist coordinate letters or slight border overlap
  const sortedBorder = borderSamples
    .map((idx) => ({ idx, lum: gray[idx] }))
    .sort((a, b) => a.lum - b.lum);
  const q1 = Math.floor(sortedBorder.length * 0.25);
  const q3 = Math.floor(sortedBorder.length * 0.75);
  let bgR = 0, bgG = 0, bgB = 0, bgCount = 0;
  for (let k = q1; k < q3; k++) {
    const idx = sortedBorder[k].idx;
    bgR += rArr[idx];
    bgG += gArr[idx];
    bgB += bArr[idx];
    bgCount++;
  }
  bgR /= Math.max(1, bgCount);
  bgG /= Math.max(1, bgCount);
  bgB /= Math.max(1, bgCount);

  // Foreground separation: measure pixels in central zone (3..20) that differ markedly from square background
  // Also measure an annular ring to separate actual piece bodies from small Chess.com legal-move dots
  let fgCount = 0;
  let fgLumSum = 0;
  let fgBrightCount = 0;
  let fgDarkCount = 0;
  let colorDistSum = 0;
  let outerRingFg = 0;

  const fgMask = new Float32Array(INNER_SIZE * INNER_SIZE);

  for (let y = 1; y < GRID_SIZE - 1; y++) {
    for (let x = 1; x < GRID_SIZE - 1; x++) {
      const idx = y * GRID_SIZE + x;
      const dr = rArr[idx] - bgR;
      const dg = gArr[idx] - bgG;
      const db = bArr[idx] - bgB;
      const dist = Math.sqrt(dr * dr + dg * dg + db * db);

      const mIdx = (y - 1) * INNER_SIZE + (x - 1);
      // Soft foreground weight (background-color invariant!)
      const fgWeight = dist > 26 ? Math.min(1, (dist - 26) / 60) : 0;
      fgMask[mIdx] = fgWeight;

      if (x >= 3 && x <= GRID_SIZE - 4 && y >= 3 && y <= GRID_SIZE - 4) {
        colorDistSum += dist;
        if (dist > 34) {
          fgCount++;
          const lum = gray[idx];
          fgLumSum += lum;
          if (lum > 165) fgBrightCount++;
          if (lum < 95) fgDarkCount++;
          // Check if outside the small central 6x6 dot region
          if (x < 9 || x > 14 || y < 9 || y > 14) {
            outerRingFg++;
          }
        }
      }
    }
  }

  // Sobel edge magnitude on 22x22 inner grid (completely invariant to background tint/yellow highlight!)
  const edgeVec = new Float32Array(INNER_SIZE * INNER_SIZE);
  let edgeEnergy = 0;
  let edgeNormSq = 0;

  for (let y = 1; y < GRID_SIZE - 1; y++) {
    for (let x = 1; x < GRID_SIZE - 1; x++) {
      const tl = gray[(y - 1) * GRID_SIZE + (x - 1)];
      const tc = gray[(y - 1) * GRID_SIZE + x];
      const tr = gray[(y - 1) * GRID_SIZE + (x + 1)];
      const ml = gray[y * GRID_SIZE + (x - 1)];
      const mr = gray[y * GRID_SIZE + (x + 1)];
      const bl = gray[(y + 1) * GRID_SIZE + (x - 1)];
      const bc = gray[(y + 1) * GRID_SIZE + x];
      const br = gray[(y + 1) * GRID_SIZE + (x + 1)];

      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      const mag = Math.sqrt(gx * gx + gy * gy);

      const eIdx = (y - 1) * INNER_SIZE + (x - 1);
      edgeVec[eIdx] = mag;
      // Ignore tiny border corners where coordinate labels may sit
      if (x >= 3 && x <= GRID_SIZE - 4 && y >= 3 && y <= GRID_SIZE - 4) {
        edgeEnergy += mag;
      }
      edgeNormSq += mag * mag;
    }
  }

  // Normalize Sobel vector for cosine similarity
  const edgeNorm = Math.sqrt(edgeNormSq) || 1;
  for (let i = 0; i < edgeVec.length; i++) {
    edgeVec[i] /= edgeNorm;
  }

  // Normalize foreground silhouette vector too
  let fgNormSq = 0;
  for (let i = 0; i < fgMask.length; i++) fgNormSq += fgMask[i] * fgMask[i];
  const fgNorm = Math.sqrt(fgNormSq) || 1;
  for (let i = 0; i < fgMask.length; i++) fgMask[i] /= fgNorm;

  const interiorCells = (GRID_SIZE - 6) * (GRID_SIZE - 6); // 18x18 = 324
  const meanEdge = edgeEnergy / interiorCells;
  const fgRatio = fgCount / interiorCells;
  const outerFgRatio = outerRingFg / (interiorCells - 36);
  const fgMeanLum = fgCount > 0 ? fgLumSum / fgCount : (0.299 * bgR + 0.587 * bgG + 0.114 * bgB);
  const brightShare = fgCount > 0 ? fgBrightCount / fgCount : 0;
  const darkShare = fgCount > 0 ? fgDarkCount / fgCount : 0;

  return {
    edgeVec,
    fgMask,
    meanEdge,
    fgRatio,
    outerFgRatio,
    fgMeanLum,
    brightShare,
    darkShare,
    meanColorDist: colorDistSum / interiorCells,
    bgLum: 0.299 * bgR + 0.587 * bgG + 0.114 * bgB,
  };
}

/**
 * Extracts descriptors for all 64 squares keyed by algebraic notation ('a1'..'h8').
 */
export function extractBoardDescriptors(rgba, frameWidth, frameHeight, roi, orientation = 'w') {
  const sqW = roi.width / 8;
  const sqH = roi.height / 8;
  const descriptors = {};

  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const sq = gridToSquare(row, col, orientation);
      descriptors[sq] = extractSquareDescriptor(
        rgba,
        frameWidth,
        frameHeight,
        roi.x + col * sqW,
        roi.y + row * sqH,
        sqW,
        sqH
      );
    }
  }
  return descriptors;
}

function cosineDot(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

function averageNormalizedVectors(vecs) {
  const len = vecs[0].length;
  const avg = new Float32Array(len);
  for (const v of vecs) {
    for (let i = 0; i < len; i++) avg[i] += v[i];
  }
  let normSq = 0;
  for (let i = 0; i < len; i++) normSq += avg[i] * avg[i];
  const norm = Math.sqrt(normSq) || 1;
  for (let i = 0; i < len; i++) avg[i] /= norm;
  return avg;
}

/**
 * 1-Click Auto-Calibration from the standard starting position!
 * Harvests all 12 piece templates + empty square baselines + White/Black luminance boundary
 * directly from the user's current screen theme & zoom level.
 */
export function calibrateFromStartingBoard(rgba, frameWidth, frameHeight, roi, orientation = 'w') {
  const descriptors = extractBoardDescriptors(rgba, frameWidth, frameHeight, roi, orientation);

  const pieceGroups = {}; // 'wP' -> [desc, ...]
  const typeGroups = {};  // 'p'  -> [desc, ...] (combined shape across colors/backgrounds)
  const emptyDescs = [];
  const whiteLums = [];
  const blackLums = [];
  const whiteBrights = [];
  const blackDarks = [];
  const occupiedEdges = [];
  const occupiedOuterFg = [];

  for (const [sq, desc] of Object.entries(descriptors)) {
    const code = STARTING_PIECES[sq];
    if (!code) {
      emptyDescs.push(desc);
      continue;
    }
    const color = code[0];
    const type = code[1].toLowerCase();

    if (!pieceGroups[code]) pieceGroups[code] = [];
    pieceGroups[code].push(desc);

    if (!typeGroups[type]) typeGroups[type] = [];
    typeGroups[type].push(desc);

    occupiedEdges.push(desc.meanEdge);
    occupiedOuterFg.push(desc.outerFgRatio);

    if (color === 'w') {
      whiteLums.push(desc.fgMeanLum);
      whiteBrights.push(desc.brightShare - desc.darkShare);
    } else {
      blackLums.push(desc.fgMeanLum);
      blackDarks.push(desc.brightShare - desc.darkShare);
    }
  }

  const pieceTemplates = {};
  for (const [code, list] of Object.entries(pieceGroups)) {
    pieceTemplates[code] = {
      edgeVec: averageNormalizedVectors(list.map((d) => d.edgeVec)),
      fgMask: averageNormalizedVectors(list.map((d) => d.fgMask)),
      meanLum: list.reduce((s, d) => s + d.fgMeanLum, 0) / list.length,
      meanEdge: list.reduce((s, d) => s + d.meanEdge, 0) / list.length,
    };
  }

  // Also store color-agnostic shape templates (great fallback when Q/K moves to opposite square color)
  const shapeTemplates = {};
  for (const [type, list] of Object.entries(typeGroups)) {
    shapeTemplates[type] = {
      edgeVec: averageNormalizedVectors(list.map((d) => d.edgeVec)),
      fgMask: averageNormalizedVectors(list.map((d) => d.fgMask)),
    };
  }

  const maxEmptyEdge = Math.max(...emptyDescs.map((d) => d.meanEdge));
  const meanEmptyEdge = emptyDescs.reduce((s, d) => s + d.meanEdge, 0) / emptyDescs.length;
  const minOccupiedEdge = Math.min(...occupiedEdges);
  const meanEmptyOuterFg = emptyDescs.reduce((s, d) => s + d.outerFgRatio, 0) / emptyDescs.length;
  const minOccupiedOuterFg = Math.min(...occupiedOuterFg);

  const whiteMeanLum = whiteLums.reduce((s, v) => s + v, 0) / whiteLums.length;
  const blackMeanLum = blackLums.reduce((s, v) => s + v, 0) / blackLums.length;
  const whiteMeanPolarity = whiteBrights.reduce((s, v) => s + v, 0) / whiteBrights.length;
  const blackMeanPolarity = blackDarks.reduce((s, v) => s + v, 0) / blackDarks.length;

  // Quality sanity check: occupied squares must have noticeably higher edge energy than empty squares
  const edgeSeparation = minOccupiedEdge - maxEmptyEdge;
  const lumSeparation = whiteMeanLum - blackMeanLum;
  const qualityOk = minOccupiedEdge > meanEmptyEdge * 1.45 && lumSeparation > 20;

  return {
    orientation,
    roi: { ...roi },
    pieceTemplates,
    shapeTemplates,
    emptyEdgeThreshold: meanEmptyEdge + (minOccupiedEdge - meanEmptyEdge) * 0.42,
    emptyOuterFgThreshold: meanEmptyOuterFg + (minOccupiedOuterFg - meanEmptyOuterFg) * 0.35,
    meanEmptyEdge,
    minOccupiedEdge,
    whiteMeanLum,
    blackMeanLum,
    lumThreshold: (whiteMeanLum + blackMeanLum) / 2,
    polarityThreshold: (whiteMeanPolarity + blackMeanPolarity) / 2,
    quality: {
      ok: qualityOk,
      edgeSeparation: Number(edgeSeparation.toFixed(1)),
      lumSeparation: Number(lumSeparation.toFixed(1)),
      confidence: qualityOk ? Math.min(99, Math.round(65 + Math.min(34, edgeSeparation * 0.45 + lumSeparation * 0.15))) : 35,
    },
    calibratedAt: Date.now(),
  };
}

/**
 * Scores a single square against empty ('empty') and all 12 piece classes ('wP'..'bK').
 * Returns normalized scores in roughly [0, 1] where higher = better match.
 */
export function scoreSquare(desc, calibration) {
  const scores = {};

  // Occupancy probability based on edge energy AND outer-ring foreground (immune to Chess.com center legal-move dot)
  const edgeSpan = Math.max(8, calibration.minOccupiedEdge - calibration.meanEmptyEdge);
  const edgeRatio = (desc.meanEdge - calibration.meanEmptyEdge) / edgeSpan;
  const isLikelyEmpty =
    desc.meanEdge < calibration.emptyEdgeThreshold &&
    desc.outerFgRatio < Math.max(0.06, calibration.emptyOuterFgThreshold);

  // Smooth empty score in [0, 1]
  const emptyEdgePenalty = Math.max(0, Math.min(1, edgeRatio * 1.15));
  const emptyFgPenalty = Math.max(0, Math.min(1, desc.outerFgRatio / Math.max(0.12, calibration.emptyOuterFgThreshold * 2.2)));
  const emptyScore = Math.max(0.02, 1.0 - (emptyEdgePenalty * 0.65 + emptyFgPenalty * 0.35));
  scores.empty = emptyScore;

  // Color score: how strongly does foreground luminance match White vs Black?
  const lumSpan = Math.max(25, calibration.whiteMeanLum - calibration.blackMeanLum);
  const whiteLumProb = Math.max(0.05, Math.min(0.95, 0.5 + ((desc.fgMeanLum - calibration.lumThreshold) / lumSpan) * 0.9));
  const polarity = desc.brightShare - desc.darkShare;
  const whitePolProb = Math.max(0.05, Math.min(0.95, 0.5 + (polarity - calibration.polarityThreshold) * 0.75));
  const whiteProb = whiteLumProb * 0.65 + whitePolProb * 0.35;
  const blackProb = 1 - whiteProb;

  const occFactor = isLikelyEmpty ? Math.max(0.05, 1 - emptyScore) : Math.min(1, Math.max(0.25, 1 - emptyScore * 0.55));

  for (const [code, tmpl] of Object.entries(calibration.pieceTemplates)) {
    const color = code[0];
    const type = code[1].toLowerCase();
    const shapeTmpl = calibration.shapeTemplates[type];

    // Blend exact piece edge template + color-agnostic shape edge template + foreground silhouette
    const edgeSimExact = Math.max(0, cosineDot(desc.edgeVec, tmpl.edgeVec));
    const edgeSimShape = Math.max(0, cosineDot(desc.edgeVec, shapeTmpl.edgeVec));
    const fgSimExact = Math.max(0, cosineDot(desc.fgMask, tmpl.fgMask));
    const fgSimShape = Math.max(0, cosineDot(desc.fgMask, shapeTmpl.fgMask));

    const shapeSim = edgeSimExact * 0.42 + edgeSimShape * 0.28 + fgSimExact * 0.18 + fgSimShape * 0.12;
    const colorMatch = color === 'w' ? whiteProb : blackProb;

    scores[code] = occFactor * (shapeSim * 0.65 + colorMatch * 0.35);
  }

  return scores;
}

/**
 * Helper to turn a chess.js piece object { color, type } into our template key ('wP', 'bK', or 'empty').
 */
function pieceToCode(piece) {
  if (!piece) return 'empty';
  return `${piece.color}${piece.type.toUpperCase()}`;
}

/**
 * Computes fast frame-to-frame board fingerprint to detect motion & debounce animation frames.
 */
export function computeBoardFingerprint(descriptors) {
  const vec = new Float32Array(64 * 2);
  let i = 0;
  for (let rank = 1; rank <= 8; rank++) {
    for (let f = 0; f < 8; f++) {
      const d = descriptors[`${FILES[f]}${rank}`];
      vec[i++] = d.meanEdge;
      vec[i++] = d.fgMeanLum;
    }
  }
  return vec;
}

export function fingerprintDiff(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let total = 0;
  for (let i = 0; i < a.length; i++) {
    total += Math.abs(a[i] - b[i]);
  }
  return total / a.length;
}

/**
 * Computes the expected piece map ('a1'..'h8' -> 'wP'|...|'empty') for a chess.js instance.
 */
export function getBoardPieceMap(chess) {
  const map = {};
  const grid = chess.board();
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sq = `${FILES[c]}${8 - r}`;
      map[sq] = pieceToCode(grid[r][c]);
    }
  }
  return map;
}

/**
 * Applies a chess.js verbose move onto a shallow copy of pieceMap and returns { nextMap, touchedSquares }.
 */
function simulatePieceMapMove(baseMap, move) {
  const nextMap = { ...baseMap };
  const touched = new Set([move.from, move.to]);

  const movingCode = move.promotion
    ? `${move.color}${move.promotion.toUpperCase()}`
    : `${move.color}${move.piece.toUpperCase()}`;

  nextMap[move.from] = 'empty';
  nextMap[move.to] = movingCode;

  // En passant capture removes pawn on [toFile][fromRank]
  if (move.flags && move.flags.includes('e')) {
    const epSq = `${move.to[0]}${move.from[1]}`;
    nextMap[epSq] = 'empty';
    touched.add(epSq);
  }

  // Castling moves the rook too
  if (move.flags && (move.flags.includes('k') || move.flags.includes('q'))) {
    const rank = move.color === 'w' ? '1' : '8';
    if (move.flags.includes('k')) {
      nextMap[`h${rank}`] = 'empty';
      nextMap[`f${rank}`] = `${move.color}R`;
      touched.add(`h${rank}`);
      touched.add(`f${rank}`);
    } else {
      nextMap[`a${rank}`] = 'empty';
      nextMap[`d${rank}`] = `${move.color}R`;
      touched.add(`a${rank}`);
      touched.add(`d${rank}`);
    }
  }

  return { nextMap, touched };
}

function logScore(val) {
  return Math.log(Math.max(0.015, val));
}

function boardLogLikelihood(pieceMap, allScores) {
  let sum = 0;
  for (const sq of Object.keys(pieceMap)) {
    sum += logScore(allScores[sq][pieceMap[sq]] ?? 0.015);
  }
  return sum;
}

/**
 * Matches an observed camera/screen frame against chess.js legal moves!
 * - First checks if the board hasn't changed (staying still).
 * - Evaluates all 1-ply legal moves.
 * - If multiple squares changed cleanly (fast bot reply!), checks 2-ply legal move pairs!
 *
 * Returns null if no confident legal transition is found, or:
 * { moves: [moveObj] | [move1, move2], improvement, confidence }
 */
export function matchLegalMoveFromFrame(chess, allScores, options = {}) {
  const minImprovement = options.minImprovement ?? 0.55;
  const minMargin = options.minMargin ?? 0.12;

  const baseMap = getBoardPieceMap(chess);
  const stayScore = boardLogLikelihood(baseMap, allScores);

  // Find squares where current expected piece is noticeably worse than the best observed class
  const discrepantSquares = [];
  for (const sq of Object.keys(baseMap)) {
    const expectedCode = baseMap[sq];
    const expectedVal = allScores[sq][expectedCode] ?? 0.015;
    let bestCode = expectedCode;
    let bestVal = expectedVal;
    for (const [c, v] of Object.entries(allScores[sq])) {
      if (v > bestVal) {
        bestVal = v;
        bestCode = c;
      }
    }
    const gap = logScore(bestVal) - logScore(expectedVal);
    if (bestCode !== expectedCode && gap > 0.35) {
      discrepantSquares.push({ sq, expectedCode, bestCode, gap });
    }
  }

  // Nothing meaningfully changed
  if (discrepantSquares.length === 0) {
    return null;
  }

  // If way too many squares look different (> 8), probably tab switched / popup / animation blur -> ignore frame!
  if (discrepantSquares.length > 8) {
    return null;
  }

  const legalMoves = chess.moves({ verbose: true });
  const candidates1Ply = [];

  for (const move of legalMoves) {
    const { nextMap, touched } = simulatePieceMapMove(baseMap, move);
    let delta = 0;
    for (const sq of touched) {
      delta += logScore(allScores[sq][nextMap[sq]] ?? 0.015) - logScore(allScores[sq][baseMap[sq]] ?? 0.015);
    }
    if (delta > 0) {
      candidates1Ply.push({ moves: [move], delta, nextMap, totalScore: stayScore + delta });
    }
  }

  candidates1Ply.sort((a, b) => b.delta - a.delta);

  const top1 = candidates1Ply[0];
  const second1 = candidates1Ply[1];

  // If 1-ply explains nearly all discrepant squares cleanly (<= 1 minor unexplained discrepancy)
  const checkUnexplained = (pieceMap) => {
    let rem = 0;
    for (const d of discrepantSquares) {
      if (pieceMap[d.sq] !== d.bestCode) {
        const curGap = logScore(allScores[d.sq][d.bestCode]) - logScore(allScores[d.sq][pieceMap[d.sq]] ?? 0.015);
        if (curGap > 0.45) rem++;
      }
    }
    return rem;
  };

  if (top1 && top1.delta >= minImprovement) {
    const unexplained1 = checkUnexplained(top1.nextMap);
    const margin1 = second1 ? top1.delta - second1.delta : top1.delta;

    // Clean 1-ply match!
    if (unexplained1 === 0 && margin1 >= minMargin) {
      return {
        moves: top1.moves,
        improvement: Number(top1.delta.toFixed(2)),
        confidence: Math.min(99, Math.round(60 + Math.min(39, top1.delta * 12))),
        plyCount: 1,
      };
    }

    // If 2+ squares remain unexplained, check 2-ply catch-up (e.g. player moved + instant bot reply!)
    if (unexplained1 >= 2 && discrepantSquares.length >= 3) {
      const changedSet = new Set(discrepantSquares.map((d) => d.sq));
      const ChessCtor = chess.constructor;
      const candidates2Ply = [];

      // Only expand top 10 1-ply candidates whose from/to touches discrepant squares
      const seeds = candidates1Ply
        .filter((c) => changedSet.has(c.moves[0].from) || changedSet.has(c.moves[0].to))
        .slice(0, 10);

      for (const seed of seeds) {
        const clone = new ChessCtor(chess.fen());
        clone.move(seed.moves[0]);
        const replies = clone.moves({ verbose: true });

        for (const reply of replies) {
          if (!changedSet.has(reply.from) && !changedSet.has(reply.to)) continue;
          const { nextMap: map2, touched: touched2 } = simulatePieceMapMove(seed.nextMap, reply);
          let delta2 = 0;
          for (const sq of touched2) {
            delta2 += logScore(allScores[sq][map2[sq]] ?? 0.015) - logScore(allScores[sq][seed.nextMap[sq]] ?? 0.015);
          }
          const combinedDelta = seed.delta + delta2;
          if (combinedDelta > top1.delta + 0.45) {
            candidates2Ply.push({
              moves: [seed.moves[0], reply],
              delta: combinedDelta,
              nextMap: map2,
            });
          }
        }
      }

      candidates2Ply.sort((a, b) => b.delta - a.delta);
      const top2 = candidates2Ply[0];
      const second2 = candidates2Ply[1];
      if (top2 && checkUnexplained(top2.nextMap) <= 1) {
        const margin2 = second2 ? top2.delta - second2.delta : top2.delta;
        if (margin2 >= minMargin) {
          return {
            moves: top2.moves,
            improvement: Number(top2.delta.toFixed(2)),
            confidence: Math.min(98, Math.round(58 + Math.min(40, top2.delta * 8))),
            plyCount: 2,
          };
        }
      }
    }

    // Fall back to 1-ply if only 1 noisy square remained and margin is solid
    if (unexplained1 <= 1 && margin1 >= minMargin * 1.4 && top1.delta >= minImprovement * 1.25) {
      return {
        moves: top1.moves,
        improvement: Number(top1.delta.toFixed(2)),
        confidence: Math.min(94, Math.round(55 + Math.min(39, top1.delta * 10))),
        plyCount: 1,
      };
    }
  }

  return null;
}

/**
 * Convenience wrapper: scores all 64 squares from RGBA frame and matches legal move.
 */
export function analyzeFrameForMove(chess, rgba, frameWidth, frameHeight, calibration, options = {}) {
  const descriptors = extractBoardDescriptors(
    rgba,
    frameWidth,
    frameHeight,
    calibration.roi,
    calibration.orientation
  );
  const allScores = {};
  for (const [sq, desc] of Object.entries(descriptors)) {
    allScores[sq] = scoreSquare(desc, calibration);
  }
  const match = matchLegalMoveFromFrame(chess, allScores, options);
  return { descriptors, allScores, match };
}

/**
 * Computes how well a specific FEN's 64-square layout matches the observed screen scores.
 */
export function scoreFenAgainstScores(ChessCtor, fen, allScores) {
  const board = new ChessCtor(fen);
  const map = getBoardPieceMap(board);
  return boardLogLikelihood(map, allScores);
}

/**
 * Strict Stockfish 19 NNUE FEN safety validator.
 * Rejects impossible positions that chess.js accepts but Stockfish WASM crashes on:
 * - >8 pawns or >16 total pieces per color
 * - Pawns on rank 1 or 8
 * - Missing or adjacent Kings
 * - Impossible extra promoted pieces exceeding missing pawns
 * - Side NOT to move already in check
 */
export function isStockfishSafeFen(ChessCtor, fen) {
  if (!fen || typeof fen !== 'string') return false;
  let board;
  try {
    board = new ChessCtor(fen);
  } catch {
    return false;
  }

  const counts = {
    w: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0, total: 0 },
    b: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0, total: 0 },
  };
  let wkPos = null;
  let bkPos = null;

  const grid = board.board();
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sq = grid[r][c];
      if (!sq) continue;
      if (sq.type === 'p' && (r === 0 || r === 7)) return false;
      counts[sq.color][sq.type]++;
      counts[sq.color].total++;
      if (sq.type === 'k') {
        if (sq.color === 'w') wkPos = { r, c };
        else bkPos = { r, c };
      }
    }
  }

  if (counts.w.k !== 1 || counts.b.k !== 1 || !wkPos || !bkPos) return false;
  if (Math.abs(wkPos.r - bkPos.r) <= 1 && Math.abs(wkPos.c - bkPos.c) <= 1) return false;

  for (const color of ['w', 'b']) {
    const s = counts[color];
    if (s.p > 8 || s.total > 16) return false;
    const extraPromotions =
      Math.max(0, s.q - 1) +
      Math.max(0, s.r - 2) +
      Math.max(0, s.b - 2) +
      Math.max(0, s.n - 2);
    if (extraPromotions > 8 - s.p) return false;
  }

  // Side NOT to move must never be in check
  const parts = board.fen().split(' ');
  const oppTurn = parts[1] === 'w' ? 'b' : 'w';
  try {
    const probe = new ChessCtor(`${parts[0]} ${oppTurn} - - 0 1`);
    if (probe.inCheck()) return false;
  } catch {
    return false;
  }

  return true;
}

function areSquaresAdjacent(sqA, sqB) {
  const fA = FILES.indexOf(sqA[0]);
  const rA = parseInt(sqA[1], 10);
  const fB = FILES.indexOf(sqB[0]);
  const rB = parseInt(sqB[1], 10);
  return Math.abs(fA - fB) <= 1 && Math.abs(rA - rB) <= 1;
}

/**
 * Reconstructs a Stockfish-safe chess FEN directly from 64 square probability tables.
 * Actively enforces:
 * - Exactly 1 White King & 1 Black King (never adjacent!)
 * - Max 8 pawns & max 16 total pieces per side (no pawns on rank 1/8)
 * - Valid promotion budget & opponent-king-not-in-check safety
 */
export function reconstructFenFromScores(ChessCtor, allScores, { turn = 'w', castling = 'auto' } = {}) {
  const chosen = {};
  const squares = Object.keys(allScores);

  // 1) Pick best non-adjacent pair of squares for White King and Black King
  const wkCandidates = squares
    .map((sq) => ({ sq, score: allScores[sq].wK ?? 0 }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 12);
  const bkCandidates = squares
    .map((sq) => ({ sq, score: allScores[sq].bK ?? 0 }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 12);

  let bestKingPair = { wSq: 'e1', bSq: 'e8', sum: -Infinity };
  for (const w of wkCandidates) {
    for (const b of bkCandidates) {
      if (w.sq === b.sq || areSquaresAdjacent(w.sq, b.sq)) continue;
      if (w.score + b.score > bestKingPair.sum) {
        bestKingPair = { wSq: w.sq, bSq: b.sq, sum: w.score + b.score };
      }
    }
  }

  chosen[bestKingPair.wSq] = 'wK';
  chosen[bestKingPair.bSq] = 'bK';

  // 2) Rank all remaining 62 non-king squares by best piece vs empty confidence
  const proposals = [];
  for (const sq of squares) {
    if (chosen[sq]) continue;
    const scores = allScores[sq];
    const rank = sq[1];
    const allowPawn = rank !== '1' && rank !== '8';

    const ranked = Object.entries(scores)
      .filter(([code]) => code !== 'wK' && code !== 'bK' && (allowPawn || (code !== 'wP' && code !== 'bP')))
      .sort((a, b) => b[1] - a[1]);

    const best = ranked[0] || ['empty', 1];
    const emptyScore = scores.empty ?? 0;
    proposals.push({
      sq,
      ranked,
      bestCode: best[0],
      marginOverEmpty: best[1] - emptyScore,
    });
  }

  // Assign highest-confidence pieces first while enforcing Stockfish piece-count limits
  proposals.sort((a, b) => b.marginOverEmpty - a.marginOverEmpty);

  const limits = {
    w: { p: 0, n: 0, b: 0, r: 0, q: 0, total: 1 },
    b: { p: 0, n: 0, b: 0, r: 0, q: 0, total: 1 },
  };
  const baseCaps = { q: 1, r: 2, b: 2, n: 2 };

  const canPlacePiece = (code) => {
    if (code === 'empty') return true;
    const c = code[0];
    const t = code[1].toLowerCase();
    const st = limits[c];
    if (st.total >= 16) return false;
    if (t === 'p') {
      if (st.p >= 8) return false;
      const nextP = st.p + 1;
      const extras =
        Math.max(0, st.q - baseCaps.q) +
        Math.max(0, st.r - baseCaps.r) +
        Math.max(0, st.b - baseCaps.b) +
        Math.max(0, st.n - baseCaps.n);
      return extras <= 8 - nextP;
    }
    const nextT = st[t] + 1;
    const extras =
      Math.max(0, (t === 'q' ? nextT : st.q) - baseCaps.q) +
      Math.max(0, (t === 'r' ? nextT : st.r) - baseCaps.r) +
      Math.max(0, (t === 'b' ? nextT : st.b) - baseCaps.b) +
      Math.max(0, (t === 'n' ? nextT : st.n) - baseCaps.n);
    return extras <= 8 - st.p;
  };

  for (const prop of proposals) {
    let picked = 'empty';
    for (const [code] of prop.ranked) {
      if (canPlacePiece(code)) {
        picked = code;
        break;
      }
    }
    chosen[prop.sq] = picked;
    if (picked !== 'empty') {
      const c = picked[0];
      const t = picked[1].toLowerCase();
      limits[c][t]++;
      limits[c].total++;
    }
  }

  // Convert piece map to FEN placement field
  const codeToFenChar = {
    wP: 'P', wN: 'N', wB: 'B', wR: 'R', wQ: 'Q', wK: 'K',
    bP: 'p', bN: 'n', bB: 'b', bR: 'r', bQ: 'q', bK: 'k',
  };

  const rows = [];
  for (let rank = 8; rank >= 1; rank--) {
    let emptyRun = 0;
    let rowStr = '';
    for (let f = 0; f < 8; f++) {
      const code = chosen[`${FILES[f]}${rank}`];
      const ch = codeToFenChar[code];
      if (!ch) {
        emptyRun++;
      } else {
        if (emptyRun > 0) {
          rowStr += String(emptyRun);
          emptyRun = 0;
        }
        rowStr += ch;
      }
    }
    if (emptyRun > 0) rowStr += String(emptyRun);
    rows.push(rowStr);
  }

  let castlingStr = castling;
  if (castling === 'auto') {
    let c = '';
    if (chosen.e1 === 'wK' && chosen.h1 === 'wR') c += 'K';
    if (chosen.e1 === 'wK' && chosen.a1 === 'wR') c += 'Q';
    if (chosen.e8 === 'bK' && chosen.h8 === 'bR') c += 'k';
    if (chosen.e8 === 'bK' && chosen.a8 === 'bR') c += 'q';
    castlingStr = c || '-';
  }

  const candidateFen = `${rows.join('/')} ${turn} ${castlingStr} - 0 1`;
  if (isStockfishSafeFen(ChessCtor, candidateFen)) {
    return { fen: candidateFen, chosen, turn };
  }

  // Try opposite turn in case the opponent king was in check
  const altTurn = turn === 'w' ? 'b' : 'w';
  const altFen = `${rows.join('/')} ${altTurn} ${castlingStr} - 0 1`;
  if (isStockfishSafeFen(ChessCtor, altFen)) {
    return { fen: altFen, chosen, turn: altTurn };
  }

  return null;
}

/**
 * Smart 5-Tier Manual Refresh / Board Resync:
 * 1) 1-ply / 2-ply legal forward catch-up (more sensitive than passive background loop)
 * 2) 1-ply / 2-ply takeback detection (if user clicked Takeback on Chess.com)
 * 3) Fresh starting board detection (new game started on Chess.com)
 * 4) Already-synced check (triggers Stockfish refresh without touching history)
 * 5) Full 64-square hard resync (when 3+ moves were missed and board drifted far ahead)
 */
export function smartResyncFromFrame(
  chess,
  rgba,
  frameWidth,
  frameHeight,
  calibration,
  { recentHistory = [] } = {}
) {
  const ChessCtor = chess.constructor;
  const descriptors = extractBoardDescriptors(
    rgba,
    frameWidth,
    frameHeight,
    calibration.roi,
    calibration.orientation
  );
  const allScores = {};
  for (const [sq, desc] of Object.entries(descriptors)) {
    allScores[sq] = scoreSquare(desc, calibration);
  }

  const currentMap = getBoardPieceMap(chess);
  const currentScore = boardLogLikelihood(currentMap, allScores);

  // Count strongly discrepant squares relative to current board state
  const discrepant = [];
  for (const [sq, expectedCode] of Object.entries(currentMap)) {
    const expVal = allScores[sq][expectedCode] ?? 0.015;
    let bestCode = expectedCode;
    let bestVal = expVal;
    for (const [code, val] of Object.entries(allScores[sq])) {
      if (val > bestVal) {
        bestVal = val;
        bestCode = code;
      }
    }
    const gap = logScore(bestVal) - logScore(expVal);
    if (bestCode !== expectedCode && gap > 0.35) {
      discrepant.push({ sq, expectedCode, bestCode, gap });
    }
  }

  // Tier 1: 1-ply or 2-ply legal forward catch-up (forgiving thresholds for manual refresh)
  const forwardMatch = matchLegalMoveFromFrame(chess, allScores, {
    minImprovement: 0.36,
    minMargin: 0.07,
  });
  if (forwardMatch && forwardMatch.moves.length > 0) {
    return {
      status: 'caught_up',
      moves: forwardMatch.moves,
      confidence: forwardMatch.confidence,
      descriptors,
    };
  }

  // Tier 2: Check Takeback (1 or 2 plies backward in history)
  if (recentHistory.length > 0 && discrepant.length >= 2) {
    let bestUndo = null;
    const maxUndo = Math.min(2, recentHistory.length);
    for (let back = 1; back <= maxUndo; back++) {
      const targetEntry = recentHistory[recentHistory.length - back];
      if (!targetEntry?.fenBefore) continue;
      const undoScore = scoreFenAgainstScores(ChessCtor, targetEntry.fenBefore, allScores);
      const gain = undoScore - currentScore;
      if (gain > 0.75 && (!bestUndo || gain > bestUndo.gain)) {
        bestUndo = { undoCount: back, gain };
      }
    }
    if (bestUndo) {
      return {
        status: 'takeback',
        undoCount: bestUndo.undoCount,
        descriptors,
      };
    }
  }

  // Tier 3: Fresh starting position detection (if game had moves and user hit Rematch/New Bot)
  const startFen = new ChessCtor().fen();
  if (chess.fen() !== startFen && discrepant.length >= 2) {
    const startScore = scoreFenAgainstScores(ChessCtor, startFen, allScores);
    if (startScore - currentScore > 1.2) {
      return {
        status: 'reset_startpos',
        fen: startFen,
        descriptors,
      };
    }
  }

  // Tier 4: Board is already synchronized (0-1 minor discrepant square)
  if (discrepant.length <= 1) {
    return {
      status: 'in_sync',
      descriptors,
    };
  }

  // Tier 5: Hard 64-square full board resync (missed 3+ plies!)
  // Infer likely next turn from which color's pieces changed most cleanly
  let whiteChanged = 0;
  let blackChanged = 0;
  for (const d of discrepant) {
    if (d.expectedCode.startsWith('w') || d.bestCode.startsWith('w')) whiteChanged++;
    if (d.expectedCode.startsWith('b') || d.bestCode.startsWith('b')) blackChanged++;
  }
  let inferredTurn = chess.turn();
  if (whiteChanged > 0 && blackChanged === 0) inferredTurn = 'b';
  else if (blackChanged > 0 && whiteChanged === 0) inferredTurn = 'w';

  const reconstructed = reconstructFenFromScores(ChessCtor, allScores, {
    turn: inferredTurn,
    castling: 'auto',
  });

  if (reconstructed) {
    const reconScore = scoreFenAgainstScores(ChessCtor, reconstructed.fen, allScores);
    if (reconScore - currentScore > 0.8) {
      return {
        status: 'hard_resync',
        fen: reconstructed.fen,
        turn: reconstructed.turn,
        changedCount: discrepant.length,
        descriptors,
      };
    }
  }

  return {
    status: 'unreadable',
    changedCount: discrepant.length,
    descriptors,
  };
}
