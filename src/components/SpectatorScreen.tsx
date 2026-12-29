import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import { motion } from 'framer-motion';
import {
  ArrowLeft,
  ChevronFirst,
  ChevronLeft,
  ChevronRight,
  Eye,
  Radio,
  RotateCw,
} from 'lucide-react';
import { mpClient } from '../lib/multiplayerClient';
import {
  formatClockMs,
  formatEndReason,
  type PublicMatchSnapshot,
} from '../lib/mpTypes';
import { InteractiveChessboard } from './InteractiveChessboard';
import { LiquidBackdrop } from './LiquidBackdrop';
import { PlayerAvatar } from './PlayerAvatar';
import { PublicProfileModal } from './PublicProfileModal';

interface SpectatorScreenProps {
  matchId: string;
  initialSnapshot?: PublicMatchSnapshot | null;
  onBack: () => void;
}

const START_FEN = new Chess().fen();

export function SpectatorScreen({ matchId, initialSnapshot = null, onBack }: SpectatorScreenProps) {
  const [match, setMatch] = useState<PublicMatchSnapshot | null>(initialSnapshot);
  const [error, setError] = useState<string | null>(null);
  const [orientation, setOrientation] = useState<'w' | 'b'>('w');
  const [reviewPly, setReviewPly] = useState<number | null>(null);
  const [profilePublicId, setProfilePublicId] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const movesListRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    mpClient.connect();
    const unsubSnap = mpClient.on('snapshot', (snap) => {
      if (snap.matchId !== matchId || !active) return;
      setMatch(snap);
      setError(null);
    });

    mpClient
      .joinSpectate(matchId)
      .then((snap) => {
        if (active) setMatch(snap);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to spectate this match.');
      });

    return () => {
      active = false;
      unsubSnap();
      mpClient.leaveSpectate();
    };
  }, [matchId]);

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 120);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (reviewPly === null && movesListRef.current) {
      movesListRef.current.scrollTop = movesListRef.current.scrollHeight;
    }
  }, [match?.moves.length, reviewPly]);

  const liveClocks = useMemo(() => {
    if (!match || match.pool === 'unlimited') return { w: 0, b: 0 };
    if (match.status !== 'active') return { w: match.whiteTimeMs, b: match.blackTimeMs };
    const elapsed = Math.max(0, mpClient.getServerNowMs() - match.serverNowMs);
    void nowTick;
    return {
      w: match.turn === 'w' ? Math.max(0, match.whiteTimeMs - elapsed) : match.whiteTimeMs,
      b: match.turn === 'b' ? Math.max(0, match.blackTimeMs - elapsed) : match.blackTimeMs,
    };
  }, [match, nowTick]);

  const shownFen = useMemo(() => {
    if (!match) return START_FEN;
    if (reviewPly === null) return match.fen;
    if (reviewPly <= 0) return START_FEN;
    return match.moves[Math.min(reviewPly, match.moves.length) - 1]?.fenAfter ?? match.fen;
  }, [match, reviewPly]);

  const shownLastMove = useMemo(() => {
    if (!match) return null;
    if (reviewPly === null) {
      return match.lastMove
        ? { from: match.lastMove.from as Square, to: match.lastMove.to as Square }
        : null;
    }
    if (reviewPly <= 0) return null;
    const m = match.moves[Math.min(reviewPly, match.moves.length) - 1];
    return m ? { from: m.from as Square, to: m.to as Square } : null;
  }, [match, reviewPly]);

  const pairs = useMemo(() => {
    if (!match) return [];
    const out: { num: number; w?: (typeof match.moves)[number]; b?: (typeof match.moves)[number] }[] = [];
    for (let i = 0; i < match.moves.length; i += 2) {
      out.push({ num: Math.floor(i / 2) + 1, w: match.moves[i], b: match.moves[i + 1] });
    }
    return out;
  }, [match]);

  const topSide: 'w' | 'b' = orientation === 'w' ? 'b' : 'w';
  const bottomSide: 'w' | 'b' = orientation;
  const topPlayer = match ? (topSide === 'w' ? match.white : match.black) : null;
  const bottomPlayer = match ? (bottomSide === 'w' ? match.white : match.black) : null;

  return (
    <main className="relative min-h-screen w-full overflow-x-hidden bg-[#070709] px-2 sm:px-4 py-3 sm:py-4">
      <LiquidBackdrop />

      <div className="relative z-10 mx-auto max-w-[1260px] flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            className="liquid-glass-control h-9 px-3.5 rounded-full inline-flex items-center gap-1.5 text-[12.5px] font-medium text-white/85 hover:text-white cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Watch Games
          </button>

          <div className="inline-flex items-center gap-3 text-[12px] text-white/75">
            <span className="inline-flex items-center gap-1.5 text-emerald-300 font-medium">
              <Radio className="w-3.5 h-3.5" />
              {match?.status === 'finished' ? 'FINISHED' : 'LIVE SPECTATOR'}
            </span>
            {match && (
              <span className="inline-flex items-center gap-1 text-white/55 tabular-nums">
                <Eye className="w-3.5 h-3.5" />
                {match.spectatorCount}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setOrientation((o) => (o === 'w' ? 'b' : 'w'))}
            className="liquid-glass-control h-9 px-3 rounded-full inline-flex items-center gap-1.5 text-[12px] text-white/80 hover:text-white cursor-pointer"
          >
            <RotateCw className="w-3.5 h-3.5" />
            Flip
          </button>
        </div>

        {error && !match && (
          <div className="liquid-glass-notice-error rounded-2xl p-4 text-[13px] text-rose-200 max-w-lg mx-auto mt-10">
            {error}
          </div>
        )}

        {match && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-4 items-start"
          >
            <div className="flex flex-col items-center gap-2">
              <div className="w-[min(calc(100vw-24px),760px,calc(100svh-180px))] flex items-center justify-between gap-3 rounded-2xl bg-white/[0.04] ring-1 ring-white/[0.08] px-3 py-2">
                {topPlayer ? (
                  <button
                    type="button"
                    onClick={() => setProfilePublicId(topPlayer.publicId)}
                    className="flex items-center gap-2.5 min-w-0 hover:opacity-90 cursor-pointer"
                  >
                    <PlayerAvatar avatarId={topPlayer.avatarId} size="sm" />
                    <div className="text-left min-w-0">
                      <div className="text-[13px] font-semibold text-white truncate">{topPlayer.username}</div>
                      <div className="text-[11px] text-white/50 tabular-nums">{topPlayer.rating}</div>
                    </div>
                  </button>
                ) : (
                  <span className="text-[13px] text-white/45">Waiting…</span>
                )}
                <div
                  className={`px-3 py-1 rounded-xl text-[15px] font-semibold tabular-nums ${
                    match.turn === topSide && match.status === 'active'
                      ? 'bg-white text-black'
                      : 'bg-black/40 text-white/80 ring-1 ring-white/10'
                  }`}
                >
                  {match.pool === 'unlimited' ? '∞' : formatClockMs(topSide === 'w' ? liveClocks.w : liveClocks.b)}
                </div>
              </div>

              <InteractiveChessboard
                fen={shownFen}
                onMoveAttempt={() => {}}
                orientation={orientation}
                interactiveSide="none"
                lastMove={shownLastMove}
                sizeClassName="w-[min(calc(100vw-24px),760px,calc(100svh-180px))]"
              />

              <div className="w-[min(calc(100vw-24px),760px,calc(100svh-180px))] flex items-center justify-between gap-3 rounded-2xl bg-white/[0.04] ring-1 ring-white/[0.08] px-3 py-2">
                {bottomPlayer ? (
                  <button
                    type="button"
                    onClick={() => setProfilePublicId(bottomPlayer.publicId)}
                    className="flex items-center gap-2.5 min-w-0 hover:opacity-90 cursor-pointer"
                  >
                    <PlayerAvatar avatarId={bottomPlayer.avatarId} size="sm" />
                    <div className="text-left min-w-0">
                      <div className="text-[13px] font-semibold text-white truncate">{bottomPlayer.username}</div>
                      <div className="text-[11px] text-white/50 tabular-nums">{bottomPlayer.rating}</div>
                    </div>
                  </button>
                ) : (
                  <span className="text-[13px] text-white/45">Waiting…</span>
                )}
                <div
                  className={`px-3 py-1 rounded-xl text-[15px] font-semibold tabular-nums ${
                    match.turn === bottomSide && match.status === 'active'
                      ? 'bg-white text-black'
                      : 'bg-black/40 text-white/80 ring-1 ring-white/10'
                  }`}
                >
                  {match.pool === 'unlimited'
                    ? '∞'
                    : formatClockMs(bottomSide === 'w' ? liveClocks.w : liveClocks.b)}
                </div>
              </div>
            </div>

            <aside className="liquid-glass-card rounded-[26px] p-4 flex flex-col gap-3">
              <div>
                <h2 className="text-[15px] font-semibold text-white">
                  {match.timeControlLabel} · Read-only View
                </h2>
                <p className="text-[12px] text-white/55 mt-0.5">
                  {match.status === 'finished'
                    ? `${match.winner === 'draw' ? 'Draw' : match.winner === 'w' ? 'White wins' : 'Black wins'} · ${formatEndReason(match.endReason)}`
                    : `${match.turn === 'w' ? 'White' : 'Black'} to move${match.inCheck ? ' · Check' : ''}`}
                </p>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setReviewPly(0)}
                  aria-label="Start of game"
                  className="liquid-glass-control flex-1 h-9 rounded-xl inline-flex items-center justify-center cursor-pointer"
                >
                  <ChevronFirst className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setReviewPly((p) => {
                      const base = p === null ? match.moves.length : p;
                      return Math.max(0, base - 1);
                    })
                  }
                  aria-label="Previous move"
                  className="liquid-glass-control flex-1 h-9 rounded-xl inline-flex items-center justify-center cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setReviewPly((p) => {
                      if (p === null) return null;
                      const next = p + 1;
                      return next >= match.moves.length ? null : next;
                    })
                  }
                  disabled={reviewPly === null}
                  aria-label="Next move"
                  className="liquid-glass-control flex-1 h-9 rounded-xl inline-flex items-center justify-center disabled:opacity-35 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setReviewPly(null)}
                  className={`h-9 px-3 rounded-xl text-[12px] font-medium cursor-pointer ${
                    reviewPly === null
                      ? 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-300/35'
                      : 'liquid-glass-control text-white/80'
                  }`}
                >
                  Live
                </button>
              </div>

              <div
                ref={movesListRef}
                className="rounded-2xl bg-black/30 ring-1 ring-white/[0.06] p-2.5 max-h-[380px] overflow-y-auto space-y-1"
              >
                {pairs.length === 0 ? (
                  <div className="text-center text-[12px] text-white/40 py-6">Waiting for first move…</div>
                ) : (
                  pairs.map((pair) => {
                    const activePly = reviewPly === null ? match.moves.length : reviewPly;
                    return (
                      <div key={pair.num} className="grid grid-cols-[28px_1fr_1fr] gap-1 text-[12.5px] tabular-nums">
                        <span className="text-white/35 px-1 py-0.5">{pair.num}.</span>
                        {pair.w ? (
                          <button
                            type="button"
                            onClick={() => setReviewPly(pair.w!.ply)}
                            className={`text-left px-2 py-0.5 rounded-lg cursor-pointer ${
                              activePly === pair.w.ply
                                ? 'bg-white/20 text-white font-semibold'
                                : 'text-white/80 hover:bg-white/10'
                            }`}
                          >
                            {pair.w.san}
                          </button>
                        ) : (
                          <span />
                        )}
                        {pair.b ? (
                          <button
                            type="button"
                            onClick={() => setReviewPly(pair.b!.ply)}
                            className={`text-left px-2 py-0.5 rounded-lg cursor-pointer ${
                              activePly === pair.b.ply
                                ? 'bg-white/20 text-white font-semibold'
                                : 'text-white/80 hover:bg-white/10'
                            }`}
                          >
                            {pair.b.san}
                          </button>
                        ) : (
                          <span />
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              <p className="text-[11px] text-white/40 leading-relaxed">
                Spectator mode is strictly read-only. You cannot move pieces, offer draws, or resign in this match.
              </p>
            </aside>
          </motion.div>
        )}
      </div>

      {profilePublicId && (
        <PublicProfileModal publicId={profilePublicId} onClose={() => setProfilePublicId(null)} />
      )}
    </main>
  );
}
