import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Move, type Square } from 'chess.js';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Compass,
  Eye,
  EyeOff,
  Loader2,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import type { EnrichedOpeningResponse, OpeningDefinition } from '../data/openings.types';
import {
  fetchEngineMoveExplanation,
  type EngineMoveExplanation,
} from '../lib/explainMoveService';
import { saveLessonProgress } from '../lib/lessonProgress';
import { fetchOpeningEnrichment } from '../lib/openingService';
import {
  playCaptureSound,
  playCompleteSound,
  playCorrectSound,
  playIncorrectSound,
  playMoveSound,
} from '../lib/sound';
import {
  formatEvaluation,
  StockfishEngineManager,
  type StockfishAnalysisResult,
  type StockfishCandidateLine,
} from '../lib/stockfishEngine';
import { EvalBar } from './EvalBar';
import { InteractiveChessboard, type MoveFeedback } from './InteractiveChessboard';
import { LiquidBackdrop } from './LiquidBackdrop';
import { StockfishAnalysisPanel } from './StockfishAnalysisPanel';

interface OpeningLessonScreenProps {
  opening: OpeningDefinition;
  initialCompleted: boolean;
  onBackToOpenings: () => void;
  onProgressUpdated: (params: {
    openingId: string;
    variationId: string;
    completed: boolean;
    bestStep: number;
    totalSteps: number;
  }) => void;
}

type PracticeMode = 'guided' | 'explore';

interface LessonFeedbackBanner {
  tone: 'neutral' | 'correct' | 'incorrect' | 'complete';
  title: string;
  detail: string;
}

interface HistoryEntry {
  san: string;
  from: Square;
  to: Square;
  fen: string;
}

const STARTING_FEN = new Chess().fen();

function getFenAndLastMove(moves: string[], plyCount: number): {
  fen: string;
  lastMove: { from: Square; to: Square } | null;
} {
  const chess = new Chess();
  let lastMove: { from: Square; to: Square } | null = null;
  const bounded = Math.max(0, Math.min(plyCount, moves.length));

  for (let i = 0; i < bounded; i++) {
    const res = chess.move(moves[i]);
    if (!res) break;
    lastMove = { from: res.from, to: res.to };
  }
  return { fen: chess.fen(), lastMove };
}

function getExpectedMoveDetails(
  fen: string,
  expectedSan: string | undefined,
): { from: Square | null; to: Square | null } {
  if (!expectedSan) return { from: null, to: null };
  const chess = new Chess(fen);
  const res = chess.move(expectedSan);
  if (!res) return { from: null, to: null };
  return { from: res.from, to: res.to };
}

function buildHistoryFromMainline(moves: string[], plyCount: number): HistoryEntry[] {
  const chess = new Chess();
  const list: HistoryEntry[] = [];
  const bounded = Math.max(0, Math.min(plyCount, moves.length));
  for (let i = 0; i < bounded; i++) {
    const res = chess.move(moves[i]);
    if (!res) break;
    list.push({
      san: res.san,
      from: res.from,
      to: res.to,
      fen: res.after,
    });
  }
  return list;
}

/**
 * Curate a clean list of legal moves for quick opponent-move selection chips.
 */
function getQuickOpponentMoves(fen: string, expectedSan?: string): { san: string; isMainline: boolean }[] {
  const chess = new Chess(fen);
  const legalMoves = chess.moves();
  if (legalMoves.length === 0) return [];

  // Popular opening developing moves prioritized first so common deviations appear immediately.
  const priorityOrder = [
    'e5', 'c5', 'e6', 'c6', 'd5', 'd6', 'Nf6', 'Nc6', 'g6', 'b6', 'f5',
    'e4', 'd4', 'c4', 'Nf3', 'Nc3', 'Bc4', 'Bb5', 'Bf4', 'g3', 'Be7',
    'Bc5', 'Bb4', 'Bg4', 'Bg7', 'exd5', 'cxd4', 'exd4', 'dxc4', 'O-O',
  ];

  const picked: { san: string; isMainline: boolean }[] = [];
  const added = new Set<string>();

  if (expectedSan && legalMoves.includes(expectedSan)) {
    picked.push({ san: expectedSan, isMainline: true });
    added.add(expectedSan);
  }

  for (const preferred of priorityOrder) {
    if (picked.length >= 10) break;
    if (!added.has(preferred) && legalMoves.includes(preferred)) {
      picked.push({ san: preferred, isMainline: false });
      added.add(preferred);
    }
  }

  for (const legal of legalMoves) {
    if (picked.length >= 10) break;
    if (!added.has(legal)) {
      picked.push({ san: legal, isMainline: false });
      added.add(legal);
    }
  }

  return picked;
}

