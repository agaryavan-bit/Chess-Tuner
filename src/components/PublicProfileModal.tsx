import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { X, TrendingUp, Trophy } from 'lucide-react';
import { fetchPublicProfile } from '../lib/multiplayerClient';
import { formatEndReason, formatPoolLabel, type PublicProfileSummary, type TimePool } from '../lib/mpTypes';
import { PlayerAvatar } from './PlayerAvatar';

interface PublicProfileModalProps {
  publicId: string;
  onClose: () => void;
}

const POOLS: TimePool[] = ['bullet', 'blitz', 'rapid', 'unlimited'];

function RatingSparkline({ points }: { points: { ratingAfter: number; pool: TimePool }[] }) {
  if (points.length < 2) {
    return (
      <div className="h-20 flex items-center justify-center text-[12px] text-white/40">
        Play more rated games to chart rating history.
      </div>
    );
  }
  const vals = points.map((p) => p.ratingAfter);
  const min = Math.min(...vals) - 20;
  const max = Math.max(...vals) + 20;
  const span = Math.max(1, max - min);
  const width = 320;
  const height = 72;
  const stepX = width / (points.length - 1);
  const coords = points.map((p, i) => {
    const x = i * stepX;
    const y = height - ((p.ratingAfter - min) / span) * height;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const area = `0,${height} ${coords.join(' ')} ${width},${height}`;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-20 overflow-visible" aria-hidden="true">
      <defs>
        <linearGradient id="mp-rating-grad" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="rgba(125,211,252,0.38)" />
          <stop offset="100%" stopColor="rgba(125,211,252,0.0)" />
        </linearGradient>
      </defs>
      <polygon points={area} fill="url(#mp-rating-grad)" />
      <polyline
        fill="none"
        stroke="rgba(186,230,253,0.9)"
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        points={coords.join(' ')}
      />
    </svg>
  );
}

export function PublicProfileModal({ publicId, onClose }: PublicProfileModalProps) {
  const [profile, setProfile] = useState<PublicProfileSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    fetchPublicProfile(publicId)
      .then((res) => {
        if (active) setProfile(res.profile);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load profile.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [publicId]);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Player public profile"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 10 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        className="liquid-glass-card w-full max-w-[560px] max-h-[86vh] overflow-y-auto rounded-[28px] p-5 sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 mb-5">
          {profile ? (
            <div className="flex items-center gap-3.5 min-w-0">
              <PlayerAvatar avatarId={profile.avatarId} size="lg" />
              <div className="min-w-0">
                <h2 className="text-[20px] font-semibold text-white truncate">{profile.username}</h2>
                <p className="text-[12px] text-white/50 tabular-nums mt-0.5">
                  {profile.totalGames} {profile.totalGames === 1 ? 'game' : 'games'} · {profile.winPercent}% win rate
                </p>
              </div>
            </div>
          ) : (
            <h2 className="text-[18px] font-semibold text-white">Player Profile</h2>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile"
            className="liquid-glass-control w-9 h-9 rounded-full inline-flex items-center justify-center text-white/70 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {loading && (
          <div className="py-12 text-center text-[13px] text-white/55">Loading profile…</div>
        )}

        {error && (
          <div className="liquid-glass-notice-error rounded-2xl p-3.5 text-[13px] text-rose-200">
            {error}
          </div>
        )}

        {profile && !loading && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {POOLS.map((pool) => {
                const stats = profile.ratings[pool];
                return (
                  <div key={pool} className="rounded-2xl bg-white/[0.04] ring-1 ring-white/[0.08] p-3">
                    <div className="text-[11px] uppercase tracking-[0.06em] text-white/45">
                      {formatPoolLabel(pool)}
                    </div>
                    <div className="text-[20px] font-semibold text-white tabular-nums mt-0.5">
                      {stats.rating}
                    </div>
                    <div className="text-[11px] text-white/45 tabular-nums mt-0.5">
                      {stats.wins}W · {stats.losses}L · {stats.draws}D
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="rounded-2xl bg-white/[0.03] ring-1 ring-white/[0.08] p-4">
              <div className="flex items-center justify-between mb-2">
                <div className="inline-flex items-center gap-1.5 text-[12px] font-medium text-white/75">
                  <TrendingUp className="w-3.5 h-3.5 text-sky-200" />
                  Rating Trend
                </div>
                <span className="text-[11px] text-white/45 tabular-nums">
                  Last {Math.min(40, profile.recentRatingHistory.length)} rated games
                </span>
              </div>
              <RatingSparkline points={profile.recentRatingHistory} />
            </div>

            <div>
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-white/75 mb-2.5">
                <Trophy className="w-3.5 h-3.5 text-amber-200/80" />
                Recent Public Matches
              </div>
              {profile.recentMatches.length === 0 ? (
                <div className="rounded-2xl bg-white/[0.03] ring-1 ring-white/[0.07] p-4 text-[12.5px] text-white/45 text-center">
                  No completed public games yet.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                  {profile.recentMatches.map((m) => {
                    const isWhite = m.white.publicId === profile.publicId;
                    const opponent = isWhite ? m.black : m.white;
                    const myDelta = isWhite ? m.white.ratingDelta : m.black.ratingDelta;
                    const outcome =
                      m.winner === 'draw'
                        ? 'Draw'
                        : (m.winner === 'w' && isWhite) || (m.winner === 'b' && !isWhite)
                          ? 'Win'
                          : 'Loss';
                    return (
                      <div
                        key={m.matchId}
                        className="flex items-center justify-between gap-3 rounded-xl bg-white/[0.035] ring-1 ring-white/[0.07] px-3 py-2 text-[12px]"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`font-semibold w-10 shrink-0 ${
                              outcome === 'Win'
                                ? 'text-emerald-300'
                                : outcome === 'Loss'
                                  ? 'text-rose-300'
                                  : 'text-white/65'
                            }`}
                          >
                            {outcome}
                          </span>
                          <span className="text-white/80 truncate">vs {opponent.username}</span>
                          <span className="text-white/35 hidden sm:inline">· {formatEndReason(m.endReason)}</span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 tabular-nums">
                          <span className="text-white/45">{m.timeControlLabel}</span>
                          <span
                            className={`font-medium ${
                              myDelta > 0
                                ? 'text-emerald-300'
                                : myDelta < 0
                                  ? 'text-rose-300'
                                  : 'text-white/55'
                            }`}
                          >
                            {myDelta > 0 ? `+${myDelta}` : myDelta}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </motion.div>
    </div>
  );
}
