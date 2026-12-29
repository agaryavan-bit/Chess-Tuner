import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Loader2,
  RefreshCw,
  Swords,
  Trophy,
} from 'lucide-react';
import type { ChessBotProfile } from '../data/chessBots';
import type { BotGameEndReason, BotGameOutcome, SavedBotGame } from '../lib/botGames';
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
  StockfishBotEngine,
  type GameMoveReviewItem,
  type GameReviewReport,
} from '../lib/stockfishBotEngine';
import { formatEvaluation } from '../lib/stockfishEngine';
import type { AvatarId, MatchEndReason, MatchMoveRecord } from '../lib/mpTypes';
import { BotAvatar } from './BotAvatar';
import { EvalBar } from './EvalBar';
import { EvalGraph } from './EvalGraph';
import { InteractiveChessboard } from './InteractiveChessboard';
import { LiquidBackdrop } from './LiquidBackdrop';
import { PlayerAvatar } from './PlayerAvatar';

export interface ReviewHistoryEntry {
  san: string;
  from: Square;
  to: Square;
  fenBefore: string;
  fenAfter: string;
  side: 'w' | 'b';
}

export interface BotGameReviewPayload {
  bot: ChessBotProfile;
  playerColor: 'w' | 'b';
  timeControlSec: number;
  outcome: BotGameOutcome;
  reason: BotGameEndReason;
  durationSec: number;
  headline: string;
  history: ReviewHistoryEntry[];
  savedGame?: SavedBotGame;
  precomputedReport?: GameReviewReport | null;
}

export interface OnlineGameReviewPayload {
  isOnline: true;
  matchId: string;
  opponent: {
    name: string;
    rating: number;
    avatarId: AvatarId;
  };
  playerColor: 'w' | 'b';
  timeControlLabel: string;
  outcome: BotGameOutcome;
  reason: MatchEndReason | BotGameEndReason;
  durationSec: number;
  headline: string;
  history: ReviewHistoryEntry[];
  ratingDelta?: {
    before: number;
    after: number;
    delta: number;
  } | null;
  precomputedReport?: GameReviewReport | null;
}

export type GameReviewPayload = BotGameReviewPayload | OnlineGameReviewPayload;

function isOnlineReviewPayload(payload: GameReviewPayload): payload is OnlineGameReviewPayload {
  return 'isOnline' in payload && payload.isOnline === true;
}

interface GameReviewScreenProps {
  payload: GameReviewPayload;
  onBackToBots: () => void;
  onRematch?: () => void;
  backLabel?: string;
}

const STARTING_FEN = new Chess().fen();

function reasonToLabel(reason: BotGameEndReason | MatchEndReason): string {
  switch (reason) {
    case 'checkmate':
      return 'Checkmate';
    case 'stalemate':
      return 'Stalemate';
    case 'resignation':
      return 'Resignation';
    case 'draw_agreement':
      return 'Draw by agreement';
    case 'timeout':
      return 'Time expired';
    case 'timeout_insufficient':
      return 'Timeout vs insufficient material';
    case 'threefold':
      return 'Threefold repetition';
    case 'fifty-move':
    case 'fifty_move':
      return '50-move rule';
    case 'insufficient-material':
    case 'insufficient_material':
      return 'Insufficient material';
    case 'abandonment':
      return 'Opponent disconnected';
    case 'aborted':
      return 'Match cancelled';
    default:
      return 'Draw';
  }
}

