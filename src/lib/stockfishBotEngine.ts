import { Chess, type Move, type PieceSymbol, type Square } from 'chess.js';
import type { ChessBotProfile } from '../data/chessBots';
import type { MoveClassification } from './moveClassification';

export type { MoveClassification };

export interface BotMoveCandidate {
  multipv: number;
  uci: string;
  san: string;
  from: Square;
  to: Square;
  promotion?: 'q' | 'r' | 'b' | 'n';
  /** Score normalized strictly to side-to-move perspective (higher = better for bot). */
  sideScoreCp: number;
  mate: number | null;
  depth: number;
}

export interface BotMoveResult {
  move: Move;
  uci: string;
  evalWhiteCp: number | null;
  evalWhiteMate: number | null;
  depth: number;
  engineName: string;
  isStockfish19: boolean;
}

export interface GameMoveReviewItem {
  ply: number;
  moveNumber: number;
  side: 'w' | 'b';
  san: string;
  from: Square;
  to: Square;
  fenBefore: string;
  fenAfter: string;
  /** Evaluations normalized to White's perspective. */
  evalBeforeCp: number | null;
  evalBeforeMate: number | null;
  evalAfterCp: number | null;
  evalAfterMate: number | null;
  /** Loss in centipawns from the moving side's perspective (0 = best move). */
  cpLoss: number;
  /** Gap between #1 and #2 engine move before this ply (cp). */
  onlyMoveGapCp: number;
  /** Gap between opponent's #1 and #2 reply after this ply (cp). */
  opponentGapCp: number;
  isSacrifice: boolean;
  bestMoveSan: string;
  bestMoveUci: string;
  bestMoveFrom: Square;
  bestMoveTo: Square;
  classification: MoveClassification;
}

export type ClassificationCounts = Record<MoveClassification, number>;

export interface GameReviewReport {
  items: GameMoveReviewItem[];
  whiteAccuracy: number;
  blackAccuracy: number;
  whiteSummary: ClassificationCounts;
  blackSummary: ClassificationCounts;
  engineName: string;
}

const WORKER_SCRIPT = '/stockfish/stockfish-19-lite-single.js';
const WORKER_WASM = '/stockfish/stockfish-19-lite-single.wasm';

const PIECE_VALUE: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 100,
};

function scoreToComparableCp(cp: number | null, mate: number | null): number {
  if (mate !== null) {
    if (mate === 0) return -100000;
    const sign = mate > 0 ? 1 : -1;
    return sign * (100000 - Math.min(999, Math.abs(mate)) * 50);
  }
  return cp ?? 0;
}

/**
 * Detect whether the played move offers a genuine piece sacrifice
 * (either placing a piece onto a square attacked by a lower-value opponent piece
 * without equal capture compensation, or dropping net material immediately).
 */
function detectMoveSacrifice(
  fenBefore: string,
  fenAfter: string,
  san: string,
  side: 'w' | 'b',
): boolean {
  try {
    const before = new Chess(fenBefore);
    const played = before.move(san);
    if (!played) return false;
    if (played.piece === 'p' || played.piece === 'k') return false;
    if (played.isKingsideCastle() || played.isQueensideCastle()) return false;

    const capturedVal = played.captured ? PIECE_VALUE[played.captured] : 0;
    const movedVal = PIECE_VALUE[played.piece];
    // Immediate capture of equal or greater value isn't a sacrifice.
    if (capturedVal >= movedVal) return false;

    const after = new Chess(fenAfter);
    const oppColor = side === 'w' ? 'b' : 'w';
    const oppMoves = after.moves({ verbose: true });
    const capturesOnDest = oppMoves.filter((m) => m.to === played.to && m.isCapture());
    if (capturesOnDest.length === 0) {
      // Also check if another valuable piece (not pawn) was deliberately left hanging to a capture
      const otherHanging = oppMoves.find((m) => {
        if (!m.isCapture() || !m.captured) return false;
        const victim = after.get(m.to);
        if (!victim || victim.color !== side || victim.type === 'p' || victim.type === 'k') return false;
        const attackerVal = PIECE_VALUE[m.piece];
        const victimVal = PIECE_VALUE[victim.type];
        return victimVal >= 3 && victimVal > attackerVal && !after.isAttacked(m.to, side);
      });
      return Boolean(otherHanging);
    }

    // If opponent can capture the moved piece with a lower-value piece, or undefended piece of value >= 3
    const lowestAttackerVal = Math.min(...capturesOnDest.map((m) => PIECE_VALUE[m.piece]));
    const isDefended = after.isAttacked(played.to, side);
    if (movedVal >= 3 && lowestAttackerVal < movedVal) return true;
    if (movedVal >= 3 && !isDefended && oppColor !== side) return true;
    return false;
  } catch {
    return false;
  }
}

