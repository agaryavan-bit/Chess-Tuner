import { useEffect, useMemo, useRef, useState } from 'react';
import type { Move, Square } from 'chess.js';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  BarChart3,
  Check,
  Copy,
  Eye,
  Flag,
  Handshake,
  Loader2,
  Lock,
  Radio,
  RotateCcw,
  RotateCw,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { MOVE_CLASSIFICATION_META } from '../lib/moveClassification';
import { fetchActiveMatch, mpClient, saveActiveMatchId } from '../lib/multiplayerClient';
import {
  formatClockMs,
  formatEndReason,
  type ConnectionState,
  type PublicMatchSnapshot,
} from '../lib/mpTypes';
import { playCaptureSound, playMoveSound } from '../lib/sound';
import { StockfishBotEngine, type GameReviewReport } from '../lib/stockfishBotEngine';
import {
  buildReviewHistoryFromMatchMoves,
  type OnlineGameReviewPayload,
} from './GameReviewScreen';
import { InteractiveChessboard } from './InteractiveChessboard';
import { LiquidBackdrop } from './LiquidBackdrop';
import { PlayerAvatar } from './PlayerAvatar';
import { PublicProfileModal } from './PublicProfileModal';

interface MultiplayerGameScreenProps {
  matchId: string;
  initialSnapshot?: PublicMatchSnapshot | null;
  onBackToHub: () => void;
  onOpenMatch: (matchId: string, snapshot?: PublicMatchSnapshot) => void;
  onOpenReview: (payload: OnlineGameReviewPayload) => void;
}

