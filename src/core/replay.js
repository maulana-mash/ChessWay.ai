// ChessWay.ai Mini-Board Replay Engine
// - Reconstructs full step-by-step replay frames from saved or live game move lists
// - Computes best-move tactical SVG arrows when reviewing inaccuracies/mistakes/blunders
// - Renders classic Chess.com 8x8 mini-board with pure SVG Staunton pieces and grade medallions

import { Chess } from 'chess.js';
import { FILES, gridToSquare, squareToGrid } from './vision.js';
import { uciToMoveObj } from './analysis.js';
import { getPieceSvg } from './pieces.js';

const DEFAULT_START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/**
 * Resolves a SAN string (e.g. 'Nd5') on a given FEN into { from, to, san } for arrow rendering.
 */
function resolveBestMoveArrow(fenBefore, bestSan) {
  if (!fenBefore || !bestSan) return null;
  try {
    const tmp = new Chess(fenBefore);
    const mv = tmp.move(bestSan);
    if (mv) return { from: mv.from, to: mv.to, san: mv.san };
  } catch {
    return null;
  }
  return null;
}

/**
 * Builds a complete replay timeline array of length (validMoves + 1).
 * Index 0 is the starting board; index k is the position immediately after move k.
 * Fully backward-compatible with previously saved games in localStorage!
 */
export function buildReplayTimeline(moves = [], startFen = null) {
  const initialFen = startFen || moves[0]?.fenBefore || DEFAULT_START_FEN;
  let board;
  try {
    board = new Chess(initialFen);
  } catch {
    board = new Chess();
  }

  const frames = [
    {
      ply: 0,
      moveNum: 0,
      fen: board.fen(),
      fenBefore: board.fen(),
      grid: board.board(),
      san: null,
      uci: null,
      color: null,
      from: null,
      to: null,
      evalText: '+0.00',
      grade: null,
      bestSan: null,
      bestArrow: null,
    },
  ];

  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    const fenBefore = board.fen();
    let applied = null;

    // Try SAN first, then UCI fallback
    try {
      if (m.san) applied = board.move(m.san);
    } catch {
      applied = null;
    }
    if (!applied && m.uci) {
      try {
        applied = board.move(uciToMoveObj(m.uci));
      } catch {
        applied = null;
      }
    }
    if (!applied) break;

    const gradeCode = m.grade?.code || null;
    const shouldShowBestArrow =
      m.bestSan &&
      m.bestSan !== applied.san &&
      (gradeCode === 'inaccuracy' || gradeCode === 'mistake' || gradeCode === 'blunder');

    const bestArrow = shouldShowBestArrow ? resolveBestMoveArrow(fenBefore, m.bestSan) : null;

    frames.push({
      ply: frames.length,
      moveNum: Math.ceil(frames.length / 2),
      fen: board.fen(),
      fenBefore,
      grid: board.board(),
      san: applied.san,
      uci: `${applied.from}${applied.to}${applied.promotion || ''}`,
      color: applied.color,
      from: applied.from,
      to: applied.to,
      evalText: m.evalAfterText || '—',
      grade: m.grade || null,
      bestSan: m.bestSan || null,
      bestArrow,
    });
  }

  return frames;
}

/**
 * Computes SVG arrow line + arrowhead geometry inside an 800x800 viewBox covering the 8x8 board.
 */
export function buildArrowOverlaySvg(fromSq, toSq, orientation = 'w') {
  if (!fromSq || !toSq || fromSq === toSq) return '';

  const f = squareToGrid(fromSq, orientation);
  const t = squareToGrid(toSq, orientation);

  const x1 = f.col * 100 + 50;
  const y1 = f.row * 100 + 50;
  const x2 = t.col * 100 + 50;
  const y2 = t.row * 100 + 50;

  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;

  // Shorten slightly at start and leave room for arrowhead tip at destination
  const sx = x1 + ux * 16;
  const sy = y1 + uy * 16;
  const ex = x2 - ux * 26;
  const ey = y2 - uy * 26;

  // Perpendicular vector for arrowhead wings
  const px = -uy;
  const py = ux;
  const tipX = x2 - ux * 4;
  const tipY = y2 - uy * 4;
  const w1x = ex + px * 17;
  const w1y = ey + py * 17;
  const w2x = ex - px * 17;
  const w2y = ey - py * 17;

  return `
    <svg class="replay-arrow-layer" viewBox="0 0 800 800" aria-hidden="true">
      <line x1="${sx.toFixed(1)}" y1="${sy.toFixed(1)}" x2="${ex.toFixed(1)}" y2="${ey.toFixed(1)}"
        stroke="rgba(129, 182, 76, 0.88)" stroke-width="15" stroke-linecap="round" />
      <polygon points="${tipX.toFixed(1)},${tipY.toFixed(1)} ${w1x.toFixed(1)},${w1y.toFixed(1)} ${w2x.toFixed(1)},${w2y.toFixed(1)}"
        fill="rgba(129, 182, 76, 0.94)" />
    </svg>
  `;
}

/**
 * Renders the complete classic Chess.com 8x8 Mini Replay Board HTML for a given timeline frame.
 */
export function renderReplayBoardHtml(frame, { orientation = 'w', showBestArrow = true } = {}) {
  if (!frame) return '';

  // Map algebraic square -> piece from frame.grid (row 0 = rank 8, col 0 = file a)
  const pieceAt = {};
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = frame.grid[r][c];
      if (p) {
        pieceAt[`${FILES[c]}${8 - r}`] = p;
      }
    }
  }

  const cells = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const sq = gridToSquare(row, col, orientation);
      const fileIdx = FILES.indexOf(sq[0]);
      const rankNum = parseInt(sq[1], 10);
      const isLight = (fileIdx + rankNum) % 2 === 1;
      const isHighlight = sq === frame.from || sq === frame.to;

      const classes = [
        'rb-sq',
        isLight ? 'rb-light' : 'rb-dark',
        isHighlight ? 'rb-hl' : '',
      ]
        .filter(Boolean)
        .join(' ');

      const rankLabel = col === 0 ? `<span class="rb-coord rb-rank">${sq[1]}</span>` : '';
      const fileLabel = row === 7 ? `<span class="rb-coord rb-file">${sq[0]}</span>` : '';
      const pieceHtml = pieceAt[sq] ? `<span class="rb-piece">${getPieceSvg(pieceAt[sq])}</span>` : '';

      // Show classic Chess.com circular grade badge on the destination square!
      let badgeHtml = '';
      if (sq === frame.to && frame.grade && ['brilliant', 'great', 'inaccuracy', 'mistake', 'blunder'].includes(frame.grade.code)) {
        const sym = frame.grade.symbol || '!';
        badgeHtml = `<span class="rb-grade-badge ${frame.grade.code}" title="${frame.grade.label}">${sym}</span>`;
      }

      cells.push(`<div class="${classes}" data-sq="${sq}">${rankLabel}${fileLabel}${pieceHtml}${badgeHtml}</div>`);
    }
  }

  const arrowHtml =
    showBestArrow && frame.bestArrow
      ? buildArrowOverlaySvg(frame.bestArrow.from, frame.bestArrow.to, orientation)
      : '';

  return `<div class="replay-board-grid">${cells.join('')}${arrowHtml}</div>`;
}