function emptyCounts(): ClassificationCounts {
  return {
    brilliant: 0,
    great: 0,
    best: 0,
    excellent: 0,
    good: 0,
    tricky: 0,
    inaccuracy: 0,
    mistake: 0,
    blunder: 0,
  };
}

/**
 * Compute personality adjustment in centipawns (small bounded value) so bots
 * with different styles feel genuinely distinct without making nonsensical moves.
 */
function scorePersonalityBonus(
  fenBefore: string,
  move: Move,
  style: ChessBotProfile['style'],
): number {
  const after = new Chess(move.after);
  let bonus = 0;

  const isCheck = after.inCheck();
  const isCapture = move.isCapture();
  const isCastling = move.isKingsideCastle() || move.isQueensideCastle();
  const isCentral =
    move.to === 'd4' || move.to === 'e4' || move.to === 'd5' || move.to === 'e5';
  const isPawnPush = move.piece === 'p';
  const isDeveloping =
    (move.piece === 'n' || move.piece === 'b') &&
    ((move.color === 'w' && move.from[1] === '1') ||
      (move.color === 'b' && move.from[1] === '8'));

  switch (style) {
    case 'erratic-beginner':
      // Prefers pushing pawns or random grabs rather than harmonious development.
      if (isPawnPush) bonus += 24;
      if (isCapture) bonus += 18;
      if (isCastling) bonus -= 18;
      break;
    case 'cautious-simple':
      // Plays quiet, safe moves; values castling and simple pawn structure.
      if (isCastling) bonus += 42;
      if (isPawnPush && !isCentral) bonus += 10;
      if (isCapture) bonus -= 8;
      if (isCheck) bonus -= 12;
      break;
    case 'balanced-casual':
      if (isDeveloping) bonus += 20;
      if (isCentral) bonus += 14;
      if (isCastling) bonus += 22;
      break;
    case 'developing-tactical':
      if (isDeveloping) bonus += 22;
      if (isCapture) bonus += 16;
      if (isCheck) bonus += 18;
      break;
    case 'tactical-hunter':
      if (isCheck) bonus += 48;
      if (isCapture) bonus += 32;
      if (isCentral) bonus += 12;
      if (move.isPromotion()) bonus += 40;
      break;
    case 'positional-planner':
      if (isCastling) bonus += 36;
      if (isDeveloping) bonus += 26;
      if (isCentral) bonus += 22;
      if (isCapture && !isCentral) bonus -= 12;
      if (move.piece === 'k' && !isCastling) bonus -= 24;
      break;
    case 'aggressive-attacker': {
      if (isCheck) bonus += 42;
      if (isCapture) bonus += 22;
      // Reward advancing toward opponent's back rank.
      const rank = Number(move.to[1]);
      const advance = move.color === 'w' ? rank - 4 : 5 - rank;
      if (advance > 0) bonus += advance * 9;
      if (move.piece === 'q' && !isCastling) bonus += 10;
      break;
    }
    case 'well-rounded-expert':
      if (isCastling) bonus += 18;
      if (isDeveloping) bonus += 14;
      if (isCentral) bonus += 10;
      break;
    case 'strategic-master':
      if (isCastling) bonus += 12;
      if (isCentral) bonus += 8;
      break;
    case 'grandmaster-precise':
    default:
      // Pure Stockfish precision.
      bonus = 0;
      break;
  }

  // Slight anti-repetition preference for non-losing positions.
  const before = new Chess(fenBefore);
  if (after.isDraw() && !before.isCheck()) {
    bonus -= style === 'cautious-simple' ? -10 : 12;
  }

  return bonus;
}

