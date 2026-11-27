import { Chess } from 'chess.js';
import { ICONS } from './core/icons.js';
import {
  FILES,
  analyzeFrameForMove,
  calibrateFromStartingBoard,
  computeBoardFingerprint,
  extractBoardDescriptors,
  fingerprintDiff,
  isStockfishSafeFen,
  smartResyncFromFrame,
} from './core/vision.js';
import {
  buildRecommendations,
  cpToWinPct,
  formatEval,
  gradePlayedMove,
  summarizeGameStudy,
  uciToMoveObj,
} from './core/analysis.js';
import { StockfishController } from './core/engine.js';
import {
  buildAnnotatedPgn,
  deleteGameFromArchive,
  downloadTextFile,
  loadSavedGames,
  saveGameToArchive,
} from './core/storage.js';
import { FloatingCoachPiP, isDocumentPiPSupported } from './core/pip.js';
import { buildReplayTimeline, renderReplayBoardHtml } from './core/replay.js';

// --- DOM References ---
const $ = (id) => document.getElementById(id);

const els = {
  enginePill: $('engine-status-pill'),
  engineText: $('engine-status-text'),
  btnSideW: $('btn-side-w'),
  btnSideB: $('btn-side-b'),
  selectDepth: $('select-depth'),
  btnPip: $('btn-pip'),
  btnPipLabel: $('btn-pip-label'),
  btnRestorePip: $('btn-restore-pip'),
  pipPlaceholder: $('pip-placeholder'),
  coachHome: $('coach-home'),
  coachPanel: $('coach-panel'),

  step1: $('step-1'),
  step2: $('step-2'),
  step3: $('step-3'),
  btnCapture: $('btn-capture'),
  btnCaptureLabel: $('btn-capture-label'),
  btnCalibrate: $('btn-calibrate'),
  btnRefreshVision: $('btn-refresh-vision'),
  btnRefreshCoach: $('btn-refresh-coach'),
  refreshVisionIcon: $('refresh-vision-icon'),
  refreshCoachIcon: $('refresh-coach-icon'),
  btnToggleTrack: $('btn-toggle-track'),
  btnTrackLabel: $('btn-track-label'),
  trackIcon: $('track-icon'),

  video: $('capture-video'),
  canvas: $('vision-canvas'),
  canvasEmpty: $('canvas-empty'),
  canvasOverlayBar: $('canvas-overlay-bar'),
  chkSquareLock: $('chk-square-lock'),
  roiCoordsText: $('roi-coords-text'),
  visionStatusText: $('vision-status-text'),
  calibrationConfText: $('calibration-conf-text'),
  lastDetectText: $('last-detect-text'),

  manualForm: $('manual-move-form'),
  inputManualMove: $('input-manual-move'),
  btnUndo: $('btn-undo'),
  btnReset: $('btn-reset'),
  fenForm: $('fen-form'),
  inputFen: $('input-fen'),

  evalScoreText: $('eval-score-text'),
  evalVerdictText: $('eval-verdict-text'),
  evalBarWhite: $('eval-bar-white'),
  turnPill: $('turn-pill'),
  depthIndicator: $('depth-indicator'),

  verdictBanner: $('verdict-banner'),
  verdictBadge: $('verdict-badge'),
  verdictTitle: $('verdict-title'),
  verdictDesc: $('verdict-desc'),

  recSectionTitle: $('rec-section-title'),
  recPlyLabel: $('rec-ply-label'),
  recList: $('rec-list'),

  historyCountBadge: $('history-count-badge'),
  archiveCountBadge: $('archive-count-badge'),
  statAccuracy: $('stat-accuracy'),
  statBrilliant: $('stat-brilliant'),
  statBest: $('stat-best'),
  statInaccuracy: $('stat-inaccuracy'),
  statMistake: $('stat-mistake'),
  statBlunder: $('stat-blunder'),
  keyMomentsBox: $('key-moments-box'),
  keyMomentsList: $('key-moments-list'),
  inputBotName: $('input-bot-name'),
  btnSaveGame: $('btn-save-game'),
  btnReplayCurrent: $('btn-replay-current'),
  btnCopyPgn: $('btn-copy-pgn'),
  btnDownloadPgn: $('btn-download-pgn'),
  moveLog: $('move-log'),
  archiveList: $('archive-list'),
  replayStudio: $('replay-studio'),
  replayTitle: $('replay-title'),
  replayMeta: $('replay-meta'),
  replayBoardHost: $('replay-board-host'),
  btnReplayClose: $('btn-replay-close'),
  btnReplayFirst: $('btn-replay-first'),
  btnReplayPrev: $('btn-replay-prev'),
  btnReplayPlay: $('btn-replay-play'),
  btnReplayNext: $('btn-replay-next'),
  btnReplayLast: $('btn-replay-last'),
  btnReplayFlip: $('btn-replay-flip'),
  replayScrubber: $('replay-scrubber'),
  replayPlyCounter: $('replay-ply-counter'),
  replayMoveLabel: $('replay-move-label'),
  replayGradeChip: $('replay-grade-chip'),
  replayEvalText: $('replay-eval-text'),
  replayMoveNote: $('replay-move-note'),
  btnReplayAnalyze: $('btn-replay-analyze'),
  replayJumps: $('replay-jumps'),
  replayJumpsList: $('replay-jumps-list'),
  replayMovesGrid: $('replay-moves-grid'),
  toast: $('toast'),
};

// Mount pure inline SVG icons
function mountIcons() {
  const map = {
    'brand-icon': ICONS.logo,
    'shield-icon': ICONS.shield,
    'pip-icon': ICONS.pip,
    'capture-icon': ICONS.screen,
    'calibrate-icon': ICONS.calibrate,
    'refresh-vision-icon': ICONS.refresh,
    'refresh-coach-icon': ICONS.refresh,
    'track-icon': ICONS.pause,
    'empty-screen-icon': ICONS.screen,
    'send-icon': ICONS.send,
    'undo-icon': ICONS.undo,
    'reset-icon': ICONS.reset,
    'tab-coach-icon': ICONS.spark,
    'tab-history-icon': ICONS.history,
    'tab-archive-icon': ICONS.save,
    'save-icon': ICONS.save,
    'replay-current-icon': ICONS.play,
    'copy-icon': ICONS.copy,
    'download-icon': ICONS.download,
    'replay-close-icon': ICONS.close,
    'btn-replay-first': ICONS.skipStart,
    'btn-replay-prev': ICONS.stepBack,
    'btn-replay-play': ICONS.play,
    'btn-replay-next': ICONS.stepForward,
    'btn-replay-last': ICONS.skipEnd,
    'btn-replay-flip': ICONS.flip,
  };
  for (const [id, svg] of Object.entries(map)) {
    const node = $(id);
    if (node) node.innerHTML = svg;
  }
}

// --- Application State ---
const state = {
  chess: new Chess(),
  startFen: new Chess().fen(),
  playerColor: 'w',
  activeTab: 'coach',
  activeGameId: null,
  moveHistory: [], // [{ ply, san, uci, color, fenBefore, fenAfter, evalBeforeWhiteCp, evalBeforeText, evalAfterWhiteCp, evalAfterText, bestRecBefore, secondRecBefore, grade }]
  lastAnalysisByFen: new Map(), // fen -> { recs, topWhiteCp, topEvalText, depth }
  currentRecs: [],
  currentEvalWhiteCp: 0,
  currentEvalText: '+0.00',
  currentDepth: 0,

  // Mini-Board Replay Studio
  replay: {
    active: false,
    title: '',
    playerColor: 'w',
    orientation: 'w',
    frames: [],
    index: 0,
    autoTimer: null,
  },

  // Screen capture & Vision
  stream: null,
  previewRaf: null,
  trackTimer: null,
  isTracking: false,
  roiVideo: null, // { x, y, width, height } in native video pixels
  dragStart: null,
  dragCurrent: null,
  videoDrawBox: { x: 0, y: 0, width: 960, height: 540, scale: 1 },
  calibration: null,
  lastFingerprint: null,
  motionDetected: false,
  stableTicks: 0,
  lastMoveDetectTs: 0,
  highlightMoveSquares: null, // { from, to, ts }

  toastTimer: null,
};

