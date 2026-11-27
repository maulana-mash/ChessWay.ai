// ChessWay.ai Analysis Core
// - Parses Stockfish UCI MultiPV lines
// - Builds human-readable move suggestions + predicted opponent replies + follow-ups
// - Genuine Brilliant (!!) sacrifice detector using chess.js material/exchange verification
// - Move quality grading, Win% accuracy calculation, and Key Moments extraction

import { Chess } from 'chess.js';

export const PIECE_VALUES = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

export const PIECE_NAMES_ID = {
  p: 'Pion',
  n: 'Kuda',
  b: 'Gajah',
  r: 'Benteng',
  q: 'Menteri',
  k: 'Raja',
};

const MATE_CP_BASE = 10000;

/**
 * Parses a Stockfish UCI `info ...` line.
 * Returns null if the line doesn't contain score + pv.
 */
export function parseUciInfoLine(line) {
  if (!line || !line.startsWith('info ') || !line.includes(' pv ')) return null;
  if (line.includes('upperbound') || line.includes('lowerbound')) return null;

  const depthMatch = line.match(/\bdepth (\d+)/);
  const multipvMatch = line.match(/\bmultipv (\d+)/);
  const scoreMatch = line.match(/\bscore (cp|mate) (-?\d+)/);
  const pvMatch = line.match(/\bpv (.+)$/);

  if (!depthMatch || !scoreMatch || !pvMatch) return null;

  const depth = parseInt(depthMatch[1], 10);
  const multipv = multipvMatch ? parseInt(multipvMatch[1], 10) : 1;
  const scoreType = scoreMatch[1];
  const scoreVal = parseInt(scoreMatch[2], 10);
  const pvUci = pvMatch[1].trim().split(/\s+/).filter(Boolean);

  // Numeric score from side-to-move perspective (for sorting & math)
  let moverCp;
  if (scoreType === 'mate') {
    const sign = scoreVal >= 0 ? 1 : -1;
    moverCp = sign * (MATE_CP_BASE - Math.min(99, Math.abs(scoreVal)) * 10);
  } else {
    moverCp = scoreVal;
  }

  return {
    depth,
    multipv,
    scoreType,
    scoreVal,
    moverCp,
    pvUci,
  };
}

/**
 * Converts side-to-move score to White's perspective.
 */
export function toWhiteScore(scoreType, scoreVal, turn) {
  const factor = turn === 'w' ? 1 : -1;
  if (scoreType === 'mate') {
    const whiteMate = scoreVal * factor;
    const sign = whiteMate >= 0 ? 1 : -1;
    return {
      scoreType: 'mate',
      whiteVal: whiteMate,
      whiteCp: sign * (MATE_CP_BASE - Math.min(99, Math.abs(whiteMate)) * 10),
    };
  }
  const whiteCp = scoreVal * factor;
  return {
    scoreType: 'cp',
    whiteVal: whiteCp,
    whiteCp,
  };
}

/**
 * Formats evaluation cleanly (always from White's perspective, e.g. '+1.45', '-0.30', '#4', '-#2').
 */