/**
 * Pick one verified legal move from Stockfish 19's MultiPV candidates using
 * calibrated strength loss + bot personality weighting.
 */
function selectBotCandidate(
  fen: string,
  candidates: BotMoveCandidate[],
  bot: ChessBotProfile,
): BotMoveCandidate | null {
  if (candidates.length === 0) return null;

  const sorted = [...candidates].sort((a, b) => b.sideScoreCp - a.sideScoreCp);
  const top = sorted[0];

  // Always take forced mate-in-1 if available so bots feel coherent.
  if (top.mate !== null && top.mate === 1) {
    return top;
  }

  // Grandmaster & Master: always pick from the razor-thin top tier.
  const cfg = bot.engine;
  const roll = Math.random();
  const makeMistake =
    cfg.mistakeChance > 0 && roll < cfg.mistakeChance && sorted.length > 1;

  const maxCpLoss = makeMistake ? cfg.mistakeMaxCpLoss : cfg.normalMaxCpLoss;

  let pool = sorted.filter((c) => top.sideScoreCp - c.sideScoreCp <= maxCpLoss);
  if (pool.length === 0) pool = [top];

  // If making a calibrated mistake, prefer non-top candidates when available.
  if (makeMistake && pool.length > 1) {
    const weaker = pool.slice(1);
    const chosen = weaker[Math.floor(Math.random() * weaker.length)];
    return chosen ?? top;
  }

  // Personality weighting within the tight allowed tolerance band.
  const personalityPool = sorted.filter(
    (c) => top.sideScoreCp - c.sideScoreCp <= cfg.personalityToleranceCp,
  );
  const activePool = personalityPool.length > 0 ? personalityPool : pool;

  const scored = activePool
    .map((candidate) => {
      const board = new Chess(fen);
      const played = board.move({
        from: candidate.from,
        to: candidate.to,
        promotion: candidate.promotion,
      });
      if (!played) return null;
      const personalityBonus = scorePersonalityBonus(fen, played, bot.style);
      // Small bounded tie-break jitter for variety between games (never exceeds 10cp on strong bots).
      const jitter =
        bot.targetRating >= 2200
          ? 0
          : (Math.random() - 0.5) * Math.min(28, Math.max(4, (2400 - bot.targetRating) / 60));
      return {
        candidate,
        totalScore: candidate.sideScoreCp + personalityBonus + jitter,
      };
    })
    .filter((item): item is { candidate: BotMoveCandidate; totalScore: number } => item !== null)
    .sort((a, b) => b.totalScore - a.totalScore);

  return scored[0]?.candidate ?? top;
}

/**
 * Dedicated Web Worker controller for Stockfish 19 bot gameplay and post-game analysis.
 * Completely independent from the opening lesson worker to prevent cross-screen interference.
 */
export class StockfishBotEngine {
  private worker: Worker | null = null;
  private ready = false;
  private initPromise: Promise<void> | null = null;
  private initResolve: (() => void) | null = null;
  private initReject: ((error: Error) => void) | null = null;
  private sawUciOk = false;

  private engineName = 'Initializing…';
  private isStockfish19 = false;
  private requestId = 0;
  private activeReject: ((err: Error) => void) | null = null;
  private activeLineHandler: ((line: string) => void) | null = null;
  private pendingReadyResolver: (() => void) | null = null;