const engine = new StockfishController('/engine/stockfish-19-lite-single.js');
engine.onCrashRecover = (reason) => {
  showToast(reason);
  els.recList.innerHTML = `<div class="rec-skeleton">Engine dimulai ulang — klik Refresh untuk menganalisis ulang posisi.</div>`;
};
const previewCtx = els.canvas.getContext('2d');
const ROI_CAPTURE_SIZE = 512;
const ROI_LOCAL_BOX = { x: 0, y: 0, width: ROI_CAPTURE_SIZE, height: ROI_CAPTURE_SIZE };
const offscreenCanvas = document.createElement('canvas');
offscreenCanvas.width = ROI_CAPTURE_SIZE;
offscreenCanvas.height = ROI_CAPTURE_SIZE;
const offscreenCtx = offscreenCanvas.getContext('2d', { willReadFrequently: true });

const pipController = new FloatingCoachPiP({
  panelEl: els.coachPanel,
  homeParentEl: els.coachHome,
  onStateChange: (isOpen, pipWin) => {
    els.pipPlaceholder.hidden = !isOpen;
    els.btnPipLabel.textContent = isOpen ? 'Tutup Melayang' : 'Panel Melayang';
    if (isOpen && pipWin) {
      pipWin.addEventListener('keydown', handleGlobalShortcut);
    }
  },
});

// --- Utility Helpers ---
function showToast(message) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 3000);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function updateStepIndicators() {
  const hasStream = Boolean(state.stream);
  const hasRoi = Boolean(state.roiVideo && state.roiVideo.width >= 64);
  const hasCal = Boolean(state.calibration);

  els.step1.className = `step-chip ${hasStream ? 'done' : 'active'}`;
  els.step2.className = `step-chip ${hasRoi ? 'done' : hasStream ? 'active' : ''}`;
  els.step3.className = `step-chip ${hasCal ? 'done' : hasRoi ? 'active' : ''}`;

  els.btnCalibrate.disabled = !(hasStream && hasRoi);
  els.btnRefreshVision.disabled = !(hasStream && hasCal);
  els.btnToggleTrack.disabled = !(hasStream && hasCal);
}

function getGameResultToken() {
  if (state.chess.isCheckmate()) {
    return state.chess.turn() === 'w' ? '0-1' : '1-0';
  }
  if (state.chess.isDraw()) return '1/2-1/2';
  return '*';
}

// --- Engine Analysis Pipeline ---
async function initEngine() {
  try {
    await engine.init();
    els.enginePill.classList.add('ready');
    els.engineText.textContent = 'Stockfish 19 Siap';
    analyzeCurrentPosition();
  } catch (err) {
    els.enginePill.classList.add('error');
    els.engineText.textContent = 'Gagal memuat engine';
    showToast(`Stockfish error: ${err.message}`);
  }
}

function analyzeCurrentPosition() {
  const fen = state.chess.fen();
  renderTurnAndHeader();

  if (state.chess.isGameOver()) {
    engine.stop();
    state.currentRecs = [];
    renderGameOverState();
    return;
  }

  if (!isStockfishSafeFen(Chess, fen)) {
    engine.stop();
    state.currentRecs = [];
    els.recList.innerHTML = `<div class="rec-skeleton">Posisi papan belum valid untuk dianalisis. Cek orientasi Putih/Hitam atau klik <strong>Kalibrasi Posisi Awal</strong>.</div>`;
    return;
  }

  els.recList.innerHTML = `<div class="rec-skeleton">Menghitung langkah terbaik &amp; prediksi lawan (Stockfish 19)...</div>`;

  const prevEval = state.currentEvalWhiteCp;
  const turn = state.chess.turn();
  const prevMoverCp = turn === 'w' ? prevEval : -prevEval;

  engine.analyze(fen, {
    depth: Number(els.selectDepth.value) || 16,
    onProgress: (result) => {
      if (!result || result.fen !== state.chess.fen()) return;
      handleEngineUpdate(result, prevMoverCp);
    },
  });
}

function handleEngineUpdate(result, prevMoverCp) {
  const recs = buildRecommendations(result.fen, result.lines, state.playerColor, prevMoverCp);
  if (recs.length === 0) return;

  const top = recs[0];
  state.currentRecs = recs;
  state.currentEvalWhiteCp = top.whiteCp;
  state.currentEvalText = top.evalText;
  state.currentDepth = result.depth;

  state.lastAnalysisByFen.set(result.fen, {
    recs,
    topWhiteCp: top.whiteCp,
    topEvalText: top.evalText,
    depth: result.depth,
  });

  // Grade the most recently played move once we get reliable depth (>= 11 or done)
  if (state.moveHistory.length > 0 && (result.depth >= 11 || result.done)) {
    const lastMove = state.moveHistory[state.moveHistory.length - 1];
    if (lastMove && lastMove.fenAfter === result.fen) {
      lastMove.evalAfterWhiteCp = top.whiteCp;
      lastMove.evalAfterText = top.evalText;
      lastMove.grade = gradePlayedMove({
        fenBefore: lastMove.fenBefore,
        playedUci: lastMove.uci,
        bestRecBefore: lastMove.bestRecBefore,
        secondRecBefore: lastMove.secondRecBefore,
        evalWhiteBeforeCp: lastMove.evalBeforeWhiteCp,
        evalWhiteAfterCp: top.whiteCp,
        moverColor: lastMove.color,
      });
      renderVerdictBanner(lastMove);
      renderHistoryTab();
    }
  }

  renderEvalBar(top);
  renderRecommendations(recs);
}

// --- Applying Moves (from Vision, Manual Input, or Clicking Recommendation) ---
function applyChessMove(moveInput, source = 'manual') {
  const fenBefore = state.chess.fen();
  const cachedBefore = state.lastAnalysisByFen.get(fenBefore);
  const bestRecBefore = cachedBefore?.recs?.[0] || state.currentRecs[0] || null;
  const secondRecBefore = cachedBefore?.recs?.[1] || state.currentRecs[1] || null;
  const evalBeforeWhiteCp = cachedBefore?.topWhiteCp ?? state.currentEvalWhiteCp;
  const evalBeforeText = cachedBefore?.topEvalText ?? state.currentEvalText;

  let applied;
  try {
    applied = state.chess.move(moveInput);
  } catch {
    return null;
  }
  if (!applied) return null;

  const uci = `${applied.from}${applied.to}${applied.promotion || ''}`;
  const entry = {
    ply: state.moveHistory.length + 1,
    san: applied.san,
    uci,
    from: applied.from,
    to: applied.to,
    color: applied.color,
    source,
    fenBefore,
    fenAfter: state.chess.fen(),
    evalBeforeWhiteCp,
    evalBeforeText,
    evalAfterWhiteCp: evalBeforeWhiteCp,
    evalAfterText: evalBeforeText,
    bestRecBefore,
    secondRecBefore,
    bestSan: bestRecBefore?.san || null,
    grade: null,
  };

  state.moveHistory.push(entry);
  state.highlightMoveSquares = { from: applied.from, to: applied.to, ts: Date.now() };
  els.lastDetectText.textContent = `${entry.ply}. ${applied.san} (${source === 'vision' ? 'Vision' : 'Manual'})`;

  // Show immediate provisional feedback while Stockfish refines the grade
  renderProvisionalVerdict(entry);
  renderHistoryTab();
  return entry;
}

function undoLastMove() {
  if (state.moveHistory.length === 0) {
    showToast('Belum ada langkah untuk dibatalkan.');
    return;
  }
  state.chess.undo();
  state.moveHistory.pop();
  state.highlightMoveSquares = null;

  if (state.moveHistory.length > 0) {
    renderVerdictBanner(state.moveHistory[state.moveHistory.length - 1]);
  } else {
    resetVerdictBanner();
  }

  renderHistoryTab();
  analyzeCurrentPosition();
  showToast('1 langkah terakhir dibatalkan.');
}

function resetGame(customFen = null) {
  if (customFen && !isStockfishSafeFen(Chess, customFen)) {
    showToast('FEN tidak valid atau tidak legal untuk Stockfish (cek jumlah raja/pion & status skak).');
    return false;
  }
  try {
    state.chess = customFen ? new Chess(customFen) : new Chess();
  } catch {
    showToast('Format FEN tidak valid. Periksa kembali string FEN.');
    return false;
  }

  state.startFen = state.chess.fen();
  state.activeGameId = null;
  state.moveHistory = [];
  state.currentRecs = [];
  state.currentEvalWhiteCp = 0;
  state.currentEvalText = '+0.00';
  state.highlightMoveSquares = null;
  state.lastFingerprint = null;
  state.motionDetected = false;
  state.stableTicks = 0;
  els.lastDetectText.textContent = customFen ? 'FEN Kustom' : 'Posisi Awal';

  resetVerdictBanner();
  renderHistoryTab();
  analyzeCurrentPosition();
  return true;
}

