import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  Clock,
  Eye,
  History,
  Lock,
  Play,
  Radio,
  Search,
  Trophy,
  User,
  Users,
  Wifi,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import {
  fetchLeaderboard,
  fetchLiveMatches,
  fetchMyMpGames,
  fetchMyMpMe,
  mpClient,
  saveActiveMatchId,
  updateMyMpProfile,
} from '../lib/multiplayerClient';
import {
  AVATAR_IDS,
  formatClockMs,
  formatEndReason,
  formatPoolLabel,
  MP_TIME_CONTROLS,
  type AvatarId,
  type ColorChoice,
  type CompletedMatchSummary,
  type ConnectionState,
  type LeaderboardResponse,
  type MatchVisibility,
  type PublicLiveMatchListing,
  type PublicMatchSnapshot,
  type PublicProfileSummary,
  type QueueStatusPayload,
  type TimeControlId,
  type TimePool,
} from '../lib/mpTypes';
import { LiquidBackdrop } from './LiquidBackdrop';
import { MiniChessboardPreview } from './MiniChessboardPreview';
import { getAvatarLabel, PlayerAvatar } from './PlayerAvatar';
import { PublicProfileModal } from './PublicProfileModal';

type HubTab = 'quick' | 'friend' | 'watch' | 'leaderboard' | 'history';

interface PlayOnlineScreenProps {
  initialJoinCode?: string | null;
  onClearInitialJoinCode?: () => void;
  onBack: () => void;
  onOpenBotHistory: () => void;
  onOpenMatch: (matchId: string, snapshot?: PublicMatchSnapshot) => void;
  onSpectateMatch: (matchId: string) => void;
  onReplayMatch: (match: CompletedMatchSummary, playerColor?: 'w' | 'b') => void;
  onReviewMatch?: (match: CompletedMatchSummary, playerColor: 'w' | 'b') => void;
}