export function formatEval(scoreType, whiteVal) {
  if (scoreType === 'mate') {
    return whiteVal >= 0 ? `#${Math.abs(whiteVal)}` : `-#${Math.abs(whiteVal)}`;
  }
  const pawns = whiteVal / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(2)}`;
}

/**
 * Logistic Win% probability (0..100) from a side's centipawn evaluation.
 */
export function cpToWinPct(cp) {
  const clamped = Math.max(-2000, Math.min(2000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

/**
 * Computes raw material count for a color ('w' or 'b') on a chess.js instance.
 */
export function countMaterial(chess, color) {
  let total = 0;
  for (const row of chess.board()) {
    for (const sq of row) {
      if (sq && sq.color === color) {
        total += PIECE_VALUES[sq.type] || 0;
      }
    }
  }
  return total;
}

/**
 * Parses UCI string ('e2e4', 'e7e8q') into chess.js move input.
 */
export function uciToMoveObj(uci) {
  if (!uci || uci.length < 4) return null;
  const obj = {
    from: uci.slice(0, 2),
    to: uci.slice(2, 4),
  };
  if (uci.length >= 5) {
    obj.promotion = uci[4].toLowerCase();
  }
  return obj;
}

/**
 * Converts a UCI PV chain starting from `fen` into structured SAN steps with explicit roles.
 */
export function expandPvToSteps(fen, pvUci, playerColor = 'w', maxPlies = 6) {
  const board = new Chess(fen);
  const steps = [];

  for (let i = 0; i < Math.min(maxPlies, pvUci.length); i++) {
    const parsed = uciToMoveObj(pvUci[i]);
    if (!parsed) break;
    let applied;
    try {
      applied = board.move(parsed);
    } catch {
      break;
    }
    if (!applied) break;

    const isPlayer = applied.color === playerColor;
    let role;
    if (i === 0) {
      role = isPlayer ? 'Saran Langkahmu' : 'Prediksi Bot';
    } else if (i === 1) {
      role = isPlayer ? 'Balasanmu' : 'Prediksi Balasan Bot';
    } else {
      role = isPlayer ? 'Lanjutanmu' : 'Prediksi Bot';
    }

    steps.push({
      plyOffset: i,
      uci: pvUci[i],
      san: applied.san,
      from: applied.from,
      to: applied.to,
      color: applied.color,
      piece: applied.piece,
      captured: applied.captured || null,
      isCheck: applied.san.includes('+'),
      isMate: applied.san.includes('#'),
      isPlayer,
      role,
    });
  }

  return steps;
}

/**
 * Genuine Brilliant (!!) sacrifice detector.
 * Checks if `candidateUci` sacrifices material (directly, indirectly, or along PV)
 * while maintaining a winning/saving deep Stockfish evaluation and not being already trivially won.
 */
export function detectBrilliantMove({
  fen,
  candidateUci,
  pvUci = [],
  moverCp,
  secondBestMoverCp = null,
  prevMoverCp = null,
  scoreType = 'cp',
  scoreVal = 0,
}) {
  if (!candidateUci) return { isBrilliant: false, reason: '' };

  const isForcedMateForMover = scoreType === 'mate' && scoreVal > 0;

  // Must be objectively strong (or a clutch saving sacrifice from a losing position)
  const isSavingSac = prevMoverCp !== null && prevMoverCp <= -150 && moverCp >= -45;
  const isStrongPosition = isForcedMateForMover || moverCp >= 115;
  if (!isStrongPosition && !isSavingSac) {
    return { isBrilliant: false, reason: '' };
  }

  // Do not award Brilliant if the position was already completely crushing (+6.5 or more),
  // unless it forces a direct checkmate with a sacrifice!
  if (prevMoverCp !== null && prevMoverCp >= 650 && !isForcedMateForMover) {
    return { isBrilliant: false, reason: '' };
  }

  let beforeBoard;
  try {
    beforeBoard = new Chess(fen);
  } catch {
    return { isBrilliant: false, reason: '' };
  }

  const mover = beforeBoard.turn();
  const opp = mover === 'w' ? 'b' : 'w';
  const matBeforeDiff = countMaterial(beforeBoard, mover) - countMaterial(beforeBoard, opp);

  const afterBoard = new Chess(fen);
  let move;
  try {
    move = afterBoard.move(uciToMoveObj(candidateUci));
  } catch {
    return { isBrilliant: false, reason: '' };
  }
  if (!move) return { isBrilliant: false, reason: '' };

  // Pure promotion moves are rarely "sacrifices" unless the promoted piece is immediately sacrificed
  const movedVal = PIECE_VALUES[move.promotion || move.piece] || 0;
  const capturedVal = move.captured ? PIECE_VALUES[move.captured] || 0 : 0;

  // 1) Check direct sacrifice: can opponent capture the piece we just moved for net material profit >= 2?
  const oppMoves = afterBoard.moves({ verbose: true });
  const capturesOnDest = oppMoves.filter((m) => m.to === move.to && m.captured);

  let directSacrifice = false;
  let sacPieceType = move.promotion || move.piece;
  let sacLoss = 0;

  for (const cap of capturesOnDest) {
    const oppCapVal = PIECE_VALUES[cap.piece] || 0;
    const replyBoard = new Chess(afterBoard.fen());
    replyBoard.move(cap);

    // Can we immediately recapture on move.to?
    const ourRecaptures = replyBoard.moves({ verbose: true }).filter((m) => m.to === move.to && m.captured);
    if (ourRecaptures.length === 0) {
      // Piece is completely en prise!
      const loss = movedVal - capturedVal;
      if (loss >= 2 || (isForcedMateForMover && loss >= 1)) {
        directSacrifice = true;
        sacLoss = Math.max(sacLoss, loss);
      }
    } else {
      // Even if recaptured, did opponent win higher-value piece with a cheaper attacker? (e.g. pawn takes bishop, knight takes rook)
      const netLoss = movedVal - oppCapVal - capturedVal;
      if (netLoss >= 2) {
        directSacrifice = true;
        sacLoss = Math.max(sacLoss, netLoss);
      }
    }
  }

  // 2) Check PV-confirmed / indirect sacrifice:
  // Walk PV ply 1 (opponent's best reply) and ply 2 (our reply): did our net material drop by >= 2?
  let pvSacrifice = false;
  if (pvUci.length >= 2) {
    const sim = new Chess(afterBoard.fen());
    try {
      const oppReply = sim.move(uciToMoveObj(pvUci[1]));
      if (oppReply && oppReply.captured) {
        const oppCapturedVal = PIECE_VALUES[oppReply.captured] || 0;
        const matAfterOpp = countMaterial(sim, mover) - countMaterial(sim, opp);
        let matAfterFollow = matAfterOpp;
        if (pvUci.length >= 3) {
          const ourFollow = sim.move(uciToMoveObj(pvUci[2]));
          if (ourFollow) {
            matAfterFollow = countMaterial(sim, mover) - countMaterial(sim, opp);
          }
        }
        const netMatDrop = matBeforeDiff - matAfterFollow;
        if (netMatDrop >= 2 && oppCapturedVal >= 3) {
          pvSacrifice = true;
          sacPieceType = oppReply.captured;
          sacLoss = Math.max(sacLoss, netMatDrop);
        }
      }
    } catch {
      // ignore malformed PV ply
    }
  }

  // 3) Indirect hanging piece sacrifice: we left a minor/major piece (val >= 3) completely hanging on another square
  let indirectSacrifice = false;
  if (!directSacrifice && !pvSacrifice) {
    const otherProfitableCaps = oppMoves.filter((m) => {
      if (m.to === move.to || !m.captured) return false;
      const targetVal = PIECE_VALUES[m.captured] || 0;
      if (targetVal < 3) return false;
      // Ignore if that piece was already capturable in the exact same way before our move?
      // Check if leaving it hanging still drops material >= 2 after recapture
      const replyBoard = new Chess(afterBoard.fen());
      replyBoard.move(m);
      const recaptures = replyBoard.moves({ verbose: true }).filter((r) => r.to === m.to);
      const attackerVal = PIECE_VALUES[m.piece] || 0;
      const loss = recaptures.length === 0 ? targetVal - capturedVal : targetVal - attackerVal - capturedVal;
      return loss >= 2;
    });

    if (otherProfitableCaps.length > 0) {
      // Only count indirect sac if this move is distinctively stronger than the 2nd best alternative
      const uniquenessGap = secondBestMoverCp !== null ? moverCp - secondBestMoverCp : 120;
      if (uniquenessGap >= 90 || isForcedMateForMover) {
        indirectSacrifice = true;
        sacPieceType = otherProfitableCaps[0].captured;
        sacLoss = PIECE_VALUES[sacPieceType] || 3;
      }
    }
  }

  if (!directSacrifice && !pvSacrifice && !indirectSacrifice) {
    return { isBrilliant: false, reason: '' };
  }

  // Confirm it's genuinely a sharp standout move (not easily matched by a dull move unless it's a direct/PV sac leading to big advantage/mate)
  const pieceLabel = PIECE_NAMES_ID[sacPieceType] || 'Bidak';
  let reason;
  if (isForcedMateForMover) {
    reason = `Pengorbanan ${pieceLabel} taktis yang memaksa skakmat dalam ${Math.abs(scoreVal)} langkah!`;
  } else if (isSavingSac) {
    reason = `Pengorbanan ${pieceLabel} brilian untuk menyelamatkan posisi yang tertekan!`;
  } else if (directSacrifice) {
    reason = `Pengorbanan ${pieceLabel} langsung (-${sacLoss} poin material sementara) demi serangan menentukan.`;
  } else if (pvSacrifice) {
    reason = `Pengorbanan ${pieceLabel} terhitung matang dengan kompensasi taktis besar.`;
  } else {
    reason = `Sengaja mengorbankan ${pieceLabel} untuk melancarkan ancaman balasan yang lebih mematikan.`;
  }

  return {
    isBrilliant: true,
    reason,
    sacPieceType,
    sacLoss,
  };
}

/**
 * Generates a short Indonesian tactical explanation for a candidate line.
 */
export function describeTacticalMotif(fen, line, brilliantInfo, secondLine) {
  if (brilliantInfo?.isBrilliant) {
    return brilliantInfo.reason;
  }

  const steps = line.steps || [];
  const first = steps[0];
  if (!first) return 'Menjaga inisiatif dan posisi solid.';

  if (line.scoreType === 'mate' && line.scoreVal > 0) {
    return `Memaksa skakmat dalam ${Math.abs(line.scoreVal)} langkah!`;
  }

  const parts = [];
  if (secondLine && line.moverCp - secondLine.moverCp >= 170) {
    parts.push('Langkah satu-satunya yang krusial (selisih besar dari opsi lain).');
  }

  if (first.isMate) {
    parts.push('Langsung mengakhiri permainan dengan skakmat.');
  } else if (first.isCheck && first.captured) {
    parts.push(`Skak sambil memakan ${PIECE_NAMES_ID[first.captured]} lawan untuk tempo ganda.`);
  } else if (first.isCheck) {
    parts.push('Memberikan skak untuk membatasi ruang gerak raja lawan.');
  } else if (first.captured) {
    parts.push(`Memakan ${PIECE_NAMES_ID[first.captured]} lawan dengan posisi menguntungkan.`);
  } else if (first.san === 'O-O' || first.san === 'O-O-O') {
    parts.push('Mengamankan raja lewat rokade dan mengaktifkan benteng.');
  } else {
    // Check if the move creates a fork (attacks >= 2 higher/undefended opponent pieces)
    try {
      const sim = new Chess(fen);
      const mv = sim.move(uciToMoveObj(first.uci));
      if (mv) {
        // Flip turn temporarily to inspect attacks by the moved piece
        const fenParts = sim.fen().split(' ');
        fenParts[1] = mv.color;
        fenParts[3] = '-';
        const probe = new Chess(fenParts.join(' '));
        const attacks = probe
          .moves({ square: mv.to, verbose: true })
          .filter((m) => m.captured && (PIECE_VALUES[m.captured] >= 3 || m.captured === 'k'));
        if (attacks.length >= 2) {
          parts.push(`Menciptakan garpu (fork) / serangan ganda pada ${attacks.length} target penting.`);
        }
      }
    } catch {
      // ignore if king in check prevents turn flip
    }
  }

  if (parts.length === 0) {
    const pieceName = PIECE_NAMES_ID[first.piece] || 'Bidak';
    if (line.moverCp >= 200) {
      parts.push(`Mengembangkan ${pieceName} ke ${first.to} untuk memperbesar keunggulan.`);
    } else if (line.moverCp <= -150) {
      parts.push(`Langkah pertahanan terbaik dengan ${pieceName} ke ${first.to} untuk menahan tekanan.`);
    } else {
      parts.push(`Memperbaiki koordinasi ${pieceName} ke petak ${first.to}.`);
    }
  }

  return parts.join(' ');
}

/**
 * Enriches raw Stockfish MultiPV lines into UI-ready recommendations with Brilliant detection,
 * tactical notes, and opponent prediction chains.
 */
export function buildRecommendations(fen, rawLines, playerColor = 'w', prevMoverCp = null) {
  const board = new Chess(fen);
  const turn = board.turn();

  const sorted = [...rawLines]
    .filter((l) => l && l.pvUci && l.pvUci.length > 0)
    .sort((a, b) => a.multipv - b.multipv);

  if (sorted.length === 0) return [];

  const secondBest = sorted[1] || null;

  return sorted.map((line, index) => {
    const whiteScore = toWhiteScore(line.scoreType, line.scoreVal, turn);
    const steps = expandPvToSteps(fen, line.pvUci, playerColor, 6);
    const candidateUci = line.pvUci[0];

    let brilliant = { isBrilliant: false, reason: '' };
    // Check Brilliant on rank #1 (or rank #2 if within 25cp of rank #1)
    if (index === 0 || (index === 1 && sorted[0].moverCp - line.moverCp <= 25)) {
      brilliant = detectBrilliantMove({
        fen,
        candidateUci,
        pvUci: line.pvUci,
        moverCp: line.moverCp,
        secondBestMoverCp: index === 0 && secondBest ? secondBest.moverCp : sorted[0].moverCp,
        prevMoverCp,
        scoreType: line.scoreType,
        scoreVal: line.scoreVal,
      });
    }

    const isGreat =
      !brilliant.isBrilliant &&
      index === 0 &&
      secondBest !== null &&
      line.moverCp - secondBest.moverCp >= 170;

    let tag = 'SOLID';
    let badgeCode = 'good';
    if (brilliant.isBrilliant) {
      tag = 'BRILLIANT !!';
      badgeCode = 'brilliant';
    } else if (isGreat) {
      tag = 'KRUSIAL !';
      badgeCode = 'great';
    } else if (index === 0) {
      tag = 'TERBAIK';
      badgeCode = 'best';
    } else {
      tag = `ALTERNATIF #${index + 1}`;
      badgeCode = 'alt';
    }

    const enriched = {
      rank: index + 1,
      depth: line.depth,
      uci: candidateUci,
      san: steps[0]?.san || candidateUci,
      scoreType: line.scoreType,
      scoreVal: line.scoreVal,
      moverCp: line.moverCp,
      whiteVal: whiteScore.whiteVal,
      whiteCp: whiteScore.whiteCp,
      evalText: formatEval(whiteScore.scoreType, whiteScore.whiteVal),
      pvUci: line.pvUci,
      steps,
      isBrilliant: brilliant.isBrilliant,
      isGreat,
      tag,
      badgeCode,
      motif: '',
    };

    enriched.motif = describeTacticalMotif(fen, enriched, brilliant, index === 0 ? secondBest : null);
    return enriched;
  });
}