// --- Rendering UI ---
function renderTurnAndHeader() {
  const turn = state.chess.turn();
  const isPlayerTurn = turn === state.playerColor;
  const sideLabel = turn === 'w' ? 'Putih' : 'Hitam';
  els.turnPill.textContent = isPlayerTurn ? `Giliran: Kamu (${sideLabel})` : `Giliran: Bot (${sideLabel})`;
  els.turnPill.className = `turn-pill turn-pill-btn ${isPlayerTurn ? 'your-turn' : ''}`;

  els.recSectionTitle.textContent = isPlayerTurn
    ? 'Saran Terbaik & Prediksi Balasan Bot'
    : 'Prediksi Ancaman Bot & Rencana Balasanmu';

  const moveNum = Math.floor(state.moveHistory.length / 2) + 1;
  els.recPlyLabel.textContent = `Langkah #${moveNum}`;
}

function renderEvalBar(topRec) {
  els.evalScoreText.textContent = topRec.evalText;
  els.depthIndicator.textContent = `Depth ${state.currentDepth}`;

  const whiteWinPct = topRec.scoreType === 'mate'
    ? (topRec.whiteVal >= 0 ? 100 : 0)
    : cpToWinPct(topRec.whiteCp);
  els.evalBarWhite.style.width = `${Math.max(4, Math.min(96, whiteWinPct)).toFixed(1)}%`;

  const playerSign = state.playerColor === 'w' ? 1 : -1;
  const playerCp = topRec.whiteCp * playerSign;
  let verdict = 'Posisi Seimbang';
  if (topRec.scoreType === 'mate') {
    const playerMating = (topRec.whiteVal >= 0 && state.playerColor === 'w') || (topRec.whiteVal < 0 && state.playerColor === 'b');
    verdict = playerMating
      ? `Skakmat paksa untukmu (#${Math.abs(topRec.whiteVal)})`
      : `Waspada skakmat bot (#${Math.abs(topRec.whiteVal)})`;
  } else if (playerCp >= 300) {
    verdict = 'Kamu Unggul Telak';
  } else if (playerCp >= 110) {
    verdict = 'Kamu Unggul';
  } else if (playerCp >= 40) {
    verdict = 'Kamu Sedikit Unggul';
  } else if (playerCp <= -300) {
    verdict = 'Bot Unggul Telak';
  } else if (playerCp <= -110) {
    verdict = 'Bot Unggul';
  } else if (playerCp <= -40) {
    verdict = 'Bot Sedikit Unggul';
  }
  els.evalVerdictText.textContent = verdict;
}

function resetVerdictBanner() {
  els.verdictBanner.className = 'verdict-banner neutral';
  els.verdictBadge.textContent = 'SIAP';
  els.verdictTitle.textContent = 'Menunggu langkah pertama';
  els.verdictDesc.textContent = 'Stockfish 19 siap memandu. Mulai main lawan bot di layar atau gunakan input manual.';
}

function renderProvisionalVerdict(move) {
  const actor = move.color === state.playerColor ? 'Langkahmu' : 'Langkah Bot';
  els.verdictBanner.className = 'verdict-banner neutral';
  els.verdictBadge.textContent = 'CEK';
  els.verdictTitle.textContent = `${actor}: ${move.san}`;
  els.verdictDesc.textContent = 'Mengevaluasi dampak langkah dengan Stockfish 19...';
}

function renderVerdictBanner(move) {
  if (!move || !move.grade) return;
  const actor = move.color === state.playerColor ? 'Langkahmu' : 'Langkah Bot';
  const g = move.grade;

  els.verdictBanner.className = `verdict-banner ${g.code}`;
  els.verdictBadge.textContent = g.symbol ? `${g.label.toUpperCase()} ${g.symbol}` : g.label.toUpperCase();
  els.verdictTitle.textContent = `${actor} ${move.san}${g.symbol} (${move.evalAfterText})`;

  if (move.color !== state.playerColor && (g.code === 'blunder' || g.code === 'mistake')) {
    els.verdictDesc.textContent = `Bot baru saja ${g.label.toLowerCase()}! Peluang bagus untuk menghukum kesalahan bot — cek saran #1 di bawah.`;
  } else {
    els.verdictDesc.textContent = g.note;
  }
}

function renderGameOverState() {
  let title = 'Permainan Selesai';
  let desc = 'Simpan sesi ini di tab Riwayat untuk analisis ulang atau ekspor file PGN.';
  if (state.chess.isCheckmate()) {
    const winner = state.chess.turn() === 'w' ? 'Hitam' : 'Putih';
    const playerWon = (state.chess.turn() !== state.playerColor);
    title = playerWon ? `Skakmat! Kamu Menang (${winner})` : `Skakmat — Bot Menang (${winner})`;
  } else if (state.chess.isStalemate()) {
    title = 'Seri (Stalemate)';
  } else if (state.chess.isDraw()) {
    title = 'Seri (Draw)';
  }

  els.verdictBanner.className = 'verdict-banner best';
  els.verdictBadge.textContent = 'SELESAI';
  els.verdictTitle.textContent = title;
  els.verdictDesc.textContent = desc;
  els.recList.innerHTML = `<div class="rec-skeleton">${escapeHtml(title)}. Buka tab <strong>Riwayat</strong> untuk melihat skor akurasi, momen kritis, dan ekspor PGN.</div>`;
}

function renderRecommendations(recs) {
  const html = recs
    .map((rec) => {
      const cardClass = [
        'rec-card',
        rec.rank === 1 ? 'rank-1' : '',
        rec.isBrilliant ? 'is-brilliant' : '',
        rec.isGreat ? 'is-great' : '',
      ]
        .filter(Boolean)
        .join(' ');

      const stepsHtml = rec.steps
        .map((st, idx) => {
          const arrow = idx > 0 ? `<span class="pv-arrow">${ICONS.arrowRight}</span>` : '';
          const stepCls = st.isPlayer ? 'pv-step player-step' : 'pv-step bot-step';
          return `${arrow}<span class="${stepCls}"><span class="pv-role">${escapeHtml(st.role)}</span><span class="pv-san">${escapeHtml(st.san)}</span></span>`;
        })
        .join('');

      const sparkBadge = rec.isBrilliant ? ICONS.spark : '';
      return `
        <article class="${cardClass}">
          <div class="rec-top">
            <div class="rec-move-head">
              <span class="rec-san">${escapeHtml(rec.san)}${rec.isBrilliant ? '!!' : rec.isGreat ? '!' : ''}</span>
              <span class="rec-tag ${rec.badgeCode}">${sparkBadge}${escapeHtml(rec.tag)}</span>
            </div>
            <div class="rec-right">
              <span class="rec-eval">${escapeHtml(rec.evalText)}</span>
              <button class="btn-apply-rec" type="button" data-apply-uci="${escapeHtml(rec.uci)}" title="Simulasikan atau terapkan langkah ini di papan tracker">
                Terapkan
              </button>
            </div>
          </div>
          <p class="rec-motif">${escapeHtml(rec.motif)}</p>
          <div class="pv-chain">${stepsHtml}</div>
        </article>
      `;
    })
    .join('');

  els.recList.innerHTML = html;
}