export function OpeningLessonScreen({
  opening,
  initialCompleted,
  onBackToOpenings,
  onProgressUpdated,
}: OpeningLessonScreenProps) {
  const userSide: 'w' | 'b' = opening.side === 'black' ? 'b' : 'w';
  const opponentSide: 'w' | 'b' = userSide === 'w' ? 'b' : 'w';
  const userSideLabel = userSide === 'w' ? 'White' : 'Black';
  const opponentSideLabel = opponentSide === 'w' ? 'White' : 'Black';
  const backButtonLabel = userSide === 'w' ? 'White Openings' : 'Black Openings';

  const [mode, setMode] = useState<PracticeMode>('guided');
  const [variationIndex, setVariationIndex] = useState(0);
  const variation = opening.variations[variationIndex];
  const moveSanList = useMemo(() => variation.moves.map((m) => m.san), [variation]);

  // --- Mode A: Guided Opening Practice state ---
  const [stepIndex, setStepIndex] = useState(0);
  const [guidedFen, setGuidedFen] = useState(() => STARTING_FEN);
  const [guidedLastMove, setGuidedLastMove] = useState<{ from: Square; to: Square } | null>(null);
  const [boardFeedback, setBoardFeedback] = useState<MoveFeedback | null>(null);
  const [banner, setBanner] = useState<LessonFeedbackBanner>(() => ({
    tone: 'neutral',
    title: userSide === 'w' ? 'Your turn as White' : 'White plays the first move',
    detail: variation.summary,
  }));
  const [showHint, setShowHint] = useState(true);
  const [isAnimating, setIsAnimating] = useState(false);
  const [bestStepReached, setBestStepReached] = useState(0);
  const [lessonCompletedOnce, setLessonCompletedOnce] = useState(initialCompleted);

  // Silent background Gemini enrichment for Guided mode
  const [enrichment, setEnrichment] = useState<EnrichedOpeningResponse | null>(null);
  const [isEnriching, setIsEnriching] = useState(false);
  const [enrichmentError, setEnrichmentError] = useState<string | null>(null);

  // --- Mode B: Explore Opponent Moves + Stockfish 19 state ---
  const [exploreHistory, setExploreHistory] = useState<HistoryEntry[]>([]);
  const [exploreCursor, setExploreCursor] = useState(0); // number of applied plies from exploreHistory
  const [analysisDepth, setAnalysisDepth] = useState(18);
  const [maxTimeMs, setMaxTimeMs] = useState(0);
  const [analysis, setAnalysis] = useState<StockfishAnalysisResult | null>(null);
  const [previewedCandidate, setPreviewedCandidate] = useState<StockfishCandidateLine | null>(null);
  const [moveExplanation, setMoveExplanation] = useState<EngineMoveExplanation | null>(null);
  const [isExplaining, setIsExplaining] = useState(false);
  const [explanationError, setExplanationError] = useState<string | null>(null);

  const [guidedEvalCp, setGuidedEvalCp] = useState<number | null>(null);
  const [guidedEvalMate, setGuidedEvalMate] = useState<number | null>(null);
  const [isGuidedEvalSearching, setIsGuidedEvalSearching] = useState(false);

  const engineRef = useRef<StockfishEngineManager | null>(null);
  const explanationAbortRef = useRef<AbortController | null>(null);
  const lastExplainedKeyRef = useRef<string>('');
  const timersRef = useRef<number[]>([]);

  const clearScheduledTimers = useCallback(() => {
    for (const timer of timersRef.current) {
      window.clearTimeout(timer);
    }
    timersRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      clearScheduledTimers();
      explanationAbortRef.current?.abort();
      engineRef.current?.terminate();
      engineRef.current = null;
    };
  }, [clearScheduledTimers]);

  const getOrCreateEngine = useCallback(() => {
    if (!engineRef.current) {
      engineRef.current = new StockfishEngineManager();
    }
    return engineRef.current;
  }, []);

  // Update the vertical side EvalBar live during Guided Practice using Stockfish 19.
  useEffect(() => {
    if (mode !== 'guided') return;
    const engine = getOrCreateEngine();
    void engine
      .analyze({
        fen: guidedFen,
        depth: 12,
        moveTimeMs: 420,
        multiPv: 1,
        onUpdate: (result) => {
          if (result.fen !== guidedFen) return;
          setIsGuidedEvalSearching(result.isSearching);
          if (result.bestMove) {
            setGuidedEvalCp(result.bestMove.scoreCp);
            setGuidedEvalMate(result.bestMove.mate);
          }
        },
      })
      .catch(() => {
        setIsGuidedEvalSearching(false);
      });
  }, [getOrCreateEngine, guidedFen, mode]);

  // Derived Explore state
  const exploreFen = exploreCursor === 0 ? STARTING_FEN : exploreHistory[exploreCursor - 1].fen;
  const exploreLastMove =
    exploreCursor === 0
      ? null
      : {
          from: exploreHistory[exploreCursor - 1].from,
          to: exploreHistory[exploreCursor - 1].to,
        };
  const exploreChess = useMemo(() => {
    const c = new Chess();
    c.load(exploreFen);
    return c;
  }, [exploreFen]);
  const exploreTurn = exploreChess.turn();
  const exploreIsGameOver = exploreChess.isGameOver();

  const isFollowingMainline = useMemo(() => {
    for (let i = 0; i < exploreCursor; i++) {
      if (exploreHistory[i]?.san !== moveSanList[i]) return false;
    }
    return true;
  }, [exploreCursor, exploreHistory, moveSanList]);

  const quickOpponentMoves = useMemo(() => {
    if (exploreTurn !== opponentSide || exploreIsGameOver) return [];
    const expectedAtCursor = isFollowingMainline ? moveSanList[exploreCursor] : undefined;
    return getQuickOpponentMoves(exploreFen, expectedAtCursor);
  }, [exploreCursor, exploreFen, exploreIsGameOver, exploreTurn, isFollowingMainline, moveSanList, opponentSide]);

  const runStockfishAnalysis = useCallback(
    (targetFen: string, depthOverride?: number, timeOverride?: number) => {
      const engine = getOrCreateEngine();
      explanationAbortRef.current?.abort();
      setMoveExplanation(null);
      setExplanationError(null);
      setPreviewedCandidate(null);
      lastExplainedKeyRef.current = '';

      void engine.analyze({
        fen: targetFen,
        depth: depthOverride ?? analysisDepth,
        moveTimeMs: timeOverride ?? maxTimeMs,
        multiPv: 3,
        onUpdate: (result) => {
          setAnalysis(result);
        },
      });
    },
    [analysisDepth, getOrCreateEngine, maxTimeMs],
  );

  // Trigger silent Gemini explanation ONLY after Stockfish finishes analysing a real bestmove.
  useEffect(() => {
    if (mode !== 'explore') return;
    if (!analysis || analysis.isSearching || !analysis.bestMove || analysis.error) return;
    if (analysis.fen !== exploreFen) return;

    const best = analysis.bestMove;
    const evalText = formatEvaluation(best.scoreCp, best.mate);
    const key = `${analysis.fen}:${best.san}:${evalText}`;
    if (lastExplainedKeyRef.current === key) return;
    lastExplainedKeyRef.current = key;

    explanationAbortRef.current?.abort();
    const controller = new AbortController();
    explanationAbortRef.current = controller;

    setIsExplaining(true);
    setExplanationError(null);

    const lastSan = exploreCursor > 0 ? exploreHistory[exploreCursor - 1]?.san : undefined;

    fetchEngineMoveExplanation(
      {
        openingName: `${opening.name} (${variation.name})`,
        fen: analysis.fen,
        sideToMove: exploreTurn,
        bestMoveSan: best.san,
        evaluationText: evalText,
        depth: analysis.depth,
        pvSan: best.pvSan,
        alternatives: analysis.candidates
          .filter((c) => c.uci !== best.uci)
          .slice(0, 2)
          .map((c) => ({
            san: c.san,
            evaluationText: formatEvaluation(c.scoreCp, c.mate),
          })),
        lastMoveSan: lastSan,
      },
      controller.signal,
    )
      .then((data) => {
        if (!controller.signal.aborted) {
          setMoveExplanation(data);
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setExplanationError(
            error instanceof Error
              ? error.message
              : 'Explanation unavailable right now.',
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsExplaining(false);
        }
      });
  }, [
    analysis,
    exploreCursor,
    exploreFen,
    exploreHistory,
    exploreTurn,
    mode,
    opening.name,
    variation.name,
  ]);

  // Silently fetch Gemini-enriched theory notes for the active opening variation.
  useEffect(() => {
    const controller = new AbortController();
    setEnrichment(null);
    setEnrichmentError(null);
    setIsEnriching(true);

    fetchOpeningEnrichment(opening, variation, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setEnrichment(data);
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setEnrichmentError(
            error instanceof Error ? error.message : 'Unable to load extended theory insights.',
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsEnriching(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [opening, variation]);

  const persistProgress = useCallback(
    (nextStep: number, completed: boolean) => {
      const nextBest = Math.max(bestStepReached, nextStep);
      const nextCompleted = lessonCompletedOnce || completed;
      setBestStepReached(nextBest);
      if (completed) {
        setLessonCompletedOnce(true);
      }

      const payload = {
        openingId: opening.id,
        variationId: variation.id,
        completed: nextCompleted,
        bestStep: nextBest,
        totalSteps: variation.moves.length,
      };
      onProgressUpdated(payload);
      void saveLessonProgress(payload).catch((err) => {
        console.error('Could not save lesson progress:', err);
      });
    },
    [
      bestStepReached,
      lessonCompletedOnce,
      opening.id,
      onProgressUpdated,
      variation.id,
      variation.moves.length,
    ],
  );

  const getExplanationForPly = useCallback(
    (ply: number) =>
      enrichment?.explanations[ply]?.explanation || variation.moves[ply]?.explanation || '',
    [enrichment, variation.moves],
  );

  // Auto-play the opponent's first move in Guided mode when user is practising Black!
  const maybePlayOpeningOpponentTurn = useCallback(
    (ply: number, currentFen: string) => {
      if (ply >= variation.moves.length) return;
      const sideAtPly = ply % 2 === 0 ? 'w' : 'b';
      if (sideAtPly === userSide) return;

      setIsAnimating(true);
      const replyTimer = window.setTimeout(() => {
        const replyStep = variation.moves[ply];
        const board = new Chess(currentFen);
        const oppMove = board.move(replyStep.san);
        if (!oppMove) {
          setBoardFeedback(null);
          setIsAnimating(false);
          return;
        }

        if (oppMove.isCapture()) {
          playCaptureSound();
        } else {
          playMoveSound();
        }

        const nextPly = ply + 1;
        const oppExplanation = getExplanationForPly(ply);
        setGuidedFen(oppMove.after);
        setGuidedLastMove({ from: oppMove.from, to: oppMove.to });
        setBoardFeedback(null);
        setStepIndex(nextPly);
        setIsAnimating(false);

        if (nextPly >= variation.moves.length) {
          playCompleteSound();
          setBanner({
            tone: 'complete',
            title: `${opponentSideLabel} plays ${oppMove.san} — Line complete`,
            detail: oppExplanation,
          });
          persistProgress(nextPly, true);
        } else {
          setBanner({
            tone: 'neutral',
            title: `${opponentSideLabel} played ${oppMove.san} · Your turn`,
            detail: oppExplanation,
          });
          persistProgress(nextPly, false);
        }
      }, 520);
      timersRef.current.push(replyTimer);
    },
    [getExplanationForPly, opponentSideLabel, persistProgress, userSide, variation.moves],
  );

  // Trigger White's opening move automatically if entering a Black opening in Guided mode at ply 0.
  useEffect(() => {
    if (mode !== 'guided') return;
    if (userSide === 'b' && stepIndex === 0 && !isAnimating) {
      maybePlayOpeningOpponentTurn(0, STARTING_FEN);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, variationIndex, userSide]);

  const resetGuidedToPly = useCallback(
    (targetPly: number, nextBanner?: LessonFeedbackBanner) => {
      clearScheduledTimers();
      const { fen, lastMove: lm } = getFenAndLastMove(moveSanList, targetPly);
      setStepIndex(targetPly);
      setGuidedFen(fen);
      setGuidedLastMove(lm);
      setBoardFeedback(null);
      setIsAnimating(false);

      if (nextBanner) {
        setBanner(nextBanner);
      } else if (targetPly >= variation.moves.length) {
        setBanner({
          tone: 'complete',
          title: 'Lesson complete',
          detail: `You completed ${variation.name}. Replay anytime or explore opponent moves.`,
        });
      } else if ((targetPly % 2 === 0 ? 'w' : 'b') !== userSide) {
        maybePlayOpeningOpponentTurn(targetPly, fen);
      } else {
        const previousNote =
          targetPly > 0 ? getExplanationForPly(targetPly - 1) : variation.summary;
        setBanner({
          tone: 'neutral',
          title: `Move ${Math.floor(targetPly / 2) + 1} · ${userSideLabel} to play`,
          detail: previousNote,
        });
      }
    },
    [
      clearScheduledTimers,
      getExplanationForPly,
      maybePlayOpeningOpponentTurn,
      moveSanList,
      userSide,
      userSideLabel,
      variation,
    ],
  );

  const switchMode = (nextMode: PracticeMode) => {
    if (nextMode === mode) return;
    clearScheduledTimers();
    setBoardFeedback(null);
    setIsAnimating(false);
    setPreviewedCandidate(null);

    if (nextMode === 'explore') {
      // Carry over the exact current guided position into Explore mode!
      const seededHistory = buildHistoryFromMainline(moveSanList, stepIndex);
      const seededFen =
        seededHistory.length === 0 ? STARTING_FEN : seededHistory[seededHistory.length - 1].fen;
      setExploreHistory(seededHistory);
      setExploreCursor(seededHistory.length);
      setMode('explore');
      runStockfishAnalysis(seededFen);
    } else {
      // Return cleanly to Guided Opening Practice
      engineRef.current?.stop();
      explanationAbortRef.current?.abort();
      setMode('guided');
      resetGuidedToPly(0, {
        tone: 'neutral',
        title: userSide === 'w' ? 'Your turn as White' : 'White plays the first move',
        detail: variation.summary,
      });
    }
  };

  const handleSelectVariation = (nextIdx: number) => {
    if (nextIdx === variationIndex) return;
    clearScheduledTimers();
    engineRef.current?.stop();
    explanationAbortRef.current?.abort();

    const nextVariation = opening.variations[nextIdx];
    setVariationIndex(nextIdx);
    setStepIndex(0);
    setGuidedFen(STARTING_FEN);
    setGuidedLastMove(null);
    setBoardFeedback(null);
    setIsAnimating(false);
    setBestStepReached(0);
    setExploreHistory([]);
    setExploreCursor(0);
    setAnalysis(null);
    setMoveExplanation(null);
    setPreviewedCandidate(null);
    setBanner({
      tone: 'neutral',
      title: userSide === 'w' ? 'Your turn as White' : 'White plays the first move',
      detail: nextVariation.summary,
    });

    if (mode === 'explore') {
      runStockfishAnalysis(STARTING_FEN);
    }
  };

  // --- Mode A: Guided Controls ---
  const handleGuidedPrevious = () => {
    if (stepIndex === 0 || isAnimating) return;
    let target = stepIndex - 1;
    while (target > 0 && (target % 2 === 0 ? 'w' : 'b') !== userSide) {
      target -= 1;
    }
    resetGuidedToPly(Math.max(0, target));
  };

  const handleGuidedRestart = () => {
    resetGuidedToPly(0, {
      tone: 'neutral',
      title: userSide === 'w' ? 'Your turn as White' : 'White plays the first move',
      detail: variation.summary,
    });
  };

  const expectedStep = variation.moves[stepIndex];
  const isComplete = stepIndex >= variation.moves.length;
  const guidedTurn: 'w' | 'b' = stepIndex % 2 === 0 ? 'w' : 'b';
  const isUserTurnGuided = !isComplete && guidedTurn === userSide;

  const expectedDetails = useMemo(
    () =>
      mode === 'guided' && isUserTurnGuided && !isAnimating
        ? getExpectedMoveDetails(guidedFen, expectedStep?.san)
        : { from: null, to: null },
    [expectedStep?.san, guidedFen, isAnimating, isUserTurnGuided, mode],
  );

  const handleGuidedMoveAttempt = (attemptedMove: Move) => {
    if (isAnimating || isComplete || !isUserTurnGuided || !expectedStep) return;

    const previousState = getFenAndLastMove(moveSanList, stepIndex);
    const isCorrectMove = attemptedMove.san === expectedStep.san;

    if (!isCorrectMove) {
      playIncorrectSound();
      setIsAnimating(true);
      setGuidedFen(attemptedMove.after);
      setBoardFeedback({
        type: 'incorrect',
        square: attemptedMove.to,
        fromSquare: attemptedMove.from,
      });
      setBanner({
        tone: 'incorrect',
        title: `${attemptedMove.san} is not the lesson move`,
        detail: showHint
          ? `That move is legal, but this line calls for ${expectedStep.san}. Try again.`
          : 'That move is legal, but it differs from this opening line. Try another move.',
      });

      const revertTimer = window.setTimeout(() => {
        setGuidedFen(previousState.fen);
        setGuidedLastMove(previousState.lastMove);
        setBoardFeedback(null);
        setIsAnimating(false);
      }, 720);
      timersRef.current.push(revertTimer);
      return;
    }

    const nextPly = stepIndex + 1;
    const moveExplanationText = getExplanationForPly(stepIndex);

    setGuidedFen(attemptedMove.after);
    setGuidedLastMove({ from: attemptedMove.from, to: attemptedMove.to });
    setBoardFeedback({
      type: 'correct',
      square: attemptedMove.to,
      fromSquare: attemptedMove.from,
    });
    setStepIndex(nextPly);

    if (nextPly >= variation.moves.length) {
      playCompleteSound();
      setBanner({
        tone: 'complete',
        title: `${attemptedMove.san} — Lesson complete`,
        detail: moveExplanationText,
      });
      persistProgress(nextPly, true);
      const clearTimer = window.setTimeout(() => setBoardFeedback(null), 900);
      timersRef.current.push(clearTimer);
      return;
    }

    playCorrectSound();
    setBanner({
      tone: 'correct',
      title: `${attemptedMove.san} — Correct`,
      detail: moveExplanationText,
    });
    persistProgress(nextPly, false);
    maybePlayOpeningOpponentTurn(nextPly, attemptedMove.after);
  };

  // --- Mode B: Explore Controls (both sides legal moves + Stockfish 19) ---
  const applyExploreMove = useCallback(
    (move: Move) => {
      if (move.isCapture()) {
        playCaptureSound();
      } else {
        playMoveSound();
      }

      const entry: HistoryEntry = {
        san: move.san,
        from: move.from,
        to: move.to,
        fen: move.after,
      };
      const nextHistory = [...exploreHistory.slice(0, exploreCursor), entry];
      setExploreHistory(nextHistory);
      setExploreCursor(nextHistory.length);
      setPreviewedCandidate(null);
      setBoardFeedback(null);

      // Cancel stale search and run fresh Stockfish 19 analysis on the new actual FEN!
      runStockfishAnalysis(move.after);
    },
    [exploreCursor, exploreHistory, runStockfishAnalysis],
  );

  const handleExploreQuickOpponentMove = (san: string) => {
    const chess = new Chess(exploreFen);
    const move = chess.move(san);
    if (!move) return;
    applyExploreMove(move);
  };

  const handlePlayCandidate = (candidate: StockfishCandidateLine) => {
    const chess = new Chess(exploreFen);
    const move = chess.move({
      from: candidate.from,
      to: candidate.to,
      promotion: candidate.uci[4] as 'q' | 'r' | 'b' | 'n' | undefined,
    });
    if (!move) return;
    applyExploreMove(move);
  };

  const handleExploreUndo = () => {
    if (exploreCursor === 0) return;
    const nextCursor = exploreCursor - 1;
    const nextFen = nextCursor === 0 ? STARTING_FEN : exploreHistory[nextCursor - 1].fen;
    setExploreCursor(nextCursor);
    setPreviewedCandidate(null);
    runStockfishAnalysis(nextFen);
  };

  const handleExploreRedo = () => {
    if (exploreCursor >= exploreHistory.length) return;
    const nextCursor = exploreCursor + 1;
    const nextFen = exploreHistory[nextCursor - 1].fen;
    setExploreCursor(nextCursor);
    setPreviewedCandidate(null);
    runStockfishAnalysis(nextFen);
  };

  const handleExploreRestart = () => {
    setExploreHistory([]);
    setExploreCursor(0);
    setPreviewedCandidate(null);
    runStockfishAnalysis(STARTING_FEN);
  };

  // Board arrows / highlights in Explore mode
  const activeEngineMove =
    mode === 'explore' && analysis?.fen === exploreFen
      ? previewedCandidate ?? analysis.bestMove
      : null;
  const activeEngineTone: 'best' | 'alt' = previewedCandidate && previewedCandidate.multipv > 1 ? 'alt' : 'best';

  // Two-column move list for Guided mode
  const moveRows = useMemo(() => {
    const rows: {
      moveNum: number;
      whitePly: number;
      whiteSan: string;
      blackPly?: number;
      blackSan?: string;
    }[] = [];
    for (let i = 0; i < variation.moves.length; i += 2) {
      rows.push({
        moveNum: Math.floor(i / 2) + 1,
        whitePly: i,
        whiteSan: variation.moves[i].san,
        blackPly: i + 1 < variation.moves.length ? i + 1 : undefined,
        blackSan: i + 1 < variation.moves.length ? variation.moves[i + 1].san : undefined,
      });
    }
    return rows;
  }, [variation.moves]);

  // Move history list for Explore mode
  const exploreRows = useMemo(() => {
    const rows: { moveNum: number; white?: string; black?: string }[] = [];
    for (let i = 0; i < exploreCursor; i += 2) {
      rows.push({
        moveNum: Math.floor(i / 2) + 1,
        white: exploreHistory[i]?.san,
        black: exploreHistory[i + 1]?.san,
      });
    }
    return rows;
  }, [exploreCursor, exploreHistory]);

  const progressPercent = Math.round((stepIndex / variation.moves.length) * 100);
  const overviewText = enrichment?.overview || variation.summary;
  const keyPlans = enrichment?.keyPlans?.length ? enrichment.keyPlans : variation.keyPlans;
  const hasNextVariation = variationIndex < opening.variations.length - 1;

  return (
    <main className="relative min-h-screen w-full overflow-y-auto overflow-x-hidden bg-[#070709] px-2 sm:px-4 py-2 sm:py-3">
      <LiquidBackdrop />

      <div className="relative z-10 mx-auto w-full max-w-[1600px] space-y-2.5">
        {/* Top Navigation Row */}
        <div className="flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBackToOpenings}
            className="liquid-glass-control inline-flex items-center gap-2 h-8 px-3.5 rounded-full text-[13px] font-medium text-white/80 hover:text-white whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            {backButtonLabel}
          </button>

          <div className="text-right text-[12.5px] text-white/50 tabular-nums whitespace-nowrap">
            {mode === 'guided'
              ? `${opening.eco} · ${progressPercent}% complete`
              : isFollowingMainline
                ? `${opening.eco} · Mainline`
                : `${opening.eco} · Alternative variation`}
          </div>
        </div>

        {/* Main Lesson Split Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_350px] xl:grid-cols-[minmax(0,1fr)_370px] gap-3 lg:gap-4 items-start">
          {/* Chessboard Column with Vertical Side Eval Bar */}
          <div className="flex flex-col items-center gap-2">
            <div className="flex items-stretch justify-center gap-2 w-full">
              <EvalBar
                scoreCp={
                  mode === 'guided'
                    ? guidedEvalCp
                    : analysis?.fen === exploreFen
                      ? analysis.bestMove?.scoreCp ?? null
                      : null
                }
                mate={
                  mode === 'guided'
                    ? guidedEvalMate
                    : analysis?.fen === exploreFen
                      ? analysis.bestMove?.mate ?? null
                      : null
                }
                orientation={userSide}
                isSearching={
                  mode === 'guided'
                    ? isGuidedEvalSearching
                    : Boolean(analysis?.isSearching && analysis.fen === exploreFen)
                }
              />
              <InteractiveChessboard
                fen={mode === 'guided' ? guidedFen : exploreFen}
                onMoveAttempt={mode === 'guided' ? handleGuidedMoveAttempt : applyExploreMove}
                orientation={userSide}
                interactiveSide={
                  mode === 'guided'
                    ? isUserTurnGuided && !isAnimating
                      ? userSide
                      : 'none'
                    : 'both'
                }
                lastMove={mode === 'guided' ? guidedLastMove : exploreLastMove}
                hintSquare={
                  mode === 'guided' && showHint && isUserTurnGuided && !isAnimating
                    ? expectedDetails.to
                    : null
                }
                hintFromSquare={
                  mode === 'guided' && showHint && isUserTurnGuided && !isAnimating
                    ? expectedDetails.from
                    : null
                }
                engineHighlight={
                  activeEngineMove
                    ? {
                        from: activeEngineMove.from,
                        to: activeEngineMove.to,
                        tone: activeEngineTone,
                      }
                    : null
                }
                engineArrow={
                  activeEngineMove
                    ? {
                        from: activeEngineMove.from,
                        to: activeEngineMove.to,
                        tone: activeEngineTone,
                      }
                    : null
                }
                feedback={mode === 'guided' ? boardFeedback : null}
                sizeClassName="w-[min(calc(100vw-46px),calc(100svh-104px))] lg:max-w-[calc(100%-36px)]"
              />
            </div>

            {/* Controls Bar Directly Below Board */}
            {mode === 'guided' ? (
              <div className="flex items-center justify-center gap-2 w-[min(calc(100vw-16px),calc(100svh-68px))] lg:max-w-full">
                <button
                  type="button"
                  onClick={handleGuidedPrevious}
                  disabled={stepIndex === 0 || isAnimating}
                  className="liquid-glass-control flex-1 h-10 px-4 rounded-full inline-flex items-center justify-center gap-1.5 text-[13px] font-medium text-white/85 whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
                >
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  Previous
                </button>

                <button
                  type="button"
                  onClick={() => setShowHint((prev) => !prev)}
                  className={`liquid-glass-control flex-1 h-10 px-4 rounded-full inline-flex items-center justify-center gap-1.5 text-[13px] font-medium whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
                    showHint ? 'text-emerald-200' : 'text-white/75'
                  }`}
                >
                  {showHint ? (
                    <>
                      <Eye className="w-4 h-4" aria-hidden="true" />
                      Hint On
                    </>
                  ) : (
                    <>
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                      Show Hint
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleGuidedRestart}
                  disabled={stepIndex === 0 && !boardFeedback}
                  className="liquid-glass-control flex-1 h-10 px-4 rounded-full inline-flex items-center justify-center gap-1.5 text-[13px] font-medium text-white/85 whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  Restart
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-center gap-2 w-[min(calc(100vw-16px),calc(100svh-68px))] lg:max-w-full">
                <button
                  type="button"
                  onClick={handleExploreUndo}
                  disabled={exploreCursor === 0}
                  className="liquid-glass-control flex-1 h-10 px-3.5 rounded-full inline-flex items-center justify-center gap-1.5 text-[13px] font-medium text-white/85 whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  Undo
                </button>

                <button
                  type="button"
                  onClick={handleExploreRedo}
                  disabled={exploreCursor >= exploreHistory.length}
                  className="liquid-glass-control flex-1 h-10 px-3.5 rounded-full inline-flex items-center justify-center gap-1.5 text-[13px] font-medium text-white/85 whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Redo
                  <ChevronRight className="w-4 h-4" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={handleExploreRestart}
                  disabled={exploreCursor === 0 && exploreHistory.length === 0}
                  className="liquid-glass-control flex-1 h-10 px-3.5 rounded-full inline-flex items-center justify-center gap-1.5 text-[13px] font-medium text-white/85 whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  Restart
                </button>
              </div>
            )}
          </div>

          {/* Right Liquid Glass Panel */}
          <aside className="liquid-glass-card rounded-[28px] p-5 sm:p-6 space-y-5">
            {/* Title + Mode Switcher */}
            <div className="space-y-3.5">
              <div>
                <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-[#F6F8FC] leading-tight">
                  {opening.name}
                </h1>
                <p className="mt-1 text-[13px] text-white/55">
                  {variation.name} · Playing {userSideLabel}
                </p>
              </div>

              {/* Mode A / Mode B Segmented Toggle */}
              <div
                role="tablist"
                aria-label="Practice mode"
                className="liquid-glass-track grid grid-cols-2 p-1 rounded-full"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'guided'}
                  onClick={() => switchMode('guided')}
                  className={`relative z-10 h-9 rounded-full text-[12.5px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    mode === 'guided' ? 'text-white' : 'text-white/52 hover:text-white/85'
                  }`}
                >
                  {mode === 'guided' && (
                    <motion.span
                      layoutId="lesson-mode-thumb"
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="liquid-glass-thumb absolute inset-0 rounded-full -z-10"
                    />
                  )}
                  Guided Practice
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'explore'}
                  onClick={() => switchMode('explore')}
                  className={`relative z-10 h-9 rounded-full text-[12.5px] font-medium whitespace-nowrap inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    mode === 'explore' ? 'text-white' : 'text-white/52 hover:text-white/85'
                  }`}
                >
                  {mode === 'explore' && (
                    <motion.span
                      layoutId="lesson-mode-thumb"
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="liquid-glass-thumb absolute inset-0 rounded-full -z-10"
                    />
                  )}
                  <Compass className="w-3.5 h-3.5" aria-hidden="true" />
                  Explore Opponent
                </button>
              </div>

              {opening.variations.length > 1 && mode === 'guided' && (
                <div
                  role="tablist"
                  aria-label="Opening variations"
                  className="liquid-glass-track flex items-center gap-1 p-1 rounded-full overflow-x-auto"
                >
                  {opening.variations.map((v, idx) => {
                    const isActive = idx === variationIndex;
                    return (
                      <button
                        key={v.id}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        onClick={() => handleSelectVariation(idx)}
                        className={`relative z-10 flex-1 h-8 px-3 rounded-full text-[12px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                          isActive ? 'text-white' : 'text-white/50 hover:text-white/85'
                        }`}
                      >
                        {isActive && (
                          <motion.span
                            layoutId={`variation-thumb-${opening.id}`}
                            transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                            className="liquid-glass-thumb absolute inset-0 rounded-full -z-10"
                          />
                        )}
                        {v.isMainline ? 'Mainline' : `Line ${idx + 1}`}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {mode === 'guided' ? (
              <>
                {/* Progress Bar */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[12px] text-white/55 tabular-nums">
                    <span>Progress</span>
                    <span>
                      Step {stepIndex} of {variation.moves.length}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
                    <motion.div
                      initial={false}
                      animate={{ width: `${progressPercent}%` }}
                      transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                      className="h-full rounded-full bg-gradient-to-r from-slate-300 via-white to-emerald-300"
                    />
                  </div>
                </div>

                {/* Active Instruction / Feedback Card */}
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={`${banner.tone}-${banner.title}`}
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                    role="status"
                    aria-live="polite"
                    className={`rounded-[16px] p-4 space-y-1.5 ${
                      banner.tone === 'correct' || banner.tone === 'complete'
                        ? 'liquid-glass-notice-success'
                        : banner.tone === 'incorrect'
                          ? 'liquid-glass-notice-error'
                          : 'bg-white/[0.04] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.09)]'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      {banner.tone === 'correct' || banner.tone === 'complete' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" aria-hidden="true" />
                      ) : banner.tone === 'incorrect' ? (
                        <XCircle className="w-4 h-4 text-rose-300 shrink-0" aria-hidden="true" />
                      ) : null}
                      <h2
                        className={`text-[14px] font-semibold tracking-[-0.01em] ${
                          banner.tone === 'correct' || banner.tone === 'complete'
                            ? 'text-emerald-200'
                            : banner.tone === 'incorrect'
                              ? 'text-rose-200'
                              : 'text-[#F4F6FA]'
                        }`}
                      >
                        {banner.title}
                      </h2>
                    </div>
                    <p className="text-[13px] leading-relaxed text-white/75">{banner.detail}</p>
                  </motion.div>
                </AnimatePresence>

                {isComplete && (
                  <div className="flex flex-col sm:flex-row gap-2.5">
                    {hasNextVariation ? (
                      <button
                        type="button"
                        onClick={() => handleSelectVariation(variationIndex + 1)}
                        className="liquid-glass-cta flex-1 h-11 rounded-full text-[13.5px] font-semibold whitespace-nowrap cursor-pointer"
                      >
                        Next Variation
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => switchMode('explore')}
                        className="liquid-glass-cta flex-1 h-11 rounded-full text-[13.5px] font-semibold whitespace-nowrap cursor-pointer"
                      >
                        Explore Opponent
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleGuidedRestart}
                      className="liquid-glass-control flex-1 h-11 rounded-full text-[13.5px] font-medium text-white/90 whitespace-nowrap cursor-pointer"
                    >
                      Replay Lesson
                    </button>
                  </div>
                )}

                {/* Move Sequence List */}
                <div className="space-y-2 pt-1 border-t border-white/[0.08]">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[12.5px] font-medium text-white/60">Move Sequence</h3>
                    {isUserTurnGuided && showHint && expectedStep && (
                      <span className="text-[12px] font-medium text-emerald-300/90 tabular-nums">
                        Play {expectedStep.san}
                      </span>
                    )}
                  </div>

                  <div className="max-h-[164px] overflow-y-auto pr-1 space-y-1">
                    {moveRows.map((row) => {
                      const whitePlayed = stepIndex > row.whitePly;
                      const whiteCurrent = stepIndex === row.whitePly;
                      const blackPlayed = row.blackPly !== undefined && stepIndex > row.blackPly;
                      const blackCurrent = row.blackPly !== undefined && stepIndex === row.blackPly;

                      const whiteLabel = whitePlayed
                        ? row.whiteSan
                        : whiteCurrent && userSide === 'w'
                          ? showHint
                            ? row.whiteSan
                            : '•••'
                          : '—';

                      const blackLabel = row.blackSan
                        ? blackPlayed
                          ? row.blackSan
                          : blackCurrent && userSide === 'b'
                            ? showHint
                              ? row.blackSan
                              : '•••'
                            : '—'
                        : '';

                      return (
                        <div
                          key={row.moveNum}
                          className="grid grid-cols-[28px_1fr_1fr] items-center gap-2 text-[13px] tabular-nums py-1 px-2 rounded-[10px] hover:bg-white/[0.03]"
                        >
                          <span className="text-white/35 text-[12px]">{row.moveNum}.</span>
                          <span
                            className={`font-medium ${
                              whiteCurrent && userSide === 'w'
                                ? 'text-emerald-200'
                                : whitePlayed
                                  ? 'text-[#F4F6FA]'
                                  : 'text-white/25'
                            }`}
                          >
                            {whiteLabel}
                          </span>
                          <span
                            className={`font-medium ${
                              blackCurrent && userSide === 'b'
                                ? 'text-emerald-200'
                                : blackPlayed
                                  ? 'text-white/80'
                                  : 'text-white/25'
                            }`}
                          >
                            {blackLabel}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Silent Gemini Opening Guide */}
                <div className="space-y-3 pt-3 border-t border-white/[0.08]">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-[12.5px] font-medium text-white/60">Opening Guide</h3>
                    {isEnriching && (
                      <span className="inline-flex items-center gap-1.5 text-[11.5px] text-white/40">
                        <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                        Refining notes
                      </span>
                    )}
                  </div>

                  <p className="text-[12.5px] leading-relaxed text-white/65">{overviewText}</p>

                  <ul className="space-y-1.5">
                    {keyPlans.slice(0, 3).map((plan) => (
                      <li
                        key={plan}
                        className="flex items-start gap-2 text-[12.5px] text-white/72 leading-snug"
                      >
                        <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-white/40 shrink-0" aria-hidden="true" />
                        <span>{plan}</span>
                      </li>
                    ))}
                  </ul>

                  {enrichment?.commonResponses && enrichment.commonResponses.length > 0 && (
                    <div className="space-y-1.5 pt-2">
                      <h4 className="text-[12px] font-medium text-white/50">Common Alternatives</h4>
                      <div className="space-y-1.5">
                        {enrichment.commonResponses.map((alt) => (
                          <div
                            key={`${alt.afterMoveNumber}-${alt.san}`}
                            className="rounded-[12px] bg-white/[0.035] px-3 py-2 text-[12px] leading-snug text-white/65"
                          >
                            <span className="font-semibold text-white/90 tabular-nums">
                              {Math.floor(alt.afterMoveNumber / 2) + 1}...{alt.san}
                            </span>
                            <span className="text-white/40"> · {alt.name}</span>
                            <p className="mt-0.5 text-white/58">{alt.idea}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {enrichmentError && !enrichment && (
                    <p className="text-[11.5px] text-white/38">
                      Showing verified core repertoire notes ({enrichmentError}).
                    </p>
                  )}
                </div>
              </>
            ) : (
              /* --- MODE B: EXPLORE OPPONENT MOVES + STOCKFISH 19 --- */
              <div className="space-y-5">
                {/* Turn & Variation Status */}
                <div className="rounded-[14px] bg-white/[0.04] px-3.5 py-2.5 flex items-center justify-between gap-2 text-[12.5px]">
                  <span className="font-medium text-white/85">
                    {exploreIsGameOver
                      ? 'Game over'
                      : `${exploreTurn === 'w' ? 'White' : 'Black'} to move`}
                  </span>
                  <span className="text-white/50">
                    {isFollowingMainline ? 'Following mainline' : 'Alternative variation'}
                  </span>
                </div>

                {/* Quick Opponent Move Picker when it is the opponent's turn */}
                {exploreTurn === opponentSide && quickOpponentMoves.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[12px] font-medium text-white/62">
                        Choose {opponentSideLabel}&apos;s move
                      </p>
                      <span className="text-[11px] text-white/40">or drag on board</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {quickOpponentMoves.map((item) => (
                        <button
                          key={item.san}
                          type="button"
                          onClick={() => handleExploreQuickOpponentMove(item.san)}
                          className={`liquid-glass-control h-8 px-2.5 rounded-[10px] text-[12.5px] font-medium tabular-nums cursor-pointer ${
                            item.isMainline
                              ? 'text-emerald-200'
                              : 'text-white/82 hover:text-white'
                          }`}
                        >
                          {item.san}
                          {item.isMainline ? ' · main' : ''}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Stockfish 19 WASM Analysis Panel */}
                <StockfishAnalysisPanel
                  analysis={analysis}
                  targetDepth={analysisDepth}
                  maxTimeMs={maxTimeMs}
                  onChangeDepth={(nextDepth) => {
                    setAnalysisDepth(nextDepth);
                    if (!exploreIsGameOver) {
                      runStockfishAnalysis(exploreFen, nextDepth, maxTimeMs);
                    }
                  }}
                  onChangeMaxTime={(nextMs) => {
                    setMaxTimeMs(nextMs);
                    if (!exploreIsGameOver) {
                      runStockfishAnalysis(exploreFen, analysisDepth, nextMs);
                    }
                  }}
                  onAnalyzeFresh={() => runStockfishAnalysis(exploreFen)}
                  onStopAnalysis={() => {
                    engineRef.current?.stop();
                    setAnalysis((prev) => (prev ? { ...prev, isSearching: false } : prev));
                  }}
                  onPlayCandidate={handlePlayCandidate}
                  onPreviewCandidate={setPreviewedCandidate}
                  previewedUci={previewedCandidate?.uci ?? null}
                  explanation={moveExplanation}
                  isExplaining={isExplaining}
                  explanationError={explanationError}
                  isGameOver={exploreIsGameOver}
                />

                {/* Explored Move Sequence */}
                {exploreRows.length > 0 && (
                  <div className="space-y-1.5 pt-3 border-t border-white/[0.08]">
                    <p className="text-[12px] font-medium text-white/55">Moves Played</p>
                    <div className="max-h-[120px] overflow-y-auto space-y-0.5 pr-1">
                      {exploreRows.map((row) => (
                        <div
                          key={row.moveNum}
                          className="grid grid-cols-[26px_1fr_1fr] gap-2 text-[12.5px] tabular-nums py-0.5 px-2"
                        >
                          <span className="text-white/35">{row.moveNum}.</span>
                          <span className="text-[#F4F6FA] font-medium">{row.white ?? ''}</span>
                          <span className="text-white/75 font-medium">{row.black ?? ''}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => switchMode('guided')}
                  className="liquid-glass-control w-full h-10 rounded-full text-[12.5px] font-medium text-white/75 hover:text-white cursor-pointer"
                >
                  Return to Guided Practice
                </button>
              </div>
            )}
          </aside>
        </div>
      </div>
    </main>
  );
}
