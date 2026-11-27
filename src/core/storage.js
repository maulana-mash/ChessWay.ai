// Local Study Archive (localStorage) & Standard Annotated PGN Exporter for ChessWay.ai

import { summarizeGameStudy } from './analysis.js';

const STORAGE_KEY = 'chessway_ai_study_archive_v1';

/**
 * Generates standard Annotated PGN with [%eval ...] comments and mistake corrections.
 */
export function buildAnnotatedPgn({
  moves = [],
  playerColor = 'w',
  botName = 'Chess.com Bot',
  dateIso = new Date().toISOString(),
  result = '*',
}) {
  const d = new Date(dateIso);
  const pgnDate = `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
  const whiteName = playerColor === 'w' ? 'Player (Kamu)' : botName;
  const blackName = playerColor === 'b' ? 'Player (Kamu)' : botName;

  const headers = [
    `[Event "ChessWay.ai Bot Training"]`,
    `[Site "Local Browser Vision"]`,
    `[Date "${pgnDate}"]`,
    `[White "${whiteName.replace(/"/g, "'")}"]`,
    `[Black "${blackName.replace(/"/g, "'")}"]`,
    `[Result "${result}"]`,
  ];

  const tokens = [];
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    const moveNum = Math.floor(i / 2) + 1;
    if (i % 2 === 0) {
      tokens.push(`${moveNum}.`);
    }

    const sym = m.grade?.symbol || '';
    tokens.push(`${m.san}${sym}`);

    const commentParts = [];
    if (m.evalAfterText) {
      commentParts.push(`[%eval ${m.evalAfterText}]`);
    }
    if (m.grade && ['brilliant', 'great', 'inaccuracy', 'mistake', 'blunder'].includes(m.grade.code)) {
      const cleanNote = (m.grade.note || '').replace(/[{}]/g, '');
      commentParts.push(`${m.grade.label}: ${cleanNote}`);
    }
    if (commentParts.length > 0) {
      tokens.push(`{ ${commentParts.join(' ')} }`);
    }
  }

  tokens.push(result);
  return `${headers.join('\n')}\n\n${tokens.join(' ')}\n`;
}

export function loadSavedGames(storage = globalThis.localStorage) {
  if (!storage) return [];
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveGameToArchive(
  { botName = 'Chess.com Bot', playerColor = 'w', moves = [], result = '*', existingId = null, startFen = null },
  storage = globalThis.localStorage
) {
  const nowIso = new Date().toISOString();
  const summary = summarizeGameStudy(moves, playerColor);
  const pgn = buildAnnotatedPgn({ moves, playerColor, botName, dateIso: nowIso, result });

  const record = {
    id: existingId || `cw_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    savedAt: nowIso,
    botName: botName.trim() || 'Chess.com Bot',
    playerColor,
    startFen: startFen || moves[0]?.fenBefore || null,
    result,
    accuracy: summary.accuracy,
    counts: summary.counts,
    totalPlies: summary.totalPlies,
    moves: moves.map((m) => ({
      ply: m.ply,
      san: m.san,
      uci: m.uci,
      color: m.color,
      evalBeforeText: m.evalBeforeText,
      evalAfterText: m.evalAfterText,
      bestSan: m.bestSan || null,
      grade: m.grade || null,
    })),
    pgn,
  };

  if (storage) {
    const list = loadSavedGames(storage);
    const idx = list.findIndex((g) => g.id === record.id);
    if (idx >= 0) {
      list[idx] = record;
    } else {
      list.unshift(record);
    }
    // Keep most recent 60 training games cleanly within localStorage limits
    storage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, 60)));
  }

  return record;
}

export function deleteGameFromArchive(id, storage = globalThis.localStorage) {
  if (!storage) return [];
  const next = loadSavedGames(storage).filter((g) => g.id !== id);
  storage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}

export function downloadTextFile(filename, content) {
  const blob = new Blob([content], { type: 'application/x-chess-pgn;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