function renderHistoryTab() {
  const moves = state.moveHistory;
  els.historyCountBadge.textContent = String(moves.length);

  const summary = summarizeGameStudy(moves, state.playerColor);
  els.statAccuracy.textContent = summary.accuracy !== null ? `${summary.accuracy}%` : '—';
  els.statBrilliant.textContent = String(summary.counts.brilliant);
  els.statBest.textContent = String(summary.counts.best + summary.counts.great + summary.counts.good);
  els.statInaccuracy.textContent = String(summary.counts.inaccuracy);
  els.statMistake.textContent = String(summary.counts.mistake);
  els.statBlunder.textContent = String(summary.counts.blunder);

  // Key Moments (classic Chess.com medallion + concise summary)
  if (summary.keyMoments.length > 0) {
    els.keyMomentsBox.hidden = false;
    els.keyMomentsList.innerHTML = summary.keyMoments
      .map((m) => {
        const moveNo = Math.ceil(m.ply / 2);
        const actor = m.color === state.playerColor ? 'Kamu' : 'Bot';
        const symHtml = m.grade.symbol
          ? escapeHtml(m.grade.symbol)
          : `<svg viewBox="0 0 24 24" width="10" height="10" fill="currentColor" aria-hidden="true"><polygon points="12 2 15.1 8.3 22 9.3 17 14.1 18.2 21 12 17.7 5.8 21 7 14.1 2 9.3 8.9 8.3 12 2"/></svg>`;
        return `<div class="key-moment-item"><span class="grade-dot ${m.grade.code}" aria-hidden="true">${symHtml}</span><div><strong>#${moveNo} (${actor}) ${escapeHtml(m.san)}${escapeHtml(m.grade.symbol)}</strong> — ${escapeHtml(m.grade.note)}</div></div>`;
      })
      .join('');
  } else {
    els.keyMomentsBox.hidden = true;
    els.keyMomentsList.innerHTML = '';
  }

  if (moves.length === 0) {
    els.moveLog.innerHTML = `<div class="empty-list">Belum ada langkah tercatat. Mulai main untuk merekam riwayat otomatis.</div>`;
    return;
  }

  // Render newest moves at top? Actually chronological order with auto-scroll bottom feels natural for chess PGN!
  els.moveLog.innerHTML = moves
    .map((m) => {
      const moveNo = Math.ceil(m.ply / 2);
      const prefix = m.color === 'w' ? `${moveNo}.` : `${moveNo}...`;
      const actor = m.color === state.playerColor ? 'Kamu' : 'Bot';
      const gradeHtml = m.grade
        ? `<span class="grade-chip ${m.grade.code}">${escapeHtml(m.grade.label)}${m.grade.symbol ? ' ' + escapeHtml(m.grade.symbol) : ''}</span>`
        : `<span class="mono-subtle">...</span>`;
      const noteHtml = m.grade?.note ? `<div class="move-note">${escapeHtml(m.grade.note)}</div>` : '';

      return `
        <div class="move-row">
          <div class="move-row-top">
            <div class="move-row-left">
              <span class="move-num">${prefix}</span>
              <span class="move-san">${escapeHtml(m.san)}</span>
              <span class="move-actor">${actor}</span>
              ${gradeHtml}
            </div>
            <span class="mono-subtle">${escapeHtml(m.evalAfterText || '—')}</span>
          </div>
          ${noteHtml}
        </div>
      `;
    })
    .join('');
}

function renderArchiveTab() {
  const games = loadSavedGames();
  els.archiveCountBadge.textContent = String(games.length);

  if (games.length === 0) {
    els.archiveList.innerHTML = `<div class="empty-list">Belum ada sesi latihan tersimpan. Klik "Simpan" di tab Riwayat setelah selesai main.</div>`;
    return;
  }

  els.archiveList.innerHTML = games
    .map((g) => {
      const dateStr = new Date(g.savedAt).toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
      const sideStr = g.playerColor === 'w' ? 'Putih' : 'Hitam';
      const accStr = g.accuracy !== null && g.accuracy !== undefined ? `${g.accuracy}%` : '—';
      const c = g.counts || {};

      return `
        <article class="archive-card" data-archive-id="${escapeHtml(g.id)}">
          <div class="archive-card-head">
            <div>
              <div class="archive-title">vs ${escapeHtml(g.botName)}</div>
              <div class="archive-meta">${escapeHtml(dateStr)} · Kamu: ${sideStr} · ${g.totalPlies} ply</div>
            </div>
            <button class="btn btn-danger-ghost" type="button" data-archive-delete="${escapeHtml(g.id)}" title="Hapus arsip ini">
              ${ICONS.trash}
            </button>
          </div>
          <div class="archive-stats">
            <span class="count-pill best">Akurasi <strong class="mono">${accStr}</strong></span>
            <span class="count-pill brilliant">!! <strong class="mono">${c.brilliant || 0}</strong></span>
            <span class="count-pill mistake">? <strong class="mono">${c.mistake || 0}</strong></span>
            <span class="count-pill blunder">?? <strong class="mono">${c.blunder || 0}</strong></span>
          </div>
          <div class="archive-actions">
            <button class="btn btn-primary btn-sm" type="button" data-archive-replay="${escapeHtml(g.id)}">Putar Ulang</button>
            <button class="btn btn-secondary btn-sm" type="button" data-archive-copy="${escapeHtml(g.id)}">Copy PGN</button>
            <button class="btn btn-secondary btn-sm" type="button" data-archive-download="${escapeHtml(g.id)}">.PGN</button>
          </div>
        </article>
      `;
    })
    .join('');
}

