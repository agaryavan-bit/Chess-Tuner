import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Move, type Square } from 'chess.js';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  Flag,
  Lightbulb,
  Loader2,
  RotateCcw,
  Swords,
  Trophy,
  Undo2,
  X,
} from 'lucide-react';
import { BOT_CATEGORY_META, type ChessBotProfile } from '../data/chessBots';
import {
  saveBotGame,
  type BotGameEndReason,
  type BotGameOutcome,
  type SavedBotGame,
} from '../lib/botGames';
import {
  MOVE_CLASSIFICATION_META,
  MOVE_CLASSIFICATION_ORDER,
  type MoveClassification,
} from '../lib/moveClassification';
import {
  fetchGameReviewExplanation,
  type ReviewExplanationResult,
} from '../lib/reviewExplainService';
import {
  playCaptureSound,
  playCompleteSound,
  playMoveSound,
} from '../lib/sound';
import {
  StockfishBotEngine,
  type GameMoveReviewItem,
  type GameReviewReport,
} from '../lib/stockfishBotEngine';
import { formatEvaluation } from '../lib/stockfishEngine';
import { BotAvatar } from './BotAvatar';
import { EvalBar } from './EvalBar';
import { EvalGraph } from './EvalGraph';
import type { BotGameReviewPayload } from './GameReviewScreen';
import { InteractiveChessboard } from './InteractiveChessboard';
import { LiquidBackdrop } from './LiquidBackdrop';

interface BotGameScreenProps {
  bot: ChessBotProfile;
  playerColor: 'w' | 'b';
  timeControlSec: number;
  initialSavedGame?: SavedBotGame;
  onBackToBots: () => void;
  onOpenReview?: (payload: BotGameReviewPayload) => void;
}

interface PlayedMoveEntry {
  san: string;
  from: Square;
  to: Square;
  fenBefore: string;
  fenAfter: string;
  side: 'w' | 'b';
}

interface GameResultState {
  outcome: BotGameOutcome;
  reason: BotGameEndReason;
  headline: string;
  detail: string;
  durationSec: number;
}

const STARTING_FEN = new Chess().fen();