export function MultiplayerGameScreen({
  matchId,
  initialSnapshot = null,
  onBackToHub,
  onOpenMatch,
  onOpenReview,
}: MultiplayerGameScreenProps) {
  const [match, setMatch] = useState<PublicMatchSnapshot | null>(initialSnapshot);
  const [connState, setConnState] = useState<ConnectionState>(() => mpClient.getConnectionState());
  const [errorToast, setErrorToast] = useState<string | null>(null);
  const [missingMatchMsg, setMissingMatchMsg] = useState<string | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [copiedField, setCopiedField] = useState<'code' | 'link' | null>(null);
  const [confirmResign, setConfirmResign] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [profilePublicId, setProfilePublicId] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [showResultPopup, setShowResultPopup] = useState(true);
  const [quickReport, setQuickReport] = useState<GameReviewReport | null>(null);
  const [quickReportComplete, setQuickReportComplete] = useState(false);
  const [isQuickAnalyzing, setIsQuickAnalyzing] = useState(false);
  const [quickProgress, setQuickProgress] = useState({ done: 0, total: 0 });
  const lastMoveCountRef = useRef<number>(initialSnapshot?.moves.length ?? 0);
  const movesListRef = useRef<HTMLDivElement>(null);
  const reviewEngineRef = useRef<StockfishBotEngine | null>(null);
  const reviewAbortRef = useRef<AbortController | null>(null);
  const analyzedMatchIdRef = useRef<string | null>(null);
  const lastFinishedShownRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    setMissingMatchMsg(null);
    saveActiveMatchId(matchId);
    mpClient.connect();

    const unsubStatus = mpClient.on('status', (next) => setConnState(next));
    const unsubSnap = mpClient.on('snapshot', (snap) => {
      if (snap.matchId !== matchId || !active) return;
      if (snap.moves.length > lastMoveCountRef.current) {
        const latest = snap.moves[snap.moves.length - 1];
        if (latest?.san.includes('x')) playCaptureSound();
        else playMoveSound();
      }
      lastMoveCountRef.current = snap.moves.length;
      setMatch(snap);
      setMissingMatchMsg(null);
      if (snap.status === 'finished' || snap.status === 'aborted') {
        saveActiveMatchId(null);
      }
    });
    const unsubNotFound = mpClient.on('matchNotFound', (missingId) => {
      if (missingId !== matchId || !active) return;
      saveActiveMatchId(null);
      mpClient.clearActiveMatchSub();
      setMatch(null);
      setMissingMatchMsg('This match has ended or was cleared.');
    });
    const unsubFound = mpClient.on('matchFound', (snap) => {
      if (snap.matchId !== matchId) {
        onOpenMatch(snap.matchId, snap);
      }
    });

    // Fetch authoritatively over HTTP immediately so stale/deleted matches never hang on "Syncing...".
    fetchActiveMatch(matchId)
      .then((res) => {
        if (!active) return;
        lastMoveCountRef.current = res.match.moves.length;
        setMatch(res.match);
        setMissingMatchMsg(null);
        if (res.match.status === 'finished' || res.match.status === 'aborted') {
          saveActiveMatchId(null);
        }
      })
      .catch((err) => {
        if (!active) return;
        const msg = err instanceof Error ? err.message : 'Unable to load match.';
        saveActiveMatchId(null);
        mpClient.clearActiveMatchSub();
        setMissingMatchMsg(msg);
      });

    void mpClient.syncMatch(matchId).catch(() => {});

    return () => {
      active = false;
      unsubStatus();
      unsubSnap();
      unsubNotFound();
      unsubFound();
    };
  }, [matchId, onOpenMatch]);

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 120);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (movesListRef.current) {
      movesListRef.current.scrollTop = movesListRef.current.scrollHeight;
    }
  }, [match?.moves.length]);

  useEffect(() => {
    if (!errorToast) return;
    const t = window.setTimeout(() => setErrorToast(null), 3500);
    return () => window.clearTimeout(t);
  }, [errorToast]);

  const myColor: 'w' | 'b' | null =
    match?.viewerRole === 'w' ? 'w' : match?.viewerRole === 'b' ? 'b' : null;

  // Fair play: Stockfish 19 analysis ONLY ever starts after match.status === 'finished'.
  useEffect(() => {
    if (!match || match.status !== 'finished') {
      return;
    }

    if (lastFinishedShownRef.current !== match.matchId) {
      lastFinishedShownRef.current = match.matchId;
      setShowResultPopup(true);
    }

    if (analyzedMatchIdRef.current === match.matchId) return;
    analyzedMatchIdRef.current = match.matchId;

    const history = buildReviewHistoryFromMatchMoves(match.moves);
    if (history.length === 0) {
      setQuickReport(null);
      setQuickReportComplete(false);
      setIsQuickAnalyzing(false);
      return;
    }

    reviewAbortRef.current?.abort();
    const controller = new AbortController();
    reviewAbortRef.current = controller;

    setQuickReport(null);
    setQuickReportComplete(false);
    setIsQuickAnalyzing(true);
    setQuickProgress({ done: 0, total: Math.min(history.length, 80) });

    const run = async () => {
      try {
        let engine = reviewEngineRef.current;
        if (!engine) {
          engine = new StockfishBotEngine();
          reviewEngineRef.current = engine;
        }
        await engine.init();
        if (controller.signal.aborted) return;

        const finalReport = await engine.analyzeGame(
          history,
          (done, total) => {
            if (!controller.signal.aborted) {
              setQuickProgress({ done, total });
            }
          },
          controller.signal,
          (partial) => {
            if (!controller.signal.aborted) {
              setQuickReport(partial);
            }
          },
        );

        if (!controller.signal.aborted && finalReport) {
          setQuickReport(finalReport);
          setQuickReportComplete(true);
        }
      } catch {
        // Users can still open the full Game Review screen to retry analysis.
      } finally {
        if (!controller.signal.aborted) {
          setIsQuickAnalyzing(false);
        }
      }
    };

    void run();
  }, [match]);

  useEffect(() => {
    return () => {
      reviewAbortRef.current?.abort();
      reviewEngineRef.current?.terminate();
      reviewEngineRef.current = null;
    };
  }, [matchId]);
  const orientation: 'w' | 'b' = useMemo(() => {
    const base = myColor ?? 'w';
    return flipped ? (base === 'w' ? 'b' : 'w') : base;
  }, [myColor, flipped]);

  const serverNowMs = useMemo(() => {
    void nowTick;
    return mpClient.getServerNowMs();
  }, [nowTick]);

  const liveClocks = useMemo(() => {
    if (!match || match.pool === 'unlimited') return { w: 0, b: 0 };
    if (match.status !== 'active') return { w: match.whiteTimeMs, b: match.blackTimeMs };
    const elapsed = Math.max(0, serverNowMs - match.serverNowMs);
    return {
      w: match.turn === 'w' ? Math.max(0, match.whiteTimeMs - elapsed) : match.whiteTimeMs,
      b: match.turn === 'b' ? Math.max(0, match.blackTimeMs - elapsed) : match.blackTimeMs,
    };
  }, [match, serverNowMs]);

  const startCountdownSec = useMemo(() => {
    if (!match || match.status !== 'starting' || !match.startsAtMs) return 0;
    return Math.max(0, Math.ceil((match.startsAtMs - serverNowMs) / 1000));
  }, [match, serverNowMs]);

  const handleMoveAttempt = (move: Move) => {
    if (!match || !myColor || match.status !== 'active') return;
    const clientMoveId = `${myColor}_${match.moves.length}_${Date.now().toString(36)}_${Math.random()
      .toString(36)
      .slice(2, 6)}`;
    void mpClient
      .sendMove({
        matchId: match.matchId,
        from: move.from,
        to: move.to,
        promotion: move.promotion,
        expectedPly: match.moves.length,
        clientMoveId,
      })
      .catch((err) => {
        setErrorToast(err instanceof Error ? err.message : 'Move could not be confirmed.');
      });
  };

  const handleCopy = (kind: 'code' | 'link') => {
    if (!match?.code) return;
    const text =
      kind === 'code'
        ? match.code
        : `${window.location.origin}/?join=${encodeURIComponent(match.code)}`;
    void navigator.clipboard?.writeText(text);
    setCopiedField(kind);
    window.setTimeout(() => setCopiedField(null), 1800);
  };

  const handleCancelWaiting = async () => {
    if (!match) return;
    setIsBusy(true);
    try {
      await mpClient.cancelMatch(match.matchId);
      mpClient.clearActiveMatchSub();
      onBackToHub();
    } catch (err) {
      setErrorToast(err instanceof Error ? err.message : 'Could not cancel match.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleOfferDraw = async () => {
    if (!match) return;
    setIsBusy(true);
    try {
      await mpClient.offerDraw(match.matchId);
    } catch (err) {
      setErrorToast(err instanceof Error ? err.message : 'Could not offer draw.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleRespondDraw = async (accept: boolean) => {
    if (!match) return;
    setIsBusy(true);
    try {
      await mpClient.respondDraw(match.matchId, accept);
    } catch (err) {
      setErrorToast(err instanceof Error ? err.message : 'Could not respond to draw offer.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleResign = async () => {
    if (!match) return;
    setIsBusy(true);
    try {
      await mpClient.resign(match.matchId);
      setConfirmResign(false);
    } catch (err) {
      setErrorToast(err instanceof Error ? err.message : 'Could not resign.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleRematch = async () => {
    if (!match) return;
    setIsBusy(true);
    try {
      const next = await mpClient.requestRematch(match.matchId);
      if (next.matchId !== match.matchId) {
        onOpenMatch(next.matchId, next);
      }
    } catch (err) {
      setErrorToast(err instanceof Error ? err.message : 'Could not request rematch.');
    } finally {
      setIsBusy(false);
    }
  };

  const topSide: 'w' | 'b' = orientation === 'w' ? 'b' : 'w';
  const bottomSide: 'w' | 'b' = orientation;
  const topPlayer = match ? (topSide === 'w' ? match.white : match.black) : null;
  const bottomPlayer = match ? (bottomSide === 'w' ? match.white : match.black) : null;

  const getDisconnectCountdown = (player: typeof topPlayer) => {
    if (!match || !player || player.connected !== false || !player.disconnectedAt) return null;
    const remMs = Math.max(0, match.gracePeriodMs - (serverNowMs - player.disconnectedAt));
    return Math.ceil(remMs / 1000);
  };

  const pairs = useMemo(() => {
    if (!match) return [];
    const out: { num: number; w?: (typeof match.moves)[number]; b?: (typeof match.moves)[number] }[] = [];
    for (let i = 0; i < match.moves.length; i += 2) {
      out.push({ num: Math.floor(i / 2) + 1, w: match.moves[i], b: match.moves[i + 1] });
    }
    return out;
  }, [match]);

  const myRatingDelta = useMemo(() => {
    if (!match?.ratingChange || !myColor) return null;
    return myColor === 'w'
      ? {
          before: match.ratingChange.whiteBefore,
          after: match.ratingChange.whiteAfter,
          delta: match.ratingChange.whiteDelta,
        }
      : {
          before: match.ratingChange.blackBefore,
          after: match.ratingChange.blackAfter,
          delta: match.ratingChange.blackDelta,
        };
  }, [match, myColor]);

  const opponentOfferedDraw = Boolean(match?.drawOfferBy && myColor && match.drawOfferBy !== myColor);
  const iOfferedDraw = Boolean(match?.drawOfferBy && myColor && match.drawOfferBy === myColor);

  const outcomeHeadline = useMemo(() => {
    if (!match || match.status !== 'finished') return '';
    if (match.winner === 'draw') return 'Game Drawn';
    if (!myColor) return match.winner === 'w' ? 'White Wins' : 'Black Wins';
    return match.winner === myColor ? 'Victory' : 'Defeat';
  }, [match, myColor]);

  const handleOpenGameReview = () => {
    if (!match || match.status !== 'finished') return;
    reviewAbortRef.current?.abort();
    reviewEngineRef.current?.terminate();
    reviewEngineRef.current = null;

    const playerColor: 'w' | 'b' = myColor ?? 'w';
    const opponentBadge = playerColor === 'w' ? match.black : match.white;
    const opponentName = opponentBadge?.username ?? 'Opponent';
    const outcome: 'win' | 'loss' | 'draw' =
      match.winner === 'draw' ? 'draw' : match.winner === playerColor ? 'win' : 'loss';
    const durationSec =
      match.startedAtMs && match.finishedAtMs
        ? Math.max(0, Math.round((match.finishedAtMs - match.startedAtMs) / 1000))
        : 0;

    onOpenReview({
      isOnline: true,
      matchId: match.matchId,
      opponent: {
        name: opponentName,
        rating: opponentBadge?.rating ?? 1200,
        avatarId: opponentBadge?.avatarId ?? 'obsidian',
      },
      playerColor,
      timeControlLabel: match.timeControlLabel,
      outcome,
      reason: match.endReason ?? 'checkmate',
      durationSec,
      headline:
        outcome === 'win'
          ? `You beat ${opponentName}`
          : outcome === 'loss'
            ? `${opponentName} won`
            : 'Game drawn',
      history: buildReviewHistoryFromMatchMoves(match.moves),
      ratingDelta: myRatingDelta,
      precomputedReport: quickReportComplete ? quickReport : null,
    });
  };

  const myQuickSummary = useMemo(() => {
    if (!quickReport) return null;
    const side: 'w' | 'b' = myColor ?? 'w';
    return side === 'w' ? quickReport.whiteSummary : quickReport.blackSummary;
  }, [quickReport, myColor]);

  const interactiveSide: 'w' | 'b' | 'none' =
    match && match.status === 'active' && myColor ? myColor : 'none';

  return (
    <main className="relative min-h-screen w-full overflow-x-hidden bg-[#070709] px-2 sm:px-4 py-2.5 sm:py-3.5">
      <LiquidBackdrop />

      <div className="relative z-10 mx-auto max-w-[1320px] flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              mpClient.clearActiveMatchSub();
              onBackToHub();
            }}
            className="liquid-glass-control h-9 px-3.5 rounded-full inline-flex items-center gap-1.5 text-[12.5px] font-medium text-white/85 hover:text-white cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Play Online
          </button>

          <div className="flex items-center gap-2.5 text-[12px]">
            {match && (
              <span className="hidden sm:inline-flex items-center gap-1.5 text-white/60">
                {match.visibility === 'private' ? (
                  <>
                    <Lock className="w-3.5 h-3.5 text-amber-200/80" />
                    Private
                  </>
                ) : (
                  <>
                    <Radio className="w-3.5 h-3.5 text-emerald-300" />
                    Public · {match.timeControlLabel}
                  </>
                )}
              </span>
            )}
            {match && match.visibility === 'public' && (
              <span className="inline-flex items-center gap-1 text-white/55 tabular-nums">
                <Eye className="w-3.5 h-3.5" />
                {match.spectatorCount}
              </span>
            )}
            <span
              className={`inline-flex items-center gap-1 text-[11.5px] font-medium ${
                connState === 'connected'
                  ? 'text-emerald-300'
                  : connState === 'reconnecting' || connState === 'connecting'
                    ? 'text-amber-300'
                    : 'text-rose-300'
              }`}
            >
              {connState === 'connected' ? (
                <Wifi className="w-3.5 h-3.5" />
              ) : (
                <WifiOff className="w-3.5 h-3.5" />
              )}
              {connState === 'connected'
                ? 'Live'
                : connState === 'reconnecting'
                  ? 'Reconnecting…'
                  : connState === 'connecting'
                    ? 'Connecting…'
                    : 'Offline'}
            </span>
          </div>
        </div>

        <AnimatePresence>
          {errorToast && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="liquid-glass-notice-error rounded-2xl px-4 py-2 text-[12.5px] text-rose-200 text-center max-w-md mx-auto"
            >
              {errorToast}
            </motion.div>
          )}
        </AnimatePresence>

        {!match ? (
          <div className="liquid-glass-card rounded-[28px] p-8 max-w-md mx-auto mt-10 text-center space-y-4">
            <div className="text-[14px] font-medium text-white/85">
              {missingMatchMsg ?? 'Syncing match state…'}
            </div>
            {missingMatchMsg && (
              <button
                type="button"
                onClick={() => {
                  saveActiveMatchId(null);
                  mpClient.clearActiveMatchSub();
                  onBackToHub();
                }}
                className="liquid-glass-cta h-10 px-6 rounded-full text-[13px] font-semibold cursor-pointer"
              >
                Back to Play Online
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-3.5 items-start">
            {/* Board Column */}
            <div className="flex flex-col items-center gap-2 relative">
              {/* Top player header */}
              <div className="w-[min(calc(100vw-20px),800px,calc(100svh-165px))] flex items-center justify-between gap-3 rounded-2xl bg-white/[0.04] ring-1 ring-white/[0.08] px-3 py-2">
                {topPlayer ? (
                  <button
                    type="button"
                    onClick={() => setProfilePublicId(topPlayer.publicId)}
                    className="flex items-center gap-2.5 min-w-0 hover:opacity-90 cursor-pointer"
                  >
                    <PlayerAvatar avatarId={topPlayer.avatarId} size="sm" />
                    <div className="text-left min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[13px] font-semibold text-white truncate">
                          {topPlayer.username}
                        </span>
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            topPlayer.connected === false ? 'bg-amber-400 animate-pulse' : 'bg-emerald-400'
                          }`}
                        />
                      </div>
                      <div className="text-[11px] text-white/50 tabular-nums">
                        {topPlayer.rating}
                        {getDisconnectCountdown(topPlayer) !== null && (
                          <span className="text-amber-300 ml-2">
                            Reconnecting ({getDisconnectCountdown(topPlayer)}s)
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                ) : (
                  <span className="text-[12.5px] text-white/45">Waiting for opponent…</span>
                )}
                <div
                  className={`px-3 py-1 rounded-xl text-[15px] font-semibold tabular-nums transition-colors ${
                    match.pool !== 'unlimited' &&
                    match.status === 'active' &&
                    match.turn === topSide &&
                    (topSide === 'w' ? liveClocks.w : liveClocks.b) < 15_000
                      ? 'bg-rose-500/85 text-white animate-pulse'
                      : match.turn === topSide && match.status === 'active'
                        ? 'bg-white text-black'
                        : 'bg-black/40 text-white/75 ring-1 ring-white/10'
                  }`}
                >
                  {match.pool === 'unlimited'
                    ? '∞'
                    : formatClockMs(topSide === 'w' ? liveClocks.w : liveClocks.b)}
                </div>
              </div>

              <div className="relative">
                <InteractiveChessboard
                  fen={match.fen}
                  onMoveAttempt={handleMoveAttempt}
                  orientation={orientation}
                  interactiveSide={interactiveSide}
                  lastMove={
                    match.lastMove
                      ? { from: match.lastMove.from as Square, to: match.lastMove.to as Square }
                      : null
                  }
                  sizeClassName="w-[min(calc(100vw-20px),800px,calc(100svh-165px))]"
                />

                {match.status === 'starting' && (
                  <div className="absolute inset-0 z-30 rounded-[14px] bg-black/55 backdrop-blur-sm flex items-center justify-center p-4">
                    <div className="liquid-glass-card rounded-[24px] px-7 py-5 text-center">
                      <div className="text-[12px] uppercase tracking-[0.08em] text-white/55">
                        Match Found
                      </div>
                      <div className="text-[36px] font-semibold text-white tabular-nums leading-tight mt-1">
                        {startCountdownSec > 0 ? startCountdownSec : 'GO'}
                      </div>
                      <div className="text-[12px] text-white/60 mt-1">
                        Playing as {myColor === 'b' ? 'Black' : 'White'} · {match.timeControlLabel}
                      </div>
                    </div>
                  </div>
                )}

                {match.status === 'waiting' && (
                  <div className="absolute inset-0 z-30 rounded-[14px] bg-black/55 backdrop-blur-sm flex items-center justify-center p-4">
                    <div className="liquid-glass-card rounded-[26px] p-5 sm:p-6 w-full max-w-[360px] text-center space-y-4">
                      <div>
                        <div className="text-[11px] uppercase tracking-[0.08em] text-white/50">
                          {match.visibility === 'private'
                            ? 'Private Invitation Match'
                            : 'Public Friend Match'}
                        </div>
                        <h3 className="text-[18px] font-semibold text-white mt-1">
                          Waiting for Opponent
                        </h3>
                        <p className="text-[12px] text-white/55 mt-1">
                          Share this code or invite link. The game starts automatically once they join.
                        </p>
                      </div>

                      {match.code && (
                        <div className="rounded-2xl bg-black/45 ring-1 ring-white/15 py-3 px-4">
                          <div className="text-[10.5px] uppercase tracking-[0.08em] text-white/45 mb-1">
                            Match Code
                          </div>
                          <div className="text-[28px] font-bold tracking-[0.22em] text-white tabular-nums pl-[0.22em]">
                            {match.code}
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => handleCopy('code')}
                          className="liquid-glass-control h-10 rounded-full inline-flex items-center justify-center gap-1.5 text-[12.5px] font-medium text-white cursor-pointer"
                        >
                          {copiedField === 'code' ? (
                            <Check className="w-3.5 h-3.5 text-emerald-300" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          {copiedField === 'code' ? 'Copied' : 'Copy Code'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopy('link')}
                          className="liquid-glass-cta h-10 rounded-full inline-flex items-center justify-center gap-1.5 text-[12.5px] font-semibold cursor-pointer"
                        >
                          {copiedField === 'link' ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          {copiedField === 'link' ? 'Link Copied' : 'Invite Link'}
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={handleCancelWaiting}
                        disabled={isBusy}
                        className="text-[12px] text-white/50 hover:text-rose-200 transition cursor-pointer"
                      >
                        Cancel Match
                      </button>
                    </div>
                  </div>
                )}

                <AnimatePresence>
                  {match.status === 'finished' && showResultPopup && (
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="absolute inset-0 z-30 rounded-[14px] bg-black/60 backdrop-blur-[5px] flex items-center justify-center p-4"
                    >
                      <motion.div
                        initial={{ opacity: 0, scale: 0.94, y: 10 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.96, y: 6 }}
                        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                        className="liquid-glass-card relative rounded-[26px] p-5 sm:p-6 w-full max-w-[360px] text-center space-y-4"
                      >
                        <button
                          type="button"
                          onClick={() => setShowResultPopup(false)}
                          aria-label="Close popup"
                          className="absolute top-3.5 right-3.5 w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.14] inline-flex items-center justify-center text-white/65 hover:text-white transition cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>

                        <div>
                          <div
                            className={`text-[24px] font-semibold tracking-[-0.02em] leading-tight ${
                              match.winner === 'draw'
                                ? 'text-white'
                                : match.winner === myColor
                                  ? 'text-emerald-300'
                                  : 'text-rose-300'
                            }`}
                          >
                            {outcomeHeadline}
                          </div>
                          <div className="text-[12.5px] text-white/55 mt-1">
                            {formatEndReason(match.endReason)}
                          </div>
                          {myRatingDelta && (
                            <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-black/35 ring-1 ring-white/10 px-3 py-1 text-[12px] tabular-nums text-white/80">
                              <span>
                                {myRatingDelta.before} → {myRatingDelta.after}
                              </span>
                              <span
                                className={
                                  myRatingDelta.delta > 0
                                    ? 'text-emerald-300 font-semibold'
                                    : myRatingDelta.delta < 0
                                      ? 'text-rose-300 font-semibold'
                                      : 'text-white/55'
                                }
                              >
                                ({myRatingDelta.delta > 0 ? `+${myRatingDelta.delta}` : myRatingDelta.delta})
                              </span>
                            </div>
                          )}
                        </div>

                        {/* Strictly ONLY Blunders, Great Move, and Best Moves */}
                        <div className="space-y-2">
                          <div className="grid grid-cols-3 gap-2">
                            {(
                              [
                                { key: 'blunder', label: 'Blunders' },
                                { key: 'great', label: 'Great Move' },
                                { key: 'best', label: 'Best Moves' },
                              ] as const
                            ).map(({ key, label }) => {
                              const meta = MOVE_CLASSIFICATION_META[key];
                              const count = myQuickSummary
                                ? myQuickSummary[key]
                                : match.moves.length === 0
                                  ? 0
                                  : null;
                              return (
                                <div
                                  key={key}
                                  className="rounded-2xl bg-black/35 ring-1 ring-white/[0.08] py-3 px-1.5 flex flex-col items-center gap-1.5"
                                >
                                  <span
                                    className="inline-flex items-center justify-center min-w-[24px] h-[20px] px-1.5 rounded-full text-[10px] font-extrabold leading-none text-white"
                                    style={{ backgroundColor: meta.bgHex }}
                                  >
                                    {meta.symbol}
                                  </span>
                                  <span className={`text-[22px] font-bold leading-none tabular-nums ${meta.textClass}`}>
                                    {count !== null ? count : '–'}
                                  </span>
                                  <span className="text-[10.5px] font-medium text-white/60 leading-tight">
                                    {label}
                                  </span>
                                </div>
                              );
                            })}
                          </div>

                          {isQuickAnalyzing && (
                            <div className="flex items-center justify-center gap-1.5 text-[11px] text-white/50 tabular-nums">
                              <Loader2 className="w-3 h-3 animate-spin text-sky-300" aria-hidden="true" />
                              Analyzing moves… {quickProgress.done}/{quickProgress.total}
                            </div>
                          )}
                        </div>

                        <p className="text-[12.5px] text-white/70">
                          For more details review the game
                        </p>

                        <button
                          type="button"
                          onClick={handleOpenGameReview}
                          className="liquid-glass-cta w-full h-11 rounded-full inline-flex items-center justify-center gap-2 text-[13.5px] font-semibold cursor-pointer"
                        >
                          <BarChart3 className="w-4 h-4" aria-hidden="true" />
                          Game Review
                        </button>

                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setShowResultPopup(false)}
                            className="liquid-glass-control h-9 rounded-full text-[12px] font-medium text-white/80 cursor-pointer"
                          >
                            View Board
                          </button>
                          {myColor ? (
                            <button
                              type="button"
                              onClick={handleRematch}
                              disabled={isBusy || (match.rematchOfferedBy === myColor && !match.rematchMatchId)}
                              className="liquid-glass-control h-9 rounded-full inline-flex items-center justify-center gap-1.5 text-[12px] font-medium text-white/85 disabled:opacity-50 cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              {match.rematchOfferedBy === myColor && !match.rematchMatchId
                                ? 'Sent…'
                                : match.rematchOfferedBy && match.rematchOfferedBy !== myColor
                                  ? 'Accept'
                                  : 'Rematch'}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                mpClient.clearActiveMatchSub();
                                onBackToHub();
                              }}
                              className="liquid-glass-control h-9 rounded-full text-[12px] font-medium text-white/85 cursor-pointer"
                            >
                              Lobby
                            </button>
                          )}
                        </div>
                      </motion.div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Bottom player header */}
              <div className="w-[min(calc(100vw-20px),800px,calc(100svh-165px))] flex items-center justify-between gap-3 rounded-2xl bg-white/[0.04] ring-1 ring-white/[0.08] px-3 py-2">
                {bottomPlayer ? (
                  <button
                    type="button"
                    onClick={() => setProfilePublicId(bottomPlayer.publicId)}
                    className="flex items-center gap-2.5 min-w-0 hover:opacity-90 cursor-pointer"
                  >
                    <PlayerAvatar avatarId={bottomPlayer.avatarId} size="sm" />
                    <div className="text-left min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[13px] font-semibold text-white truncate">
                          {bottomPlayer.username}
                        </span>
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            bottomPlayer.connected === false
                              ? 'bg-amber-400 animate-pulse'
                              : 'bg-emerald-400'
                          }`}
                        />
                      </div>
                      <div className="text-[11px] text-white/50 tabular-nums">
                        {bottomPlayer.rating}
                        {bottomSide === myColor ? ' · You' : ''}
                      </div>
                    </div>
                  </button>
                ) : (
                  <span className="text-[12.5px] text-white/45">Waiting for opponent…</span>
                )}
                <div
                  className={`px-3 py-1 rounded-xl text-[15px] font-semibold tabular-nums transition-colors ${
                    match.pool !== 'unlimited' &&
                    match.status === 'active' &&
                    match.turn === bottomSide &&
                    (bottomSide === 'w' ? liveClocks.w : liveClocks.b) < 15_000
                      ? 'bg-rose-500/85 text-white animate-pulse'
                      : match.turn === bottomSide && match.status === 'active'
                        ? 'bg-white text-black'
                        : 'bg-black/40 text-white/75 ring-1 ring-white/10'
                  }`}
                >
                  {match.pool === 'unlimited'
                    ? '∞'
                    : formatClockMs(bottomSide === 'w' ? liveClocks.w : liveClocks.b)}
                </div>
              </div>
            </div>

            {/* Side Panel */}
            <aside className="liquid-glass-card rounded-[26px] p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-[15px] font-semibold text-white">
                    {match.timeControlLabel} · Rated
                  </h2>
                  <p className="text-[12px] text-white/55 mt-0.5">
                    {match.status === 'finished'
                      ? `${outcomeHeadline} · ${formatEndReason(match.endReason)}`
                      : match.status === 'active'
                        ? match.turn === myColor
                          ? `Your turn${match.inCheck ? ' · Check!' : ''}`
                          : `Opponent's turn${match.inCheck ? ' · Check' : ''}`
                        : match.status === 'starting'
                          ? 'Starting shortly…'
                          : 'Waiting for opponent…'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setFlipped((f) => !f)}
                  aria-label="Flip board"
                  className="liquid-glass-control w-9 h-9 rounded-full inline-flex items-center justify-center text-white/80 hover:text-white cursor-pointer"
                >
                  <RotateCw className="w-4 h-4" />
                </button>
              </div>

              {opponentOfferedDraw && (
                <div className="rounded-2xl bg-amber-500/15 ring-1 ring-amber-300/35 p-3 space-y-2">
                  <div className="text-[12.5px] font-medium text-amber-100">
                    Your opponent offered a draw.
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => handleRespondDraw(true)}
                      disabled={isBusy}
                      className="flex-1 h-8 rounded-full bg-emerald-500/80 hover:bg-emerald-500 text-white text-[12px] font-semibold cursor-pointer"
                    >
                      Accept
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRespondDraw(false)}
                      disabled={isBusy}
                      className="flex-1 h-8 rounded-full liquid-glass-control text-white/85 text-[12px] font-medium cursor-pointer"
                    >
                      Decline
                    </button>
                  </div>
                </div>
              )}

              <div
                ref={movesListRef}
                className="rounded-2xl bg-black/30 ring-1 ring-white/[0.06] p-2.5 h-[280px] sm:h-[340px] overflow-y-auto space-y-1"
              >
                {pairs.length === 0 ? (
                  <div className="text-center text-[12px] text-white/40 py-10">
                    Moves will appear here live.
                  </div>
                ) : (
                  pairs.map((pair) => (
                    <div
                      key={pair.num}
                      className="grid grid-cols-[28px_1fr_1fr] gap-1 text-[12.5px] tabular-nums"
                    >
                      <span className="text-white/35 px-1 py-0.5">{pair.num}.</span>
                      <span
                        className={`px-2 py-0.5 rounded-lg ${
                          pair.w?.ply === match.moves.length
                            ? 'bg-white/18 text-white font-semibold'
                            : 'text-white/80'
                        }`}
                      >
                        {pair.w?.san ?? ''}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-lg ${
                          pair.b?.ply === match.moves.length
                            ? 'bg-white/18 text-white font-semibold'
                            : 'text-white/80'
                        }`}
                      >
                        {pair.b?.san ?? ''}
                      </span>
                    </div>
                  ))
                )}
              </div>

              {match.status === 'active' && myColor && (
                <div className="space-y-2 pt-1">
                  {confirmResign ? (
                    <div className="rounded-2xl bg-rose-500/15 ring-1 ring-rose-300/35 p-3 space-y-2">
                      <div className="text-[12px] text-rose-100 font-medium">
                        Resign this rated game?
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={handleResign}
                          disabled={isBusy}
                          className="flex-1 h-8 rounded-full bg-rose-500 hover:bg-rose-400 text-white text-[12px] font-semibold cursor-pointer"
                        >
                          Confirm Resign
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmResign(false)}
                          className="h-8 px-3 rounded-full liquid-glass-control text-white/80 text-[12px] inline-flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={handleOfferDraw}
                        disabled={isBusy || iOfferedDraw}
                        className="liquid-glass-control h-10 rounded-full inline-flex items-center justify-center gap-1.5 text-[12.5px] font-medium text-white/85 disabled:opacity-45 cursor-pointer"
                      >
                        <Handshake className="w-3.5 h-3.5" />
                        {iOfferedDraw ? 'Draw Sent' : 'Offer Draw'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmResign(true)}
                        disabled={isBusy}
                        className="liquid-glass-control h-10 rounded-full inline-flex items-center justify-center gap-1.5 text-[12.5px] font-medium text-rose-200 hover:text-rose-100 cursor-pointer"
                      >
                        <Flag className="w-3.5 h-3.5" />
                        Resign
                      </button>
                    </div>
                  )}
                </div>
              )}

              {match.status === 'finished' && (
                <div className="rounded-2xl bg-white/[0.045] ring-1 ring-white/12 p-4 space-y-3">
                  <div className="text-center">
                    <div
                      className={`text-[20px] font-semibold ${
                        match.winner === 'draw'
                          ? 'text-white'
                          : match.winner === myColor
                            ? 'text-emerald-300'
                            : 'text-rose-300'
                      }`}
                    >
                      {outcomeHeadline}
                    </div>
                    <div className="text-[12px] text-white/55 mt-0.5">
                      {formatEndReason(match.endReason)}
                    </div>
                  </div>

                  {myRatingDelta && (
                    <div className="rounded-xl bg-black/35 ring-1 ring-white/10 py-2.5 px-3 flex items-center justify-between text-[13px] tabular-nums">
                      <span className="text-white/60">Rating</span>
                      <span className="font-semibold text-white">
                        {myRatingDelta.before} → {myRatingDelta.after}{' '}
                        <span
                          className={
                            myRatingDelta.delta > 0
                              ? 'text-emerald-300'
                              : myRatingDelta.delta < 0
                                ? 'text-rose-300'
                                : 'text-white/55'
                          }
                        >
                          ({myRatingDelta.delta > 0 ? `+${myRatingDelta.delta}` : myRatingDelta.delta})
                        </span>
                      </span>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleOpenGameReview}
                    className="liquid-glass-cta w-full h-10 rounded-full inline-flex items-center justify-center gap-2 text-[13px] font-semibold cursor-pointer"
                  >
                    <BarChart3 className="w-4 h-4" aria-hidden="true" />
                    Game Review
                  </button>

                  {myColor && (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={handleRematch}
                        disabled={isBusy || (match.rematchOfferedBy === myColor && !match.rematchMatchId)}
                        className="liquid-glass-control h-10 rounded-full inline-flex items-center justify-center gap-1.5 text-[12.5px] font-medium text-white/90 disabled:opacity-55 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        {match.rematchOfferedBy === myColor && !match.rematchMatchId
                          ? 'Sent…'
                          : match.rematchOfferedBy && match.rematchOfferedBy !== myColor
                            ? 'Accept Rematch'
                            : 'Rematch'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          mpClient.clearActiveMatchSub();
                          onBackToHub();
                        }}
                        className="liquid-glass-control h-10 rounded-full text-[12.5px] font-medium text-white/85 cursor-pointer"
                      >
                        Lobby
                      </button>
                    </div>
                  )}
                </div>
              )}

              <p className="text-[11px] text-white/35 leading-relaxed">
                Engine hints and evaluation bars are disabled during live multiplayer matches for fair play.
              </p>
            </aside>
          </div>
        )}
      </div>

      {profilePublicId && (
        <PublicProfileModal publicId={profilePublicId} onClose={() => setProfilePublicId(null)} />
      )}
    </main>
  );
}
