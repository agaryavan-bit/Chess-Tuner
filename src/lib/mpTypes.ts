export type TimePool = 'bullet' | 'blitz' | 'rapid' | 'unlimited';

export type TimeControlId =
  | 'bullet_1_0'
  | 'bullet_2_1'
  | 'blitz_3_0'
  | 'blitz_3_2'
  | 'blitz_5_0'
  | 'rapid_10_0'
  | 'rapid_15_10'
  | 'unlimited';

export interface TimeControlConfig {
  id: TimeControlId;
  pool: TimePool;
  label: string;
  initialMs: number;
  incrementMs: number;
  rated: boolean;
}

export const MP_TIME_CONTROLS: readonly TimeControlConfig[] = [
  { id: 'bullet_1_0', pool: 'bullet', label: '1+0', initialMs: 60_000, incrementMs: 0, rated: true },
  { id: 'bullet_2_1', pool: 'bullet', label: '2+1', initialMs: 120_000, incrementMs: 1_000, rated: true },
  { id: 'blitz_3_0', pool: 'blitz', label: '3+0', initialMs: 180_000, incrementMs: 0, rated: true },
  { id: 'blitz_3_2', pool: 'blitz', label: '3+2', initialMs: 180_000, incrementMs: 2_000, rated: true },
  { id: 'blitz_5_0', pool: 'blitz', label: '5+0', initialMs: 300_000, incrementMs: 0, rated: true },
  { id: 'rapid_10_0', pool: 'rapid', label: '10+0', initialMs: 600_000, incrementMs: 0, rated: true },
  { id: 'rapid_15_10', pool: 'rapid', label: '15+10', initialMs: 900_000, incrementMs: 10_000, rated: true },
  { id: 'unlimited', pool: 'unlimited', label: 'Unlimited', initialMs: 0, incrementMs: 0, rated: true },
] as const;

export const AVATAR_IDS = [
  'obsidian',
  'silver',
  'crown',
  'knight',
  'compass',
  'prism',
  'eclipse',
  'rook',
] as const;

export type AvatarId = (typeof AVATAR_IDS)[number];

export type MatchVisibility = 'public' | 'private';
export type MatchStatus = 'waiting' | 'starting' | 'active' | 'finished' | 'aborted';
export type ColorChoice = 'w' | 'b' | 'random';

export type MatchEndReason =
  | 'checkmate'
  | 'stalemate'
  | 'resignation'
  | 'draw_agreement'
  | 'timeout'
  | 'timeout_insufficient'
  | 'threefold'
  | 'fifty_move'
  | 'insufficient_material'
  | 'abandonment'
  | 'aborted';

export interface PoolRatingState {
  rating: number;
  games: number;
  wins: number;
  losses: number;
  draws: number;
}

export interface RatingHistoryPoint {
  matchId: string;
  pool: TimePool;
  ratingBefore: number;
  ratingAfter: number;
  delta: number;
  result: 'win' | 'loss' | 'draw';
  timestamp: number;
}

export interface PublicPlayerBadge {
  publicId: string;
  username: string;
  avatarId: AvatarId;
  rating: number;
  connected?: boolean;
  disconnectedAt?: number | null;
}

export interface MatchMoveRecord {
  ply: number;
  san: string;
  uci: string;
  from: string;
  to: string;
  promotion?: string;
  color: 'w' | 'b';
  fenAfter: string;
  clockAfterMs: number;
  playedAt: number;
  clientMoveId?: string;
}

export interface RatingChangeSummary {
  whiteBefore: number;
  whiteAfter: number;
  whiteDelta: number;
  blackBefore: number;
  blackAfter: number;
  blackDelta: number;
}