// --- Inline Mini-Board Replay Studio ---
function switchCoachTab(target) {
  state.activeTab = target;
  els.coachPanel.querySelectorAll('.tab-btn').forEach((btn) => {
    const active = btn.dataset.tab === target;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  els.coachPanel.querySelectorAll('.tab-pane').forEach((pane) => {
    pane.classList.toggle('active', pane.id === `pane-${target}`);
  });
  if (target === 'archive') {
    renderArchiveTab();
  } else {
    stopReplayAutoPlay();
  }
}

function stopReplayAutoPlay() {
  if (state.replay.autoTimer) {
    clearInterval(state.replay.autoTimer);
    state.replay.autoTimer = null;
  }
  if (els.btnReplayPlay) {
    els.btnReplayPlay.innerHTML = ICONS.play;
    els.btnReplayPlay.setAttribute('aria-label', 'Putar otomatis');
  }
}

function openReplayStudio({ title, playerColor = 'w', accuracy = null, moves = [], startFen = null }) {
  if (!moves || moves.length === 0) {
    showToast('Belum ada langkah untuk diputar ulang.');
    return;
  }

  stopReplayAutoPlay();
  const frames = buildReplayTimeline(moves, startFen);
  if (frames.length <= 1) {
    showToast('Riwayat langkah tidak bisa direkonstruksi untuk replay.');
    return;
  }

  state.replay = {
    active: true,
    title: title || 'Sesi Latihan',
    playerColor,
    orientation: playerColor,
    frames,
    index: 0,
    autoTimer: null,
  };

  const sideStr = playerColor === 'w' ? 'Putih' : 'Hitam';
  const accStr = accuracy !== null && accuracy !== undefined ? ` · Akurasi ${accuracy}%` : '';
  els.replayTitle.textContent = title;
  els.replayMeta.textContent = `Kamu: ${sideStr} · ${frames.length - 1} ply${accStr}`;

  // Configure accessible range scrubber
  const maxPly = frames.length - 1;
  els.replayScrubber.min = '0';
  els.replayScrubber.max = String(maxPly);
  els.replayScrubber.style.setProperty('--attr-min', '0');
  els.replayScrubber.style.setProperty('--attr-max', String(maxPly));

  renderReplayKeyJumps(frames);
  renderReplayMovesGrid(frames);

  els.archiveList.hidden = true;
  els.replayStudio.hidden = false;

  switchCoachTab('archive');
  const archiveScroll = els.replayStudio.closest('.pane-scroll');
  if (archiveScroll) archiveScroll.scrollTop = 0;
  setReplayIndex(0);
}

function closeReplayStudio() {
  stopReplayAutoPlay();
  state.replay.active = false;
  els.replayStudio.hidden = true;
  els.archiveList.hidden = false;
}

function renderReplayKeyJumps(frames) {
  const highlights = frames.filter(
    (f) => f.ply > 0 && f.grade && ['brilliant', 'blunder', 'mistake'].includes(f.grade.code)
  );
  if (highlights.length === 0) {
    els.replayJumps.hidden = true;
    els.replayJumpsList.innerHTML = '';
    return;
  }
  els.replayJumps.hidden = false;
  els.replayJumpsList.innerHTML = highlights
    .slice(0, 6)
    .map((f) => {
      const sym = f.grade.symbol || '';
      return `<button class="jump-chip ${f.grade.code}" type="button" data-replay-ply="${f.ply}">#${f.moveNum} ${escapeHtml(f.san)}${escapeHtml(sym)}</button>`;
    })
    .join('');
}

function renderReplayMovesGrid(frames) {
  const movesOnly = frames.slice(1);
  const rowsHtml = [];

  for (let i = 0; i < movesOnly.length; i += 2) {
    const moveNum = Math.floor(i / 2) + 1;
    const whiteFrame = movesOnly[i];
    const blackFrame = movesOnly[i + 1] || null;

    const renderCell = (f) => {
      if (!f) return `<span class="rm-empty"></span>`;
      const sym = f.grade?.symbol
        ? `<span class="rm-sym ${f.grade.code}">${escapeHtml(f.grade.symbol)}</span>`
        : '';
      return `<button class="rm-btn" type="button" data-replay-ply="${f.ply}"><span>${escapeHtml(f.san)}</span>${sym}</button>`;
    };

    rowsHtml.push(`<span class="rm-num">${moveNum}.</span>${renderCell(whiteFrame)}${renderCell(blackFrame)}`);
  }

  els.replayMovesGrid.innerHTML = rowsHtml.join('');
}

function setReplayIndex(nextIndex) {
  const { frames, orientation } = state.replay;
  if (!frames || frames.length === 0) return;

  const clamped = Math.max(0, Math.min(frames.length - 1, nextIndex));
  state.replay.index = clamped;
  const frame = frames[clamped];
  const maxPly = frames.length - 1;

  // Render classic 8x8 mini-board with SVG Staunton pieces, highlight, grade badge & best-move arrow
  els.replayBoardHost.innerHTML = renderReplayBoardHtml(frame, {
    orientation,
    showBestArrow: true,
  });

  // Sync accessible native range slider & CSS custom property
  els.replayScrubber.value = String(clamped);
  els.replayScrubber.style.setProperty('--control-value', String(clamped));
  els.replayPlyCounter.textContent = `${clamped} / ${maxPly}`;

  if (clamped === 0) {
    els.replayScrubber.setAttribute('aria-valuetext', 'Posisi awal');
    els.replayMoveLabel.textContent = 'Posisi Awal';
    els.replayGradeChip.hidden = true;
    els.replayEvalText.textContent = '+0.00';
    els.replayMoveNote.textContent =
      'Tekan tombol Maju, Spasi (Auto-Play), atau klik notasi langkah untuk mulai memutar ulang.';
  } else {
    const prefix = frame.color === 'w' ? `${frame.moveNum}.` : `${frame.moveNum}...`;
    const actor = frame.color === state.replay.playerColor ? 'Kamu' : 'Bot';
    const labelStr = `${prefix} ${frame.san} (${actor})`;
    els.replayScrubber.setAttribute('aria-valuetext', `Langkah ${clamped} dari ${maxPly}: ${labelStr}`);
    els.replayMoveLabel.textContent = labelStr;
    els.replayEvalText.textContent = frame.evalText || '—';

    if (frame.grade) {
      els.replayGradeChip.hidden = false;
      els.replayGradeChip.className = `grade-chip ${frame.grade.code}`;
      els.replayGradeChip.textContent = `${frame.grade.label}${frame.grade.symbol ? ' ' + frame.grade.symbol : ''}`;
    } else {
      els.replayGradeChip.hidden = true;
    }

    const baseNote = frame.grade?.note || 'Langkah tercatat pada sesi latihan.';
    const arrowHint = frame.bestArrow
      ? ` Panah hijau menunjukkan langkah terbaik Stockfish (${frame.bestArrow.san}).`
      : '';
    els.replayMoveNote.textContent = `${baseNote}${arrowHint}`;
  }

  // Highlight active move in the clickable 2-column scoresheet & scroll ONLY inside the scoresheet box
  els.replayMovesGrid.querySelectorAll('.rm-btn').forEach((btn) => {
    const active = Number(btn.dataset.replayPly) === clamped;
    btn.classList.toggle('active', active);
    if (active) {
      const box = els.replayMovesGrid;
      const top = btn.offsetTop;
      const bottom = top + btn.offsetHeight;
      if (top < box.scrollTop) {
        box.scrollTop = top;
      } else if (bottom > box.scrollTop + box.clientHeight) {
        box.scrollTop = bottom - box.clientHeight;
      }
    }
  });
}

function toggleReplayAutoPlay() {
  if (!state.replay.active) return;
  if (state.replay.autoTimer) {
    stopReplayAutoPlay();
    return;
  }

  // Restart from ply 0 if already at the last move
  if (state.replay.index >= state.replay.frames.length - 1) {
    setReplayIndex(0);
  }

  els.btnReplayPlay.innerHTML = ICONS.pause;
  els.btnReplayPlay.setAttribute('aria-label', 'Jeda putar otomatis');

  state.replay.autoTimer = setInterval(() => {
    if (!state.replay.active || state.replay.index >= state.replay.frames.length - 1) {
      stopReplayAutoPlay();
      return;
    }
    setReplayIndex(state.replay.index + 1);
  }, 850);
}

// --- Screen Capture & Interactive 8x8 ROI Calibration Canvas ---
async function toggleScreenCapture() {
  if (state.stream) {
    stopScreenCapture();
    return;
  }

  if (!navigator.mediaDevices?.getDisplayMedia) {
    showToast('Browser tidak mendukung tangkapan layar getDisplayMedia().');
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        cursor: 'never',
        frameRate: { ideal: 15, max: 30 },
      },
      audio: false,
    });

    state.stream = stream;
    els.video.srcObject = stream;
    await els.video.play();

    const [track] = stream.getVideoTracks();
    track.addEventListener('ended', () => stopScreenCapture());

    els.canvasEmpty.hidden = true;
    els.canvasOverlayBar.hidden = false;
    els.btnCaptureLabel.textContent = 'Hentikan Layar';
    els.visionStatusText.textContent = 'Layar tertangkap — tarik kotak 8x8 di papan';

    startPreviewRenderLoop();
    updateStepIndicators();
  } catch (err) {
    if (err.name !== 'AbortError' && err.name !== 'NotAllowedError') {
      showToast(`Gagal menangkap layar: ${err.message}`);
    }
  }
}

function stopScreenCapture() {
  stopTrackingLoop();
  if (state.previewRaf) {
    cancelAnimationFrame(state.previewRaf);
    state.previewRaf = null;
  }
  if (state.stream) {
    for (const t of state.stream.getTracks()) t.stop();
    state.stream = null;
  }
  els.video.srcObject = null;
  els.canvasEmpty.hidden = false;
  els.canvasOverlayBar.hidden = true;
  els.btnCaptureLabel.textContent = 'Tangkap Layar';
  els.visionStatusText.textContent = 'Tangkapan layar dihentikan';
  updateStepIndicators();
}

function computeVideoDrawBox() {
  const vw = els.video.videoWidth || 1280;
  const vh = els.video.videoHeight || 720;
  const cw = els.canvas.width;
  const ch = els.canvas.height;

  const scale = Math.min(cw / vw, ch / vh);
  const drawW = vw * scale;
  const drawH = vh * scale;
  const drawX = (cw - drawW) / 2;
  const drawY = (ch - drawH) / 2;

  state.videoDrawBox = { x: drawX, y: drawY, width: drawW, height: drawH, scale, vw, vh };
}

function canvasPointToVideoPoint(clientX, clientY) {
  const rect = els.canvas.getBoundingClientRect();
  const cx = ((clientX - rect.left) / rect.width) * els.canvas.width;
  const cy = ((clientY - rect.top) / rect.height) * els.canvas.height;
  const box = state.videoDrawBox;
  const vx = Math.max(0, Math.min(box.vw, (cx - box.x) / box.scale));
  const vy = Math.max(0, Math.min(box.vh, (cy - box.y) / box.scale));
  return { x: vx, y: vy };
}

function videoRoiToCanvasRect(roi) {
  const box = state.videoDrawBox;
  return {
    x: box.x + roi.x * box.scale,
    y: box.y + roi.y * box.scale,
    width: roi.width * box.scale,
    height: roi.height * box.scale,
  };
}

function buildRectFromDrag(start, curr, lockSquare) {
  let dx = curr.x - start.x;
  let dy = curr.y - start.y;
  if (lockSquare) {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    dx = dx >= 0 ? side : -side;
    dy = dy >= 0 ? side : -side;
  }
  const x = Math.min(start.x, start.x + dx);
  const y = Math.min(start.y, start.y + dy);
  const width = Math.abs(dx);
  const height = Math.abs(dy);
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  };
}

function startPreviewRenderLoop() {
  const render = () => {
    if (!state.stream) return;
    if (els.video.readyState >= 2) {
      computeVideoDrawBox();
      const b = state.videoDrawBox;
      previewCtx.fillStyle = '#1e1c1a';
      previewCtx.fillRect(0, 0, els.canvas.width, els.canvas.height);
      previewCtx.drawImage(els.video, b.x, b.y, b.width, b.height);

      // Draw active ROI or live drag box with 8x8 alignment grid
      const activeRoi =
        state.dragStart && state.dragCurrent
          ? buildRectFromDrag(state.dragStart, state.dragCurrent, els.chkSquareLock.checked)
          : state.roiVideo;

      if (activeRoi && activeRoi.width >= 16 && activeRoi.height >= 16) {
        drawBoardGridOverlay(activeRoi);
      }
    }
    state.previewRaf = requestAnimationFrame(render);
  };
  state.previewRaf = requestAnimationFrame(render);
}