/**
 * Grades a played move by comparing evaluation BEFORE the move (mover's perspective)
 * with evaluation AFTER the move (converted back to the mover's perspective).
 */
export function gradePlayedMove({
  fenBefore,
  playedUci,
  bestRecBefore,
  secondRecBefore = null,
  evalWhiteBeforeCp,
  evalWhiteAfterCp,
  moverColor,
}) {
  const moverSign = moverColor === 'w' ? 1 : -1;
  const beforeMoverCp = evalWhiteBeforeCp * moverSign;
  const afterMoverCp = evalWhiteAfterCp * moverSign;

  const winBefore = cpToWinPct(beforeMoverCp);
  const winAfter = cpToWinPct(afterMoverCp);
  const winDrop = Math.max(0, winBefore - winAfter);
  const cpLoss = Math.max(0, beforeMoverCp - afterMoverCp);

  // Per-move accuracy (0..100) using standard chess accuracy decay
  const moveAccuracy = Math.max(
    0,
    Math.min(100, 103.1668 * Math.exp(-0.04354 * winDrop) - 3.1669)
  );

  const isTopMove = bestRecBefore && bestRecBefore.uci === playedUci;

  // Check if the played move was Brilliant!
  let brilliantCheck = { isBrilliant: false, reason: '' };
  if (isTopMove && bestRecBefore.isBrilliant) {
    brilliantCheck = { isBrilliant: true, reason: bestRecBefore.motif };
  } else if (winDrop <= 2.5 && fenBefore) {
    brilliantCheck = detectBrilliantMove({
      fen: fenBefore,
      candidateUci: playedUci,
      pvUci: isTopMove ? bestRecBefore.pvUci : [playedUci],
      moverCp: afterMoverCp,
      secondBestMoverCp: secondRecBefore ? secondRecBefore.moverCp : null,
      prevMoverCp: beforeMoverCp,
    });
  }

  if (brilliantCheck.isBrilliant) {
    return {
      code: 'brilliant',
      symbol: '!!',
      label: 'Brilliant',
      winDrop: Number(winDrop.toFixed(1)),
      cpLoss: Math.round(cpLoss),
      accuracy: 100,
      note: brilliantCheck.reason,
    };
  }

  if (isTopMove && secondRecBefore && bestRecBefore.moverCp - secondRecBefore.moverCp >= 170) {
    return {
      code: 'great',
      symbol: '!',
      label: 'Krusial',
      winDrop: 0,
      cpLoss: 0,
      accuracy: 100,
      note: 'Satu-satunya langkah tajam yang menjaga posisi.',
    };
  }

  if (isTopMove || winDrop <= 2.0) {
    return {
      code: 'best',
      symbol: '',
      label: 'Terbaik',
      winDrop: Number(winDrop.toFixed(1)),
      cpLoss: Math.round(cpLoss),
      accuracy: Number(Math.max(96, moveAccuracy).toFixed(1)),
      note: 'Langkah akurat sesuai jalur terbaik engine.',
    };
  }

  if (winDrop <= 5.5) {
    return {
      code: 'good',
      symbol: '',
      label: 'Solid',
      winDrop: Number(winDrop.toFixed(1)),
      cpLoss: Math.round(cpLoss),
      accuracy: Number(moveAccuracy.toFixed(1)),
      note: bestRecBefore ? `Solid. Alternatif sedikit lebih tajam: ${bestRecBefore.san}.` : 'Langkah solid.',
    };
  }

  if (winDrop <= 10.5) {
    return {
      code: 'inaccuracy',
      symbol: '?!',
      label: 'Kurang Tepat',
      winDrop: Number(winDrop.toFixed(1)),
      cpLoss: Math.round(cpLoss),
      accuracy: Number(moveAccuracy.toFixed(1)),
      note: bestRecBefore ? `Kurang presisi. Seharusnya ${bestRecBefore.san} (${bestRecBefore.evalText}).` : 'Sedikit kehilangan tempo.',
    };
  }

  if (winDrop <= 20.0) {
    return {
      code: 'mistake',
      symbol: '?',
      label: 'Kesalahan',
      winDrop: Number(winDrop.toFixed(1)),
      cpLoss: Math.round(cpLoss),
      accuracy: Number(moveAccuracy.toFixed(1)),
      note: bestRecBefore ? `Melewatkan langkah kuat ${bestRecBefore.san} (${bestRecBefore.evalText}).` : 'Kesalahan taktis.',
    };
  }

  return {
    code: 'blunder',
    symbol: '??',
    label: 'Blunder',
    winDrop: Number(winDrop.toFixed(1)),
    cpLoss: Math.round(cpLoss),
    accuracy: Number(moveAccuracy.toFixed(1)),
    note: bestRecBefore
      ? `Blunder besar! Peluang menang turun ${winDrop.toFixed(0)}%. Seharusnya: ${bestRecBefore.san} (${bestRecBefore.evalText}).`
      : `Blunder besar! Peluang menang turun ${winDrop.toFixed(0)}%.`,
  };
}

