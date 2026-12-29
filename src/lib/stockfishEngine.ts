import { Chess, type Square } from 'chess.js';

export interface StockfishCandidateLine {
  multipv: number;
  /** Standard algebraic notation verified strictly against the current FEN with chess.js. */
  san: string;
  uci: string;
  from: Square;
  to: Square;
  /** Centipawn evaluation normalized strictly to White's perspective (+ favours White, - favours Black). */
  scoreCp: number | null;
  /** Mate in N moves normalized strictly to White's perspective (+ White mates, - Black mates). */
  mate: number | null;
  depth: number;
  /** Verified principal variation moves in SAN. */
  pvSan: string[];
}

export interface StockfishAnalysisResult {
  fen: string;
  depth: number;
  targetDepth: number;
  bestMove: StockfishCandidateLine | null;
  candidates: StockfishCandidateLine[];
  isSearching: boolean;
  engineName: string;
  isStockfish19: boolean;
  nodes?: number;
  nps?: number;
  error?: string;
}

export interface StockfishAnalyzeOptions {
  fen: string;
  depth: number;
  /** Optional movetime cap in milliseconds (0 = depth only). */
  moveTimeMs?: number;
  multiPv?: number;
  onUpdate: (result: StockfishAnalysisResult) => void;
}

const WORKER_SCRIPT = '/stockfish/stockfish-19-lite-single.js';
const WORKER_WASM = '/stockfish/stockfish-19-lite-single.wasm';

function uciToVerifiedMove(
  fen: string,
  uci: string,
): { san: string; from: Square; to: Square } | null {
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return null;
  const chess = new Chess(fen);
  const from = uci.slice(0, 2) as Square;
  const to = uci.slice(2, 4) as Square;
  const promotion = uci[4] as 'q' | 'r' | 'b' | 'n' | undefined;
  const moved = chess.move({ from, to, promotion });
  if (!moved) return null;
  return { san: moved.san, from: moved.from, to: moved.to };
}

function pvUciToSan(fen: string, uciMoves: string[], maxLen = 6): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (let i = 0; i < Math.min(uciMoves.length, maxLen); i++) {
    const uci = uciMoves[i];
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) break;
    const moved = chess.move({
      from: uci.slice(0, 2) as Square,
      to: uci.slice(2, 4) as Square,
      promotion: uci[4] as 'q' | 'r' | 'b' | 'n' | undefined,
    });
    if (!moved) break;
    out.push(moved.san);
  }
  return out;
}