  getIdentity(): { engineName: string; isStockfish19: boolean; ready: boolean } {
    return { engineName: this.engineName, isStockfish19: this.isStockfish19, ready: this.ready };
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
          if (!line) return;
          this.handleLine(line);
        };

        worker.onerror = (event: ErrorEvent) => {
          const msg = event.message || 'Unable to load Stockfish 19 WebAssembly engine.';
          this.engineName = 'Engine error';
          if (this.initReject) {
            this.initReject(new Error(msg));
            this.initReject = null;
            this.initResolve = null;
          }
          if (this.activeReject) {
            this.activeReject(new Error(msg));
            this.activeReject = null;
            this.activeLineHandler = null;
          }
        };

        worker.postMessage('uci');
      } catch (error) {
        const err = error instanceof Error ? error : new Error('Web Worker is not supported.');
        reject(err);
      }
    });

    return this.initPromise;
  }

  private send(cmd: string) {
    this.worker?.postMessage(cmd);
  }

  private handleLine(line: string) {
    if (line.startsWith('id name ')) {
      const name = line.slice('id name '.length).trim();
      this.engineName = name;
      this.isStockfish19 = /stockfish\s*19/i.test(name);
      return;
    }

    if (line === 'uciok') {
      this.sawUciOk = true;
      if (!this.isStockfish19) {
        this.initReject?.(new Error(`Unexpected engine loaded: ${this.engineName}. Stockfish 19 is required.`));
        this.initReject = null;
        this.initResolve = null;
        return;
      }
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
      if (this.pendingReadyResolver) {
        const res = this.pendingReadyResolver;
        this.pendingReadyResolver = null;
        res();
      }
      return;
    }

    this.activeLineHandler?.(line);
  }

  private waitReady(): Promise<void> {
    if (this.pendingReadyResolver) {
      const prev = this.pendingReadyResolver;
      this.pendingReadyResolver = null;
      prev();
    }
    return new Promise((resolve) => {
      this.pendingReadyResolver = resolve;
      this.send('isready');
    });
  }

  cancelActive() {
    this.requestId++;
    this.activeLineHandler = null;
    if (this.activeReject) {
      this.activeReject = null;
    }
    if (this.pendingReadyResolver) {
      const prev = this.pendingReadyResolver;
      this.pendingReadyResolver = null;
      prev();
    }
    if (this.worker && this.ready) {
      this.send('stop');
    }
  }

  /**
   * Compute one legal move for the given bot profile from `fen` using real Stockfish 19.
   */
  async chooseMove(fen: string, bot: ChessBotProfile): Promise<BotMoveResult | null> {
    await this.init();
    const myRequest = ++this.requestId;

    const chess = new Chess(fen);
    if (chess.isGameOver()) return null;
    const turn = chess.turn();
    const legalCount = chess.moves().length;
    if (legalCount === 0) return null;

    const cfg = bot.engine;
    const effectiveMultiPv = Math.min(cfg.multiPv, legalCount);

    // Stop any previous search cleanly and synchronize via readyok.
    this.send('stop');
    await this.waitReady();
    if (myRequest !== this.requestId) return null;

    // Configure real Stockfish 19 UCI strength options.
    if (cfg.useUciElo) {
      this.send('setoption name UCI_LimitStrength value true');
      this.send(`setoption name UCI_Elo value ${Math.max(1320, Math.min(3190, cfg.uciElo))}`);
    } else {
      this.send('setoption name UCI_LimitStrength value false');
      this.send(`setoption name Skill Level value ${Math.max(0, Math.min(20, cfg.skillLevel))}`);
    }
    this.send(`setoption name MultiPV value ${effectiveMultiPv}`);
    await this.waitReady();
    if (myRequest !== this.requestId) return null;

    const candidatesMap = new Map<number, BotMoveCandidate>();

    const searchOutcome = await new Promise<{ bestUci: string | null }>((resolve, reject) => {
      this.activeReject = reject;
      this.activeLineHandler = (line) => {
        if (myRequest !== this.requestId) return;

        if (line.startsWith('info ')) {
          const pvIndex = line.indexOf(' pv ');
          if (pvIndex === -1) return;
          const uci = line.slice(pvIndex + 4).trim().split(/\s+/)[0];
          if (!uci || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return;

          const depthMatch = line.match(/\bdepth\s+(\d+)/);
          const multipvMatch = line.match(/\bmultipv\s+(\d+)/);
          const cpMatch = line.match(/\bscore\s+cp\s+(-?\d+)/);
          const mateMatch = line.match(/\bscore\s+mate\s+(-?\d+)/);
          const depth = depthMatch ? Number(depthMatch[1]) : 0;
          const multipv = multipvMatch ? Number(multipvMatch[1]) : 1;
          if (depth === 0) return;

          const sideCp = cpMatch ? Number(cpMatch[1]) : null;
          const sideMate = mateMatch ? Number(mateMatch[1]) : null;

          const verifyChess = new Chess(fen);
          const from = uci.slice(0, 2) as Square;
          const to = uci.slice(2, 4) as Square;
          const promotion = uci[4] as 'q' | 'r' | 'b' | 'n' | undefined;
          const moved = verifyChess.move({ from, to, promotion });
          if (!moved) return;

          const candidate: BotMoveCandidate = {
            multipv,
            uci,
            san: moved.san,
            from: moved.from,
            to: moved.to,
            promotion,
            sideScoreCp: scoreToComparableCp(sideCp, sideMate),
            mate: sideMate,
            depth,
          };

          const existing = candidatesMap.get(multipv);
          if (!existing || depth >= existing.depth) {
            candidatesMap.set(multipv, candidate);
          }
          return;
        }

        if (line.startsWith('bestmove ')) {
          this.activeLineHandler = null;
          this.activeReject = null;
          const bestUci = line.split(/\s+/)[1] ?? null;
          resolve({ bestUci: bestUci === '(none)' ? null : bestUci });
        }
      };

      this.send(`position fen ${fen}`);
      this.send(`go depth ${cfg.depth} movetime ${cfg.moveTimeMs}`);
    });

    if (myRequest !== this.requestId) return null;

    const candidates = Array.from(candidatesMap.values());
    let chosenCandidate = selectBotCandidate(fen, candidates, bot);

    // Fallback to Stockfish's explicit bestmove token if MultiPV produced no info line (e.g. forced move).
    if (!chosenCandidate && searchOutcome.bestUci) {
      const uci = searchOutcome.bestUci;
      if (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) {
        const verify = new Chess(fen);
        const from = uci.slice(0, 2) as Square;
        const to = uci.slice(2, 4) as Square;
        const promotion = uci[4] as 'q' | 'r' | 'b' | 'n' | undefined;
        const moved = verify.move({ from, to, promotion });
        if (moved) {
          chosenCandidate = {
            multipv: 1,
            uci,
            san: moved.san,
            from: moved.from,
            to: moved.to,
            promotion,
            sideScoreCp: 0,
            mate: null,
            depth: cfg.depth,
          };
        }
      }
    }

    if (!chosenCandidate) return null;

    // Final strict chess.js legality verification before returning.
    const finalCheck = new Chess(fen);
    const verifiedMove = finalCheck.move({
      from: chosenCandidate.from,
      to: chosenCandidate.to,
      promotion: chosenCandidate.promotion,
    });
    if (!verifiedMove) return null;

    const sign = turn === 'w' ? 1 : -1;
    const isMate = chosenCandidate.mate !== null;

    return {
      move: verifiedMove,
      uci: chosenCandidate.uci,
      evalWhiteCp: isMate ? null : chosenCandidate.sideScoreCp * sign,
      evalWhiteMate: isMate && chosenCandidate.mate !== null ? chosenCandidate.mate * sign : null,
      depth: chosenCandidate.depth,
      engineName: this.engineName,
      isStockfish19: this.isStockfish19,
    };
  }

  /**
   * Analyze a single FEN at full strength (used for live eval bar, hints, & MultiPV=2 post-game review).
   */
  async evaluatePosition(
    fen: string,
    depth = 10,
    moveTimeMs = 380,
    multiPv = 1,
  ): Promise<{
    bestMoveSan: string;
    bestMoveUci: string;
    from: Square;
    to: Square;
    evalWhiteCp: number | null;
    evalWhiteMate: number | null;
    secondBestSideCp: number | null;
    depth: number;
  } | null> {
    await this.init();
    const myRequest = ++this.requestId;

    const chess = new Chess(fen);
    if (chess.isGameOver()) {
      return {
        bestMoveSan: '',
        bestMoveUci: '',
        from: 'a1',
        to: 'a1',
        evalWhiteCp: chess.isCheckmate() ? null : 0,
        evalWhiteMate: chess.isCheckmate() ? (chess.turn() === 'w' ? -0 : 0) : null,
        secondBestSideCp: null,
        depth: 0,
      };
    }

    const turn = chess.turn();
    const sign = turn === 'w' ? 1 : -1;
    const legalCount = chess.moves().length;
    const effectiveMultiPv = Math.max(1, Math.min(multiPv, legalCount));

    this.send('stop');
    await this.waitReady();
    if (myRequest !== this.requestId) return null;

    this.send('setoption name UCI_LimitStrength value false');
    this.send('setoption name Skill Level value 20');
    this.send(`setoption name MultiPV value ${effectiveMultiPv}`);
    await this.waitReady();
    if (myRequest !== this.requestId) return null;

    const pvMap = new Map<
      number,
      { uci: string; sideCp: number | null; sideMate: number | null; depth: number }
    >();

    const resultUci = await new Promise<string | null>((resolve, reject) => {
      this.activeReject = reject;
      this.activeLineHandler = (line) => {
        if (myRequest !== this.requestId) return;
        if (line.startsWith('info ')) {
          const pvIndex = line.indexOf(' pv ');
          if (pvIndex === -1) return;
          const uci = line.slice(pvIndex + 4).trim().split(/\s+/)[0];
          const depthMatch = line.match(/\bdepth\s+(\d+)/);
          const multipvMatch = line.match(/\bmultipv\s+(\d+)/);
          const cpMatch = line.match(/\bscore\s+cp\s+(-?\d+)/);
          const mateMatch = line.match(/\bscore\s+mate\s+(-?\d+)/);
          const d = depthMatch ? Number(depthMatch[1]) : 0;
          const mpv = multipvMatch ? Number(multipvMatch[1]) : 1;
          if (d === 0 || !uci) return;
          const existing = pvMap.get(mpv);
          if (!existing || d >= existing.depth) {
            pvMap.set(mpv, {
              uci,
              sideCp: cpMatch ? Number(cpMatch[1]) : null,
              sideMate: mateMatch ? Number(mateMatch[1]) : null,
              depth: d,
            });
          }
          return;
        }
        if (line.startsWith('bestmove ')) {
          this.activeLineHandler = null;
          this.activeReject = null;
          const tok = line.split(/\s+/)[1] ?? null;
          resolve(tok && tok !== '(none)' ? tok : null);
        }
      };

      this.send(`position fen ${fen}`);
      this.send(`go depth ${depth} movetime ${moveTimeMs}`);
    });

    if (myRequest !== this.requestId) return null;
    const pv1 = pvMap.get(1);
    const pv2 = pvMap.get(2);
    const uci = pv1?.uci ?? resultUci ?? '';
    if (!uci || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return null;

    const verify = new Chess(fen);
    const from = uci.slice(0, 2) as Square;
    const to = uci.slice(2, 4) as Square;
    const promotion = uci[4] as 'q' | 'r' | 'b' | 'n' | undefined;
    const moved = verify.move({ from, to, promotion });
    if (!moved) return null;

    const bestWhiteCp = pv1?.sideMate !== null && pv1?.sideMate !== undefined
      ? null
      : pv1?.sideCp !== null && pv1?.sideCp !== undefined
        ? pv1.sideCp * sign
        : null;
    const bestWhiteMate = pv1?.sideMate !== null && pv1?.sideMate !== undefined
      ? pv1.sideMate * sign
      : null;
    const secondBestSideCp = pv2
      ? scoreToComparableCp(pv2.sideCp, pv2.sideMate)
      : null;

    return {
      bestMoveSan: moved.san,
      bestMoveUci: uci,
      from: moved.from,
      to: moved.to,
      evalWhiteCp: bestWhiteCp,
      evalWhiteMate: bestWhiteMate,
      secondBestSideCp,
      depth: pv1?.depth ?? 0,
    };
  }

  /**
   * Run a genuine Stockfish 19 MultiPV=2 post-game analysis across played plies
   * with Chess.com-style move classifications (Brilliant, Great, Best, Excellent,
   * Good, Tricky, Inaccuracy, Mistake, Blunder).
   */
  async analyzeGame(
    history: {
      san: string;
      from: Square;
      to: Square;
      fenBefore: string;
      fenAfter: string;
      side: 'w' | 'b';
    }[],
    onProgress: (completed: number, total: number) => void,
    signal?: AbortSignal,
    onPartialReport?: (partial: GameReviewReport) => void,
  ): Promise<GameReviewReport | null> {
    await this.init();
    if (history.length === 0) return null;

    const items: GameMoveReviewItem[] = [];
    const evalCache = new Map<
      string,
      {
        bestMoveSan: string;
        bestMoveUci: string;
        from: Square;
        to: Square;
        evalWhiteCp: number | null;
        evalWhiteMate: number | null;
        secondBestSideCp: number | null;
      }
    >();

    const buildReport = (): GameReviewReport => {
      const computeAccuracy = (side: 'w' | 'b') => {
        const sideMoves = items.filter((m) => m.side === side);
        if (sideMoves.length === 0) return 100;
        const avg =
          sideMoves.reduce((sum, m) => {
            const loss = m.classification === 'brilliant' || m.classification === 'great' ? 0 : m.cpLoss;
            return sum + 100 * Math.exp(-0.0038 * Math.min(600, loss));
          }, 0) / sideMoves.length;
        return Math.round(Math.max(1, Math.min(100, avg)));
      };

      const countSide = (side: 'w' | 'b'): ClassificationCounts => {
        const counts = emptyCounts();
        for (const m of items) {
          if (m.side === side) counts[m.classification] += 1;
        }
        return counts;
      };

      return {
        items: [...items],
        whiteAccuracy: computeAccuracy('w'),
        blackAccuracy: computeAccuracy('b'),
        whiteSummary: countSide('w'),
        blackSummary: countSide('b'),
        engineName: this.engineName,
      };
    };

    // Limit deep sweep to 80 plies max to keep review brisk on very long games.
    const count = Math.min(history.length, 80);

    for (let i = 0; i < count; i++) {
      if (signal?.aborted) return null;
      const entry = history[i];

      let before = evalCache.get(entry.fenBefore);
      if (!before) {
        const res = await this.evaluatePosition(entry.fenBefore, 9, 190, 2);
        if (signal?.aborted) return null;
        if (!res) continue;
        before = res;
        evalCache.set(entry.fenBefore, res);
      }

      let after = evalCache.get(entry.fenAfter);
      if (!after) {
        const res = await this.evaluatePosition(entry.fenAfter, 9, 190, 2);
        if (signal?.aborted) return null;
        if (!res) continue;
        after = res;
        evalCache.set(entry.fenAfter, res);
      }

      const sign = entry.side === 'w' ? 1 : -1;
      const oppSign = -sign;
      const beforeVal = scoreToComparableCp(before.evalWhiteCp, before.evalWhiteMate) * sign;
      const afterVal = scoreToComparableCp(after.evalWhiteCp, after.evalWhiteMate) * sign;
      const rawLoss = Math.max(0, beforeVal - afterVal);
      const isPlayedBest = before.bestMoveSan === entry.san;
      const cpLoss = isPlayedBest ? 0 : Math.min(2000, Math.round(rawLoss));

      // MultiPV=2 margin between best and second-best move before this ply (in cp).
      const onlyMoveGapCp =
        before.secondBestSideCp !== null
          ? Math.max(0, Math.round(beforeVal - before.secondBestSideCp))
          : 0;

      // MultiPV=2 margin between opponent's best and second-best reply after this ply (in cp).
      const oppTopSideCp = scoreToComparableCp(after.evalWhiteCp, after.evalWhiteMate) * oppSign;
      const opponentGapCp =
        after.secondBestSideCp !== null
          ? Math.max(0, Math.round(oppTopSideCp - after.secondBestSideCp))
          : 0;

      const isSacrifice = detectMoveSacrifice(entry.fenBefore, entry.fenAfter, entry.san, entry.side);
      const allowsForcedMate =
        after.evalWhiteMate !== null &&
        after.evalWhiteMate * sign < 0 &&
        !(before.evalWhiteMate !== null && before.evalWhiteMate * sign < 0);

      let classification: MoveClassification;
      if (allowsForcedMate || cpLoss >= 220) {
        classification = 'blunder';
      } else if (cpLoss >= 110) {
        classification = 'mistake';
      } else if (cpLoss >= 55) {
        classification = 'inaccuracy';
      } else if (
        isSacrifice &&
        cpLoss <= 22 &&
        afterVal >= -25 &&
        beforeVal < 750 &&
        i >= 4
      ) {
        // Verified tactical sacrifice that keeps or improves position
        classification = 'brilliant';
      } else if (
        (isPlayedBest || cpLoss <= 12) &&
        onlyMoveGapCp >= 145 &&
        afterVal >= -180 &&
        beforeVal < 900 &&
        i >= 4
      ) {
        // Only strong move in a critical position
        classification = 'great';
      } else if (
        cpLoss <= 45 &&
        ((opponentGapCp >= 120 && afterVal >= -120 && beforeVal < 650 && i >= 4) ||
          (isSacrifice && cpLoss <= 45 && afterVal >= -80))
      ) {
        // Sharp, practical complications forcing a narrow opponent defense
        classification = 'tricky';
      } else if (isPlayedBest || cpLoss <= 10) {
        classification = 'best';
      } else if (cpLoss <= 25) {
        classification = 'excellent';
      } else {
        classification = 'good';
      }

      items.push({
        ply: i + 1,
        moveNumber: Math.floor(i / 2) + 1,
        side: entry.side,
        san: entry.san,
        from: entry.from,
        to: entry.to,
        fenBefore: entry.fenBefore,
        fenAfter: entry.fenAfter,
        evalBeforeCp: before.evalWhiteCp,
        evalBeforeMate: before.evalWhiteMate,
        evalAfterCp: after.evalWhiteCp,
        evalAfterMate: after.evalWhiteMate,
        cpLoss,
        onlyMoveGapCp,
        opponentGapCp,
        isSacrifice,
        bestMoveSan: before.bestMoveSan || entry.san,
        bestMoveUci: before.bestMoveUci,
        bestMoveFrom: before.from,
        bestMoveTo: before.to,
        classification,
      });

      onProgress(i + 1, count);
      onPartialReport?.(buildReport());
    }

    return buildReport();
  }

  terminate() {
    this.cancelActive();
    if (this.worker) {
      try {
        this.worker.postMessage('quit');
      } catch {
        // Ignore worker termination error
      }
      this.worker.terminate();
      this.worker = null;
    }
    this.ready = false;
    this.initPromise = null;
  }
}