const POOL_OPTIONS: TimePool[] = ['bullet', 'blitz', 'rapid', 'unlimited'];
const TIMEFRAME_OPTIONS: { id: 'all' | 'weekly' | 'monthly'; label: string }[] = [
  { id: 'all', label: 'All Time' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' },
];

export function PlayOnlineScreen({
  initialJoinCode = null,
  onClearInitialJoinCode,
  onBack,
  onOpenBotHistory,
  onOpenMatch,
  onSpectateMatch,
  onReplayMatch,
  onReviewMatch,
}: PlayOnlineScreenProps) {
  const [tab, setTab] = useState<HubTab>(initialJoinCode ? 'friend' : 'quick');
  const [connState, setConnState] = useState<ConnectionState>(() => mpClient.getConnectionState());
  const [profile, setProfile] = useState<PublicProfileSummary | null>(null);
  const [activeMatchId, setActiveMatchId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [infoNote, setInfoNote] = useState<string | null>(null);

  // Quick Play
  const [selectedTc, setSelectedTc] = useState<TimeControlId>('blitz_5_0');
  const [queueStatus, setQueueStatus] = useState<QueueStatusPayload>({
    queued: false,
    timeControlId: null,
    pool: null,
    enqueuedAtMs: null,
    currentRange: null,
    expiresAtMs: null,
  });
  const [queueElapsedSec, setQueueElapsedSec] = useState(0);
  const [matchedPreview, setMatchedPreview] = useState<PublicMatchSnapshot | null>(null);

  // Play a Friend
  const [friendTc, setFriendTc] = useState<TimeControlId>('blitz_5_0');
  const [friendColor, setFriendColor] = useState<ColorChoice>('random');
  const [friendVisibility, setFriendVisibility] = useState<MatchVisibility>('private');
  const [joinCode, setJoinCode] = useState(initialJoinCode ?? '');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Watch Games
  const [liveMatches, setLiveMatches] = useState<PublicLiveMatchListing[]>([]);
  const [loadingLive, setLoadingLive] = useState(false);

  // Leaderboard
  const [lbPool, setLbPool] = useState<TimePool>('blitz');
  const [lbTimeframe, setLbTimeframe] = useState<'all' | 'weekly' | 'monthly'>('all');
  const [lbPage, setLbPage] = useState(1);
  const [leaderboard, setLeaderboard] = useState<LeaderboardResponse | null>(null);
  const [loadingLb, setLoadingLb] = useState(false);

  // History
  const [myGames, setMyGames] = useState<CompletedMatchSummary[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Profile modal / editor
  const [editingProfile, setEditingProfile] = useState(false);
  const [draftUsername, setDraftUsername] = useState('');
  const [draftAvatar, setDraftAvatar] = useState<AvatarId>('obsidian');
  const [viewingPublicId, setViewingPublicId] = useState<string | null>(null);

  const loadMe = useCallback(async () => {
    try {
      const data = await fetchMyMpMe();
      setProfile(data.profile);
      setActiveMatchId(data.activeMatchId ?? null);
      saveActiveMatchId(data.activeMatchId ?? null);
      setQueueStatus(data.queueStatus);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load multiplayer profile.');
    }
  }, []);

  useEffect(() => {
    mpClient.connect();
    void loadMe();

    const unsubStatus = mpClient.on('status', (s) => setConnState(s));
    const unsubAuth = mpClient.on('authOk', (payload) => {
      setActiveMatchId(payload.activeMatchId ?? null);
      saveActiveMatchId(payload.activeMatchId ?? null);
      setQueueStatus(payload.queueStatus);
      void loadMe();
    });
    const unsubNotFound = mpClient.on('matchNotFound', () => {
      setActiveMatchId(null);
      saveActiveMatchId(null);
    });
    const unsubQueue = mpClient.on('queueStatus', (q) => setQueueStatus(q));
    const unsubLive = mpClient.on('liveMatches', (matches) => setLiveMatches(matches));
    const unsubFound = mpClient.on('matchFound', (match) => {
      setMatchedPreview(match);
      window.setTimeout(() => {
        onOpenMatch(match.matchId, match);
      }, 950);
    });

    return () => {
      unsubStatus();
      unsubAuth();
      unsubNotFound();
      unsubQueue();
      unsubLive();
      unsubFound();
      mpClient.subscribeLobby(false);
    };
  }, [loadMe, onOpenMatch]);

  // Handle ?join=CODE deep link once
  useEffect(() => {
    if (!initialJoinCode) return;
    setTab('friend');
    setJoinCode(initialJoinCode.toUpperCase());
    setInfoNote(`Invitation code ${initialJoinCode.toUpperCase()} ready. Click Join Match to enter.`);
    onClearInitialJoinCode?.();
  }, [initialJoinCode, onClearInitialJoinCode]);

  useEffect(() => {
    if (!queueStatus.queued || !queueStatus.enqueuedAtMs) {
      setQueueElapsedSec(0);
      return;
    }
    const tick = () => {
      setQueueElapsedSec(Math.max(0, Math.floor((mpClient.getServerNowMs() - queueStatus.enqueuedAtMs!) / 1000)));
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [queueStatus.queued, queueStatus.enqueuedAtMs]);

  useEffect(() => {
    if (tab === 'watch') {
      mpClient.subscribeLobby(true);
      setLoadingLive(true);
      fetchLiveMatches()
        .then((res) => setLiveMatches(res.matches))
        .catch(() => {})
        .finally(() => setLoadingLive(false));
    } else {
      mpClient.subscribeLobby(false);
    }
  }, [tab]);

  useEffect(() => {
    if (tab !== 'leaderboard') return;
    let active = true;
    setLoadingLb(true);
    fetchLeaderboard({ pool: lbPool, timeframe: lbTimeframe, page: lbPage, pageSize: 15 })
      .then((res) => {
        if (active) setLeaderboard(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load leaderboard.');
      })
      .finally(() => {
        if (active) setLoadingLb(false);
      });
    return () => {
      active = false;
    };
  }, [tab, lbPool, lbTimeframe, lbPage]);

  useEffect(() => {
    if (tab !== 'history') return;
    let active = true;
    setLoadingHistory(true);
    fetchMyMpGames()
      .then((res) => {
        if (active) setMyGames(res.matches);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load game history.');
      })
      .finally(() => {
        if (active) setLoadingHistory(false);
      });
    return () => {
      active = false;
    };
  }, [tab]);

  const handleToggleQueue = async () => {
    setError(null);
    setIsSubmitting(true);
    try {
      if (queueStatus.queued) {
        const next = await mpClient.leaveQueue();
        setQueueStatus(next);
      } else {
        const next = await mpClient.joinQueue(selectedTc);
        setQueueStatus(next);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Matchmaking error.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCreateFriendMatch = async () => {
    setError(null);
    setIsSubmitting(true);
    try {
      const match = await mpClient.createMatch({
        timeControlId: friendTc,
        colorChoice: friendColor,
        visibility: friendVisibility,
      });
      onOpenMatch(match.matchId, match);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create match.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleJoinByCode = async () => {
    setError(null);
    if (!joinCode.trim()) {
      setError('Enter a valid 6-character match code.');
      return;
    }
    setIsSubmitting(true);
    try {
      const match = await mpClient.joinMatchByCode(joinCode.trim());
      onOpenMatch(match.matchId, match);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not join match.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSaveProfile = async () => {
    setError(null);
    setIsSubmitting(true);
    try {
      const res = await updateMyMpProfile({
        username: draftUsername.trim(),
        avatarId: draftAvatar,
      });
      setProfile(res.profile);
      setEditingProfile(false);
      setInfoNote('Public profile updated.');
      window.setTimeout(() => setInfoNote(null), 2600);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update profile.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const openProfileEditor = () => {
    if (!profile) return;
    setDraftUsername(profile.username);
    setDraftAvatar(profile.avatarId);
    setEditingProfile(true);
  };

  const totalLbPages = leaderboard ? Math.max(1, Math.ceil(leaderboard.totalPlayers / leaderboard.pageSize)) : 1;

  return (
    <main className="relative min-h-screen w-full overflow-x-hidden bg-[#070709] px-3 sm:px-6 py-4 sm:py-6">
      <LiquidBackdrop />

      <div className="relative z-10 mx-auto max-w-[1080px] space-y-5">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="liquid-glass-control h-9 px-3.5 rounded-full inline-flex items-center gap-1.5 text-[12.5px] font-medium text-white/85 hover:text-white cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back
            </button>
            <div>
              <h1 className="text-[20px] sm:text-[22px] font-semibold tracking-tight text-white leading-tight">
                Play Online
              </h1>
              <p className="text-[12px] text-white/50">
                Real-time rated matches, leaderboards, and live games
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <span
              className={`hidden sm:inline-flex items-center gap-1.5 text-[11.5px] font-medium ${
                connState === 'connected' ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {connState === 'connected' ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              {connState === 'connected' ? 'Connected' : 'Syncing…'}
            </span>

            {profile && (
              <button
                type="button"
                onClick={openProfileEditor}
                className="liquid-glass-control h-10 pl-1.5 pr-3.5 rounded-full inline-flex items-center gap-2 cursor-pointer"
              >
                <PlayerAvatar avatarId={profile.avatarId} size="xs" />
                <span className="text-[12.5px] font-medium text-white max-w-[120px] truncate">
                  {profile.username}
                </span>
                <span className="text-[11.5px] text-sky-200/90 tabular-nums">
                  {profile.ratings.blitz.rating}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Resume active match banner */}
        {activeMatchId && (
          <div className="rounded-2xl bg-sky-500/15 ring-1 ring-sky-300/35 px-4 py-3 flex items-center justify-between gap-3">
            <div className="text-[13px] text-sky-100">
              You have an ongoing online match ready to resume.
            </div>
            <button
              type="button"
              onClick={() => onOpenMatch(activeMatchId)}
              className="liquid-glass-cta h-8 px-4 rounded-full text-[12px] font-semibold cursor-pointer whitespace-nowrap"
            >
              Resume Match
            </button>
          </div>
        )}

        {error && (
          <div className="liquid-glass-notice-error rounded-2xl px-4 py-2.5 text-[13px] text-rose-200 flex items-center justify-between gap-3">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              aria-label="Dismiss error"
              className="text-rose-200/70 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {infoNote && (
          <div className="liquid-glass-notice-success rounded-2xl px-4 py-2.5 text-[13px] text-emerald-200">
            {infoNote}
          </div>
        )}

        {/* Navigation tabs */}
        <div className="liquid-glass-track p-1 rounded-full grid grid-cols-3 sm:grid-cols-5 gap-1">
          {[
            { id: 'quick' as const, label: 'Quick Play', Icon: Zap },
            { id: 'friend' as const, label: 'Play a Friend', Icon: Users },
            { id: 'watch' as const, label: 'Watch Games', Icon: Eye },
            { id: 'leaderboard' as const, label: 'Leaderboard', Icon: Trophy },
            { id: 'history' as const, label: 'My Games', Icon: History },
          ].map(({ id, label, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`relative h-9 rounded-full inline-flex items-center justify-center gap-1.5 text-[12px] sm:text-[12.5px] font-medium transition cursor-pointer whitespace-nowrap ${
                  active ? 'liquid-glass-thumb text-white' : 'text-white/55 hover:text-white/85'
                }`}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* Tab content */}
        <AnimatePresence mode="wait" initial={false}>
          {tab === 'quick' && (
            <motion.section
              key="tab-quick"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2 }}
              className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-4"
            >
              <div className="liquid-glass-card rounded-[28px] p-5 sm:p-6 space-y-5">
                <div>
                  <h2 className="text-[17px] font-semibold text-white">Automatic Matchmaking</h2>
                  <p className="text-[12.5px] text-white/55 mt-0.5">
                    Pick a time control and get paired automatically with a player near your rating.
                  </p>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {MP_TIME_CONTROLS.map((tc) => {
                    const selected = selectedTc === tc.id;
                    return (
                      <button
                        key={tc.id}
                        type="button"
                        disabled={queueStatus.queued}
                        onClick={() => setSelectedTc(tc.id)}
                        className={`rounded-2xl p-3.5 text-left transition cursor-pointer disabled:opacity-60 ${
                          selected
                            ? 'bg-white text-black shadow-lg'
                            : 'bg-white/[0.045] ring-1 ring-white/[0.09] text-white hover:bg-white/[0.09]'
                        }`}
                      >
                        <div className={`text-[11px] uppercase tracking-[0.06em] ${selected ? 'text-black/55' : 'text-white/45'}`}>
                          {formatPoolLabel(tc.pool)}
                        </div>
                        <div className="text-[20px] font-semibold tabular-nums mt-0.5">
                          {tc.label}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {queueStatus.queued ? (
                  <div className="rounded-2xl bg-sky-500/12 ring-1 ring-sky-300/30 p-5 flex flex-col sm:flex-row items-center justify-between gap-4">
                    <div className="flex items-center gap-3.5">
                      <div className="w-11 h-11 rounded-full bg-sky-400/20 ring-1 ring-sky-300/40 flex items-center justify-center">
                        <Search className="w-5 h-5 text-sky-200 animate-pulse" />
                      </div>
                      <div>
                        <div className="text-[14px] font-semibold text-white">
                          Searching for opponent…
                        </div>
                        <div className="text-[12px] text-white/60 tabular-nums mt-0.5">
                          {queueElapsedSec}s elapsed · Rating window ±{queueStatus.currentRange ?? 150}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleToggleQueue}
                      disabled={isSubmitting}
                      className="liquid-glass-control h-10 px-5 rounded-full text-[13px] font-medium text-rose-200 hover:text-white cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={handleToggleQueue}
                    disabled={isSubmitting || Boolean(activeMatchId)}
                    className="liquid-glass-cta w-full h-12 rounded-full inline-flex items-center justify-center gap-2 text-[14px] font-semibold cursor-pointer disabled:opacity-45"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    Find Rated Match
                  </button>
                )}
              </div>

              <aside className="liquid-glass-card rounded-[28px] p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-[14px] font-semibold text-white">Your Ratings</h3>
                  <button
                    type="button"
                    onClick={openProfileEditor}
                    className="text-[11.5px] text-sky-200 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                  >
                    <User className="w-3.5 h-3.5" />
                    Edit Profile
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {POOL_OPTIONS.map((pool) => {
                    const stats = profile?.ratings[pool];
                    return (
                      <div key={pool} className="rounded-2xl bg-white/[0.04] ring-1 ring-white/[0.08] p-3">
                        <div className="text-[10.5px] uppercase tracking-[0.06em] text-white/45">
                          {formatPoolLabel(pool)}
                        </div>
                        <div className="text-[20px] font-semibold text-white tabular-nums mt-0.5">
                          {stats?.rating ?? 1200}
                        </div>
                        <div className="text-[10.5px] text-white/40 tabular-nums mt-0.5">
                          {stats?.games ?? 0} games
                        </div>
                      </div>
                    );
                  })}
                </div>
                <p className="text-[11.5px] text-white/45 leading-relaxed">
                  Online ratings use Elo and update once per completed game. Bot games never affect your human rating.
                </p>
              </aside>
            </motion.section>
          )}

          {tab === 'friend' && (
            <motion.section
              key="tab-friend"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2 }}
              className="grid grid-cols-1 lg:grid-cols-2 gap-4"
            >
              <div className="liquid-glass-card rounded-[28px] p-5 sm:p-6 space-y-4">
                <div>
                  <h2 className="text-[17px] font-semibold text-white">Create a Match</h2>
                  <p className="text-[12.5px] text-white/55 mt-0.5">
                    Generate a unique match code and invitation link to share with a friend.
                  </p>
                </div>

                <div>
                  <label className="block text-[11.5px] font-medium text-white/55 mb-2">
                    Time Control
                  </label>
                  <div className="grid grid-cols-4 gap-2">
                    {MP_TIME_CONTROLS.map((tc) => (
                      <button
                        key={tc.id}
                        type="button"
                        onClick={() => setFriendTc(tc.id)}
                        className={`h-9 rounded-xl text-[12.5px] font-medium tabular-nums cursor-pointer transition ${
                          friendTc === tc.id
                            ? 'bg-white text-black font-semibold'
                            : 'bg-white/[0.045] ring-1 ring-white/[0.09] text-white/80 hover:bg-white/[0.1]'
                        }`}
                      >
                        {tc.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-[11.5px] font-medium text-white/55 mb-2">
                    Your Side
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { id: 'w' as const, label: 'White' },
                      { id: 'random' as const, label: 'Random' },
                      { id: 'b' as const, label: 'Black' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setFriendColor(opt.id)}
                        className={`h-9 rounded-xl text-[12.5px] font-medium cursor-pointer transition ${
                          friendColor === opt.id
                            ? 'bg-white text-black font-semibold'
                            : 'bg-white/[0.045] ring-1 ring-white/[0.09] text-white/80 hover:bg-white/[0.1]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-[11.5px] font-medium text-white/55 mb-2">
                    Match Privacy
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setFriendVisibility('private')}
                      className={`h-10 rounded-xl inline-flex items-center justify-center gap-1.5 text-[12.5px] font-medium cursor-pointer transition ${
                        friendVisibility === 'private'
                          ? 'bg-white text-black font-semibold'
                          : 'bg-white/[0.045] ring-1 ring-white/[0.09] text-white/80 hover:bg-white/[0.1]'
                      }`}
                    >
                      <Lock className="w-3.5 h-3.5" />
                      Private (Invite only)
                    </button>
                    <button
                      type="button"
                      onClick={() => setFriendVisibility('public')}
                      className={`h-10 rounded-xl inline-flex items-center justify-center gap-1.5 text-[12.5px] font-medium cursor-pointer transition ${
                        friendVisibility === 'public'
                          ? 'bg-white text-black font-semibold'
                          : 'bg-white/[0.045] ring-1 ring-white/[0.09] text-white/80 hover:bg-white/[0.1]'
                      }`}
                    >
                      <Radio className="w-3.5 h-3.5" />
                      Public (Watchable)
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleCreateFriendMatch}
                  disabled={isSubmitting || Boolean(activeMatchId)}
                  className="liquid-glass-cta w-full h-11 rounded-full text-[13.5px] font-semibold cursor-pointer disabled:opacity-45"
                >
                  Create Match & Get Code
                </button>
              </div>

              <div className="liquid-glass-card rounded-[28px] p-5 sm:p-6 flex flex-col justify-between gap-5">
                <div className="space-y-4">
                  <div>
                    <h2 className="text-[17px] font-semibold text-white">Join with Match Code</h2>
                    <p className="text-[12.5px] text-white/55 mt-0.5">
                      Enter the 6-character code shared by your friend to start immediately.
                    </p>
                  </div>

                  <div className="liquid-glass-input rounded-2xl px-4 py-3">
                    <input
                      type="text"
                      value={joinCode}
                      onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8))}
                      placeholder="ABC123"
                      maxLength={8}
                      aria-label="Match code"
                      className="w-full bg-transparent text-[22px] font-semibold tracking-[0.22em] text-center text-white placeholder:text-white/25 outline-none uppercase"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={handleJoinByCode}
                    disabled={isSubmitting || joinCode.trim().length < 4}
                    className="liquid-glass-btn-black w-full h-11 rounded-full text-[13.5px] font-semibold cursor-pointer disabled:opacity-45"
                  >
                    Join Match
                  </button>
                </div>

                <div className="rounded-2xl bg-white/[0.03] ring-1 ring-white/[0.07] p-4 text-[12px] text-white/50 leading-relaxed">
                  Private matches are never listed in Watch Games and cannot be viewed or spectated by outsiders.
                </div>
              </div>
            </motion.section>
          )}

          {tab === 'watch' && (
            <motion.section
              key="tab-watch"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2 }}
              className="space-y-4"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-[17px] font-semibold text-white">Live Public Games</h2>
                  <p className="text-[12.5px] text-white/50">
                    Click any ongoing public game to watch live in read-only spectator mode.
                  </p>
                </div>
                <span className="text-[12px] text-white/55 tabular-nums">
                  {liveMatches.length} {liveMatches.length === 1 ? 'game' : 'games'} live
                </span>
              </div>

              {loadingLive && liveMatches.length === 0 ? (
                <div className="liquid-glass-card rounded-[26px] p-10 text-center text-[13px] text-white/55">
                  Loading live games…
                </div>
              ) : liveMatches.length === 0 ? (
                <div className="liquid-glass-card rounded-[26px] p-10 text-center space-y-2">
                  <Eye className="w-7 h-7 text-white/30 mx-auto" />
                  <div className="text-[14px] font-medium text-white/80">
                    No public games are live right now
                  </div>
                  <p className="text-[12px] text-white/45 max-w-sm mx-auto">
                    Start a Quick Play match or create a Public Friend Match. Private matches are never listed here.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {liveMatches.map((m) => (
                    <button
                      key={m.matchId}
                      type="button"
                      onClick={() => onSpectateMatch(m.matchId)}
                      className="liquid-glass-tile rounded-[24px] p-4 flex items-center gap-4 text-left cursor-pointer"
                    >
                      <MiniChessboardPreview fen={m.fen} className="w-20 h-20 sm:w-24 sm:h-24" />
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-white/55">
                          <span className="inline-flex items-center gap-1 text-emerald-300 font-medium">
                            <Radio className="w-3 h-3" />
                            {m.timeControlLabel}
                          </span>
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Eye className="w-3 h-3" />
                            {m.spectatorCount}
                          </span>
                        </div>
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-[13px]">
                            <span className="font-semibold text-white truncate">{m.white.username}</span>
                            <span className="text-white/55 tabular-nums">{m.white.rating}</span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[13px]">
                            <span className="font-semibold text-white/85 truncate">{m.black.username}</span>
                            <span className="text-white/55 tabular-nums">{m.black.rating}</span>
                          </div>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-white/45 tabular-nums pt-0.5">
                          <span>Move {m.moveCount}</span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {m.pool === 'unlimited' ? '∞' : `${formatClockMs(m.whiteTimeMs)} / ${formatClockMs(m.blackTimeMs)}`}
                          </span>
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </motion.section>
          )}

          {tab === 'leaderboard' && (
            <motion.section
              key="tab-leaderboard"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2 }}
              className="liquid-glass-card rounded-[28px] p-5 sm:p-6 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-[17px] font-semibold text-white">Global Leaderboard</h2>
                  <p className="text-[12px] text-white/50">
                    Registered human players only — chess bots are excluded.
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {POOL_OPTIONS.map((pool) => (
                    <button
                      key={pool}
                      type="button"
                      onClick={() => {
                        setLbPool(pool);
                        setLbPage(1);
                      }}
                      className={`h-8 px-3 rounded-full text-[12px] font-medium cursor-pointer transition ${
                        lbPool === pool
                          ? 'bg-white text-black font-semibold'
                          : 'liquid-glass-control text-white/75'
                      }`}
                    >
                      {formatPoolLabel(pool)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex gap-1.5">
                  {TIMEFRAME_OPTIONS.map((tf) => (
                    <button
                      key={tf.id}
                      type="button"
                      onClick={() => {
                        setLbTimeframe(tf.id);
                        setLbPage(1);
                      }}
                      className={`h-7 px-3 rounded-full text-[11.5px] font-medium cursor-pointer transition ${
                        lbTimeframe === tf.id
                          ? 'bg-sky-400/25 text-sky-100 ring-1 ring-sky-300/35'
                          : 'text-white/50 hover:text-white/85'
                      }`}
                    >
                      {tf.label}
                    </button>
                  ))}
                </div>
                {leaderboard?.currentUserEntry && (
                  <div className="text-[12px] text-sky-200 tabular-nums">
                    Your rank: <strong className="text-white">#{leaderboard.currentUserEntry.rank}</strong> ({leaderboard.currentUserEntry.rating})
                  </div>
                )}
              </div>

              {loadingLb ? (
                <div className="py-12 text-center text-[13px] text-white/50">Loading rankings…</div>
              ) : !leaderboard || leaderboard.entries.length === 0 ? (
                <div className="py-12 text-center text-[13px] text-white/45">
                  No rated {formatPoolLabel(lbPool)} games recorded in this period yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[13px]">
                    <thead>
                      <tr className="text-[11px] uppercase tracking-[0.06em] text-white/40 border-b border-white/[0.08]">
                        <th className="py-2 px-2">Rank</th>
                        <th className="py-2 px-2">Player</th>
                        <th className="py-2 px-2 text-right">Rating</th>
                        <th className="py-2 px-2 text-right hidden sm:table-cell">W/L/D</th>
                        <th className="py-2 px-2 text-right">Win %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {leaderboard.entries.map((entry) => (
                        <tr
                          key={entry.publicId}
                          onClick={() => setViewingPublicId(entry.publicId)}
                          className={`hover:bg-white/[0.05] transition cursor-pointer ${
                            entry.isCurrentUser ? 'bg-sky-500/10' : ''
                          }`}
                        >
                          <td className="py-2.5 px-2 tabular-nums font-semibold text-white/75">
                            #{entry.rank}
                          </td>
                          <td className="py-2.5 px-2">
                            <div className="flex items-center gap-2.5">
                              <PlayerAvatar avatarId={entry.avatarId} size="xs" />
                              <span className="font-medium text-white truncate max-w-[160px]">
                                {entry.username}
                                {entry.isCurrentUser && (
                                  <span className="ml-1.5 text-[10.5px] text-sky-200">(You)</span>
                                )}
                              </span>
                            </div>
                          </td>
                          <td className="py-2.5 px-2 text-right font-semibold text-white tabular-nums">
                            {entry.rating}
                          </td>
                          <td className="py-2.5 px-2 text-right text-white/55 tabular-nums hidden sm:table-cell">
                            {entry.wins}/{entry.losses}/{entry.draws}
                          </td>
                          <td className="py-2.5 px-2 text-right text-white/70 tabular-nums">
                            {entry.winPercent}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {totalLbPages > 1 && (
                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    disabled={lbPage <= 1}
                    onClick={() => setLbPage((p) => Math.max(1, p - 1))}
                    className="liquid-glass-control h-8 px-3 rounded-full text-[12px] disabled:opacity-40 cursor-pointer"
                  >
                    Prev
                  </button>
                  <span className="text-[12px] text-white/55 tabular-nums">
                    Page {lbPage} of {totalLbPages}
                  </span>
                  <button
                    type="button"
                    disabled={lbPage >= totalLbPages}
                    onClick={() => setLbPage((p) => Math.min(totalLbPages, p + 1))}
                    className="liquid-glass-control h-8 px-3 rounded-full text-[12px] disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              )}
            </motion.section>
          )}

          {tab === 'history' && (
            <motion.section
              key="tab-history"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2 }}
              className="liquid-glass-card rounded-[28px] p-5 sm:p-6 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-[17px] font-semibold text-white">My Multiplayer Games</h2>
                  <p className="text-[12px] text-white/50">
                    Stored separately from your bot matches.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenBotHistory}
                  className="liquid-glass-control h-8 px-3.5 rounded-full text-[12px] font-medium text-white/80 hover:text-white cursor-pointer"
                >
                  View Bot Games
                </button>
              </div>

              {loadingHistory ? (
                <div className="py-12 text-center text-[13px] text-white/50">Loading match history…</div>
              ) : myGames.length === 0 ? (
                <div className="py-12 text-center text-[13px] text-white/45">
                  You haven't completed any online multiplayer matches yet.
                </div>
              ) : (
                <div className="space-y-2">
                  {myGames.map((m) => {
                    const isWhite = profile ? m.white.publicId === profile.publicId : true;
                    const opponent = isWhite ? m.black : m.white;
                    const myStats = isWhite ? m.white : m.black;
                    const outcome =
                      m.winner === 'draw'
                        ? 'Draw'
                        : (m.winner === 'w' && isWhite) || (m.winner === 'b' && !isWhite)
                          ? 'Win'
                          : 'Loss';
                    return (
                      <div
                        key={m.matchId}
                        className="rounded-2xl bg-white/[0.035] ring-1 ring-white/[0.08] p-3.5 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className={`w-11 text-[12px] font-bold uppercase ${
                              outcome === 'Win'
                                ? 'text-emerald-300'
                                : outcome === 'Loss'
                                  ? 'text-rose-300'
                                  : 'text-white/65'
                            }`}
                          >
                            {outcome}
                          </span>
                          <PlayerAvatar avatarId={opponent.avatarId} size="sm" />
                          <div className="min-w-0">
                            <div className="text-[13.5px] font-semibold text-white truncate">
                              vs {opponent.username}
                            </div>
                            <div className="text-[11.5px] text-white/50">
                              {m.timeControlLabel} · {formatEndReason(m.endReason)} ·{' '}
                              {new Date(m.finishedAtMs).toLocaleDateString()}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-3 shrink-0 tabular-nums">
                          <span className="text-[12.5px] text-white/70">
                            {myStats.ratingBefore}{' '}
                            <span
                              className={
                                myStats.ratingDelta > 0
                                  ? 'text-emerald-300 font-semibold'
                                  : myStats.ratingDelta < 0
                                    ? 'text-rose-300 font-semibold'
                                    : 'text-white/50'
                              }
                            >
                              ({myStats.ratingDelta > 0 ? `+${myStats.ratingDelta}` : myStats.ratingDelta})
                            </span>
                          </span>
                          {onReviewMatch && (
                            <button
                              type="button"
                              onClick={() => onReviewMatch(m, isWhite ? 'w' : 'b')}
                              className="liquid-glass-cta h-8 px-3.5 rounded-full text-[12px] font-semibold cursor-pointer"
                            >
                              Review
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onReplayMatch(m, isWhite ? 'w' : 'b')}
                            className="liquid-glass-control h-8 px-3.5 rounded-full text-[12px] font-medium text-white cursor-pointer"
                          >
                            Replay
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </motion.section>
          )}
        </AnimatePresence>
      </div>

      {/* Match found toast modal */}
      <AnimatePresence>
        {matchedPreview && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ scale: 0.92, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className="liquid-glass-card rounded-[28px] p-6 w-full max-w-[380px] text-center space-y-4"
            >
              <div className="text-[11px] uppercase tracking-[0.09em] text-sky-200 font-semibold">
                Match Found
              </div>
              <div className="flex items-center justify-center gap-4">
                {matchedPreview.white && (
                  <div className="flex flex-col items-center gap-1.5">
                    <PlayerAvatar avatarId={matchedPreview.white.avatarId} size="md" />
                    <span className="text-[12.5px] font-semibold text-white">
                      {matchedPreview.white.username}
                    </span>
                    <span className="text-[11px] text-white/50 tabular-nums">
                      {matchedPreview.white.rating}
                    </span>
                  </div>
                )}
                <span className="text-[13px] font-semibold text-white/35">VS</span>
                {matchedPreview.black && (
                  <div className="flex flex-col items-center gap-1.5">
                    <PlayerAvatar avatarId={matchedPreview.black.avatarId} size="md" />
                    <span className="text-[12.5px] font-semibold text-white">
                      {matchedPreview.black.username}
                    </span>
                    <span className="text-[11px] text-white/50 tabular-nums">
                      {matchedPreview.black.rating}
                    </span>
                  </div>
                )}
              </div>
              <div className="text-[12px] text-white/60">
                {matchedPreview.timeControlLabel} · Entering board…
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Edit public profile modal */}
      <AnimatePresence>
        {editingProfile && (
          <div
            className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-4"
            onClick={() => setEditingProfile(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="liquid-glass-card rounded-[28px] p-6 w-full max-w-[440px] space-y-5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h2 className="text-[17px] font-semibold text-white">Public Player Profile</h2>
                <button
                  type="button"
                  onClick={() => setEditingProfile(false)}
                  aria-label="Close editor"
                  className="liquid-glass-control w-8 h-8 rounded-full inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div>
                <label className="block text-[12px] font-medium text-white/60 mb-1.5">
                  Display Username
                </label>
                <div className="liquid-glass-input rounded-2xl px-3.5 py-2.5">
                  <input
                    type="text"
                    value={draftUsername}
                    onChange={(e) => setDraftUsername(e.target.value)}
                    maxLength={24}
                    className="w-full bg-transparent text-[14px] text-white outline-none"
                  />
                </div>
                <p className="text-[11px] text-white/40 mt-1.5">
                  Your email address and account ID are never shown publicly.
                </p>
              </div>

              <div>
                <label className="block text-[12px] font-medium text-white/60 mb-2">
                  Choose Avatar
                </label>
                <div className="grid grid-cols-4 gap-2.5">
                  {AVATAR_IDS.map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setDraftAvatar(id)}
                      className={`rounded-2xl p-2.5 flex flex-col items-center gap-1.5 cursor-pointer transition ${
                        draftAvatar === id
                          ? 'bg-white/15 ring-2 ring-white/75'
                          : 'bg-white/[0.03] ring-1 ring-white/[0.08] hover:bg-white/[0.08]'
                      }`}
                    >
                      <PlayerAvatar avatarId={id} size="md" />
                      <span className="text-[10.5px] text-white/65">{getAvatarLabel(id)}</span>
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={handleSaveProfile}
                disabled={isSubmitting}
                className="liquid-glass-cta w-full h-11 rounded-full text-[13.5px] font-semibold cursor-pointer disabled:opacity-50"
              >
                Save Public Profile
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {viewingPublicId && (
        <PublicProfileModal publicId={viewingPublicId} onClose={() => setViewingPublicId(null)} />
      )}
    </main>
  );
}
