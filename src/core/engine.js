// Stockfish 19 WASM Web Worker Controller for ChessWay.ai
// - Instant progressive MultiPV output (starts emitting from depth 4!)
// - Adaptive movetime safety cap so Depth 18 never stalls on complex explosions
// - Automatic crash recovery & 5s stall watchdog (self-healing worker)

import { parseUciInfoLine } from './analysis.js';

const DEPTH_MOVETIME_CAPS = {
  13: 1500,
  16: 2800,
  18: 4800,
};

export class StockfishController {
  constructor(workerUrl = '/engine/stockfish-19-lite-single.js') {
    this.workerUrl = workerUrl;
    this.worker = null;
    this.ready = false;
    this.readyResolvers = [];
    this.multiPv = 3;
    this.targetDepth = 16;

    this.activeSearchId = 0;
    this.currentSearch = null;
    this.pendingSearch = null;
    this.isSearching = false;
    this.watchdogTimer = null;
    this.onCrashRecover = null;
  }

  init() {
    if (this.ready && this.worker) return Promise.resolve();
    if (this.worker) {
      return new Promise((resolve) => this.readyResolvers.push(resolve));
    }

    return new Promise((resolve, reject) => {
      this.readyResolvers.push(resolve);
      try {
        this.worker = new Worker(this.workerUrl);
      } catch (err) {
        reject(err);
        return;
      }

      this.worker.onerror = (err) => {
        console.error('[Stockfish Worker Crashed — Auto-recovering]', err);
        this.#recoverFromCrash('Stockfish WASM mengalami error internal dan otomatis dimulai ulang.');
      };

      this.worker.onmessage = (event) => {
        const line = typeof event.data === 'string' ? event.data : String(event.data || '');
        this.#handleLine(line);
      };

      this.#send('uci');
    });
  }

  #send(cmd) {
    if (this.worker) {
      this.worker.postMessage(cmd);
    }
  }

  #clearWatchdog() {
    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  #armWatchdog(search) {
    this.#clearWatchdog();
    // If worker yields zero info/bestmove for 5 seconds, force-restart it so UI never freezes!
    this.watchdogTimer = setTimeout(() => {
      if (this.currentSearch && this.currentSearch.id === search.id && this.isSearching) {
        console.warn('[Stockfish Watchdog] Search stalled >5s — restarting worker');
        this.#recoverFromCrash('Analisis Stockfish terlalu lama/macet — engine otomatis disegarkan ulang.');
      }
    }, 5200);
  }

  #recoverFromCrash(reason) {
    this.#clearWatchdog();
    const stalled = this.currentSearch;
    const queued = this.pendingSearch;

    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // ignore
      }
    }

    this.worker = null;
    this.ready = false;
    this.isSearching = false;
    this.currentSearch = null;
    this.pendingSearch = null;

    if (stalled) {
      stalled.aborted = true;
      stalled.resolve(null);
    }

    this.onCrashRecover?.(reason);

    // Respawn worker immediately and run any queued search once ready
    this.init()
      .then(() => {
        if (queued && !queued.aborted) {
          this.#startSearch(queued);
        }
      })
      .catch((e) => console.error('[Stockfish Recovery Failed]', e));
  }

  #handleLine(line) {
    if (line === 'uciok') {
      this.#send(`setoption name MultiPV value ${this.multiPv}`);
      this.#send('setoption name Hash value 32');
      this.#send('isready');
      return;
    }

    if (line === 'readyok') {
      if (!this.ready) {
        this.ready = true;
        for (const res of this.readyResolvers) res();
        this.readyResolvers = [];
      }
      if (this.pendingSearch && !this.isSearching) {
        const next = this.pendingSearch;
        this.pendingSearch = null;
        this.#startSearch(next);
      }
      return;
    }

    if (line.startsWith('info ') && this.currentSearch && this.isSearching) {
      // Worker is alive -> reset watchdog!
      this.#armWatchdog(this.currentSearch);

      const parsed = parseUciInfoLine(line);
      if (!parsed) return;

      const s = this.currentSearch;
      const existing = s.linesByPv.get(parsed.multipv);
      if (!existing || parsed.depth >= existing.depth) {
        s.linesByPv.set(parsed.multipv, parsed);
        s.maxDepth = Math.max(s.maxDepth, parsed.depth);
      }

      // Emit progressive updates as early as depth >= 4 so Refresh feels instant (<120ms)!
      if (!s.aborted && parsed.depth >= 4 && parsed.multipv === 1) {
        const now = performance.now();
        if (now - s.lastEmitTs >= 90 || parsed.depth >= s.depth) {
          s.lastEmitTs = now;
          const lines = Array.from(s.linesByPv.values()).sort((a, b) => a.multipv - b.multipv);
          s.onProgress?.({
            searchId: s.id,
            fen: s.fen,
            depth: s.maxDepth,
            lines,
            done: false,
          });
        }
      }
      return;
    }

    if (line.startsWith('bestmove')) {
      this.#clearWatchdog();
      const finished = this.currentSearch;
      this.isSearching = false;
      this.currentSearch = null;

      if (finished && !finished.aborted) {
        const lines = Array.from(finished.linesByPv.values()).sort((a, b) => a.multipv - b.multipv);
        const result = {
          searchId: finished.id,
          fen: finished.fen,
          depth: finished.maxDepth,
          lines,
          done: true,
        };
        finished.onProgress?.(result);
        finished.resolve(result);
      } else if (finished && finished.aborted) {
        finished.resolve(null);
      }

      if (this.pendingSearch) {
        const next = this.pendingSearch;
        this.pendingSearch = null;
        this.#startSearch(next);
      }
    }
  }

  #startSearch(search) {
    this.currentSearch = search;
    this.isSearching = true;
    const capMs = DEPTH_MOVETIME_CAPS[search.depth] ?? 3200;
    this.#armWatchdog(search);
    this.#send(`position fen ${search.fen}`);
    // Combine depth target with movetime cap so complex positions stay snappy while still reaching full depth normally
    this.#send(`go depth ${search.depth} movetime ${capMs}`);
  }

  setDepth(depth) {
    this.targetDepth = Math.max(10, Math.min(20, Number(depth) || 16));
  }

  /**
   * Analyzes a FEN position. Automatically cancels any older search so results are always fresh.
   */
  async analyze(fen, { depth = this.targetDepth, onProgress = null } = {}) {
    await this.init();
    const id = ++this.activeSearchId;

    return new Promise((resolve) => {
      const searchObj = {
        id,
        fen,
        depth,
        onProgress,
        resolve,
        linesByPv: new Map(),
        maxDepth: 0,
        lastEmitTs: 0,
        aborted: false,
      };

      if (this.isSearching) {
        if (this.currentSearch) this.currentSearch.aborted = true;
        if (this.pendingSearch) this.pendingSearch.resolve(null);
        this.pendingSearch = searchObj;
        this.#send('stop');
      } else {
        this.#startSearch(searchObj);
      }
    });
  }

  stop() {
    this.#clearWatchdog();
    if (this.isSearching && this.currentSearch) {
      this.currentSearch.aborted = true;
      this.#send('stop');
    }
    if (this.pendingSearch) {
      this.pendingSearch.resolve(null);
      this.pendingSearch = null;
    }
  }

  terminate() {
    this.stop();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
      this.ready = false;
    }
  }
}