export interface PublicMatchSnapshot {
  matchId: string;
  code: string | null;
  visibility: MatchVisibility;
  source: 'private' | 'matchmaking' | 'rematch';
  status: MatchStatus;
  timeControlId: TimeControlId;
  pool: TimePool;
  timeControlLabel: string;
  initialMs: number;
  incrementMs: number;
  rated: boolean;
  white: PublicPlayerBadge | null;
  black: PublicPlayerBadge | null;
  fen: string;
  pgn: string;
  turn: 'w' | 'b';
  moves: MatchMoveRecord[];
  lastMove: { from: string; to: string } | null;
  inCheck: boolean;
  whiteTimeMs: number;
  blackTimeMs: number;
  serverNowMs: number;
  startsAtMs: number | null;
  createdAtMs: number;
  startedAtMs: number | null;
  finishedAtMs: number | null;
  winner: 'w' | 'b' | 'draw' | null;
  endReason: MatchEndReason | null;
  drawOfferBy: 'w' | 'b' | null;
  rematchOfferedBy: 'w' | 'b' | null;
  rematchMatchId: string | null;
  spectatorCount: number;
  gracePeriodMs: number;
  ratingApplied: boolean;
  ratingChange: RatingChangeSummary | null;
  viewerRole: 'w' | 'b' | 'spectator';
}

export interface PublicLiveMatchListing {
  matchId: string;
  pool: TimePool;
  timeControlId: TimeControlId;
  timeControlLabel: string;
  status: MatchStatus;
  white: PublicPlayerBadge;
  black: PublicPlayerBadge;
  fen: string;
  turn: 'w' | 'b';
  moveCount: number;
  whiteTimeMs: number;
  blackTimeMs: number;
  serverNowMs: number;
  spectatorCount: number;
  startedAtMs: number | null;
}

export interface CompletedMatchSummary {
  matchId: string;
  pool: TimePool;
  timeControlId: TimeControlId;
  timeControlLabel: string;
  visibility: MatchVisibility;
  white: {
    publicId: string;
    username: string;
    avatarId: AvatarId;
    ratingBefore: number;
    ratingDelta: number;
    ratingAfter: number;
  };
  black: {
    publicId: string;
    username: string;
    avatarId: AvatarId;
    ratingBefore: number;
    ratingDelta: number;
    ratingAfter: number;
  };
  winner: 'w' | 'b' | 'draw';
  endReason: MatchEndReason;
  moveCount: number;
  finishedAtMs: number;
  pgn: string;
  finalFen: string;
  moves: MatchMoveRecord[];
}

export interface PublicProfileSummary {
  publicId: string;
  username: string;
  avatarId: AvatarId;
  ratings: Record<TimePool, PoolRatingState>;
  totalGames: number;
  totalWins: number;
  totalLosses: number;
  totalDraws: number;
  winPercent: number;
  recentRatingHistory: RatingHistoryPoint[];
  recentMatches: CompletedMatchSummary[];
  joinedAtMs: number;
}

export interface LeaderboardEntry {
  rank: number;
  publicId: string;
  username: string;
  avatarId: AvatarId;
  rating: number;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  winPercent: number;
  isCurrentUser: boolean;
}

export interface LeaderboardResponse {
  pool: TimePool;
  timeframe: 'all' | 'weekly' | 'monthly';
  page: number;
  pageSize: number;
  totalPlayers: number;
  entries: LeaderboardEntry[];
  currentUserEntry: LeaderboardEntry | null;
}

export interface QueueStatusPayload {
  queued: boolean;
  timeControlId: TimeControlId | null;
  pool: TimePool | null;
  enqueuedAtMs: number | null;
  currentRange: number | null;
  expiresAtMs: number | null;
}

export type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'offline';

export function formatClockMs(ms: number): string {
  const safe = Math.max(0, Math.floor(ms));
  const totalSeconds = Math.floor(safe / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (totalSeconds < 15) {
    const tenths = Math.floor((safe % 1000) / 100);
    return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths}`;
  }
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const remMin = minutes % 60;
    return `${hours}:${String(remMin).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function formatEndReason(reason: MatchEndReason | null): string {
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
    case 'fifty_move':
      return 'Fifty-move rule';
    case 'insufficient_material':
      return 'Insufficient material';
    case 'abandonment':
      return 'Opponent disconnected';
    case 'aborted':
      return 'Match cancelled';
    default:
      return 'Game finished';
  }
}

export function formatPoolLabel(pool: TimePool): string {
  switch (pool) {
    case 'bullet':
      return 'Bullet';
    case 'blitz':
      return 'Blitz';
    case 'rapid':
      return 'Rapid';
    case 'unlimited':
      return 'Unlimited';
  }
}