function drawBoardGridOverlay(roi) {
  const r = videoRoiToCanvasRect(roi);
  const sqW = r.width / 8;
  const sqH = r.height / 8;

  // Highlight last detected move squares briefly (for 2.2s)
  if (state.highlightMoveSquares && Date.now() - state.highlightMoveSquares.ts < 2200) {
    const drawSqFill = (sq, color) => {
      const fileIdx = FILES.indexOf(sq[0]);
      const rankNum = parseInt(sq[1], 10);
      const row = state.playerColor === 'w' ? 8 - rankNum : rankNum - 1;
      const col = state.playerColor === 'w' ? fileIdx : 7 - fileIdx;
      previewCtx.fillStyle = color;
      previewCtx.fillRect(r.x + col * sqW, r.y + row * sqH, sqW, sqH);
    };
    drawSqFill(state.highlightMoveSquares.from, 'rgba(246, 246, 105, 0.34)');
    drawSqFill(state.highlightMoveSquares.to, 'rgba(129, 182, 76, 0.42)');
  }

  // Crisp 8x8 alignment lines (Classic Chess.com Tournament Green & Warm Amber)
  previewCtx.strokeStyle = state.calibration ? 'rgba(129, 182, 76, 0.65)' : 'rgba(238, 238, 210, 0.72)';
  previewCtx.lineWidth = 1;
  previewCtx.beginPath();
  for (let i = 1; i < 8; i++) {
    previewCtx.moveTo(r.x + i * sqW, r.y);
    previewCtx.lineTo(r.x + i * sqW, r.y + r.height);
    previewCtx.moveTo(r.x, r.y + i * sqH);
    previewCtx.lineTo(r.x + r.width, r.y + i * sqH);
  }
  previewCtx.stroke();

  // Outer frame
  previewCtx.strokeStyle = state.calibration ? '#81b64c' : '#c99b52';
  previewCtx.lineWidth = 2;
  previewCtx.strokeRect(r.x, r.y, r.width, r.height);

  // Corner rank/file labels so user verifies board orientation visually
  previewCtx.font = '600 11px JetBrains Mono, monospace';
  previewCtx.fillStyle = '#eeeed2';
  for (let i = 0; i < 8; i++) {
    const fileLabel = state.playerColor === 'w' ? FILES[i] : FILES[7 - i];
    const rankLabel = state.playerColor === 'w' ? String(8 - i) : String(i + 1);
    previewCtx.fillText(fileLabel, r.x + i * sqW + sqW * 0.42, r.y + r.height + 13);
    previewCtx.fillText(rankLabel, Math.max(4, r.x - 13), r.y + i * sqH + sqH * 0.58);
  }
}

/**
 * Crops ONLY the board ROI directly from the live video into a compact 512x512 canvas.
 * ~8x faster than reading the entire 1920x1080 screen frame!
 */
function captureBoardRoiRgba(videoRoi) {
  const vw = els.video.videoWidth;
  const vh = els.video.videoHeight;
  if (!vw || !vh || !videoRoi || videoRoi.width < 16 || videoRoi.height < 16) return null;

  offscreenCtx.drawImage(
    els.video,
    videoRoi.x,
    videoRoi.y,
    videoRoi.width,
    videoRoi.height,
    0,
    0,
    ROI_CAPTURE_SIZE,
    ROI_CAPTURE_SIZE
  );
  const img = offscreenCtx.getImageData(0, 0, ROI_CAPTURE_SIZE, ROI_CAPTURE_SIZE);
  return { data: img.data, width: ROI_CAPTURE_SIZE, height: ROI_CAPTURE_SIZE };
}

function calibrateBoardNow() {
  if (!state.stream || !state.roiVideo) {
    showToast('Tangkap layar dan tandai kotak papan 8x8 terlebih dahulu.');
    return;
  }
  const frame = captureBoardRoiRgba(state.roiVideo);
  if (!frame) return;

  const cal = calibrateFromStartingBoard(
    frame.data,
    frame.width,
    frame.height,
    ROI_LOCAL_BOX,
    state.playerColor
  );
  cal.videoRoi = { ...state.roiVideo };

  state.calibration = cal;
  state.lastFingerprint = null;
  state.motionDetected = false;
  state.stableTicks = 0;

  // Reset chess game to starting position to stay synchronized with starting board
  resetGame();

  els.calibrationConfText.textContent = `${cal.quality.confidence}% (edge ${cal.quality.edgeSeparation})`;
  if (cal.quality.ok) {
    els.visionStatusText.textContent = 'Kalibrasi sukses — Memantau gerakan aktif';
    showToast(`Kalibrasi 1-klik berhasil (${cal.quality.confidence}%). Pemantauan otomatis aktif!`);
  } else {
    els.visionStatusText.textContent = 'Kalibrasi lemah — pastikan posisi awal pas di kotak 8x8';
    showToast('Sinyal kalibrasi agak lemah. Pastikan papan sedang di posisi awal dan pas 8x8.');
  }

  startTrackingLoop();
  updateStepIndicators();
}

function startTrackingLoop() {
  stopTrackingLoop();
  state.isTracking = true;
  els.btnTrackLabel.textContent = 'Jeda Pantau';
  els.trackIcon.innerHTML = ICONS.pause;

  state.trackTimer = setInterval(() => {
    if (!state.isTracking || !state.stream || !state.calibration) return;
    if (els.video.readyState < 2 || state.chess.isGameOver()) return;

    const frame = captureBoardRoiRgba(state.calibration.videoRoi || state.roiVideo);
    if (!frame) return;

    const descriptors = extractBoardDescriptors(
      frame.data,
      frame.width,
      frame.height,
      state.calibration.roi,
      state.calibration.orientation
    );
    const fp = computeBoardFingerprint(descriptors);

    if (!state.lastFingerprint) {
      state.lastFingerprint = fp;
      return;
    }

    const diff = fingerprintDiff(state.lastFingerprint, fp);
    state.lastFingerprint = fp;

    // Motion debounce: wait for board animation to settle before running move matcher
    if (diff > 1.35) {
      state.motionDetected = true;
      state.stableTicks = 0;
      els.visionStatusText.textContent = 'Gerakan terdeteksi — menunggu stabil...';
      return;
    }

    if (state.motionDetected || Date.now() - state.lastMoveDetectTs > 1500) {
      state.stableTicks++;
      // Wait 1 quiet tick (~220ms) after motion ends, or periodic sweep every 1.5s
      if (state.motionDetected && state.stableTicks < 1) return;

      const { match } = analyzeFrameForMove(
        state.chess,
        frame.data,
        frame.width,
        frame.height,
        state.calibration
      );

      if (match && match.moves.length > 0) {
        state.motionDetected = false;
        state.stableTicks = 0;
        state.lastMoveDetectTs = Date.now();

        for (const mv of match.moves) {
          applyChessMove({ from: mv.from, to: mv.to, promotion: mv.promotion }, 'vision');
        }
        analyzeCurrentPosition();
        els.visionStatusText.textContent = `Terdeteksi (${match.confidence}%) — Memantau...`;
      } else if (state.motionDetected && state.stableTicks >= 3) {
        state.motionDetected = false;
        els.visionStatusText.textContent = 'Memantau papan aktif...';
      }
    }
  }, 220);
}

function stopTrackingLoop() {
  state.isTracking = false;
  if (state.trackTimer) {
    clearInterval(state.trackTimer);
    state.trackTimer = null;
  }
  els.btnTrackLabel.textContent = 'Lanjut Pantau';
  els.trackIcon.innerHTML = ICONS.play;
}

function triggerRefreshSpin() {
  for (const el of [els.refreshVisionIcon, els.refreshCoachIcon]) {
    if (!el) continue;
    el.classList.remove('is-spinning');
    void el.offsetWidth;
    el.classList.add('is-spinning');
  }
}

/**
 * Manual Smart Board Refresh:
 * Forces an immediate screen rescan (catching 1-2 missed moves, Takeback, New Game, or 3+ move Hard Resync)
 * AND forces Stockfish 19 WASM to re-evaluate & display fresh recommendations immediately.
 */