/**
 * Computes aggregate accuracy, badge counts, and top 3 Key Moments for a player's game history.
 */
export function summarizeGameStudy(moves, playerColor = 'w') {
  const counts = {
    brilliant: 0,
    great: 0,
    best: 0,
    good: 0,
    inaccuracy: 0,
    mistake: 0,
    blunder: 0,
  };

  const playerAccuracies = [];
  const swings = [];

  for (const m of moves) {
    if (m.color === playerColor && m.grade) {
      if (counts[m.grade.code] !== undefined) counts[m.grade.code]++;
      if (typeof m.grade.accuracy === 'number') playerAccuracies.push(m.grade.accuracy);
    }

    if (m.grade && (m.grade.code === 'brilliant' || m.grade.code === 'blunder' || m.grade.code === 'mistake' || m.grade.winDrop >= 10)) {
      const weight =
        m.grade.code === 'brilliant'
          ? 35
          : m.grade.winDrop + (m.color === playerColor ? 4 : 0);
      swings.push({ move: m, weight });
    }
  }

  const accuracy =
    playerAccuracies.length > 0
      ? Number((playerAccuracies.reduce((s, v) => s + v, 0) / playerAccuracies.length).toFixed(1))
      : null;

  swings.sort((a, b) => b.weight - a.weight);
  const keyMoments = swings.slice(0, 3).map((s) => s.move);

  return {
    accuracy,
    counts,
    keyMoments,
    totalPlies: moves.length,
    playerMoves: playerAccuracies.length,
  };
}