export function buildReviewHistoryFromPgn(pgn: string): ReviewHistoryEntry[] {
  const loader = new Chess();
  try {
    loader.loadPgn(pgn);
  } catch {
    return [];
  }
  const verbose = loader.history({ verbose: true });
  const replay = new Chess();
  const out: ReviewHistoryEntry[] = [];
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

export function buildReviewHistoryFromMatchMoves(
  moves: Pick<MatchMoveRecord, 'from' | 'to' | 'promotion' | 'san'>[],
): ReviewHistoryEntry[] {
  const replay = new Chess();
  const out: ReviewHistoryEntry[] = [];
  for (const mv of moves) {
    const fenBefore = replay.fen();
    const res = replay.move({
      from: mv.from as Square,
      to: mv.to as Square,
      promotion: (mv.promotion as 'q' | 'r' | 'b' | 'n' | undefined) ?? undefined,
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

/**
 * Dedicated full-page Chess.com-style Game Review screen.
 * Works for both bot matches and completed online multiplayer games.
 * Runs its own isolated Stockfish 19 MultiPV=2 worker so results stream live
 * with zero interference from live game workers.
 */
export function GameReviewScreen({
  payload,
  onBackToBots,
  onRematch,
  backLabel,
}: GameReviewScreenProps) {
  const isOnline = isOnlineReviewPayload(payload);
  const { playerColor, outcome, reason, headline, history, precomputedReport } = payload;
  const botColor: 'w' | 'b' = playerColor === 'w' ? 'b' : 'w';
  const opponentName = isOnline ? payload.opponent.name : payload.bot.name;
  const opponentRating = isOnline ? payload.opponent.rating : payload.bot.targetRating;
  const resolvedBackLabel = backLabel ?? (isOnline ? 'Back to Play Online' : 'Back to Bots');

  const [reviewCursor, setReviewCursor] = useState<number>(() => history.length);
  const [report, setReport] = useState<GameReviewReport | null>(() => precomputedReport ?? null);
  const [progress, setProgress] = useState<{ done: number; total: number }>({
    done: precomputedReport ? Math.min(history.length, 80) : 0,
    total: Math.min(history.length, 80),
  });
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(
    () => !precomputedReport && history.length > 0,
  );
  const [error, setError] = useState<string | null>(null);
  const [commentary, setCommentary] = useState<ReviewExplanationResult | null>(null);
  const [isExplaining, setIsExplaining] = useState(false);

  const engineRef = useRef<StockfishBotEngine | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const movesListRef = useRef<HTMLDivElement>(null);

  const requestCoachCommentary = useCallback(
    (finalReport: GameReviewReport, controller: AbortController) => {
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

      const notable = finalReport.items
        .filter((m) => momentWeight(m) > 0)
        .sort((a, b) => momentWeight(b) - momentWeight(a));

      if (notable.length > 0) {
        setReviewCursor(notable[0].ply);
      }

      setIsExplaining(true);
      fetchGameReviewExplanation(
        {
          botName: opponentName,
          botTargetRating: opponentRating,
          playerColor,
          result: outcome,
          reason,
          whiteAccuracy: finalReport.whiteAccuracy,
          blackAccuracy: finalReport.blackAccuracy,
          keyMoments: notable.slice(0, 6),
        },
        controller.signal,
      )
        .then((data) => {
          if (!controller.signal.aborted) setCommentary(data);
        })
        .catch(() => {
          // Stockfish 19 numerical & badge review stands complete on its own.
        })
        .finally(() => {
          if (!controller.signal.aborted) setIsExplaining(false);
        });
    },
    [opponentName, opponentRating, outcome, playerColor, reason],
  );

  const runAnalysis = useCallback(
    async (forceRecompute = false) => {
      if (history.length === 0) {
        setIsAnalyzing(false);
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setError(null);
      setCommentary(null);

      if (!forceRecompute && precomputedReport && precomputedReport.items.length > 0) {
        setReport(precomputedReport);
        setIsAnalyzing(false);
        requestCoachCommentary(precomputedReport, controller);
        return;
      }

      setReport(null);
      setIsAnalyzing(true);
      setProgress({ done: 0, total: Math.min(history.length, 80) });

      try {
        let engine = engineRef.current;
        if (!engine) {
          engine = new StockfishBotEngine();
          engineRef.current = engine;
        }
        await engine.init();
        if (controller.signal.aborted) return;

        const finalReport = await engine.analyzeGame(
          history,
          (done, total) => {
            if (!controller.signal.aborted) {
              setProgress({ done, total });
            }
          },
          controller.signal,
          (partial) => {
            if (!controller.signal.aborted) {
              setReport(partial);
            }
          },
        );

        if (controller.signal.aborted || !finalReport) return;
        setReport(finalReport);
        requestCoachCommentary(finalReport, controller);
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(
            err instanceof Error
              ? err.message
              : 'Stockfish 19 could not finish analysing this game.',
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsAnalyzing(false);
        }
      }
    },
    [history, precomputedReport, requestCoachCommentary],
  );

  useEffect(() => {
    void runAnalysis(false);
    return () => {
      abortRef.current?.abort();
      engineRef.current?.terminate();
      engineRef.current = null;
    };
  }, [runAnalysis]);

  // Keyboard navigation for fast Chess.com-style move stepping
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setReviewCursor((c) => Math.max(0, c - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setReviewCursor((c) => Math.min(history.length, c + 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setReviewCursor(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setReviewCursor(history.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [history.length]);

  const displayedFen = useMemo(() => {
    if (reviewCursor === 0) return STARTING_FEN;
    return history[reviewCursor - 1]?.fenAfter ?? STARTING_FEN;
  }, [history, reviewCursor]);

  const displayedLastMove = useMemo(() => {
    if (reviewCursor === 0) return null;
    const entry = history[reviewCursor - 1];
    return entry ? { from: entry.from, to: entry.to } : null;
  }, [history, reviewCursor]);

  const activeItem: GameMoveReviewItem | null = useMemo(() => {
    if (!report || reviewCursor === 0) return null;
    return report.items.find((i) => i.ply === reviewCursor) ?? null;
  }, [report, reviewCursor]);

  const activeNote = useMemo(() => {
    if (!activeItem || !commentary) return null;
    return (
      commentary.keyMomentNotes.find((n) => n.ply === activeItem.ply)?.explanation ?? null
    );
  }, [activeItem, commentary]);

  const keyPlies = useMemo(() => {
    if (!report) return [];
    return report.items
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
  }, [report]);

  const handleJumpNextKey = () => {
    if (keyPlies.length === 0) return;
    const next = keyPlies.find((p) => p > reviewCursor) ?? keyPlies[0];
    setReviewCursor(next);
  };

  const handleJumpClassification = (cls: MoveClassification) => {
    if (!report) return;
    const matches = report.items.filter((m) => m.classification === cls).map((m) => m.ply);
    if (matches.length === 0) return;
    const next = matches.find((p) => p > reviewCursor) ?? matches[0];
    setReviewCursor(next);
  };

  const moveRows = useMemo(() => {
    const rows: {
      num: number;
      white?: { entry: ReviewHistoryEntry; ply: number };
      black?: { entry: ReviewHistoryEntry; ply: number };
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

  const playerAccuracy = report
    ? playerColor === 'w'
      ? report.whiteAccuracy
      : report.blackAccuracy
    : null;
  const botAccuracy = report
    ? botColor === 'w'
      ? report.whiteAccuracy
      : report.blackAccuracy
    : null;

  const activeBoardArrow =
    activeItem &&
    (activeItem.classification === 'inaccuracy' ||
      activeItem.classification === 'mistake' ||
      activeItem.classification === 'blunder' ||
      (activeItem.classification === 'tricky' && activeItem.cpLoss > 15))
      ? {
          from: activeItem.bestMoveFrom,
          to: activeItem.bestMoveTo,
          tone: 'best' as const,
        }
      : null;

  const activeBadge = activeItem
    ? {
        square: activeItem.to,
        symbol: MOVE_CLASSIFICATION_META[activeItem.classification].symbol,
        bgHex: MOVE_CLASSIFICATION_META[activeItem.classification].bgHex,
        label: MOVE_CLASSIFICATION_META[activeItem.classification].label,
      }
    : null;

  const evalCp = activeItem ? activeItem.evalAfterCp : reviewCursor === 0 ? 20 : null;
  const evalMate = activeItem ? activeItem.evalAfterMate : null;
  const progressPct =
    progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0;

  return (
    <main className="relative min-h-screen w-full overflow-y-auto overflow-x-hidden bg-[#070709] px-2 sm:px-4 py-2 sm:py-3">
      <LiquidBackdrop />

      <div className="relative z-10 mx-auto w-full max-w-[1600px] space-y-2.5">
        {/* Top Navigation Bar */}
        <header className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onBackToBots}
              className="liquid-glass-control inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-[13px] font-medium text-white/85 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              {resolvedBackLabel}
            </button>
            <div className="hidden sm:flex items-center gap-2 min-w-0 text-[13px] text-white/60">
              <Trophy
                className={`w-4 h-4 shrink-0 ${
                  outcome === 'win'
                    ? 'text-emerald-300'
                    : outcome === 'loss'
                      ? 'text-rose-300'
                      : 'text-white/70'
                }`}
                aria-hidden="true"
              />
              <span className="font-semibold text-[#F6F8FC] truncate">
                Game Review · {headline}
              </span>
              <span className="text-white/40 shrink-0">({reasonToLabel(reason)})</span>
            </div>
          </div>

          {onRematch && (
            <button
              type="button"
              onClick={onRematch}
              className="liquid-glass-cta inline-flex items-center gap-1.5 h-8 px-4 rounded-full text-[12.5px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Swords className="w-3.5 h-3.5" aria-hidden="true" />
              Rematch {opponentName}
            </button>
          )}
        </header>

        {/* Main Split Layout: Large Board Left | Dedicated Game Report Right */}
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_400px] xl:grid-cols-[minmax(0,1fr)_430px] gap-3.5 lg:gap-5 items-start">
          {/* Chessboard Column */}
          <div className="flex flex-col items-center gap-2">
            {/* Board + EvalBar */}
            <div className="flex items-stretch justify-center gap-2 w-full">
              <EvalBar
                scoreCp={evalCp}
                mate={evalMate}
                orientation={playerColor}
                isSearching={isAnalyzing}
              />
              <InteractiveChessboard
                fen={displayedFen}
                onMoveAttempt={() => {}}
                orientation={playerColor}
                interactiveSide="none"
                lastMove={displayedLastMove}
                engineHighlight={activeBoardArrow}
                engineArrow={activeBoardArrow}
                classificationBadge={activeBadge}
                sizeClassName="w-[min(calc(100vw-46px),calc(100svh-112px))] lg:max-w-[calc(100%-36px)]"
              />
            </div>

            {/* Review Navigation Controls */}
            <div className="grid grid-cols-5 gap-2 w-[min(calc(100vw-16px),calc(100svh-76px))] lg:max-w-full">
              <button
                type="button"
                onClick={() => setReviewCursor(0)}
                disabled={reviewCursor === 0}
                aria-label="Jump to start"
                className="liquid-glass-control h-9 rounded-full inline-flex items-center justify-center text-white/80 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
              >
                <ChevronsLeft className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setReviewCursor((c) => Math.max(0, c - 1))}
                disabled={reviewCursor === 0}
                aria-label="Previous move"
                className="liquid-glass-control h-9 rounded-full inline-flex items-center justify-center gap-1 text-[12.5px] font-medium text-white/85 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
              >
                <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                <span className="hidden sm:inline">Prev</span>
              </button>
              <button
                type="button"
                onClick={handleJumpNextKey}
                disabled={keyPlies.length === 0}
                className="liquid-glass-control h-9 rounded-full inline-flex items-center justify-center text-[12px] font-semibold text-cyan-200 whitespace-nowrap cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
              >
                Key Move
              </button>
              <button
                type="button"
                onClick={() => setReviewCursor((c) => Math.min(history.length, c + 1))}
                disabled={reviewCursor >= history.length}
                aria-label="Next move"
                className="liquid-glass-control h-9 rounded-full inline-flex items-center justify-center gap-1 text-[12.5px] font-medium text-white/85 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
              >
                <span className="hidden sm:inline">Next</span>
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setReviewCursor(history.length)}
                disabled={reviewCursor >= history.length}
                aria-label="Jump to end"
                className="liquid-glass-control h-9 rounded-full inline-flex items-center justify-center text-white/80 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
              >
                <ChevronsRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Dedicated Full Game Review Report Panel */}
          <aside className="liquid-glass-card rounded-[24px] p-4 sm:p-5 space-y-4">
            {/* Players & Accuracy Hero */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h1 className="text-[20px] font-semibold tracking-[-0.025em] text-[#F6F8FC]">
                  Game Report
                </h1>
                <span className="text-[12px] text-white/50 tabular-nums">
                  {Math.ceil(history.length / 2)} moves
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-[16px] bg-white/[0.05] p-3 text-center space-y-1">
                  <div className="flex items-center justify-center gap-1.5 text-[11.5px] text-white/65">
                    <span
                      className={`w-2.5 h-2.5 rounded-full inline-block ${
                        playerColor === 'w' ? 'bg-white' : 'bg-[#1f2430] ring-1 ring-white/40'
                      }`}
                    />
                    <span className="font-medium truncate">You ({playerColor === 'w' ? 'White' : 'Black'})</span>
                  </div>
                  <p className="text-[30px] font-bold tracking-[-0.03em] text-[#F6F8FC] tabular-nums leading-none">
                    {playerAccuracy !== null ? `${playerAccuracy}%` : '—'}
                  </p>
                  <p className="text-[10.5px] text-white/45">Accuracy</p>
                </div>

                <div className="rounded-[16px] bg-white/[0.05] p-3 text-center space-y-1">
                  <div className="flex items-center justify-center gap-1.5 text-[11.5px] text-white/65 min-w-0">
                    {isOnline ? (
                      <PlayerAvatar avatarId={payload.opponent.avatarId} size="sm" />
                    ) : (
                      <BotAvatar bot={payload.bot} size="sm" />
                    )}
                    <span className="font-medium truncate">{opponentName}</span>
                  </div>
                  <p className="text-[30px] font-bold tracking-[-0.03em] text-[#F6F8FC] tabular-nums leading-none">
                    {botAccuracy !== null ? `${botAccuracy}%` : '—'}
                  </p>
                  <p className="text-[10.5px] text-white/45">
                    {isOnline ? `Accuracy · ${opponentRating}` : 'Accuracy'}
                  </p>
                </div>
              </div>
              {isOnline && payload.ratingDelta && (
                <div className="rounded-[12px] bg-white/[0.04] px-3 py-1.5 flex items-center justify-between text-[12px] tabular-nums">
                  <span className="text-white/55">Rating ({payload.timeControlLabel})</span>
                  <span className="font-semibold text-white">
                    {payload.ratingDelta.before} → {payload.ratingDelta.after}{' '}
                    <span
                      className={
                        payload.ratingDelta.delta > 0
                          ? 'text-emerald-300'
                          : payload.ratingDelta.delta < 0
                            ? 'text-rose-300'
                            : 'text-white/55'
                      }
                    >
                      ({payload.ratingDelta.delta > 0 ? `+${payload.ratingDelta.delta}` : payload.ratingDelta.delta})
                    </span>
                  </span>
                </div>
              )}
            </div>

            {/* Live Stockfish Analysis Progress */}
            {isAnalyzing && (
              <div className="rounded-[14px] bg-sky-500/10 ring-1 ring-sky-400/25 p-3 space-y-2">
                <div className="flex items-center justify-between text-[12px] text-sky-100 tabular-nums">
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-300" aria-hidden="true" />
                    Stockfish 19 MultiPV review…
                  </span>
                  <span>
                    {progress.done}/{progress.total} ({progressPct}%)
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-white/[0.1] overflow-hidden">
                  <div
                    className="h-full bg-sky-300 transition-[width] duration-200"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            )}

            {/* Friendly notice when 0 moves played */}
            {history.length === 0 && (
              <p className="rounded-[14px] bg-white/[0.04] px-3.5 py-3 text-[12.5px] text-white/65">
                This game ended before any moves were played, so there is no accuracy report to calculate.
              </p>
            )}

            {/* Error state with Retry */}
            {error && (
              <div className="liquid-glass-notice-error rounded-[14px] p-3 flex items-center justify-between gap-2 text-[12.5px] text-rose-200">
                <span className="inline-flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{error}</span>
                </span>
                <button
                  type="button"
                  onClick={() => void runAnalysis(true)}
                  className="liquid-glass-control h-7 px-3 rounded-full inline-flex items-center gap-1 text-[11.5px] text-white shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" aria-hidden="true" />
                  Retry
                </button>
              </div>
            )}

            {/* Evaluation Swing Graph */}
            {report && report.items.length > 0 && (
              <EvalGraph
                items={report.items}
                activePly={reviewCursor}
                onSelectPly={(ply) => setReviewCursor(ply)}
              />
            )}

            {/* Chess.com-style Move Classification Counts Table */}
            {report && (
              <div className="rounded-[14px] bg-white/[0.04] p-2.5 space-y-0.5">
                <div className="grid grid-cols-[52px_1fr_52px] text-[10.5px] font-medium text-white/45 pb-1 px-1.5 border-b border-white/[0.07]">
                  <span className="text-center truncate" title={playerColor === 'w' ? 'You' : opponentName}>
                    {playerColor === 'w' ? 'You' : isOnline ? 'Opp.' : 'Bot'}
                  </span>
                  <span className="text-center">Classification</span>
                  <span className="text-center truncate" title={playerColor === 'b' ? 'You' : opponentName}>
                    {playerColor === 'b' ? 'You' : isOnline ? 'Opp.' : 'Bot'}
                  </span>
                </div>
                {MOVE_CLASSIFICATION_ORDER.map((cls) => {
                  const meta = MOVE_CLASSIFICATION_META[cls];
                  const wCount = report.whiteSummary[cls];
                  const bCount = report.blackSummary[cls];
                  const hasAny = wCount > 0 || bCount > 0;
                  return (
                    <button
                      key={cls}
                      type="button"
                      disabled={!hasAny}
                      onClick={() => handleJumpClassification(cls)}
                      className={`w-full grid grid-cols-[52px_1fr_52px] items-center px-1.5 py-1 rounded-[8px] text-[12px] tabular-nums transition-colors ${
                        hasAny ? 'hover:bg-white/[0.07] cursor-pointer' : 'opacity-40 cursor-default'
                      }`}
                    >
                      <span className={`text-center font-semibold ${wCount > 0 ? meta.textClass : 'text-white/35'}`}>
                        {wCount}
                      </span>
                      <span className="flex items-center justify-center gap-2">
                        <span
                          className="inline-flex items-center justify-center min-w-[22px] h-[18px] px-1 rounded-full text-[9.5px] font-extrabold leading-none text-white"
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
            )}

            {/* Selected Move Coach Card */}
            {activeItem && (
              <div className="rounded-[14px] bg-white/[0.055] p-3.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[13.5px] tabular-nums">
                  <span className="font-semibold text-[#F6F8FC]">
                    {activeItem.moveNumber}.
                    {activeItem.side === 'b' ? '..' : ''} {activeItem.san}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="inline-flex items-center justify-center min-w-[22px] h-[19px] px-1 rounded-full text-[10px] font-extrabold leading-none text-white"
                      style={{
                        backgroundColor: MOVE_CLASSIFICATION_META[activeItem.classification].bgHex,
                      }}
                    >
                      {MOVE_CLASSIFICATION_META[activeItem.classification].symbol}
                    </span>
                    <span
                      className={`text-[12.5px] font-semibold ${
                        MOVE_CLASSIFICATION_META[activeItem.classification].textClass
                      }`}
                    >
                      {MOVE_CLASSIFICATION_META[activeItem.classification].label}
                    </span>
                  </span>
                </div>
                <p className="text-[11.5px] text-white/55">
                  {MOVE_CLASSIFICATION_META[activeItem.classification].shortDesc}
                </p>
                <p className="text-[12px] text-white/75 tabular-nums">
                  Eval:{' '}
                  {formatEvaluation(activeItem.evalBeforeCp, activeItem.evalBeforeMate)} →{' '}
                  {formatEvaluation(activeItem.evalAfterCp, activeItem.evalAfterMate)}
                  {(activeItem.classification === 'inaccuracy' ||
                    activeItem.classification === 'mistake' ||
                    activeItem.classification === 'blunder' ||
                    activeItem.cpLoss > 18) && (
                    <>
                      {' · '}Best:{' '}
                      <span className="font-semibold text-sky-200">
                        {activeItem.bestMoveSan}
                      </span>
                    </>
                  )}
                </p>
                {activeNote && (
                  <p className="text-[12px] leading-relaxed text-white/80 pt-1">{activeNote}</p>
                )}
              </div>
            )}

            {/* Coach Summary */}
            {commentary?.summary && (
              <div className="rounded-[14px] bg-white/[0.04] p-3.5 space-y-1">
                <p className="text-[11.5px] font-medium text-sky-200/90">Coach Summary</p>
                <p className="text-[12px] leading-relaxed text-white/78">{commentary.summary}</p>
              </div>
            )}

            {isExplaining && !commentary && (
              <p className="inline-flex items-center gap-2 text-[11.5px] text-white/50">
                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                Writing coach notes for your key moves…
              </p>
            )}

            {/* Full Clickable Move History */}
            <div className="space-y-2 pt-1 border-t border-white/[0.08]">
              <div className="flex items-center justify-between text-[12px] text-white/55">
                <span>Move List</span>
                <span className="text-[11px] text-white/40">Click any move · ←/→ keys</span>
              </div>

              <div
                ref={movesListRef}
                className="max-h-[210px] overflow-y-auto pr-1 space-y-1"
              >
                {moveRows.map((row) => {
                  const whiteRev = report?.items.find((i) => i.ply === row.white?.ply);
                  const blackRev = report?.items.find((i) => i.ply === row.black?.ply);
                  const showSymbol = (cls: MoveClassification) =>
                    cls !== 'good' && cls !== 'excellent' && cls !== 'best';
                  return (
                    <div
                      key={row.num}
                      className="grid grid-cols-[28px_1fr_1fr] items-center gap-1 text-[12.5px] tabular-nums"
                    >
                      <span className="text-white/35 text-[11.5px] pl-1">{row.num}.</span>
                      <button
                        type="button"
                        onClick={() => row.white && setReviewCursor(row.white.ply)}
                        className={`text-left px-2 py-1 rounded-[8px] flex items-center justify-between gap-1 transition-colors cursor-pointer ${
                          reviewCursor === row.white?.ply
                            ? 'bg-white/[0.15] text-white font-semibold'
                            : 'hover:bg-white/[0.06] text-white/85'
                        }`}
                      >
                        <span>{row.white?.entry.san}</span>
                        {whiteRev && showSymbol(whiteRev.classification) && (
                          <span
                            className={`text-[10.5px] font-bold ${
                              MOVE_CLASSIFICATION_META[whiteRev.classification].textClass
                            }`}
                          >
                            {MOVE_CLASSIFICATION_META[whiteRev.classification].symbol}
                          </span>
                        )}
                      </button>
                      {row.black ? (
                        <button
                          type="button"
                          onClick={() => setReviewCursor(row.black!.ply)}
                          className={`text-left px-2 py-1 rounded-[8px] flex items-center justify-between gap-1 transition-colors cursor-pointer ${
                            reviewCursor === row.black.ply
                              ? 'bg-white/[0.15] text-white font-semibold'
                              : 'hover:bg-white/[0.06] text-white/75'
                          }`}
                        >
                          <span>{row.black.entry.san}</span>
                          {blackRev && showSymbol(blackRev.classification) && (
                            <span
                              className={`text-[10.5px] font-bold ${
                                MOVE_CLASSIFICATION_META[blackRev.classification].textClass
                              }`}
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
                })}
              </div>
            </div>
          </aside>
        </div>
      </div>
    </main>
  );
}