function forceBoardRefresh() {
  triggerRefreshSpin();

  // If screen capture + calibration is active, rescan live frame first!
  if (state.stream && state.calibration && els.video.readyState >= 2) {
    const frame = captureBoardRoiRgba(state.calibration.videoRoi || state.roiVideo);
    if (frame) {
      const res = smartResyncFromFrame(
        state.chess,
        frame.data,
        frame.width,
        frame.height,
        state.calibration,
        { recentHistory: state.moveHistory }
      );

      state.lastFingerprint = computeBoardFingerprint(res.descriptors);
      state.motionDetected = false;
      state.stableTicks = 0;
      state.lastMoveDetectTs = Date.now();

      if (res.status === 'caught_up' && res.moves.length > 0) {
        const sans = [];
        for (const mv of res.moves) {
          const applied = applyChessMove({ from: mv.from, to: mv.to, promotion: mv.promotion }, 'vision');
          if (applied) sans.push(applied.san);
        }
        els.visionStatusText.textContent = `Refresh sukses — menyusul ${sans.join(', ')}`;
        showToast(`Berhasil menyusul ${sans.length} langkah: ${sans.join(' → ')}`);
        analyzeCurrentPosition();
        return;
      }

      if (res.status === 'takeback') {
        for (let i = 0; i < res.undoCount; i++) {
          if (state.moveHistory.length > 0) {
            state.chess.undo();
            state.moveHistory.pop();
          }
        }
        state.highlightMoveSquares = null;
        if (state.moveHistory.length > 0) {
          renderVerdictBanner(state.moveHistory[state.moveHistory.length - 1]);
        } else {
          resetVerdictBanner();
        }
        renderHistoryTab();
        els.visionStatusText.textContent = `Takeback terdeteksi — mundur ${res.undoCount} langkah`;
        showToast(`Takeback terdeteksi! Mundur ${res.undoCount} langkah & analisis diperbarui.`);
        analyzeCurrentPosition();
        return;
      }

      if (res.status === 'reset_startpos') {
        resetGame();
        els.visionStatusText.textContent = 'Papan awal baru terdeteksi — di-reset otomatis';
        showToast('Game baru / posisi awal terdeteksi — papan di-reset otomatis.');
        return;
      }

      if (res.status === 'hard_resync' && res.fen) {
        state.chess = new Chess(res.fen);
        state.lastAnalysisByFen.delete(res.fen);
        state.highlightMoveSquares = null;
        els.lastDetectText.textContent = `Hard Resync (${res.changedCount} petak)`;
        els.visionStatusText.textContent = 'Papan disinkronkan penuh dari layar';
        els.verdictBanner.className = 'verdict-banner great';
        els.verdictBadge.textContent = 'RESYNC';
        els.verdictTitle.textContent = `Papan disinkronkan penuh (${res.changedCount} petak berubah)`;
        els.verdictDesc.textContent =
          'AI ketinggalan 3+ langkah lalu membaca ulang seluruh papan 8x8. Jika giliran Putih/Hitam terbalik, klik tombol Giliran di atas.';
        showToast('Papan disinkronkan penuh! Klik tombol Giliran jika giliran Putih/Hitam terbalik.');
        analyzeCurrentPosition();
        return;
      }

      if (res.status === 'unreadable') {
        els.visionStatusText.textContent = 'Papan belum terbaca bersih — cek posisi kotak 8x8';
        showToast('Papan kurang terbaca bersih (terlalu banyak perubahan/ikon). Pastikan kotak 8x8 pas atau kalibrasi ulang di posisi awal.');
        state.lastAnalysisByFen.delete(state.chess.fen());
        analyzeCurrentPosition();
        return;
      }

      // Already in sync -> force fresh Stockfish calculation anyway
      state.lastAnalysisByFen.delete(state.chess.fen());
      els.visionStatusText.textContent = 'Papan sudah sinkron — analisis diperbarui';
      showToast('Papan sudah sinkron — saran Stockfish 19 disegarkan ulang.');
      analyzeCurrentPosition();
      return;
    }
  }

  // Fallback when screen capture / calibration isn't active: still refresh Stockfish analysis!
  state.lastAnalysisByFen.delete(state.chess.fen());
  showToast('Analisis Stockfish 19 disegarkan ulang.');
  analyzeCurrentPosition();
}

/**
 * Allows 1-click turn correction (White <-> Black) if a hard 64-square resync inferred the wrong turn.
 */
function flipCurrentTurn() {
  const parts = state.chess.fen().split(' ');
  const nextTurn = parts[1] === 'w' ? 'b' : 'w';
  parts[1] = nextTurn;
  parts[3] = '-'; // clear en passant on manual turn flip
  const nextFen = parts.join(' ');
  try {
    const flipped = new Chess(nextFen);
    state.chess = flipped;
    state.lastAnalysisByFen.delete(nextFen);
    renderTurnAndHeader();
    analyzeCurrentPosition();
    showToast(`Giliran diubah ke ${nextTurn === 'w' ? 'Putih' : 'Hitam'} — analisis diperbarui.`);
  } catch {
    showToast('Tidak bisa membalik giliran saat Raja sedang dalam posisi skak.');
  }
}

function handleGlobalShortcut(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = e.target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;

  if (state.replay.active && state.activeTab === 'archive') {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      stopReplayAutoPlay();
      setReplayIndex(state.replay.index - 1);
      return;
    }
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      stopReplayAutoPlay();
      setReplayIndex(state.replay.index + 1);
      return;
    }
    if (e.key === 'Home') {
      e.preventDefault();
      stopReplayAutoPlay();
      setReplayIndex(0);
      return;
    }
    if (e.key === 'End') {
      e.preventDefault();
      stopReplayAutoPlay();
      setReplayIndex(state.replay.frames.length - 1);
      return;
    }
    if (e.key === ' ' && tag !== 'BUTTON') {
      e.preventDefault();
      toggleReplayAutoPlay();
      return;
    }
  }

  if (e.key === 'r' || e.key === 'R') {
    e.preventDefault();
    forceBoardRefresh();
  }
}