export function formatEvaluation(cp: number | null, mate: number | null): string {
  if (mate !== null) {
    return mate > 0 ? `+M${mate}` : `-M${Math.abs(mate)}`;
  }
  if (cp === null) return '0.00';
  const pawns = cp / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(2)}`;
}

export function describeAdvantage(cp: number | null, mate: number | null): string {
  if (mate !== null) {
    return mate > 0 ? 'White has forced mate' : 'Black has forced mate';
  }
  if (cp === null) return 'Equal position';
  const abs = Math.abs(cp);
  if (abs < 35) return 'Equal position';
  const side = cp > 0 ? 'White' : 'Black';
  if (abs < 100) return `${side} is slightly better`;
  if (abs < 250) return `${side} has a clear advantage`;
  return `${side} is winning`;
}

/**
 * Returns White's visual share (0–100) for the Liquid Glass evaluation bar.
 */
export function getWhiteEvalShare(cp: number | null, mate: number | null): number {
  if (mate !== null) return mate > 0 ? 100 : 0;
  if (cp === null) return 50;
  const clamped = Math.max(-900, Math.min(900, cp));
  const normalized = 50 + 50 * Math.tanh(clamped / 360);
  return Math.max(4, Math.min(96, normalized));
}

export class StockfishEngineManager {
  private worker: Worker | null = null;
  private ready = false;
  private initPromise: Promise<void> | null = null;
  private initResolve: (() => void) | null = null;
  private initReject: ((error: Error) => void) | null = null;
  private sawUciOk = false;

  private engineName = 'Initializing…';
  private isStockfish19 = false;
  private activeAnalysisId = 0;
  private currentFen = '';
  private currentTurn: 'w' | 'b' = 'w';
  private currentTargetDepth = 18;
  private currentCandidates = new Map<number, StockfishCandidateLine>();
  private currentNodes: number | undefined;
  private currentNps: number | undefined;
  private currentCallback: ((result: StockfishAnalysisResult) => void) | null = null;
  private pendingStartCommand: { fen: string; depth: number; moveTimeMs: number; multiPv: number } | null = null;

  getEngineIdentity(): { name: string; isStockfish19: boolean } {
    return { name: this.engineName, isStockfish19: this.isStockfish19 };
  }

  async init(): Promise<void> {
    if (this.ready) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = new Promise<void>((resolve, reject) => {
      this.initResolve = resolve;
      this.initReject = reject;

      try {
        const wasmAbsUrl = `${window.location.origin}${WORKER_WASM}`;
        const workerUrl = `${WORKER_SCRIPT}#${encodeURIComponent(wasmAbsUrl)}`;
        const worker = new Worker(workerUrl);
        this.worker = worker;

        worker.onmessage = (event: MessageEvent<unknown>) => {
          const line = typeof event.data === 'string' ? event.data.trim() : '';
          if (line) this.handleEngineLine(line);
        };

        worker.onerror = (event: ErrorEvent) => {
          const msg = event.message || 'Failed to load Stockfish 19 WebAssembly worker.';
          this.engineName = 'Engine error';
          if (this.initReject) {
            this.initReject(new Error(msg));
            this.initReject = null;
            this.initResolve = null;
          }
          if (this.currentCallback) {
            this.currentCallback({
              fen: this.currentFen,
              depth: 0,
              targetDepth: this.currentTargetDepth,
              bestMove: null,
              candidates: [],
              isSearching: false,
              engineName: this.engineName,
              isStockfish19: this.isStockfish19,
              error: msg,
            });
          }
        };

        // UCI handshake: uci -> wait for uciok -> configure MultiPV -> isready -> readyok
        worker.postMessage('uci');
      } catch (error) {
        const err = error instanceof Error ? error : new Error('Web Worker unavailable.');
        reject(err);
      }
    });

    return this.initPromise;
  }

  private send(cmd: string) {
    this.worker?.postMessage(cmd);
  }

  private handleEngineLine(line: string) {
    if (line.startsWith('id name ')) {
      const name = line.slice('id name '.length).trim();
      this.engineName = name;
      this.isStockfish19 = /stockfish\s*19/i.test(name);
      return;
    }

    if (line === 'uciok') {
      this.sawUciOk = true;
      this.send('setoption name MultiPV value 3');
      this.send('isready');
      return;
    }

    if (line === 'readyok') {
      if (!this.ready && this.sawUciOk) {
        this.ready = true;
        this.initResolve?.();
        this.initResolve = null;
        this.initReject = null;
      }

      // If an analysis was queued while stopping an earlier search, launch it now.
      if (this.pendingStartCommand) {
        const pending = this.pendingStartCommand;
        this.pendingStartCommand = null;
        this.send(`setoption name MultiPV value ${pending.multiPv}`);
        this.send(`position fen ${pending.fen}`);
        if (pending.moveTimeMs > 0) {
          this.send(`go depth ${pending.depth} movetime ${pending.moveTimeMs}`);
        } else {
          this.send(`go depth ${pending.depth}`);
        }
      }
      return;
    }

    if (line.startsWith('info ') && this.currentFen && this.currentCallback) {
      this.parseInfoLine(line);
      return;
    }

    if (line.startsWith('bestmove ') && this.currentFen && this.currentCallback) {
      const parts = line.split(/\s+/);
      const bestUci = parts[1];

      const orderedCandidates = Array.from(this.currentCandidates.values()).sort(
        (a, b) => a.multipv - b.multipv,
      );

      let bestMove = orderedCandidates[0] ?? null;
      if (bestUci && bestUci !== '(none)') {
        const matched = orderedCandidates.find((c) => c.uci === bestUci);
        if (matched) {
          bestMove = matched;
        } else {
          const verified = uciToVerifiedMove(this.currentFen, bestUci);
          if (verified) {
            bestMove = {
              multipv: 1,
              san: verified.san,
              uci: bestUci,
              from: verified.from,
              to: verified.to,
              scoreCp: orderedCandidates[0]?.scoreCp ?? null,
              mate: orderedCandidates[0]?.mate ?? null,
              depth: orderedCandidates[0]?.depth ?? this.currentTargetDepth,
              pvSan: [verified.san],
            };
          }
        }
      }

      const finalDepth = orderedCandidates.reduce((max, c) => Math.max(max, c.depth), 0);

      this.currentCallback({
        fen: this.currentFen,
        depth: finalDepth,
        targetDepth: this.currentTargetDepth,
        bestMove,
        candidates: orderedCandidates,
        isSearching: false,
        engineName: this.engineName,
        isStockfish19: this.isStockfish19,
        nodes: this.currentNodes,
        nps: this.currentNps,
      });
    }
  }

  private parseInfoLine(line: string) {
    // Ignore lowerbound/upperbound aspirational lines unless no pv exists yet.
    const pvIndex = line.indexOf(' pv ');
    if (pvIndex === -1) return;

    const pvPart = line.slice(pvIndex + 4).trim();
    const uciMoves = pvPart.split(/\s+/).filter(Boolean);
    if (uciMoves.length === 0) return;

    const depthMatch = line.match(/\bdepth\s+(\d+)/);
    const multipvMatch = line.match(/\bmultipv\s+(\d+)/);
    const cpMatch = line.match(/\bscore\s+cp\s+(-?\d+)/);
    const mateMatch = line.match(/\bscore\s+mate\s+(-?\d+)/);
    const nodesMatch = line.match(/\bnodes\s+(\d+)/);
    const npsMatch = line.match(/\bnps\s+(\d+)/);

    const depth = depthMatch ? Number(depthMatch[1]) : 0;
    const multipv = multipvMatch ? Number(multipvMatch[1]) : 1;
    if (depth === 0) return;

    // Normalize evaluation from side-to-move perspective to White's perspective.
    const sign = this.currentTurn === 'w' ? 1 : -1;
    const scoreCp = cpMatch ? Number(cpMatch[1]) * sign : null;
    const mate = mateMatch ? Number(mateMatch[1]) * sign : null;

    if (nodesMatch) this.currentNodes = Number(nodesMatch[1]);
    if (npsMatch) this.currentNps = Number(npsMatch[1]);

    const firstUci = uciMoves[0];
    const verifiedFirst = uciToVerifiedMove(this.currentFen, firstUci);
    if (!verifiedFirst) return;

    const pvSan = pvUciToSan(this.currentFen, uciMoves, 6);

    const candidate: StockfishCandidateLine = {
      multipv,
      san: verifiedFirst.san,
      uci: firstUci,
      from: verifiedFirst.from,
      to: verifiedFirst.to,
      scoreCp,
      mate,
      depth,
      pvSan,
    };

    const existing = this.currentCandidates.get(multipv);
    if (!existing || depth >= existing.depth) {
      this.currentCandidates.set(multipv, candidate);
    }

    const ordered = Array.from(this.currentCandidates.values()).sort(
      (a, b) => a.multipv - b.multipv,
    );
    const maxDepth = ordered.reduce((max, c) => Math.max(max, c.depth), 0);

    this.currentCallback?.({
      fen: this.currentFen,
      depth: maxDepth,
      targetDepth: this.currentTargetDepth,
      bestMove: ordered[0] ?? null,
      candidates: ordered,
      isSearching: true,
      engineName: this.engineName,
      isStockfish19: this.isStockfish19,
      nodes: this.currentNodes,
      nps: this.currentNps,
    });
  }

  async analyze(options: StockfishAnalyzeOptions): Promise<number> {
    const analysisId = ++this.activeAnalysisId;
    const { fen, depth, moveTimeMs = 0, multiPv = 3, onUpdate } = options;

    const chess = new Chess();
    try {
      chess.load(fen);
    } catch {
      onUpdate({
        fen,
        depth: 0,
        targetDepth: depth,
        bestMove: null,
        candidates: [],
        isSearching: false,
        engineName: this.engineName,
        isStockfish19: this.isStockfish19,
        error: 'Invalid FEN position.',
      });
      return analysisId;
    }

    // Handle terminal positions cleanly without sending go on game over.
    if (chess.isGameOver()) {
      const mate = chess.isCheckmate() ? (chess.turn() === 'w' ? -0 : 0) : null;
      onUpdate({
        fen,
        depth: 0,
        targetDepth: depth,
        bestMove: null,
        candidates: [],
        isSearching: false,
        engineName: this.engineName,
        isStockfish19: this.isStockfish19,
        nodes: 0,
        nps: 0,
        error: mate !== null ? 'Checkmate — game over.' : 'Draw — game over.',
      });
      return analysisId;
    }

    onUpdate({
      fen,
      depth: 0,
      targetDepth: depth,
      bestMove: null,
      candidates: [],
      isSearching: true,
      engineName: this.engineName,
      isStockfish19: this.isStockfish19,
    });

    await this.init();

    // Abort if a newer analysis started while initializing.
    if (analysisId !== this.activeAnalysisId) {
      return analysisId;
    }

    this.currentFen = fen;
    this.currentTurn = chess.turn();
    this.currentTargetDepth = depth;
    this.currentCandidates.clear();
    this.currentNodes = undefined;
    this.currentNps = undefined;
    this.currentCallback = (result) => {
      if (analysisId === this.activeAnalysisId) {
        onUpdate(result);
      }
    };

    // Cancel any previous running search and wait for readyok before launching the fresh search.
    this.pendingStartCommand = { fen, depth, moveTimeMs, multiPv };
    this.send('stop');
    this.send('isready');

    return analysisId;
  }

  stop() {
    this.activeAnalysisId++;
    this.pendingStartCommand = null;
    this.currentCallback = null;
    if (this.worker && this.ready) {
      this.send('stop');
    }
  }

  terminate() {
    this.stop();
    if (this.worker) {
      try {
        this.worker.postMessage('quit');
      } catch {
        // Ignore worker close error
      }
      this.worker.terminate();
      this.worker = null;
    }
    this.ready = false;
    this.initPromise = null;
  }
}