function formatClock(ms: number): string {
  const clamped = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function formatDuration(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  if (mins === 0) return `${rem}s`;
  return `${mins}m ${rem}s`;
}

function buildMovesFromPgn(pgn: string): PlayedMoveEntry[] {
  const loader = new Chess();
  try {
    loader.loadPgn(pgn);
  } catch {
    return [];
  }
  const verbose = loader.history({ verbose: true });
  const replay = new Chess();
  const out: PlayedMoveEntry[] = [];
  for (const mv of verbose) {
    const fenBefore = replay.fen();
    const res = replay.move({
      from: mv.from,
      to: mv.to,
      promotion: mv.promotion,
    });
    if (!res) break;
    out.push({
      san: res.san,
      from: res.from,
      to: res.to,
      fenBefore,
      fenAfter: res.after,
      side: res.color,
    });
  }
  return out;
}

function detectDrawReason(chess: Chess): BotGameEndReason {
  if (chess.isStalemate()) return 'stalemate';
  if (chess.isThreefoldRepetition()) return 'threefold';
  if (chess.isInsufficientMaterial()) return 'insufficient-material';
  if (chess.isDrawByFiftyMoves()) return 'fifty-move';
  return 'draw';
}

function reasonToLabel(reason: BotGameEndReason): string {
  switch (reason) {
    case 'checkmate':
      return 'Checkmate';
    case 'stalemate':
      return 'Stalemate';
    case 'resignation':
      return 'Resignation';
    case 'timeout':
      return 'Time expired';
    case 'threefold':
      return 'Threefold repetition';
    case 'fifty-move':
      return '50-move rule';
    case 'insufficient-material':
      return 'Insufficient material';
    default:
      return 'Draw';
  }
}

export function BotGameScreen({
  bot,
  playerColor,
  timeControlSec,
  initialSavedGame,
  onBackToBots,
  onOpenReview,
}: BotGameScreenProps) {
  const botColor: 'w' | 'b' = playerColor === 'w' ? 'b' : 'w';
  const hasClock = timeControlSec > 0;

  const [history, setHistory] = useState<PlayedMoveEntry[]>(() =>
    initialSavedGame ? buildMovesFromPgn(initialSavedGame.pgn) : [],
  );
  const [fen, setFen] = useState<string>(() =>
    initialSavedGame ? initialSavedGame.finalFen : STARTING_FEN,
  );
  const [lastMove, setLastMove] = useState<{ from: Square; to: Square } | null>(() => {
    if (!initialSavedGame) return null;
    const moves = buildMovesFromPgn(initialSavedGame.pgn);
    const last = moves[moves.length - 1];
    return last ? { from: last.from, to: last.to } : null;
  });

  // Live clocks (milliseconds remaining)
  const [whiteClockMs, setWhiteClockMs] = useState(timeControlSec * 1000);
  const [blackClockMs, setBlackClockMs] = useState(timeControlSec * 1000);
  const gameStartRef = useRef<number>(Date.now());
  const lastTickRef = useRef<number>(Date.now());

  // Engine state
  const [engineReady, setEngineReady] = useState(false);
  const [engineName, setEngineName] = useState('Loading Stockfish 19…');
  const [engineError, setEngineError] = useState<string | null>(null);
  const [isBotThinking, setIsBotThinking] = useState(false);
  const [showEvalBar, setShowEvalBar] = useState(true);
  const [evalCp, setEvalCp] = useState<number | null>(null);
  const [evalMate, setEvalMate] = useState<number | null>(null);
  const [isEvalSearching, setIsEvalSearching] = useState(false);

  // Stockfish 19 live Hint state
  const [hintMove, setHintMove] = useState<{
    fen: string;
    san: string;
    from: Square;
    to: Square;
    evalWhiteCp: number | null;
    evalWhiteMate: number | null;
    depth: number;
  } | null>(null);
  const [isHintLoading, setIsHintLoading] = useState(false);

  // Game Over & Review state
  const [result, setResult] = useState<GameResultState | null>(() => {
    if (!initialSavedGame) return null;
    return {
      outcome: initialSavedGame.result,
      reason: initialSavedGame.reason,
      headline:
        initialSavedGame.result === 'win'
          ? `You beat ${bot.name}`
          : initialSavedGame.result === 'loss'
            ? `${bot.name} won`
            : 'Game drawn',
      detail: reasonToLabel(initialSavedGame.reason),
      durationSec: initialSavedGame.durationSec,
    };
  });
  const [showResultsModal, setShowResultsModal] = useState(false);
  const [isReviewMode, setIsReviewMode] = useState(Boolean(initialSavedGame));
  const [reviewCursor, setReviewCursor] = useState<number>(() =>
    initialSavedGame ? buildMovesFromPgn(initialSavedGame.pgn).length : 0,
  );
  const [reviewReport, setReviewReport] = useState<GameReviewReport | null>(null);
  const [reviewProgress, setReviewProgress] = useState<{ done: number; total: number } | null>(null);
  const [isReviewRunning, setIsReviewRunning] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewCommentary, setReviewCommentary] = useState<ReviewExplanationResult | null>(null);
  const [isExplainingReview, setIsExplainingReview] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>(
    initialSavedGame ? 'saved' : 'idle',
  );

  // Concurrency guards to prevent race conditions or duplicate bot moves
  const botEngineRef = useRef<StockfishBotEngine | null>(null);
  const evalEngineRef = useRef<StockfishBotEngine | null>(null);
  const gameTokenRef = useRef(0);
  const botTurnLockedRef = useRef(false);
  const savedForTokenRef = useRef<number>(-1);
  const reviewAbortRef = useRef<AbortController | null>(null);
  const thinkingTimerRef = useRef<number | null>(null);
  const hintRequestIdRef = useRef(0);
  const movesListRef = useRef<HTMLDivElement>(null);

  const chessInstance = useMemo(() => {
    const c = new Chess();
    try {
      c.load(fen);
    } catch {
      // Keep starting FEN if malformed
    }
    return c;
  }, [fen]);

  const currentTurn = chessInstance.turn();
  const isPlayerTurn = !result && !isReviewMode && currentTurn === playerColor;

  // Scroll only inside the move notation container so the page never jumps after a move
  useEffect(() => {
    if (!isReviewMode && movesListRef.current) {
      movesListRef.current.scrollTop = movesListRef.current.scrollHeight;
    }
  }, [history.length, isReviewMode]);

  // Initialize genuine Stockfish 19 workers on mount
  useEffect(() => {
    const botEng = new StockfishBotEngine();
    const evalEng = new StockfishBotEngine();
    botEngineRef.current = botEng;
    evalEngineRef.current = evalEng;

    let active = true;
    botEng
      .init()
      .then(() => {
        if (!active) return;
        const id = botEng.getIdentity();
        setEngineName(id.engineName);
        if (!id.isStockfish19) {
          setEngineError(`Unexpected engine detected (${id.engineName}). Stockfish 19 is required.`);
          return;
        }
        setEngineReady(true);
      })
      .catch((err) => {
        if (!active) return;
        setEngineError(
          err instanceof Error
            ? err.message
            : 'Failed to load Stockfish 19 WebAssembly engine.',
        );
      });

    return () => {
      active = false;
      if (thinkingTimerRef.current) window.clearTimeout(thinkingTimerRef.current);
      reviewAbortRef.current?.abort();
      botEng.terminate();
      evalEng.terminate();
      botEngineRef.current = null;
      evalEngineRef.current = null;
    };
  }, []);

  // Build PGN from history for saving
  const buildCurrentPgn = useCallback((entries: PlayedMoveEntry[]) => {
    const c = new Chess();
    for (const e of entries) {
      c.move({ from: e.from, to: e.to, promotion: undefined });
    }
    return c.pgn();
  }, []);

  const finalizeGame = useCallback(
    (
      outcome: BotGameOutcome,
      reason: BotGameEndReason,
      entries: PlayedMoveEntry[],
      finalFenValue: string,
      headline: string,
      detail: string,
    ) => {
      const token = gameTokenRef.current;
      const durationSec = Math.max(0, Math.round((Date.now() - gameStartRef.current) / 1000));
      setResult({ outcome, reason, headline, detail, durationSec });
      setShowResultsModal(true);
      setIsBotThinking(false);
      botTurnLockedRef.current = false;
      botEngineRef.current?.cancelActive();
      if (thinkingTimerRef.current) {
        window.clearTimeout(thinkingTimerRef.current);
        thinkingTimerRef.current = null;
      }
      playCompleteSound();

      if (savedForTokenRef.current !== token && entries.length > 0) {
        savedForTokenRef.current = token;
        setSaveStatus('saving');
        // Rebuild PGN cleanly preserving promotions via move history replay
        const pgnChess = new Chess();
        for (const entry of entries) {
          pgnChess.move(entry.san);
        }
        void saveBotGame({
          botId: bot.id,
          botName: bot.name,
          botTargetRating: bot.targetRating,
          playerColor,
          result: outcome,
          reason,
          timeControlSec,
          durationSec,
          totalMoves: Math.ceil(entries.length / 2),
          pgn: pgnChess.pgn() || buildCurrentPgn(entries),
          finalFen: finalFenValue,
        })
          .then((id) => setSaveStatus(id ? 'saved' : 'error'))
          .catch(() => setSaveStatus('error'));
      }
    },
    [bot.id, bot.name, bot.targetRating, buildCurrentPgn, playerColor, timeControlSec],
  );

  // Check terminal position right after any move
  const checkGameOverAfterMove = useCallback(
    (nextFen: string, entries: PlayedMoveEntry[]) => {
      const board = new Chess(nextFen);
      if (board.isCheckmate()) {
        const winnerColor = board.turn() === 'w' ? 'b' : 'w';
        const outcome: BotGameOutcome = winnerColor === playerColor ? 'win' : 'loss';
        finalizeGame(
          outcome,
          'checkmate',
          entries,
          nextFen,
          outcome === 'win' ? `Checkmate — you beat ${bot.name}` : `${bot.name} wins by checkmate`,
          outcome === 'win'
            ? `Brilliant finish against ${bot.name} (${bot.targetRating}).`
            : `Study the key turning points in Game Review.`,
        );
        return true;
      }
      if (board.isDraw()) {
        const drawReason = detectDrawReason(board);
        finalizeGame(
          'draw',
          drawReason,
          entries,
          nextFen,
          'Game drawn',
          reasonToLabel(drawReason),
        );
        return true;
      }
      return false;
    },
    [bot.name, bot.targetRating, finalizeGame, playerColor],
  );

  // Optional live game clock ticking cleanly with Date.now() delta
  useEffect(() => {
    if (!hasClock || result || isReviewMode || history.length === 0) return;
    lastTickRef.current = Date.now();
    const interval = window.setInterval(() => {
      const now = Date.now();
      const elapsed = now - lastTickRef.current;
      lastTickRef.current = now;

      if (currentTurn === 'w') {
        setWhiteClockMs((prev) => {
          const next = Math.max(0, prev - elapsed);
          if (next === 0) {
            const outcome: BotGameOutcome = playerColor === 'w' ? 'loss' : 'win';
            finalizeGame(
              outcome,
              'timeout',
              history,
              fen,
              outcome === 'win' ? `${bot.name} ran out of time` : 'Time expired',
              'Won on time.',
            );
          }
          return next;
        });
      } else {
        setBlackClockMs((prev) => {
          const next = Math.max(0, prev - elapsed);
          if (next === 0) {
            const outcome: BotGameOutcome = playerColor === 'b' ? 'loss' : 'win';
            finalizeGame(
              outcome,
              'timeout',
              history,
              fen,
              outcome === 'win' ? `${bot.name} ran out of time` : 'Time expired',
              'Won on time.',
            );
          }
          return next;
        });
      }
    }, 100);
    return () => window.clearInterval(interval);
  }, [bot.name, currentTurn, fen, finalizeGame, hasClock, history, isReviewMode, playerColor, result]);

  // Background Stockfish 19 live side evaluation bar update
  useEffect(() => {
    if (!showEvalBar || isReviewMode || isHintLoading || !engineReady || !evalEngineRef.current) {
      return;
    }
    let active = true;
    setIsEvalSearching(true);
    evalEngineRef.current
      .evaluatePosition(fen, 11, 380, 1)
      .then((res) => {
        if (!active || !res) return;
        setEvalCp(res.evalWhiteCp);
        setEvalMate(res.evalWhiteMate);
      })
      .catch(() => {
        // Ignore transient eval cancel errors
      })
      .finally(() => {
        if (active) setIsEvalSearching(false);
      });
    return () => {
      active = false;
    };
  }, [engineReady, fen, isHintLoading, isReviewMode, showEvalBar]);

  // Bot turn orchestration using genuine Stockfish 19 Web Worker
  useEffect(() => {
    if (result || isReviewMode || !engineReady || engineError) return;
    if (currentTurn !== botColor) return;
    if (botTurnLockedRef.current) return;
    const engine = botEngineRef.current;
    if (!engine) return;

    const turnToken = gameTokenRef.current;
    const startFen = fen;
    const entriesSnapshot = history;
    botTurnLockedRef.current = true;
    setIsBotThinking(true);

    const startedAt = Date.now();
    const desiredDelay =
      bot.engine.thinkTimeMinMs +
      Math.random() * Math.max(0, bot.engine.thinkTimeMaxMs - bot.engine.thinkTimeMinMs);

    engine
      .chooseMove(startFen, bot)
      .then((botResult) => {
        if (turnToken !== gameTokenRef.current) return;
        if (!botResult) {
          botTurnLockedRef.current = false;
          setIsBotThinking(false);
          setEngineError('Stockfish 19 could not return a legal move for this position.');
          return;
        }

        const elapsed = Date.now() - startedAt;
        const remainingWait = Math.max(0, Math.round(desiredDelay - elapsed));

        const commitBotMove = () => {
          if (turnToken !== gameTokenRef.current) return;
          // Double-verify legality strictly against startFen before applying.
          const verify = new Chess(startFen);
          const verified = verify.move({
            from: botResult.move.from,
            to: botResult.move.to,
            promotion: botResult.move.promotion,
          });
          if (!verified) {
            botTurnLockedRef.current = false;
            setIsBotThinking(false);
            setEngineError('Engine returned an invalid move; turn halted safely.');
            return;
          }

          if (verified.isCapture()) {
            playCaptureSound();
          } else {
            playMoveSound();
          }

          const nextEntry: PlayedMoveEntry = {
            san: verified.san,
            from: verified.from,
            to: verified.to,
            fenBefore: startFen,
            fenAfter: verified.after,
            side: verified.color,
          };
          const nextEntries = [...entriesSnapshot, nextEntry];

          botTurnLockedRef.current = false;
          setIsBotThinking(false);
          setHistory(nextEntries);
          setFen(verified.after);
          setLastMove({ from: verified.from, to: verified.to });
          checkGameOverAfterMove(verified.after, nextEntries);
        };

        if (remainingWait > 0) {
          thinkingTimerRef.current = window.setTimeout(commitBotMove, remainingWait);
        } else {
          commitBotMove();
        }
      })
      .catch((err) => {
        if (turnToken !== gameTokenRef.current) return;
        botTurnLockedRef.current = false;
        setIsBotThinking(false);
        setEngineError(
          err instanceof Error
            ? err.message
            : 'Stockfish 19 calculation failed. Restart or check connection.',
        );
      });
  }, [
    bot,
    botColor,
    checkGameOverAfterMove,
    currentTurn,
    engineError,
    engineReady,
    fen,
    history,
    isReviewMode,
    result,
  ]);

  const handlePlayerMove = (move: Move) => {
    if (!isPlayerTurn || botTurnLockedRef.current) return;
    // Double-check legality against current FEN
    const check = new Chess(fen);
    const verified = check.move({
      from: move.from,
      to: move.to,
      promotion: move.promotion,
    });
    if (!verified) return;

    if (verified.isCapture()) {
      playCaptureSound();
    } else {
      playMoveSound();
    }

    const entry: PlayedMoveEntry = {
      san: verified.san,
      from: verified.from,
      to: verified.to,
      fenBefore: fen,
      fenAfter: verified.after,
      side: verified.color,
    };
    const nextEntries = [...history, entry];
    setHistory(nextEntries);
    setFen(verified.after);
    setLastMove({ from: verified.from, to: verified.to });
    setHintMove(null);
    setIsHintLoading(false);
    hintRequestIdRef.current += 1;
    checkGameOverAfterMove(verified.after, nextEntries);
  };

  // Back / Takeback button: undo the player's last move (and bot reply if present) safely
  const handleUndoMove = () => {
    if (result || isReviewMode || history.length === 0) return;
    const hasPlayerMoved = history.some((h) => h.side === playerColor);
    if (!hasPlayerMoved) return;

    gameTokenRef.current += 1;
    botTurnLockedRef.current = false;
    hintRequestIdRef.current += 1;
    if (thinkingTimerRef.current) {
      window.clearTimeout(thinkingTimerRef.current);
      thinkingTimerRef.current = null;
    }
    botEngineRef.current?.cancelActive();
    evalEngineRef.current?.cancelActive();
    setIsBotThinking(false);
    setIsHintLoading(false);
    setHintMove(null);

    let targetLength = history.length - 1;
    while (targetLength > 0 && history[targetLength].side !== playerColor) {
      targetLength -= 1;
    }
    const nextHistory = history.slice(0, targetLength);
    const prevEntry = nextHistory[nextHistory.length - 1];
    setHistory(nextHistory);
    setFen(prevEntry ? prevEntry.fenAfter : STARTING_FEN);
    setLastMove(prevEntry ? { from: prevEntry.from, to: prevEntry.to } : null);
    setEngineError(null);
  };

  // Stockfish 19 Hint powered by full-strength eval worker
  const handleRequestHint = () => {
    if (!isPlayerTurn || !engineReady || engineError || !evalEngineRef.current) return;
    if (hintMove && hintMove.fen === fen) {
      setHintMove(null);
      return;
    }

    const reqId = ++hintRequestIdRef.current;
    const targetFen = fen;
    setIsHintLoading(true);
    setHintMove(null);

    evalEngineRef.current
      .evaluatePosition(targetFen, 14, 700, 1)
      .then((res) => {
        if (reqId !== hintRequestIdRef.current) return;
        if (res && res.bestMoveSan) {
          setHintMove({
            fen: targetFen,
            san: res.bestMoveSan,
            from: res.from,
            to: res.to,
            evalWhiteCp: res.evalWhiteCp,
            evalWhiteMate: res.evalWhiteMate,
            depth: res.depth,
          });
          setEvalCp(res.evalWhiteCp);
          setEvalMate(res.evalWhiteMate);
        }
      })
      .catch(() => {
        // Ignore transient cancel errors
      })
      .finally(() => {
        if (reqId === hintRequestIdRef.current) {
          setIsHintLoading(false);
        }
      });
  };

  const handleRestartGame = () => {
    gameTokenRef.current += 1;
    botTurnLockedRef.current = false;
    savedForTokenRef.current = -1;
    hintRequestIdRef.current += 1;
    if (thinkingTimerRef.current) {
      window.clearTimeout(thinkingTimerRef.current);
      thinkingTimerRef.current = null;
    }
    reviewAbortRef.current?.abort();
    botEngineRef.current?.cancelActive();
    evalEngineRef.current?.cancelActive();

    gameStartRef.current = Date.now();
    lastTickRef.current = Date.now();
    setHistory([]);
    setFen(STARTING_FEN);
    setLastMove(null);
    setWhiteClockMs(timeControlSec * 1000);
    setBlackClockMs(timeControlSec * 1000);
    setResult(null);
    setShowResultsModal(false);
    setIsReviewMode(false);
    setReviewCursor(0);
    setReviewReport(null);
    setReviewProgress(null);
    setReviewError(null);
    setReviewCommentary(null);
    setIsBotThinking(false);
    setHintMove(null);
    setIsHintLoading(false);
    setEvalCp(null);
    setEvalMate(null);
    setSaveStatus('idle');
    setEngineError(null);
  };

  const handleResign = () => {
    if (result) return;
    setHintMove(null);
    setIsHintLoading(false);
    hintRequestIdRef.current += 1;
    finalizeGame(
      'loss',
      'resignation',
      history,
      fen,
      `You resigned`,
      `${bot.name} wins this round.`,
    );
  };

  // Open the dedicated full-page Chess.com-style Game Review screen immediately
  const runPostGameReview = useCallback(async () => {
    setShowResultsModal(false);

    if (onOpenReview) {
      reviewAbortRef.current?.abort();
      botEngineRef.current?.cancelActive();
      evalEngineRef.current?.cancelActive();

      onOpenReview({
        bot,
        playerColor,
        timeControlSec,
        outcome: result?.outcome ?? 'draw',
        reason: result?.reason ?? 'draw',
        durationSec:
          result?.durationSec ??
          Math.max(0, Math.round((Date.now() - gameStartRef.current) / 1000)),
        headline: result?.headline ?? `You vs ${bot.name}`,
        history: history.map((h) => ({
          san: h.san,
          from: h.from,
          to: h.to,
          fenBefore: h.fenBefore,
          fenAfter: h.fenAfter,
          side: h.side,
        })),
        savedGame: initialSavedGame,
      });
      return;
    }

    if (history.length === 0) return;
    setIsReviewMode(true);
    setReviewCursor(history.length);
    setReviewError(null);
    setReviewCommentary(null);
    setIsReviewRunning(true);
    setReviewProgress({ done: 0, total: Math.min(history.length, 80) });

    reviewAbortRef.current?.abort();
    const controller = new AbortController();
    reviewAbortRef.current = controller;

    try {
      const evalEng = evalEngineRef.current;
      if (!evalEng) throw new Error('Stockfish 19 analysis engine unavailable.');

      const report = await evalEng.analyzeGame(
        history.map((h) => ({
          san: h.san,
          from: h.from,
          to: h.to,
          fenBefore: h.fenBefore,
          fenAfter: h.fenAfter,
          side: h.side,
        })),
        (done, total) => setReviewProgress({ done, total }),
        controller.signal,
      );

      if (controller.signal.aborted || !report) return;
      setReviewReport(report);

      // Prioritize brilliant, great, blunder, mistake, tricky, and inaccuracy as key moments
      const momentWeight = (m: GameMoveReviewItem): number => {
        switch (m.classification) {
          case 'brilliant':
            return 1000;
          case 'blunder':
            return 700 + m.cpLoss;
          case 'great':
            return 650;
          case 'mistake':
            return 450 + m.cpLoss;
          case 'tricky':
            return 420;
          case 'inaccuracy':
            return 200 + m.cpLoss;
          default:
            return 0;
        }
      };

      const notable = report.items
        .filter((m) => momentWeight(m) > 0)
        .sort((a, b) => momentWeight(b) - momentWeight(a));

      if (notable.length > 0) {
        setReviewCursor(notable[0].ply);
      }

      // Silently request Gemini plain-English commentary strictly on Stockfish's real findings
      if (result) {
        setIsExplainingReview(true);
        fetchGameReviewExplanation(
          {
            botName: bot.name,
            botTargetRating: bot.targetRating,
            playerColor,
            result: result.outcome,
            reason: result.reason,
            whiteAccuracy: report.whiteAccuracy,
            blackAccuracy: report.blackAccuracy,
            keyMoments: notable.slice(0, 6),
          },
          controller.signal,
        )
          .then((data) => {
            if (!controller.signal.aborted) setReviewCommentary(data);
          })
          .catch(() => {
            // Leave Stockfish numeric review cleanly intact if Gemini fails
          })
          .finally(() => {
            if (!controller.signal.aborted) setIsExplainingReview(false);
          });
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setReviewError(
          err instanceof Error ? err.message : 'Stockfish 19 review could not complete.',
        );
      }
    } finally {
      if (!controller.signal.aborted) {
        setIsReviewRunning(false);
      }
    }
  }, [bot, history, initialSavedGame, onOpenReview, playerColor, result, timeControlSec]);

  // Auto-start real Stockfish review when opening a saved game
  const autoReviewedSavedRef = useRef(false);
  useEffect(() => {
    if (initialSavedGame && engineReady && !autoReviewedSavedRef.current && history.length > 0) {
      autoReviewedSavedRef.current = true;
      void runPostGameReview();
    }
  }, [engineReady, history.length, initialSavedGame, runPostGameReview]);

  // Active board display state (supports both live play and step-by-step review!)
  const displayedFen = useMemo(() => {
    if (!isReviewMode) return fen;
    if (reviewCursor === 0) return STARTING_FEN;
    return history[reviewCursor - 1]?.fenAfter ?? fen;
  }, [fen, history, isReviewMode, reviewCursor]);

  const displayedLastMove = useMemo(() => {
    if (!isReviewMode) return lastMove;
    if (reviewCursor === 0) return null;
    const entry = history[reviewCursor - 1];
    return entry ? { from: entry.from, to: entry.to } : null;
  }, [history, isReviewMode, lastMove, reviewCursor]);

  const activeReviewItem: GameMoveReviewItem | null = useMemo(() => {
    if (!isReviewMode || !reviewReport || reviewCursor === 0) return null;
    return reviewReport.items.find((i) => i.ply === reviewCursor) ?? null;
  }, [isReviewMode, reviewCursor, reviewReport]);

  const activeReviewNote = useMemo(() => {
    if (!activeReviewItem || !reviewCommentary) return null;
    return (
      reviewCommentary.keyMomentNotes.find((n) => n.ply === activeReviewItem.ply)?.explanation ??
      null
    );
  }, [activeReviewItem, reviewCommentary]);

  const displayedEvalCp = activeReviewItem
    ? activeReviewItem.evalAfterCp
    : isReviewMode && reviewCursor === 0
      ? 20
      : evalCp;
  const displayedEvalMate = activeReviewItem
    ? activeReviewItem.evalAfterMate
    : isReviewMode
      ? null
      : evalMate;

  // Two-column algebraic notation rows
  const moveRows = useMemo(() => {
    const rows: {
      num: number;
      white?: { entry: PlayedMoveEntry; ply: number };
      black?: { entry: PlayedMoveEntry; ply: number };
    }[] = [];
    for (let i = 0; i < history.length; i += 2) {
      rows.push({
        num: Math.floor(i / 2) + 1,
        white: { entry: history[i], ply: i + 1 },
        black: history[i + 1] ? { entry: history[i + 1], ply: i + 2 } : undefined,
      });
    }
    return rows;
  }, [history]);

  const getBadgeColor = (cls: MoveClassification) => MOVE_CLASSIFICATION_META[cls].textClass;

  const activeHint = !isReviewMode && hintMove && hintMove.fen === fen ? hintMove : null;
  const canUndoMove = !result && !isReviewMode && history.some((h) => h.side === playerColor);

  // Key plies sorted chronologically for "Next Key" jumping in Game Review
  const keyPlies = useMemo(() => {
    if (!reviewReport) return [];
    return reviewReport.items
      .filter(
        (m) =>
          m.classification === 'brilliant' ||
          m.classification === 'great' ||
          m.classification === 'tricky' ||
          m.classification === 'mistake' ||
          m.classification === 'blunder',
      )
      .map((m) => m.ply)
      .sort((a, b) => a - b);
  }, [reviewReport]);

  const handleJumpNextKey = () => {
    if (keyPlies.length === 0) return;
    const next = keyPlies.find((p) => p > reviewCursor) ?? keyPlies[0];
    setReviewCursor(next);
  };

  const handleJumpClassification = (cls: MoveClassification) => {
    if (!reviewReport) return;
    const matches = reviewReport.items.filter((m) => m.classification === cls).map((m) => m.ply);
    if (matches.length === 0) return;
    const next = matches.find((p) => p > reviewCursor) ?? matches[0];
    setReviewCursor(next);
  };

  const botClockMs = botColor === 'w' ? whiteClockMs : blackClockMs;
  const playerClockMs = playerColor === 'w' ? whiteClockMs : blackClockMs;

  const turnStatusLabel = result
    ? `${result.headline} · ${reasonToLabel(result.reason)}`
    : isBotThinking
      ? `${bot.name} is thinking…`
      : currentTurn === playerColor
        ? `Your turn (${playerColor === 'w' ? 'White' : 'Black'})`
        : `${bot.name}'s turn`;

  const stripWidthClass = showEvalBar
    ? 'w-[min(calc(100vw-16px),calc(100svh-126px))] lg:max-w-full'
    : 'w-[min(calc(100vw-46px),calc(100svh-162px))] lg:max-w-[calc(100%-36px)]';

  const activeBoardArrow = activeHint
    ? { from: activeHint.from, to: activeHint.to, tone: 'hint' as const }
    : activeReviewItem &&
        (activeReviewItem.classification === 'inaccuracy' ||
          activeReviewItem.classification === 'mistake' ||
          activeReviewItem.classification === 'blunder' ||
          (activeReviewItem.classification === 'tricky' && activeReviewItem.cpLoss > 15))
      ? {
          from: activeReviewItem.bestMoveFrom,
          to: activeReviewItem.bestMoveTo,
          tone: 'best' as const,
        }
      : null;

  const activeReviewBadge = activeReviewItem
    ? {
        square: activeReviewItem.to,
        symbol: MOVE_CLASSIFICATION_META[activeReviewItem.classification].symbol,
        bgHex: MOVE_CLASSIFICATION_META[activeReviewItem.classification].bgHex,
        label: MOVE_CLASSIFICATION_META[activeReviewItem.classification].label,
      }
    : null;

  return (
    <main className="relative min-h-screen w-full overflow-y-auto overflow-x-hidden bg-[#070709] px-2 sm:px-4 py-2">
      <LiquidBackdrop />

      <div className="relative z-10 mx-auto w-full max-w-[1600px] space-y-2">
        {/* Top bar */}
        <div className="flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBackToBots}
            className="liquid-glass-control inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-[13px] font-medium text-white/85 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            Back to Bots
          </button>

          <div className="flex items-center gap-2.5 text-[12px] text-white/50">
            <span className="hidden sm:inline truncate">
              {engineReady ? engineName : engineName}
            </span>
            <button
              type="button"
              onClick={() => setShowEvalBar((prev) => !prev)}
              className="liquid-glass-control inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[12px] font-medium text-white/80 hover:text-white whitespace-nowrap cursor-pointer"
            >
              {showEvalBar ? (
                <>
                  <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                  Eval On
                </>
              ) : (
                <>
                  <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                  Eval Off
                </>
              )}
            </button>
          </div>
        </div>

        {/* Engine load error banner (never pretend bots work!) */}
        {engineError && (
          <div
            role="alert"
            className="liquid-glass-notice-error rounded-[16px] px-4 py-2.5 flex items-center gap-2.5 text-[13px] text-rose-200"
          >
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{engineError}</span>
          </div>
        )}

        {/* Main Board + Side Panel Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_390px] gap-3 lg:gap-4 items-start">
          {/* Board Column */}
          <div className="flex flex-col items-center gap-1.5">
            {/* Opponent Strip (top) */}
            <div className={`flex items-center justify-between gap-3 ${stripWidthClass} px-1 min-h-[34px]`}>
              <div className="flex items-center gap-2.5 min-w-0">
                <BotAvatar bot={bot} size="sm" />
                <div className="min-w-0 leading-tight">
                  <div className="flex items-baseline gap-2">
                    <span className="text-[14px] font-semibold text-[#F6F8FC] truncate">
                      {bot.name}
                    </span>
                    <span className="text-[12px] font-medium text-white/65 tabular-nums shrink-0">
                      {bot.targetRating}
                    </span>
                  </div>
                  <p className="text-[11px] text-white/50 truncate">
                    {isBotThinking
                      ? `${bot.name} is thinking…`
                      : `${BOT_CATEGORY_META[bot.difficulty].personalityTitle} · ${bot.personalityLabel}`}
                  </p>
                </div>
              </div>

              {hasClock && (
                <div
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[10px] text-[13.5px] font-semibold tabular-nums shrink-0 ${
                    !result && currentTurn === botColor
                      ? 'bg-white text-[#090a0d]'
                      : 'bg-white/[0.06] text-white/75'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                  {formatClock(botClockMs)}
                </div>
              )}
            </div>

            {/* Side Evaluation Bar + Chessboard */}
            <div className="flex items-stretch justify-center gap-2 w-full">
              {showEvalBar && (
                <EvalBar
                  scoreCp={displayedEvalCp}
                  mate={displayedEvalMate}
                  orientation={playerColor}
                  isSearching={!isReviewMode && isEvalSearching}
                  overrideLabel={
                    result && !isReviewMode
                      ? result.outcome === 'draw'
                        ? '½-½'
                        : (result.outcome === 'win' && playerColor === 'w') ||
                            (result.outcome === 'loss' && playerColor === 'b')
                          ? '1-0'
                          : '0-1'
                      : undefined
                  }
                />
              )}
              <InteractiveChessboard
                fen={displayedFen}
                onMoveAttempt={handlePlayerMove}
                orientation={playerColor}
                interactiveSide={isPlayerTurn && engineReady && !engineError ? playerColor : 'none'}
                lastMove={displayedLastMove}
                engineHighlight={activeBoardArrow}
                engineArrow={activeBoardArrow}
                classificationBadge={activeReviewBadge}
                sizeClassName="w-[min(calc(100vw-46px),calc(100svh-162px))] lg:max-w-[calc(100%-36px)]"
              />
            </div>

            {/* Player Strip (bottom) */}
            <div className={`flex items-center justify-between gap-3 ${stripWidthClass} px-1 min-h-[32px]`}>
              <div className="flex items-center gap-2 min-w-0">
                <div
                  className={`w-6 h-6 rounded-full shrink-0 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.2)] ${
                    playerColor === 'w'
                      ? 'bg-gradient-to-br from-white to-[#cfd6e3]'
                      : 'bg-gradient-to-br from-[#232732] to-[#0d0f14]'
                  }`}
                  aria-hidden="true"
                />
                <div className="min-w-0 leading-tight">
                  <p className="text-[13.5px] font-semibold text-[#F4F6FA] truncate">
                    You · {playerColor === 'w' ? 'White' : 'Black'}
                  </p>
                  <p className="text-[11px] text-white/48 truncate">{turnStatusLabel}</p>
                </div>
              </div>

              {hasClock && (
                <div
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[10px] text-[13.5px] font-semibold tabular-nums shrink-0 ${
                    !result && currentTurn === playerColor
                      ? 'bg-white text-[#090a0d]'
                      : 'bg-white/[0.06] text-white/75'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                  {formatClock(playerClockMs)}
                </div>
              )}
            </div>

            {/* Quick Controls Bar */}
            {isReviewMode ? (
              <div className={`grid grid-cols-4 gap-2 ${stripWidthClass}`}>
                <button
                  type="button"
                  onClick={() => setReviewCursor((c) => Math.max(0, c - 1))}
                  disabled={reviewCursor === 0}
                  className="liquid-glass-control h-9 rounded-full inline-flex items-center justify-center gap-1 text-[12.5px] font-medium text-white/85 whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  Prev
                </button>
                <button
                  type="button"
                  onClick={handleJumpNextKey}
                  disabled={keyPlies.length === 0}
                  className="liquid-glass-control h-9 rounded-full inline-flex items-center justify-center gap-1 text-[12.5px] font-medium text-cyan-200 whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Key
                </button>
                <button
                  type="button"
                  onClick={() => setReviewCursor((c) => Math.min(history.length, c + 1))}
                  disabled={reviewCursor >= history.length}
                  className="liquid-glass-control h-9 rounded-full inline-flex items-center justify-center gap-1 text-[12.5px] font-medium text-white/85 whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Next
                  <ChevronRight className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={handleRestartGame}
                  className="liquid-glass-cta h-9 rounded-full inline-flex items-center justify-center gap-1.5 text-[12.5px] font-semibold whitespace-nowrap cursor-pointer"
                >
                  <Swords className="w-3.5 h-3.5" aria-hidden="true" />
                  Rematch
                </button>
              </div>
            ) : (
              <div className={`grid grid-cols-4 gap-2 ${stripWidthClass}`}>
                <button
                  type="button"
                  onClick={handleUndoMove}
                  disabled={!canUndoMove}
                  aria-label="Take back last move"
                  className="liquid-glass-control h-9 rounded-full inline-flex items-center justify-center gap-1.5 text-[12.5px] font-medium text-white/85 whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Back
                </button>
                <button
                  type="button"
                  onClick={handleRequestHint}
                  disabled={!isPlayerTurn || !engineReady || Boolean(engineError) || isHintLoading}
                  className={`liquid-glass-control h-9 rounded-full inline-flex items-center justify-center gap-1.5 text-[12.5px] font-medium whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    activeHint ? 'text-emerald-200 ring-1 ring-emerald-400/50' : 'text-white/85'
                  }`}
                >
                  {isHintLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-300" aria-hidden="true" />
                  ) : (
                    <Lightbulb
                      className={`w-3.5 h-3.5 ${activeHint ? 'text-emerald-300' : 'text-amber-200/90'}`}
                      aria-hidden="true"
                    />
                  )}
                  Hint
                </button>
                <button
                  type="button"
                  onClick={handleRestartGame}
                  className="liquid-glass-control h-9 rounded-full inline-flex items-center justify-center gap-1.5 text-[12.5px] font-medium text-white/85 whitespace-nowrap cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  Restart
                </button>
                <button
                  type="button"
                  onClick={handleResign}
                  disabled={Boolean(result) || history.length === 0}
                  className="liquid-glass-control h-9 rounded-full inline-flex items-center justify-center gap-1.5 text-[12.5px] font-medium text-rose-200/90 hover:text-rose-100 whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Flag className="w-3.5 h-3.5" aria-hidden="true" />
                  Resign
                </button>
              </div>
            )}
          </div>

          {/* Right Liquid Glass Panel */}
          <aside className="liquid-glass-card rounded-[24px] p-4 sm:p-5 space-y-4">
            {/* Thinking / Status Header */}
            <div className="space-y-1.5 pb-3 border-b border-white/[0.08]">
              <div className="flex items-center justify-between gap-2">
                <h1 className="text-[18px] font-semibold tracking-[-0.02em] text-[#F6F8FC]">
                  {isReviewMode ? 'Game Review' : `vs ${bot.name}`}
                </h1>
                <span className="text-[12px] font-medium text-white/55 tabular-nums">
                  {hasClock ? `${Math.round(timeControlSec / 60)} min` : 'Unlimited'}
                </span>
              </div>

              <div className="flex items-center gap-2 text-[12.5px] text-white/70">
                {isBotThinking && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-300 shrink-0" aria-hidden="true" />
                )}
                <span>{turnStatusLabel}</span>
              </div>

              {saveStatus === 'saved' && result && (
                <p className="text-[11px] text-emerald-300/80">
                  Saved to your game history
                </p>
              )}
            </div>

            {/* Active Stockfish 19 Hint Card */}
            {activeHint && (
              <div className="rounded-[14px] bg-emerald-500/12 ring-1 ring-emerald-400/35 px-3.5 py-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Lightbulb className="w-4 h-4 text-emerald-300 shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-[12.5px] font-semibold text-emerald-200 tabular-nums truncate">
                      Hint: {activeHint.san}{' '}
                      <span className="font-normal text-emerald-300/80">
                        ({formatEvaluation(activeHint.evalWhiteCp, activeHint.evalWhiteMate)} · d{activeHint.depth})
                      </span>
                    </p>
                    <p className="text-[11px] text-white/55">
                      Top Stockfish 19 suggestion
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setHintMove(null)}
                  aria-label="Dismiss hint"
                  className="p-1 rounded-full text-white/55 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {/* Post-Game Review Summary Panel */}
            {isReviewMode && (
              <div className="space-y-3">
                {isReviewRunning && reviewProgress && (
                  <div className="rounded-[14px] bg-white/[0.04] p-3.5 space-y-2">
                    <div className="flex items-center justify-between text-[12px] text-white/75 tabular-nums">
                      <span className="inline-flex items-center gap-2">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-300" aria-hidden="true" />
                        Analysing MultiPV with Stockfish 19…
                      </span>
                      <span>
                        {reviewProgress.done}/{reviewProgress.total}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                      <div
                        className="h-full bg-sky-300 transition-[width] duration-200"
                        style={{
                          width: `${
                            reviewProgress.total > 0
                              ? Math.round((reviewProgress.done / reviewProgress.total) * 100)
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                {reviewError && (
                  <p className="liquid-glass-notice-error rounded-[14px] px-3.5 py-2.5 text-[12.5px] text-rose-200">
                    {reviewError}
                  </p>
                )}

                {reviewReport && (
                  <>
                    {/* Accuracy comparison cards */}
                    <div className="grid grid-cols-2 gap-2">
                      <div className="rounded-[14px] bg-white/[0.045] p-2.5 text-center">
                        <p className="text-[11px] text-white/55">White Accuracy</p>
                        <p className="text-[22px] font-bold text-[#F6F8FC] tabular-nums leading-tight mt-0.5">
                          {reviewReport.whiteAccuracy}%
                        </p>
                      </div>
                      <div className="rounded-[14px] bg-white/[0.045] p-2.5 text-center">
                        <p className="text-[11px] text-white/55">Black Accuracy</p>
                        <p className="text-[22px] font-bold text-[#F6F8FC] tabular-nums leading-tight mt-0.5">
                          {reviewReport.blackAccuracy}%
                        </p>
                      </div>
                    </div>

                    {/* Interactive Advantage Swing Graph */}
                    <EvalGraph
                      items={reviewReport.items}
                      activePly={reviewCursor}
                      onSelectPly={(ply) => setReviewCursor(ply)}
                    />

                    {/* Chess.com-style Move Classification Breakdown Table */}
                    <div className="rounded-[14px] bg-white/[0.04] p-2.5 space-y-0.5">
                      <div className="grid grid-cols-[36px_1fr_36px] text-[10.5px] font-medium text-white/40 pb-1 px-1.5 border-b border-white/[0.06]">
                        <span className="text-center">W</span>
                        <span className="text-center">Move Type</span>
                        <span className="text-center">B</span>
                      </div>
                      {MOVE_CLASSIFICATION_ORDER.map((cls) => {
                        const meta = MOVE_CLASSIFICATION_META[cls];
                        const wCount = reviewReport.whiteSummary[cls];
                        const bCount = reviewReport.blackSummary[cls];
                        const hasAny = wCount > 0 || bCount > 0;
                        return (
                          <button
                            key={cls}
                            type="button"
                            disabled={!hasAny}
                            onClick={() => handleJumpClassification(cls)}
                            className={`w-full grid grid-cols-[36px_1fr_36px] items-center px-1.5 py-1 rounded-[8px] text-[12px] tabular-nums transition-colors ${
                              hasAny
                                ? 'hover:bg-white/[0.06] cursor-pointer'
                                : 'opacity-40 cursor-default'
                            }`}
                          >
                            <span className={`text-center font-semibold ${wCount > 0 ? meta.textClass : 'text-white/35'}`}>
                              {wCount}
                            </span>
                            <span className="flex items-center justify-center gap-1.5">
                              <span
                                className="inline-flex items-center justify-center min-w-[20px] h-[18px] px-1 rounded-full text-[9.5px] font-extrabold leading-none text-white"
                                style={{ backgroundColor: meta.bgHex }}
                              >
                                {meta.symbol}
                              </span>
                              <span className={`font-medium ${meta.textClass}`}>{meta.label}</span>
                            </span>
                            <span className={`text-center font-semibold ${bCount > 0 ? meta.textClass : 'text-white/35'}`}>
                              {bCount}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Active Reviewed Move Detail Card */}
                    {activeReviewItem && (
                      <div className="rounded-[14px] bg-white/[0.05] p-3 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[13px] tabular-nums">
                          <span className="font-semibold text-[#F6F8FC]">
                            {activeReviewItem.moveNumber}.
                            {activeReviewItem.side === 'b' ? '..' : ''} {activeReviewItem.san}
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span
                              className="inline-flex items-center justify-center min-w-[20px] h-[18px] px-1 rounded-full text-[10px] font-extrabold leading-none text-white"
                              style={{
                                backgroundColor:
                                  MOVE_CLASSIFICATION_META[activeReviewItem.classification].bgHex,
                              }}
                            >
                              {MOVE_CLASSIFICATION_META[activeReviewItem.classification].symbol}
                            </span>
                            <span
                              className={`text-[12px] font-semibold ${getBadgeColor(
                                activeReviewItem.classification,
                              )}`}
                            >
                              {MOVE_CLASSIFICATION_META[activeReviewItem.classification].label}
                            </span>
                          </span>
                        </div>
                        <p className="text-[11.5px] text-white/55">
                          {MOVE_CLASSIFICATION_META[activeReviewItem.classification].shortDesc}
                        </p>
                        <p className="text-[12px] text-white/70 tabular-nums">
                          Eval:{' '}
                          {formatEvaluation(
                            activeReviewItem.evalBeforeCp,
                            activeReviewItem.evalBeforeMate,
                          )}{' '}
                          →{' '}
                          {formatEvaluation(
                            activeReviewItem.evalAfterCp,
                            activeReviewItem.evalAfterMate,
                          )}
                          {(activeReviewItem.classification === 'inaccuracy' ||
                            activeReviewItem.classification === 'mistake' ||
                            activeReviewItem.classification === 'blunder' ||
                            activeReviewItem.cpLoss > 18) && (
                            <>
                              {' · '}Best:{' '}
                              <span className="font-semibold text-sky-200">
                                {activeReviewItem.bestMoveSan}
                              </span>
                            </>
                          )}
                        </p>
                        {activeReviewNote && (
                          <p className="text-[12px] leading-relaxed text-white/78 pt-0.5">
                            {activeReviewNote}
                          </p>
                        )}
                      </div>
                    )}

                    {reviewCommentary?.summary && (
                      <div className="rounded-[14px] bg-white/[0.04] p-3 space-y-1">
                        <p className="text-[11.5px] font-medium text-sky-200/90">
                          Coach Summary
                        </p>
                        <p className="text-[12px] leading-relaxed text-white/75">
                          {reviewCommentary.summary}
                        </p>
                      </div>
                    )}

                    {isExplainingReview && !reviewCommentary && (
                      <p className="inline-flex items-center gap-2 text-[11.5px] text-white/50">
                        <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                        Explaining Stockfish findings…
                      </p>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Algebraic Move History */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[12px] text-white/55">
                <span>Move History</span>
                <span className="tabular-nums">
                  {Math.ceil(history.length / 2)}{' '}
                  {Math.ceil(history.length / 2) === 1 ? 'move' : 'moves'}
                </span>
              </div>

              <div
                ref={movesListRef}
                className={`${
                  isReviewMode ? 'max-h-[200px]' : 'max-h-[320px] lg:max-h-[420px]'
                } overflow-y-auto pr-1 space-y-1`}
              >
                {moveRows.length === 0 ? (
                  <p className="py-6 text-center text-[12.5px] text-white/40">
                    {playerColor === 'w'
                      ? 'Make your opening move on the board.'
                      : `${bot.name} opens the game…`}
                  </p>
                ) : (
                  moveRows.map((row) => {
                    const whiteRev = reviewReport?.items.find((i) => i.ply === row.white?.ply);
                    const blackRev = reviewReport?.items.find((i) => i.ply === row.black?.ply);
                    const showSymbol = (cls: MoveClassification) =>
                      cls !== 'good' && cls !== 'excellent' && cls !== 'best';
                    return (
                      <div
                        key={row.num}
                        className="grid grid-cols-[26px_1fr_1fr] items-center gap-1 text-[12.5px] tabular-nums"
                      >
                        <span className="text-white/35 text-[11.5px] pl-1">{row.num}.</span>
                        <button
                          type="button"
                          onClick={() => {
                            if (row.white) {
                              setIsReviewMode(true);
                              setReviewCursor(row.white.ply);
                            }
                          }}
                          className={`text-left px-2 py-1 rounded-[8px] flex items-center justify-between gap-1 transition-colors cursor-pointer ${
                            isReviewMode && reviewCursor === row.white?.ply
                              ? 'bg-white/[0.14] text-white font-semibold'
                              : 'hover:bg-white/[0.06] text-white/85'
                          }`}
                        >
                          <span>{row.white?.entry.san}</span>
                          {whiteRev && showSymbol(whiteRev.classification) && (
                            <span
                              className={`text-[10.5px] font-bold ${getBadgeColor(
                                whiteRev.classification,
                              )}`}
                            >
                              {MOVE_CLASSIFICATION_META[whiteRev.classification].symbol}
                            </span>
                          )}
                        </button>
                        {row.black ? (
                          <button
                            type="button"
                            onClick={() => {
                              if (row.black) {
                                setIsReviewMode(true);
                                setReviewCursor(row.black.ply);
                              }
                            }}
                            className={`text-left px-2 py-1 rounded-[8px] flex items-center justify-between gap-1 transition-colors cursor-pointer ${
                              isReviewMode && reviewCursor === row.black.ply
                                ? 'bg-white/[0.14] text-white font-semibold'
                                : 'hover:bg-white/[0.06] text-white/75'
                            }`}
                          >
                            <span>{row.black.entry.san}</span>
                            {blackRev && showSymbol(blackRev.classification) && (
                              <span
                                className={`text-[10.5px] font-bold ${getBadgeColor(
                                  blackRev.classification,
                                )}`}
                              >
                                {MOVE_CLASSIFICATION_META[blackRev.classification].symbol}
                              </span>
                            )}
                          </button>
                        ) : (
                          <span />
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {result && !isReviewMode && (
              <div className="pt-3 border-t border-white/[0.08] flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => void runPostGameReview()}
                  className="liquid-glass-cta w-full h-11 rounded-full text-[13.5px] font-semibold cursor-pointer"
                >
                  Review the Game
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleRestartGame}
                    className="liquid-glass-control h-10 rounded-full text-[13px] font-medium text-white/90 cursor-pointer"
                  >
                    Play Again
                  </button>
                  <button
                    type="button"
                    onClick={onBackToBots}
                    className="liquid-glass-control h-10 rounded-full text-[13px] font-medium text-white/90 cursor-pointer"
                  >
                    Choose Bot
                  </button>
                </div>
              </div>
            )}
          </aside>
        </div>
      </div>

      {/* Post-Game Results Overlay Modal */}
      <AnimatePresence>
        {showResultsModal && result && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/65 backdrop-blur-md flex items-center justify-center p-4"
            onClick={() => setShowResultsModal(false)}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="Game result"
              initial={{ opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 8 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="liquid-glass-card w-full max-w-[420px] rounded-[28px] p-6 space-y-5 text-center"
            >
              <div className="flex flex-col items-center gap-3">
                <div
                  className={`w-14 h-14 rounded-full flex items-center justify-center ${
                    result.outcome === 'win'
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : result.outcome === 'loss'
                        ? 'bg-rose-500/20 text-rose-300'
                        : 'bg-white/10 text-white/85'
                  }`}
                >
                  <Trophy className="w-7 h-7" aria-hidden="true" />
                </div>

                <div>
                  <h2 className="text-[22px] font-semibold tracking-[-0.025em] text-[#F6F8FC]">
                    {result.headline}
                  </h2>
                  <p className="mt-1 text-[13.5px] text-white/60 tabular-nums">
                    {reasonToLabel(result.reason)} · vs {bot.name} ({bot.targetRating})
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 text-center">
                <div className="rounded-[14px] bg-white/[0.045] p-3">
                  <p className="text-[11.5px] text-white/50">Total Moves</p>
                  <p className="text-[18px] font-semibold text-[#F6F8FC] tabular-nums">
                    {Math.ceil(history.length / 2)}
                  </p>
                </div>
                <div className="rounded-[14px] bg-white/[0.045] p-3">
                  <p className="text-[11.5px] text-white/50">
                    {hasClock ? 'Duration' : 'Time Control'}
                  </p>
                  <p className="text-[18px] font-semibold text-[#F6F8FC] tabular-nums">
                    {hasClock ? formatDuration(result.durationSec) : 'Unlimited'}
                  </p>
                </div>
              </div>

              <div className="flex flex-col gap-2.5">
                <button
                  type="button"
                  onClick={() => void runPostGameReview()}
                  className="liquid-glass-cta w-full h-11 rounded-full text-[13.5px] font-semibold cursor-pointer"
                >
                  Review the Game
                </button>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={handleRestartGame}
                    className="liquid-glass-control h-10 rounded-full text-[13px] font-medium text-white/90 cursor-pointer"
                  >
                    Play Again
                  </button>
                  <button
                    type="button"
                    onClick={onBackToBots}
                    className="liquid-glass-control h-10 rounded-full text-[13px] font-medium text-white/90 cursor-pointer"
                  >
                    Choose Another Bot
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
}