// --- Event Listeners ---
function bindEvents() {
  // Side / Orientation toggle
  const setSide = (side) => {
    state.playerColor = side;
    els.btnSideW.classList.toggle('active', side === 'w');
    els.btnSideB.classList.toggle('active', side === 'b');
    if (state.calibration) {
      state.calibration.orientation = side;
    }
    renderTurnAndHeader();
    if (state.currentRecs.length > 0) {
      const cached = state.lastAnalysisByFen.get(state.chess.fen());
      if (cached) {
        const rebuilt = buildRecommendations(
          state.chess.fen(),
          cached.recs.map((r) => ({
            depth: r.depth,
            multipv: r.rank,
            scoreType: r.scoreType,
            scoreVal: r.scoreVal,
            moverCp: r.moverCp,
            pvUci: r.pvUci,
          })),
          state.playerColor
        );
        state.currentRecs = rebuilt;
        renderRecommendations(rebuilt);
        renderEvalBar(rebuilt[0]);
      }
    }
    renderHistoryTab();
  };

  els.btnSideW.addEventListener('click', () => setSide('w'));
  els.btnSideB.addEventListener('click', () => setSide('b'));

  els.selectDepth.addEventListener('change', () => {
    engine.setDepth(Number(els.selectDepth.value));
    analyzeCurrentPosition();
  });

  // Document PiP Floating Coach Panel
  els.btnPip.addEventListener('click', async () => {
    if (!isDocumentPiPSupported()) {
      showToast('Gunakan Chrome/Edge desktop terbaru untuk fitur Panel Melayang (PiP).');
      return;
    }
    try {
      await pipController.toggle();
    } catch (err) {
      showToast(err.message);
    }
  });
  els.btnRestorePip.addEventListener('click', () => pipController.close());

  // Screen capture & calibration controls
  els.btnCapture.addEventListener('click', toggleScreenCapture);
  els.btnCalibrate.addEventListener('click', calibrateBoardNow);
  els.btnRefreshVision.addEventListener('click', forceBoardRefresh);
  els.btnRefreshCoach.addEventListener('click', forceBoardRefresh);
  els.turnPill.addEventListener('click', flipCurrentTurn);
  window.addEventListener('keydown', handleGlobalShortcut);
  els.btnToggleTrack.addEventListener('click', () => {
    if (state.isTracking) {
      stopTrackingLoop();
      els.visionStatusText.textContent = 'Pemantauan dijeda';
    } else if (state.calibration && state.stream) {
      startTrackingLoop();
      els.visionStatusText.textContent = 'Pemantauan dilanjutkan...';
    }
  });

  // Canvas drag-to-select ROI
  els.canvas.addEventListener('pointerdown', (e) => {
    if (!state.stream) return;
    els.canvas.setPointerCapture(e.pointerId);
    state.dragStart = canvasPointToVideoPoint(e.clientX, e.clientY);
    state.dragCurrent = state.dragStart;
  });

  els.canvas.addEventListener('pointermove', (e) => {
    if (!state.dragStart) return;
    state.dragCurrent = canvasPointToVideoPoint(e.clientX, e.clientY);
  });

  els.canvas.addEventListener('pointerup', (e) => {
    if (!state.dragStart) return;
    const endPt = canvasPointToVideoPoint(e.clientX, e.clientY);
    const rect = buildRectFromDrag(state.dragStart, endPt, els.chkSquareLock.checked);
    state.dragStart = null;
    state.dragCurrent = null;

    if (rect.width >= 64 && rect.height >= 64) {
      state.roiVideo = rect;
      state.calibration = null;
      stopTrackingLoop();
      els.roiCoordsText.textContent = `Papan: ${rect.width}x${rect.height} px @ (${rect.x}, ${rect.y})`;
      els.visionStatusText.textContent = 'Kotak 8x8 ditandai — klik Kalibrasi Posisi Awal';
      updateStepIndicators();
    }
  });

  // Manual move input (supports SAN like 'Nf3' & UCI like 'g1f3')
  els.manualForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = els.inputManualMove.value.trim();
    if (!raw) return;

    let applied = applyChessMove(raw, 'manual');
    if (!applied && /^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(raw)) {
      applied = applyChessMove(uciToMoveObj(raw.toLowerCase()), 'manual');
    }

    if (!applied) {
      showToast(`Langkah "${raw}" tidak legal pada posisi ini.`);
      return;
    }

    els.inputManualMove.value = '';
    analyzeCurrentPosition();
  });

  els.btnUndo.addEventListener('click', undoLastMove);
  els.btnReset.addEventListener('click', () => {
    resetGame();
    showToast('Permainan di-reset ke posisi awal.');
  });

  // Custom FEN Loader
  els.fenForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const fen = els.inputFen.value.trim();
    if (!fen) return;
    if (resetGame(fen)) {
      els.inputFen.value = '';
      showToast('Posisi FEN berhasil dimuat untuk analisis.');
    }
  });

  // Panel Tabs & Delegated Clicks (works inside both main document and PiP window!)
  els.coachPanel.addEventListener('click', async (e) => {
    const tabBtn = e.target.closest('.tab-btn');
    if (tabBtn) {
      switchCoachTab(tabBtn.dataset.tab);
      return;
    }

    // Apply recommended move directly from a recommendation card
    const applyBtn = e.target.closest('[data-apply-uci]');
    if (applyBtn) {
      const uci = applyBtn.dataset.applyUci;
      if (applyChessMove(uciToMoveObj(uci), 'manual')) {
        analyzeCurrentPosition();
      }
      return;
    }

    // Jump to specific ply inside Replay Studio (from scoresheet or Key Moment chip)
    const plyBtn = e.target.closest('[data-replay-ply]');
    if (plyBtn && state.replay.active) {
      stopReplayAutoPlay();
      setReplayIndex(Number(plyBtn.dataset.replayPly));
      return;
    }

    // Archive item actions
    const replayArchBtn = e.target.closest('[data-archive-replay]');
    if (replayArchBtn) {
      const g = loadSavedGames().find((x) => x.id === replayArchBtn.dataset.archiveReplay);
      if (g) {
        openReplayStudio({
          title: `vs ${g.botName}`,
          playerColor: g.playerColor || 'w',
          accuracy: g.accuracy,
          moves: g.moves || [],
          startFen: g.startFen || null,
        });
      }
      return;
    }

    const delBtn = e.target.closest('[data-archive-delete]');
    if (delBtn) {
      deleteGameFromArchive(delBtn.dataset.archiveDelete);
      renderArchiveTab();
      showToast('Sesi dihapus dari arsip.');
      return;
    }

    const copyArchBtn = e.target.closest('[data-archive-copy]');
    if (copyArchBtn) {
      const g = loadSavedGames().find((x) => x.id === copyArchBtn.dataset.archiveCopy);
      if (g) {
        await copyToClipboard(g.pgn);
        showToast(`PGN "${g.botName}" disalin ke clipboard.`);
      }
      return;
    }

    const dlArchBtn = e.target.closest('[data-archive-download]');
    if (dlArchBtn) {
      const g = loadSavedGames().find((x) => x.id === dlArchBtn.dataset.archiveDownload);
      if (g) {
        const safeName = g.botName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        downloadTextFile(`chessway-${safeName}.pgn`, g.pgn);
        showToast('File .pgn berhasil diunduh.');
      }
    }
  });

  // Save, Replay & Export Current Game
  els.btnSaveGame.addEventListener('click', () => {
    if (state.moveHistory.length === 0) {
      showToast('Belum ada langkah untuk disimpan.');
      return;
    }
    const saved = saveGameToArchive({
      botName: els.inputBotName.value,
      playerColor: state.playerColor,
      moves: state.moveHistory,
      result: getGameResultToken(),
      existingId: state.activeGameId,
      startFen: state.startFen,
    });
    state.activeGameId = saved.id;
    renderArchiveTab();
    showToast(`Sesi disimpan ke Arsip Belajar (Akurasi ${saved.accuracy ?? '—'}%).`);
  });

  els.btnReplayCurrent.addEventListener('click', () => {
    if (state.moveHistory.length === 0) {
      showToast('Belum ada langkah pada sesi ini untuk diputar ulang.');
      return;
    }
    const summary = summarizeGameStudy(state.moveHistory, state.playerColor);
    openReplayStudio({
      title: `Sesi Aktif · vs ${els.inputBotName.value.trim() || 'Chess.com Bot'}`,
      playerColor: state.playerColor,
      accuracy: summary.accuracy,
      moves: state.moveHistory,
      startFen: state.startFen,
    });
  });

  // Replay Studio Controls
  els.btnReplayClose.addEventListener('click', closeReplayStudio);
  els.btnReplayFirst.addEventListener('click', () => {
    stopReplayAutoPlay();
    setReplayIndex(0);
  });
  els.btnReplayPrev.addEventListener('click', () => {
    stopReplayAutoPlay();
    setReplayIndex(state.replay.index - 1);
  });
  els.btnReplayPlay.addEventListener('click', toggleReplayAutoPlay);
  els.btnReplayNext.addEventListener('click', () => {
    stopReplayAutoPlay();
    setReplayIndex(state.replay.index + 1);
  });
  els.btnReplayLast.addEventListener('click', () => {
    stopReplayAutoPlay();
    setReplayIndex(state.replay.frames.length - 1);
  });
  els.btnReplayFlip.addEventListener('click', () => {
    if (!state.replay.active) return;
    state.replay.orientation = state.replay.orientation === 'w' ? 'b' : 'w';
    setReplayIndex(state.replay.index);
  });
  els.replayScrubber.addEventListener('input', () => {
    stopReplayAutoPlay();
    setReplayIndex(Number(els.replayScrubber.value));
  });
  els.btnReplayAnalyze.addEventListener('click', () => {
    const frame = state.replay.frames[state.replay.index];
    if (!frame) return;
    stopReplayAutoPlay();
    if (resetGame(frame.fen)) {
      switchCoachTab('coach');
      showToast(`Posisi ply #${frame.ply} dimuat ke Stockfish 19 untuk dibedah!`);
    }
  });

  els.btnCopyPgn.addEventListener('click', async () => {
    if (state.moveHistory.length === 0) {
      showToast('Belum ada langkah untuk disalin.');
      return;
    }
    const pgn = buildAnnotatedPgn({
      moves: state.moveHistory,
      playerColor: state.playerColor,
      botName: els.inputBotName.value,
      result: getGameResultToken(),
    });
    await copyToClipboard(pgn);
    showToast('PGN ber-anotasi disalin ke clipboard.');
  });

  els.btnDownloadPgn.addEventListener('click', () => {
    if (state.moveHistory.length === 0) {
      showToast('Belum ada langkah untuk diunduh.');
      return;
    }
    const pgn = buildAnnotatedPgn({
      moves: state.moveHistory,
      playerColor: state.playerColor,
      botName: els.inputBotName.value,
      result: getGameResultToken(),
    });
    const stamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(`chessway-training-${stamp}.pgn`, pgn);
    showToast('File PGN ber-anotasi berhasil diunduh.');
  });
}

async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}

// --- Boot ---
mountIcons();
bindEvents();
renderTurnAndHeader();
renderHistoryTab();
renderArchiveTab();
updateStepIndicators();
initEngine();
