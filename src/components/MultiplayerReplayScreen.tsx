import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import { motion } from 'framer-motion';
import {
  ArrowLeft,
  BarChart3,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Check,
  Copy,
  RotateCw,
} from 'lucide-react';
import { formatEndReason, type CompletedMatchSummary } from '../lib/mpTypes';
import {
  buildReviewHistoryFromMatchMoves,
  type OnlineGameReviewPayload,
} from './GameReviewScreen';
import { InteractiveChessboard } from './InteractiveChessboard';
import { LiquidBackdrop } from './LiquidBackdrop';
import { PlayerAvatar } from './PlayerAvatar';
import { PublicProfileModal } from './PublicProfileModal';

interface MultiplayerReplayScreenProps {
  match: CompletedMatchSummary;
  playerColor?: 'w' | 'b';
  onBack: () => void;
  onOpenReview?: (payload: OnlineGameReviewPayload) => void;
}

const START_FEN = new Chess().fen();

export function MultiplayerReplayScreen({
  match,
  playerColor = 'w',
  onBack,
  onOpenReview,
}: MultiplayerReplayScreenProps) {
  const [plyIndex, setPlyIndex] = useState(match.moves.length);
  const [orientation, setOrientation] = useState<'w' | 'b'>(playerColor);
  const [copiedPgn, setCopiedPgn] = useState(false);
  const [profilePublicId, setProfilePublicId] = useState<string | null>(null);
  const movesRef = useRef<HTMLDivElement>(null);

  const currentFen = useMemo(() => {
    if (plyIndex <= 0) return START_FEN;
    const m = match.moves[Math.min(plyIndex, match.moves.length) - 1];
    return m?.fenAfter ?? START_FEN;
  }, [match.moves, plyIndex]);

  const currentLastMove = useMemo(() => {
    if (plyIndex <= 0) return null;
    const m = match.moves[Math.min(plyIndex, match.moves.length) - 1];
    return m ? { from: m.from as Square, to: m.to as Square } : null;
  }, [match.moves, plyIndex]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') setPlyIndex((p) => Math.max(0, p - 1));
      else if (e.key === 'ArrowRight') setPlyIndex((p) => Math.min(match.moves.length, p + 1));
      else if (e.key === 'Home') setPlyIndex(0);
      else if (e.key === 'End') setPlyIndex(match.moves.length);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [match.moves.length]);

  const copyPgn = () => {
    void navigator.clipboard?.writeText(match.pgn || '');
    setCopiedPgn(true);
    window.setTimeout(() => setCopiedPgn(false), 1800);
  };

  const pairs = useMemo(() => {
    const out: { num: number; w?: (typeof match.moves)[number]; b?: (typeof match.moves)[number] }[] = [];
    for (let i = 0; i < match.moves.length; i += 2) {
      out.push({ num: Math.floor(i / 2) + 1, w: match.moves[i], b: match.moves[i + 1] });
    }
    return out;
  }, [match.moves]);

  const topPlayer = orientation === 'w' ? match.black : match.white;
  const bottomPlayer = orientation === 'w' ? match.white : match.black;

  const formatDelta = (d: number) => (d > 0 ? `+${d}` : String(d));

  const handleOpenReview = () => {
    if (!onOpenReview) return;
    const opp = playerColor === 'w' ? match.black : match.white;
    const me = playerColor === 'w' ? match.white : match.black;
    const outcome: 'win' | 'loss' | 'draw' =
      match.winner === 'draw' ? 'draw' : match.winner === playerColor ? 'win' : 'loss';
    onOpenReview({
      isOnline: true,
      matchId: match.matchId,
      opponent: {
        name: opp.username,
        rating: opp.ratingBefore,
        avatarId: opp.avatarId,
      },
      playerColor,
      timeControlLabel: match.timeControlLabel,
      outcome,
      reason: match.endReason,
      durationSec: 0,
      headline:
        outcome === 'win'
          ? `You beat ${opp.username}`
          : outcome === 'loss'
            ? `${opp.username} won`
            : 'Game drawn',
      history: buildReviewHistoryFromMatchMoves(match.moves),
      ratingDelta: {
        before: me.ratingBefore,
        after: me.ratingAfter,
        delta: me.ratingDelta,
      },
    });
  };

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
            Back
          </button>
          <div className="text-[12.5px] text-white/60">
            Replay · {match.timeControlLabel} · {formatEndReason(match.endReason)}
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

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-4 items-start"
        >
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={() => setProfilePublicId(topPlayer.publicId)}
              className="w-[min(calc(100vw-24px),760px,calc(100svh-180px))] flex items-center justify-between gap-3 rounded-2xl bg-white/[0.04] ring-1 ring-white/[0.08] px-3 py-2 hover:bg-white/[0.07] transition cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <PlayerAvatar avatarId={topPlayer.avatarId} size="sm" />
                <div className="text-left min-w-0">
                  <div className="text-[13px] font-semibold text-white truncate">{topPlayer.username}</div>
                  <div className="text-[11px] text-white/50 tabular-nums">
                    {topPlayer.ratingBefore} → {topPlayer.ratingAfter} ({formatDelta(topPlayer.ratingDelta)})
                  </div>
                </div>
              </div>
              <span className="text-[11px] text-white/45 uppercase tracking-[0.06em]">
                {orientation === 'w' ? 'Black' : 'White'}
              </span>
            </button>

            <InteractiveChessboard
              fen={currentFen}
              onMoveAttempt={() => {}}
              orientation={orientation}
              interactiveSide="none"
              lastMove={currentLastMove}
              sizeClassName="w-[min(calc(100vw-24px),760px,calc(100svh-180px))]"
            />

            <button
              type="button"
              onClick={() => setProfilePublicId(bottomPlayer.publicId)}
              className="w-[min(calc(100vw-24px),760px,calc(100svh-180px))] flex items-center justify-between gap-3 rounded-2xl bg-white/[0.04] ring-1 ring-white/[0.08] px-3 py-2 hover:bg-white/[0.07] transition cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <PlayerAvatar avatarId={bottomPlayer.avatarId} size="sm" />
                <div className="text-left min-w-0">
                  <div className="text-[13px] font-semibold text-white truncate">{bottomPlayer.username}</div>
                  <div className="text-[11px] text-white/50 tabular-nums">
                    {bottomPlayer.ratingBefore} → {bottomPlayer.ratingAfter} ({formatDelta(bottomPlayer.ratingDelta)})
                  </div>
                </div>
              </div>
              <span className="text-[11px] text-white/45 uppercase tracking-[0.06em]">
                {orientation === 'w' ? 'White' : 'Black'}
              </span>
            </button>
          </div>

          <aside className="liquid-glass-card rounded-[26px] p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-[15px] font-semibold text-white">
                  {match.winner === 'draw'
                    ? 'Draw'
                    : match.winner === 'w'
                      ? `${match.white.username} won`
                      : `${match.black.username} won`}
                </h2>
                <p className="text-[12px] text-white/50">{formatEndReason(match.endReason)}</p>
              </div>
              <button
                type="button"
                onClick={copyPgn}
                className="liquid-glass-control h-8 px-2.5 rounded-full inline-flex items-center gap-1 text-[11.5px] text-white/80 cursor-pointer"
              >
                {copiedPgn ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedPgn ? 'Copied' : 'PGN'}
              </button>
            </div>

            {onOpenReview && (
              <button
                type="button"
                onClick={handleOpenReview}
                className="liquid-glass-cta w-full h-10 rounded-full inline-flex items-center justify-center gap-2 text-[13px] font-semibold cursor-pointer"
              >
                <BarChart3 className="w-4 h-4" aria-hidden="true" />
                Game Review
              </button>
            )}

            <div className="flex items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={() => setPlyIndex(0)}
                disabled={plyIndex === 0}
                aria-label="First move"
                className="liquid-glass-control flex-1 h-9 rounded-xl inline-flex items-center justify-center disabled:opacity-35 cursor-pointer"
              >
                <ChevronFirst className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setPlyIndex((p) => Math.max(0, p - 1))}
                disabled={plyIndex === 0}
                aria-label="Previous move"
                className="liquid-glass-control flex-1 h-9 rounded-xl inline-flex items-center justify-center disabled:opacity-35 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setPlyIndex((p) => Math.min(match.moves.length, p + 1))}
                disabled={plyIndex === match.moves.length}
                aria-label="Next move"
                className="liquid-glass-control flex-1 h-9 rounded-xl inline-flex items-center justify-center disabled:opacity-35 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setPlyIndex(match.moves.length)}
                disabled={plyIndex === match.moves.length}
                aria-label="Last move"
                className="liquid-glass-control flex-1 h-9 rounded-xl inline-flex items-center justify-center disabled:opacity-35 cursor-pointer"
              >
                <ChevronLast className="w-4 h-4" />
              </button>
            </div>

            <div
              ref={movesRef}
              className="rounded-2xl bg-black/30 ring-1 ring-white/[0.06] p-2.5 max-h-[380px] overflow-y-auto space-y-1"
            >
              {pairs.length === 0 ? (
                <div className="text-center text-[12px] text-white/40 py-6">No moves played.</div>
              ) : (
                pairs.map((pair) => (
                  <div key={pair.num} className="grid grid-cols-[28px_1fr_1fr] gap-1 text-[12.5px] tabular-nums">
                    <span className="text-white/35 px-1 py-0.5">{pair.num}.</span>
                    {pair.w ? (
                      <button
                        type="button"
                        onClick={() => setPlyIndex(pair.w!.ply)}
                        className={`text-left px-2 py-0.5 rounded-lg cursor-pointer ${
                          plyIndex === pair.w.ply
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
                        onClick={() => setPlyIndex(pair.b!.ply)}
                        className={`text-left px-2 py-0.5 rounded-lg cursor-pointer ${
                          plyIndex === pair.b.ply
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
                ))
              )}
            </div>
          </aside>
        </motion.div>
      </div>

      {profilePublicId && (
        <PublicProfileModal publicId={profilePublicId} onClose={() => setProfilePublicId(null)} />
      )}
    </main>
  );
}
