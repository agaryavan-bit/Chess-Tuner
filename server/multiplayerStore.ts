import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Chess, type PieceSymbol } from 'chess.js';
import {
  computeEloUpdate,
  createInitialPoolRating,
  DEFAULT_STARTING_RATING,
} from './elo.ts';
import {
  AVATAR_IDS,
  TIME_CONTROL_MAP,
  TIME_CONTROLS,
  type AuthIdentity,
  type AvatarId,
  type ColorChoice,
  type CompletedMatchSummary,
  type LeaderboardEntry,
  type LeaderboardResponse,
  type MatchEndReason,
  type MatchMoveRecord,
  type MatchStatus,
  type MatchVisibility,
  type PoolRatingState,
  type PublicLiveMatchListing,
  type PublicMatchSnapshot,
  type PublicPlayerBadge,
  type PublicProfileSummary,
  type QueueStatusPayload,
  type RatingChangeSummary,
  type RatingHistoryPoint,
  type TimeControlId,
  type TimePool,
} from './mpTypes.ts';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DEFAULT_GRACE_PERIOD_MS = Number(process.env.MP_DISCONNECT_GRACE_MS) || 45_000;
const MATCH_START_COUNTDOWN_MS = Number(process.env.MP_START_COUNTDOWN_MS) || 3_000;
const QUEUE_EXPIRY_MS = 5 * 60_000;
const INITIAL_RATING_RANGE = 150;
const RANGE_EXPANSION_STEP = 75;
const RANGE_EXPANSION_INTERVAL_MS = 10_000;
const MAX_RATING_RANGE = 900;
const OPEN_MATCH_AFTER_MS = 90_000;
const MAX_COMPLETED_MATCHES_STORED = 500;
const MAX_RATING_HISTORY_PER_USER = 80;

interface StoredPlayerRecord {
  uid: string;
  publicId: string;
  username: string;
  avatarId: AvatarId;
  ratings: Record<TimePool, PoolRatingState>;
  ratingHistory: RatingHistoryPoint[];
  joinedAtMs: number;
  updatedAtMs: number;
}

interface InternalMatchState {
  matchId: string;
  code: string;
  visibility: MatchVisibility;
  source: 'private' | 'matchmaking' | 'rematch';
  status: MatchStatus;
  timeControlId: TimeControlId;
  pool: TimePool;
  creatorColorChoice: ColorChoice;
  whiteUid: string | null;
  blackUid: string | null;
  fen: string;
  pgn: string;
  moves: MatchMoveRecord[];
  lastMove: { from: string; to: string } | null;
  whiteTimeMs: number;
  blackTimeMs: number;
  lastClockTickMs: number | null;
  createdAtMs: number;
  startsAtMs: number | null;
  startedAtMs: number | null;
  finishedAtMs: number | null;
  winner: 'w' | 'b' | 'draw' | null;
  endReason: MatchEndReason | null;
  drawOfferBy: 'w' | 'b' | null;
  rematchOfferedBy: 'w' | 'b' | null;
  rematchMatchId: string | null;
  ratingApplied: boolean;
  ratingChange: RatingChangeSummary | null;
  whiteDisconnectedAtMs: number | null;
  blackDisconnectedAtMs: number | null;
  processedMoveIds: Set<string>;
  spectatorUids: Set<string>;
  completedMatchPersisted: boolean;
}

interface QueueEntry {
  uid: string;
  timeControlId: TimeControlId;
  pool: TimePool;
  rating: number;
  enqueuedAtMs: number;
  expiresAtMs: number;
}

interface PersistedData {
  salt: string;
  players: StoredPlayerRecord[];
  completedMatches: CompletedMatchSummary[];
  /** Private owner-match index mapping matchId -> { whiteUid, blackUid } (never exposed publicly) */
  matchParticipants: Record<string, { whiteUid: string; blackUid: string }>;
}

export interface MultiplayerStoreCallbacks {
  onMatchUpdated?: (matchId: string) => void;
  onLobbyUpdated?: () => void;
  onMatchFound?: (payload: {
    matchId: string;
    whiteUid: string;
    blackUid: string;
    timeControlId: TimeControlId;
    startsAtMs: number;
  }) => void;
  onQueueUpdated?: (uid: string, status: QueueStatusPayload) => void;
}

export interface StoreActionError {
  ok: false;
  code:
    | 'INVALID_INPUT'
    | 'UNAUTHORIZED'
    | 'FORBIDDEN'
    | 'NOT_FOUND'
    | 'CONFLICT'
    | 'RATE_LIMITED'
    | 'ALREADY_IN_MATCH'
    | 'ILLEGAL_MOVE'
    | 'NOT_YOUR_TURN'
    | 'GAME_OVER'
    | 'SELF_JOIN';
  message: string;
}

export type StoreResult<T> = { ok: true; data: T } | StoreActionError;

class SlidingRateLimiter {
  private readonly buckets = new Map<string, number[]>();

  allow(key: string, maxEvents: number, windowMs: number, nowMs = Date.now()): boolean {
    const existing = this.buckets.get(key) ?? [];
    const cutoff = nowMs - windowMs;
    const active = existing.filter((ts) => ts > cutoff);
    if (active.length >= maxEvents) {
      this.buckets.set(key, active);
      return false;
    }
    active.push(nowMs);
    this.buckets.set(key, active);
    return true;
  }
}

export function sanitizeUsername(raw: string | undefined, fallbackSuffix: string): string {
  const cleaned = (raw ?? '')
    .replace(/[\r\n\t\0<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Never leak an email address if a display name looks like an email.
  if (!cleaned || cleaned.includes('@')) {
    return `Player ${fallbackSuffix}`;
  }
  return cleaned.slice(0, 24);
}

function isInsufficientMaterialForSide(chess: Chess, side: 'w' | 'b'): boolean {
  const board = chess.board();
  const pieces: PieceSymbol[] = [];
  let hasLightBishop = false;
  let hasDarkBishop = false;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p || p.color !== side || p.type === 'k') continue;
      pieces.push(p.type);
      if (p.type === 'b') {
        if ((r + c) % 2 === 0) hasLightBishop = true;
        else hasDarkBishop = true;
      }
    }
  }

  if (pieces.length === 0) return true;
  if (pieces.length === 1 && (pieces[0] === 'n' || pieces[0] === 'b')) return true;
  if (pieces.every((t) => t === 'b') && !(hasLightBishop && hasDarkBishop)) return true;
  return false;
}

export class MultiplayerStore {
  private readonly playersByUid = new Map<string, StoredPlayerRecord>();
  private readonly uidByPublicId = new Map<string, string>();
  private readonly activeMatches = new Map<string, InternalMatchState>();
  private readonly matchIdByCode = new Map<string, string>();
  private readonly completedMatches: CompletedMatchSummary[] = [];
  private readonly matchParticipants = new Map<string, { whiteUid: string; blackUid: string }>();
  private readonly queue = new Map<string, QueueEntry>();
  private readonly userSockets = new Map<string, number>();
  private readonly rateLimiter = new SlidingRateLimiter();
  private readonly persistPath: string | null;
  private readonly gracePeriodMs: number;
  private readonly startCountdownMs: number;
  private readonly callbacks: MultiplayerStoreCallbacks;
  private salt: string;
  private persistTimer: NodeJS.Timeout | null = null;
  private tickTimer: NodeJS.Timeout | null = null;

  constructor(options?: {
    persistPath?: string | null;
    gracePeriodMs?: number;
    startCountdownMs?: number;
    callbacks?: MultiplayerStoreCallbacks;
  }) {
    this.persistPath = options?.persistPath === undefined ? path.resolve(process.cwd(), 'data/multiplayer-state.json') : options.persistPath;
    this.gracePeriodMs = options?.gracePeriodMs ?? DEFAULT_GRACE_PERIOD_MS;
    this.startCountdownMs = options?.startCountdownMs ?? MATCH_START_COUNTDOWN_MS;
    this.callbacks = options?.callbacks ?? {};
    this.salt = crypto.randomBytes(16).toString('hex');

    this.loadPersisted();
  }

  startTimers(): void {
    if (this.tickTimer) return;
    this.tickTimer = setInterval(() => this.runPeriodicSweep(Date.now()), 500);
    this.tickTimer.unref?.();
  }

  stopTimers(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
      this.savePersistedNow();
    }
  }

  private loadPersisted(): void {
    if (!this.persistPath) return;
    try {
      if (!fs.existsSync(this.persistPath)) return;
      const raw = JSON.parse(fs.readFileSync(this.persistPath, 'utf8')) as PersistedData;
      if (raw.salt && typeof raw.salt === 'string') {
        this.salt = raw.salt;
      }
      if (Array.isArray(raw.players)) {
        for (const p of raw.players) {
          if (!p?.uid || !p?.publicId) continue;
          this.playersByUid.set(p.uid, {
            ...p,
            ratings: {
              bullet: p.ratings?.bullet ?? createInitialPoolRating(),
              blitz: p.ratings?.blitz ?? createInitialPoolRating(),
              rapid: p.ratings?.rapid ?? createInitialPoolRating(),
              unlimited: p.ratings?.unlimited ?? createInitialPoolRating(),
            },
            ratingHistory: Array.isArray(p.ratingHistory) ? p.ratingHistory : [],
          });
          this.uidByPublicId.set(p.publicId, p.uid);
        }
      }
      if (Array.isArray(raw.completedMatches)) {
        this.completedMatches.push(...raw.completedMatches.slice(0, MAX_COMPLETED_MATCHES_STORED));
      }
      if (raw.matchParticipants && typeof raw.matchParticipants === 'object') {
        for (const [mId, pair] of Object.entries(raw.matchParticipants)) {
          if (pair?.whiteUid && pair?.blackUid) {
            this.matchParticipants.set(mId, pair);
          }
        }
      }
    } catch (err) {
      console.error('Could not load persisted multiplayer state:', err);
    }
  }

  private schedulePersist(): void {
    if (!this.persistPath || this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.savePersistedNow();
    }, 300);
    this.persistTimer.unref?.();
  }

  private savePersistedNow(): void {
    if (!this.persistPath) return;
    try {
      const dir = path.dirname(this.persistPath);
      fs.mkdirSync(dir, { recursive: true });
      const payload: PersistedData = {
        salt: this.salt,
        players: Array.from(this.playersByUid.values()),
        completedMatches: this.completedMatches.slice(0, MAX_COMPLETED_MATCHES_STORED),
        matchParticipants: Object.fromEntries(this.matchParticipants.entries()),
      };
      const tmp = `${this.persistPath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
      fs.renameSync(tmp, this.persistPath);
    } catch (err) {
      console.error('Could not persist multiplayer state:', err);
    }
  }

  private derivePublicId(uid: string): string {
    const hash = crypto.createHash('sha256').update(`${this.salt}:${uid}`).digest('hex');
    return `p_${hash.slice(0, 12)}`;
  }

  ensurePlayer(identity: AuthIdentity): StoredPlayerRecord {
    const existing = this.playersByUid.get(identity.uid);
    if (existing) {
      return existing;
    }

    const publicId = this.derivePublicId(identity.uid);
    const suffix = publicId.slice(-4).toUpperCase();
    const now = Date.now();
    const record: StoredPlayerRecord = {
      uid: identity.uid,
      publicId,
      username: sanitizeUsername(identity.displayName, suffix),
      avatarId: AVATAR_IDS[Math.floor(Math.random() * AVATAR_IDS.length)],
      ratings: {
        bullet: createInitialPoolRating(DEFAULT_STARTING_RATING),
        blitz: createInitialPoolRating(DEFAULT_STARTING_RATING),
        rapid: createInitialPoolRating(DEFAULT_STARTING_RATING),
        unlimited: createInitialPoolRating(DEFAULT_STARTING_RATING),
      },
      ratingHistory: [],
      joinedAtMs: now,
      updatedAtMs: now,
    };

    this.playersByUid.set(record.uid, record);
    this.uidByPublicId.set(record.publicId, record.uid);
    this.schedulePersist();
    return record;
  }

  updatePlayerProfile(
    uid: string,
    updates: { username?: string; avatarId?: string },
  ): StoreResult<PublicProfileSummary> {
    if (!this.rateLimiter.allow(`profile:${uid}`, 8, 15_000)) {
      return { ok: false, code: 'RATE_LIMITED', message: 'Too many profile updates. Try again shortly.' };
    }
    const player = this.playersByUid.get(uid);
    if (!player) return { ok: false, code: 'NOT_FOUND', message: 'Player profile not found.' };

    if (updates.username !== undefined) {
      const cleaned = updates.username
        .replace(/[\r\n\t\0<>]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (cleaned.length < 2 || cleaned.length > 24 || cleaned.includes('@')) {
        return {
          ok: false,
          code: 'INVALID_INPUT',
          message: 'Username must be 2–24 characters and cannot be an email address.',
        };
      }
      player.username = cleaned;
    }

    if (updates.avatarId !== undefined) {
      if (!AVATAR_IDS.includes(updates.avatarId as AvatarId)) {
        return { ok: false, code: 'INVALID_INPUT', message: 'Unsupported avatar selection.' };
      }
      player.avatarId = updates.avatarId as AvatarId;
    }

    player.updatedAtMs = Date.now();
    this.schedulePersist();
    return { ok: true, data: this.buildPublicProfile(player) };
  }

  getPublicProfileByUid(uid: string): PublicProfileSummary | null {
    const player = this.playersByUid.get(uid);
    return player ? this.buildPublicProfile(player) : null;
  }

  getPublicProfileByPublicId(publicId: string): PublicProfileSummary | null {
    const uid = this.uidByPublicId.get(publicId);
    if (!uid) return null;
    const player = this.playersByUid.get(uid);
    return player ? this.buildPublicProfile(player) : null;
  }

  private buildPublicProfile(player: StoredPlayerRecord): PublicProfileSummary {
    const pools: TimePool[] = ['bullet', 'blitz', 'rapid', 'unlimited'];
    let totalGames = 0;
    let totalWins = 0;
    let totalLosses = 0;
    let totalDraws = 0;
    for (const pool of pools) {
      totalGames += player.ratings[pool].games;
      totalWins += player.ratings[pool].wins;
      totalLosses += player.ratings[pool].losses;
      totalDraws += player.ratings[pool].draws;
    }
    const winPercent = totalGames > 0 ? Math.round((totalWins / totalGames) * 100) : 0;

    const recentMatches = this.completedMatches
      .filter((m) => m.visibility === 'public' && (m.white.publicId === player.publicId || m.black.publicId === player.publicId))
      .slice(0, 15);

    return {
      publicId: player.publicId,
      username: player.username,
      avatarId: player.avatarId,
      ratings: {
        bullet: { ...player.ratings.bullet },
        blitz: { ...player.ratings.blitz },
        rapid: { ...player.ratings.rapid },
        unlimited: { ...player.ratings.unlimited },
      },
      totalGames,
      totalWins,
      totalLosses,
      totalDraws,
      winPercent,
      recentRatingHistory: player.ratingHistory.slice(-40),
      recentMatches,
      joinedAtMs: player.joinedAtMs,
    };
  }

  getMyCompletedMatches(uid: string): CompletedMatchSummary[] {
    const player = this.playersByUid.get(uid);
    if (!player) return [];
    return this.completedMatches
      .filter((m) => m.white.publicId === player.publicId || m.black.publicId === player.publicId)
      .slice(0, 50);
  }

  getCompletedMatchForReplay(matchId: string, viewerUid: string): StoreResult<CompletedMatchSummary> {
    const match = this.completedMatches.find((m) => m.matchId === matchId);
    if (!match) return { ok: false, code: 'NOT_FOUND', message: 'Match not found.' };
    if (match.visibility === 'private') {
      const participants = this.matchParticipants.get(matchId);
      if (!participants || (participants.whiteUid !== viewerUid && participants.blackUid !== viewerUid)) {
        return { ok: false, code: 'FORBIDDEN', message: 'This private match is restricted to its players.' };
      }
    }
    return { ok: true, data: match };
  }

  getActiveMatchIdForUser(uid: string): string | null {
    for (const match of this.activeMatches.values()) {
      if (match.status === 'finished' || match.status === 'aborted') continue;
      if (match.whiteUid === uid || match.blackUid === uid) {
        return match.matchId;
      }
    }
    return null;
  }

  deletePlayerData(uid: string): { deleted: boolean } {
    this.leaveQueue(uid);

    // Cancel any waiting match or finalize any active match owned by this user.
    for (const [matchId, match] of Array.from(this.activeMatches.entries())) {
      if (match.whiteUid !== uid && match.blackUid !== uid) continue;
      if (match.status === 'waiting') {
        this.matchIdByCode.delete(match.code);
        this.activeMatches.delete(matchId);
        this.callbacks.onMatchUpdated?.(matchId);
      } else if (match.status === 'active' || match.status === 'starting') {
        const winner: 'w' | 'b' = match.whiteUid === uid ? 'b' : 'w';
        this.finalizeMatch(match, winner, 'abandonment', Date.now());
        this.callbacks.onMatchUpdated?.(matchId);
      }
      this.callbacks.onLobbyUpdated?.();
    }

    const player = this.playersByUid.get(uid);
    if (!player) {
      return { deleted: false };
    }

    const deletedPublicId = player.publicId;
    this.uidByPublicId.delete(deletedPublicId);
    this.playersByUid.delete(uid);

    // Anonymize completed match references and clear participant ownership links.
    for (const m of this.completedMatches) {
      if (m.white.publicId === deletedPublicId) {
        m.white = { ...m.white, username: 'Deleted Player', avatarId: 'obsidian' };
      }
      if (m.black.publicId === deletedPublicId) {
        m.black = { ...m.black, username: 'Deleted Player', avatarId: 'obsidian' };
      }
    }
    for (const [matchId, pair] of Array.from(this.matchParticipants.entries())) {
      if (pair.whiteUid === uid || pair.blackUid === uid) {
        this.matchParticipants.delete(matchId);
      }
    }

    this.savePersistedNow();
    return { deleted: true };
  }

  private generateMatchCode(): string {
    for (let attempt = 0; attempt < 20; attempt++) {
      let code = '';
      for (let i = 0; i < 6; i++) {
        code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
      }
      if (!this.matchIdByCode.has(code)) return code;
    }
    return crypto.randomBytes(3).toString('hex').toUpperCase();
  }

  private generateMatchId(): string {
    return `m_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  }

  createMatch(
    identity: AuthIdentity,
    params: {
      timeControlId: TimeControlId;
      colorChoice: ColorChoice;
      visibility: MatchVisibility;
      source?: 'private' | 'matchmaking' | 'rematch';
    },
    nowMs = Date.now(),
  ): StoreResult<PublicMatchSnapshot> {
    const uid = identity.uid;
    if (!this.rateLimiter.allow(`create:${uid}`, 6, 30_000, nowMs)) {
      return { ok: false, code: 'RATE_LIMITED', message: 'Too many match creation requests. Please wait.' };
    }
    const existingActive = this.getActiveMatchIdForUser(uid);
    if (existingActive) {
      return {
        ok: false,
        code: 'ALREADY_IN_MATCH',
        message: 'Finish or leave your current match before creating a new one.',
      };
    }

    const tc = TIME_CONTROL_MAP[params.timeControlId];
    if (!tc) {
      return { ok: false, code: 'INVALID_INPUT', message: 'Invalid time control selected.' };
    }
    const visibility: MatchVisibility = params.visibility === 'public' ? 'public' : 'private';
    const colorChoice: ColorChoice =
      params.colorChoice === 'w' || params.colorChoice === 'b' ? params.colorChoice : 'random';

    // Remove user from matchmaking queue when starting a private/friend match.
    this.leaveQueue(uid);

    this.ensurePlayer(identity);
    const assignedColor: 'w' | 'b' =
      colorChoice === 'random' ? (crypto.randomInt(2) === 0 ? 'w' : 'b') : colorChoice;

    const matchId = this.generateMatchId();
    const code = this.generateMatchCode();
    const chess = new Chess();

    const match: InternalMatchState = {
      matchId,
      code,
      visibility,
      source: params.source ?? 'private',
      status: 'waiting',
      timeControlId: tc.id,
      pool: tc.pool,
      creatorColorChoice: colorChoice,
      whiteUid: assignedColor === 'w' ? uid : null,
      blackUid: assignedColor === 'b' ? uid : null,
      fen: chess.fen(),
      pgn: '',
      moves: [],
      lastMove: null,
      whiteTimeMs: tc.initialMs,
      blackTimeMs: tc.initialMs,
      lastClockTickMs: null,
      createdAtMs: nowMs,
      startsAtMs: null,
      startedAtMs: null,
      finishedAtMs: null,
      winner: null,
      endReason: null,
      drawOfferBy: null,
      rematchOfferedBy: null,
      rematchMatchId: null,
      ratingApplied: false,
      ratingChange: null,
      whiteDisconnectedAtMs: null,
      blackDisconnectedAtMs: null,
      processedMoveIds: new Set(),
      spectatorUids: new Set(),
      completedMatchPersisted: false,
    };

    this.activeMatches.set(matchId, match);
    this.matchIdByCode.set(code, matchId);
    this.callbacks.onMatchUpdated?.(matchId);
    return { ok: true, data: this.toSnapshot(match, uid, nowMs) };
  }

  cancelWaitingMatch(uid: string, matchId: string): StoreResult<{ cancelled: true }> {
    const match = this.activeMatches.get(matchId);
    if (!match) return { ok: false, code: 'NOT_FOUND', message: 'Match not found.' };
    if (match.status !== 'waiting') {
      return { ok: false, code: 'CONFLICT', message: 'Only waiting matches can be cancelled.' };
    }
    if (match.whiteUid !== uid && match.blackUid !== uid) {
      return { ok: false, code: 'FORBIDDEN', message: 'Only the host can cancel this match.' };
    }
    match.status = 'aborted';
    match.endReason = 'aborted';
    match.finishedAtMs = Date.now();
    this.matchIdByCode.delete(match.code);
    this.activeMatches.delete(matchId);
    this.callbacks.onMatchUpdated?.(matchId);
    this.callbacks.onLobbyUpdated?.();
    return { ok: true, data: { cancelled: true } };
  }

  joinMatchByCode(
    identity: AuthIdentity,
    rawCode: string,
    nowMs = Date.now(),
  ): StoreResult<PublicMatchSnapshot> {
    const uid = identity.uid;
    if (!this.rateLimiter.allow(`join:${uid}`, 10, 15_000, nowMs)) {
      return { ok: false, code: 'RATE_LIMITED', message: 'Too many join attempts. Please wait.' };
    }
    const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length < 4 || code.length > 10) {
      return { ok: false, code: 'INVALID_INPUT', message: 'Enter a valid 6-character match code.' };
    }
    const matchId = this.matchIdByCode.get(code);
    if (!matchId) {
      return { ok: false, code: 'NOT_FOUND', message: 'Match code not found or already closed.' };
    }
    return this.joinMatchById(identity, matchId, nowMs);
  }

  joinMatchById(
    identity: AuthIdentity,
    matchId: string,
    nowMs = Date.now(),
  ): StoreResult<PublicMatchSnapshot> {
    const uid = identity.uid;
    const match = this.activeMatches.get(matchId);
    if (!match) {
      return { ok: false, code: 'NOT_FOUND', message: 'Match not found.' };
    }

    // Reconnecting player seated in the match
    if (match.whiteUid === uid || match.blackUid === uid) {
      if (match.whiteUid === uid) match.whiteDisconnectedAtMs = null;
      if (match.blackUid === uid) match.blackDisconnectedAtMs = null;
      this.callbacks.onMatchUpdated?.(matchId);
      return { ok: true, data: this.toSnapshot(match, uid, nowMs) };
    }

    if (match.status !== 'waiting') {
      return { ok: false, code: 'CONFLICT', message: 'This match is already full or has ended.' };
    }

    const existingActive = this.getActiveMatchIdForUser(uid);
    if (existingActive && existingActive !== matchId) {
      return {
        ok: false,
        code: 'ALREADY_IN_MATCH',
        message: 'Finish your current match before joining another game.',
      };
    }

    if (match.whiteUid === uid || match.blackUid === uid) {
      return { ok: false, code: 'SELF_JOIN', message: 'You cannot join your own match.' };
    }

    this.ensurePlayer(identity);
    this.leaveQueue(uid);

    if (!match.whiteUid) {
      match.whiteUid = uid;
    } else if (!match.blackUid) {
      match.blackUid = uid;
    } else {
      return { ok: false, code: 'CONFLICT', message: 'Both seats are already filled.' };
    }

    match.status = 'starting';
    match.startsAtMs = nowMs + this.startCountdownMs;
    this.matchIdByCode.delete(match.code);
    this.callbacks.onMatchUpdated?.(matchId);
    this.callbacks.onLobbyUpdated?.();
    if (match.whiteUid && match.blackUid) {
      this.callbacks.onMatchFound?.({
        matchId: match.matchId,
        whiteUid: match.whiteUid,
        blackUid: match.blackUid,
        timeControlId: match.timeControlId,
        startsAtMs: match.startsAtMs,
      });
    }

    return { ok: true, data: this.toSnapshot(match, uid, nowMs) };
  }

  getMatchSnapshot(matchId: string, viewerUid: string, nowMs = Date.now()): StoreResult<PublicMatchSnapshot> {
    const match = this.activeMatches.get(matchId);
    if (!match) {
      return { ok: false, code: 'NOT_FOUND', message: 'Match not found.' };
    }
    const isSeated = match.whiteUid === viewerUid || match.blackUid === viewerUid;
    if (!isSeated && match.visibility === 'private') {
      return { ok: false, code: 'FORBIDDEN', message: 'Private matches cannot be viewed or spectated.' };
    }
    return { ok: true, data: this.toSnapshot(match, viewerUid, nowMs) };
  }

  joinSpectator(matchId: string, viewerUid: string, nowMs = Date.now()): StoreResult<PublicMatchSnapshot> {
    const match = this.activeMatches.get(matchId);
    if (!match) {
      return { ok: false, code: 'NOT_FOUND', message: 'Live match not found.' };
    }
    const isSeated = match.whiteUid === viewerUid || match.blackUid === viewerUid;
    if (!isSeated && match.visibility === 'private') {
      return { ok: false, code: 'FORBIDDEN', message: 'This private match does not allow spectators.' };
    }
    if (!isSeated) {
      match.spectatorUids.add(viewerUid);
      this.callbacks.onMatchUpdated?.(matchId);
      this.callbacks.onLobbyUpdated?.();
    }
    return { ok: true, data: this.toSnapshot(match, viewerUid, nowMs) };
  }

  leaveSpectator(matchId: string, viewerUid: string): void {
    const match = this.activeMatches.get(matchId);
    if (!match) return;
    if (match.spectatorUids.delete(viewerUid)) {
      this.callbacks.onMatchUpdated?.(matchId);
      this.callbacks.onLobbyUpdated?.();
    }
  }

  listPublicLiveMatches(nowMs = Date.now()): PublicLiveMatchListing[] {
    const list: PublicLiveMatchListing[] = [];
    for (const match of this.activeMatches.values()) {
      if (match.visibility !== 'public') continue;
      if (match.status !== 'active' && match.status !== 'starting') continue;
      if (!match.whiteUid || !match.blackUid) continue;
      const white = this.playersByUid.get(match.whiteUid);
      const black = this.playersByUid.get(match.blackUid);
      if (!white || !black) continue;

      const { whiteTimeMs, blackTimeMs } = this.computeLiveClocks(match, nowMs);
      const tc = TIME_CONTROL_MAP[match.timeControlId];
      list.push({
        matchId: match.matchId,
        pool: match.pool,
        timeControlId: match.timeControlId,
        timeControlLabel: tc.label,
        status: match.status,
        white: this.toPlayerBadge(match, white, 'w'),
        black: this.toPlayerBadge(match, black, 'b'),
        fen: match.fen,
        turn: this.getTurnFromFen(match.fen),
        moveCount: Math.ceil(match.moves.length / 2),
        whiteTimeMs,
        blackTimeMs,
        serverNowMs: nowMs,
        spectatorCount: match.spectatorUids.size,
        startedAtMs: match.startedAtMs,
      });
    }
    return list.sort((a, b) => b.spectatorCount - a.spectatorCount || (b.startedAtMs ?? 0) - (a.startedAtMs ?? 0));
  }

  private getTurnFromFen(fen: string): 'w' | 'b' {
    return fen.split(' ')[1] === 'b' ? 'b' : 'w';
  }

  private computeLiveClocks(
    match: InternalMatchState,
    nowMs: number,
  ): { whiteTimeMs: number; blackTimeMs: number } {
    if (match.pool === 'unlimited' || match.status !== 'active' || match.lastClockTickMs === null) {
      return { whiteTimeMs: match.whiteTimeMs, blackTimeMs: match.blackTimeMs };
    }
    const elapsed = Math.max(0, nowMs - match.lastClockTickMs);
    const turn = this.getTurnFromFen(match.fen);
    if (turn === 'w') {
      return {
        whiteTimeMs: Math.max(0, match.whiteTimeMs - elapsed),
        blackTimeMs: match.blackTimeMs,
      };
    }
    return {
      whiteTimeMs: match.whiteTimeMs,
      blackTimeMs: Math.max(0, match.blackTimeMs - elapsed),
    };
  }

  submitMove(
    uid: string,
    params: {
      matchId: string;
      from: string;
      to: string;
      promotion?: string;
      expectedPly?: number;
      clientMoveId?: string;
    },
    nowMs = Date.now(),
  ): StoreResult<PublicMatchSnapshot> {
    if (!this.rateLimiter.allow(`move:${uid}`, 12, 2_000, nowMs)) {
      return { ok: false, code: 'RATE_LIMITED', message: 'Move rate limit exceeded.' };
    }

    const match = this.activeMatches.get(params.matchId);
    if (!match) return { ok: false, code: 'NOT_FOUND', message: 'Match not found.' };

    // Strict seat check — spectators cannot move!
    const playerColor: 'w' | 'b' | null =
      match.whiteUid === uid ? 'w' : match.blackUid === uid ? 'b' : null;
    if (!playerColor) {
      return { ok: false, code: 'FORBIDDEN', message: 'Only seated players can submit moves.' };
    }

    if (match.status === 'finished' || match.status === 'aborted') {
      return { ok: false, code: 'GAME_OVER', message: 'This game has already ended.' };
    }

    // Activate automatically once countdown elapses.
    if (match.status === 'starting' && match.startsAtMs !== null && nowMs >= match.startsAtMs) {
      this.activateMatch(match, nowMs);
    }

    if (match.status !== 'active') {
      return { ok: false, code: 'CONFLICT', message: 'Match has not started yet.' };
    }

    // Idempotent duplicate move check
    if (params.clientMoveId && match.processedMoveIds.has(params.clientMoveId)) {
      return { ok: true, data: this.toSnapshot(match, uid, nowMs) };
    }

    // Re-check clock expiry before accepting any move
    if (this.checkAndHandleTimeout(match, nowMs)) {
      return { ok: false, code: 'GAME_OVER', message: 'Time has expired.' };
    }

    const chess = new Chess(match.fen);
    if (chess.turn() !== playerColor) {
      return { ok: false, code: 'NOT_YOUR_TURN', message: 'It is not your turn.' };
    }

    if (typeof params.expectedPly === 'number' && params.expectedPly !== match.moves.length) {
      return { ok: false, code: 'CONFLICT', message: 'Game state has advanced. Syncing latest board.' };
    }

    const from = typeof params.from === 'string' ? params.from.trim().toLowerCase() : '';
    const to = typeof params.to === 'string' ? params.to.trim().toLowerCase() : '';
    const promoRaw = typeof params.promotion === 'string' ? params.promotion.trim().toLowerCase() : undefined;
    const validPromo = promoRaw && ['q', 'r', 'b', 'n'].includes(promoRaw) ? (promoRaw as PieceSymbol) : undefined;

    if (!/^[a-h][1-8]$/.test(from) || !/^[a-h][1-8]$/.test(to)) {
      return { ok: false, code: 'INVALID_INPUT', message: 'Invalid move coordinates.' };
    }

    let executed;
    try {
      executed = chess.move({ from, to, promotion: validPromo });
    } catch {
      executed = null;
    }

    if (!executed) {
      return { ok: false, code: 'ILLEGAL_MOVE', message: 'That move is not legal in the current position.' };
    }

    // Update authoritative clock & increment
    const tc = TIME_CONTROL_MAP[match.timeControlId];
    const liveClocks = this.computeLiveClocks(match, nowMs);
    let clockAfterMs = 0;
    if (match.pool !== 'unlimited') {
      if (playerColor === 'w') {
        match.whiteTimeMs = liveClocks.whiteTimeMs + tc.incrementMs;
        match.blackTimeMs = liveClocks.blackTimeMs;
        clockAfterMs = match.whiteTimeMs;
      } else {
        match.blackTimeMs = liveClocks.blackTimeMs + tc.incrementMs;
        match.whiteTimeMs = liveClocks.whiteTimeMs;
        clockAfterMs = match.blackTimeMs;
      }
      match.lastClockTickMs = nowMs;
    }

    // Rebuild authoritative PGN safely from start
    const moveRecord: MatchMoveRecord = {
      ply: match.moves.length + 1,
      san: executed.san,
      uci: `${executed.from}${executed.to}${executed.promotion ?? ''}`,
      from: executed.from,
      to: executed.to,
      promotion: executed.promotion,
      color: playerColor,
      fenAfter: chess.fen(),
      clockAfterMs,
      playedAt: nowMs,
      clientMoveId: params.clientMoveId,
    };

    match.moves.push(moveRecord);
    if (params.clientMoveId) match.processedMoveIds.add(params.clientMoveId);
    match.fen = chess.fen();
    match.lastMove = { from: executed.from, to: executed.to };
    match.drawOfferBy = null; // Playing a move automatically declines any pending draw offer.

    const fullHistory = new Chess();
    for (const m of match.moves) {
      fullHistory.move(m.san);
    }
    match.pgn = fullHistory.pgn();

    // Detect game-ending chess conditions server-side
    if (fullHistory.isCheckmate()) {
      this.finalizeMatch(match, playerColor, 'checkmate', nowMs);
    } else if (fullHistory.isStalemate()) {
      this.finalizeMatch(match, 'draw', 'stalemate', nowMs);
    } else if (fullHistory.isThreefoldRepetition()) {
      this.finalizeMatch(match, 'draw', 'threefold', nowMs);
    } else if (fullHistory.isInsufficientMaterial()) {
      this.finalizeMatch(match, 'draw', 'insufficient_material', nowMs);
    } else if (fullHistory.isDrawByFiftyMoves()) {
      this.finalizeMatch(match, 'draw', 'fifty_move', nowMs);
    }

    this.callbacks.onMatchUpdated?.(match.matchId);
    this.callbacks.onLobbyUpdated?.();
    return { ok: true, data: this.toSnapshot(match, uid, nowMs) };
  }

  offerDraw(uid: string, matchId: string, nowMs = Date.now()): StoreResult<PublicMatchSnapshot> {
    if (!this.rateLimiter.allow(`draw:${uid}`, 6, 10_000, nowMs)) {
      return { ok: false, code: 'RATE_LIMITED', message: 'Please wait before offering another draw.' };
    }
    const match = this.activeMatches.get(matchId);
    if (!match) return { ok: false, code: 'NOT_FOUND', message: 'Match not found.' };
    const color = match.whiteUid === uid ? 'w' : match.blackUid === uid ? 'b' : null;
    if (!color) return { ok: false, code: 'FORBIDDEN', message: 'Only players can offer a draw.' };
    if (match.status === 'starting' && match.startsAtMs !== null && nowMs >= match.startsAtMs) {
      this.activateMatch(match, nowMs);
    }
    if (match.status !== 'active') return { ok: false, code: 'GAME_OVER', message: 'Game is not active.' };
    match.drawOfferBy = color;
    this.callbacks.onMatchUpdated?.(matchId);
    return { ok: true, data: this.toSnapshot(match, uid, nowMs) };
  }

  respondDraw(
    uid: string,
    matchId: string,
    accept: boolean,
    nowMs = Date.now(),
  ): StoreResult<PublicMatchSnapshot> {
    const match = this.activeMatches.get(matchId);
    if (!match) return { ok: false, code: 'NOT_FOUND', message: 'Match not found.' };
    const color = match.whiteUid === uid ? 'w' : match.blackUid === uid ? 'b' : null;
    if (!color) return { ok: false, code: 'FORBIDDEN', message: 'Only players can respond to a draw.' };
    if (match.status === 'starting' && match.startsAtMs !== null && nowMs >= match.startsAtMs) {
      this.activateMatch(match, nowMs);
    }
    if (match.status !== 'active') return { ok: false, code: 'GAME_OVER', message: 'Game is not active.' };
    if (!match.drawOfferBy || match.drawOfferBy === color) {
      return { ok: false, code: 'CONFLICT', message: 'No opponent draw offer to respond to.' };
    }
    if (accept) {
      this.finalizeMatch(match, 'draw', 'draw_agreement', nowMs);
      this.callbacks.onLobbyUpdated?.();
    } else {
      match.drawOfferBy = null;
    }
    this.callbacks.onMatchUpdated?.(matchId);
    return { ok: true, data: this.toSnapshot(match, uid, nowMs) };
  }

  resign(uid: string, matchId: string, nowMs = Date.now()): StoreResult<PublicMatchSnapshot> {
    const match = this.activeMatches.get(matchId);
    if (!match) return { ok: false, code: 'NOT_FOUND', message: 'Match not found.' };
    const color = match.whiteUid === uid ? 'w' : match.blackUid === uid ? 'b' : null;
    if (!color) return { ok: false, code: 'FORBIDDEN', message: 'Only players can resign.' };
    if (match.status === 'waiting') {
      this.cancelWaitingMatch(uid, matchId);
      return { ok: true, data: this.toSnapshot(match, uid, nowMs) };
    }
    if (match.status !== 'active' && match.status !== 'starting') {
      return { ok: false, code: 'GAME_OVER', message: 'Game has already ended.' };
    }
    const winner: 'w' | 'b' = color === 'w' ? 'b' : 'w';
    this.finalizeMatch(match, winner, 'resignation', nowMs);
    this.callbacks.onMatchUpdated?.(matchId);
    this.callbacks.onLobbyUpdated?.();
    return { ok: true, data: this.toSnapshot(match, uid, nowMs) };
  }

  proposeRematch(uid: string, matchId: string, nowMs = Date.now()): StoreResult<PublicMatchSnapshot> {
    const match = this.activeMatches.get(matchId);
    if (!match) return { ok: false, code: 'NOT_FOUND', message: 'Match not found.' };
    const color = match.whiteUid === uid ? 'w' : match.blackUid === uid ? 'b' : null;
    if (!color) return { ok: false, code: 'FORBIDDEN', message: 'Only players can request a rematch.' };
    if (match.status !== 'finished' || !match.whiteUid || !match.blackUid) {
      return { ok: false, code: 'CONFLICT', message: 'Rematch is only available after a finished game.' };
    }
    if (match.rematchMatchId) {
      const existing = this.activeMatches.get(match.rematchMatchId);
      if (existing) return { ok: true, data: this.toSnapshot(existing, uid, nowMs) };
    }

    if (match.rematchOfferedBy && match.rematchOfferedBy !== color) {
      // Opponent accepted — create new match with swapped colors!
      const newMatchId = this.generateMatchId();
      const tc = TIME_CONTROL_MAP[match.timeControlId];
      const chess = new Chess();
      const rematch: InternalMatchState = {
        matchId: newMatchId,
        code: this.generateMatchCode(),
        visibility: match.visibility,
        source: 'rematch',
        status: 'starting',
        timeControlId: match.timeControlId,
        pool: match.pool,
        creatorColorChoice: 'random',
        whiteUid: match.blackUid,
        blackUid: match.whiteUid,
        fen: chess.fen(),
        pgn: '',
        moves: [],
        lastMove: null,
        whiteTimeMs: tc.initialMs,
        blackTimeMs: tc.initialMs,
        lastClockTickMs: null,
        createdAtMs: nowMs,
        startsAtMs: nowMs + this.startCountdownMs,
        startedAtMs: null,
        finishedAtMs: null,
        winner: null,
        endReason: null,
        drawOfferBy: null,
        rematchOfferedBy: null,
        rematchMatchId: null,
        ratingApplied: false,
        ratingChange: null,
        whiteDisconnectedAtMs: null,
        blackDisconnectedAtMs: null,
        processedMoveIds: new Set(),
        spectatorUids: new Set(),
        completedMatchPersisted: false,
      };
      this.activeMatches.set(newMatchId, rematch);
      match.rematchMatchId = newMatchId;
      this.callbacks.onMatchUpdated?.(matchId);
      this.callbacks.onMatchUpdated?.(newMatchId);
      this.callbacks.onLobbyUpdated?.();
      this.callbacks.onMatchFound?.({
        matchId: rematch.matchId,
        whiteUid: rematch.whiteUid!,
        blackUid: rematch.blackUid!,
        timeControlId: rematch.timeControlId,
        startsAtMs: rematch.startsAtMs!,
      });
      return { ok: true, data: this.toSnapshot(rematch, uid, nowMs) };
    }

    match.rematchOfferedBy = color;
    this.callbacks.onMatchUpdated?.(matchId);
    return { ok: true, data: this.toSnapshot(match, uid, nowMs) };
  }

  // -------------------- Matchmaking Queue --------------------

  joinQueue(
    identity: AuthIdentity,
    timeControlId: TimeControlId,
    nowMs = Date.now(),
  ): StoreResult<QueueStatusPayload> {
    const uid = identity.uid;
    if (!this.rateLimiter.allow(`queue:${uid}`, 8, 15_000, nowMs)) {
      return { ok: false, code: 'RATE_LIMITED', message: 'Too many matchmaking requests.' };
    }
    const tc = TIME_CONTROL_MAP[timeControlId];
    if (!tc) return { ok: false, code: 'INVALID_INPUT', message: 'Invalid time control.' };

    const activeId = this.getActiveMatchIdForUser(uid);
    if (activeId) {
      return {
        ok: false,
        code: 'ALREADY_IN_MATCH',
        message: 'Finish your current match before entering Quick Play.',
      };
    }

    const player = this.ensurePlayer(identity);
    const entry: QueueEntry = {
      uid,
      timeControlId: tc.id,
      pool: tc.pool,
      rating: player.ratings[tc.pool].rating,
      enqueuedAtMs: nowMs,
      expiresAtMs: nowMs + QUEUE_EXPIRY_MS,
    };

    // Overwrite any duplicate entry for the same user atomically.
    this.queue.set(uid, entry);
    this.tryPairQueue(nowMs);

    const status = this.getQueueStatus(uid, nowMs);
    this.callbacks.onQueueUpdated?.(uid, status);
    return { ok: true, data: status };
  }

  leaveQueue(uid: string): QueueStatusPayload {
    this.queue.delete(uid);
    const status: QueueStatusPayload = {
      queued: false,
      timeControlId: null,
      pool: null,
      enqueuedAtMs: null,
      currentRange: null,
      expiresAtMs: null,
    };
    this.callbacks.onQueueUpdated?.(uid, status);
    return status;
  }

  getQueueStatus(uid: string, nowMs = Date.now()): QueueStatusPayload {
    const entry = this.queue.get(uid);
    if (!entry) {
      return {
        queued: false,
        timeControlId: null,
        pool: null,
        enqueuedAtMs: null,
        currentRange: null,
        expiresAtMs: null,
      };
    }
    return {
      queued: true,
      timeControlId: entry.timeControlId,
      pool: entry.pool,
      enqueuedAtMs: entry.enqueuedAtMs,
      currentRange: this.getAllowedRatingRange(entry, nowMs),
      expiresAtMs: entry.expiresAtMs,
    };
  }

  private getAllowedRatingRange(entry: QueueEntry, nowMs: number): number {
    const waited = Math.max(0, nowMs - entry.enqueuedAtMs);
    if (waited >= OPEN_MATCH_AFTER_MS) return 4000;
    const steps = Math.floor(waited / RANGE_EXPANSION_INTERVAL_MS);
    return Math.min(MAX_RATING_RANGE, INITIAL_RATING_RANGE + steps * RANGE_EXPANSION_STEP);
  }

  private tryPairQueue(nowMs: number): void {
    const entries = Array.from(this.queue.values()).sort((a, b) => a.enqueuedAtMs - b.enqueuedAtMs);
    const paired = new Set<string>();

    for (let i = 0; i < entries.length; i++) {
      const a = entries[i];
      if (paired.has(a.uid) || !this.queue.has(a.uid)) continue;
      if (this.getActiveMatchIdForUser(a.uid)) {
        this.leaveQueue(a.uid);
        continue;
      }

      const rangeA = this.getAllowedRatingRange(a, nowMs);
      let bestMatch: QueueEntry | null = null;
      let bestDiff = Infinity;

      for (let j = i + 1; j < entries.length; j++) {
        const b = entries[j];
        if (b.uid === a.uid) continue; // Strict no self-match
        if (paired.has(b.uid) || !this.queue.has(b.uid)) continue;
        if (b.timeControlId !== a.timeControlId) continue;
        if (this.getActiveMatchIdForUser(b.uid)) continue;

        const rangeB = this.getAllowedRatingRange(b, nowMs);
        const diff = Math.abs(a.rating - b.rating);
        if (diff <= Math.min(rangeA, rangeB) || diff <= Math.max(rangeA, rangeB) * 0.85) {
          if (diff < bestDiff) {
            bestDiff = diff;
            bestMatch = b;
          }
        }
      }

      if (bestMatch) {
        paired.add(a.uid);
        paired.add(bestMatch.uid);
        this.queue.delete(a.uid);
        this.queue.delete(bestMatch.uid);

        const whiteFirst = crypto.randomInt(2) === 0;
        const whiteUid = whiteFirst ? a.uid : bestMatch.uid;
        const blackUid = whiteFirst ? bestMatch.uid : a.uid;
        const tc = TIME_CONTROL_MAP[a.timeControlId];
        const matchId = this.generateMatchId();
        const chess = new Chess();

        const match: InternalMatchState = {
          matchId,
          code: this.generateMatchCode(),
          visibility: 'public',
          source: 'matchmaking',
          status: 'starting',
          timeControlId: tc.id,
          pool: tc.pool,
          creatorColorChoice: 'random',
          whiteUid,
          blackUid,
          fen: chess.fen(),
          pgn: '',
          moves: [],
          lastMove: null,
          whiteTimeMs: tc.initialMs,
          blackTimeMs: tc.initialMs,
          lastClockTickMs: null,
          createdAtMs: nowMs,
          startsAtMs: nowMs + this.startCountdownMs,
          startedAtMs: null,
          finishedAtMs: null,
          winner: null,
          endReason: null,
          drawOfferBy: null,
          rematchOfferedBy: null,
          rematchMatchId: null,
          ratingApplied: false,
          ratingChange: null,
          whiteDisconnectedAtMs: null,
          blackDisconnectedAtMs: null,
          processedMoveIds: new Set(),
          spectatorUids: new Set(),
          completedMatchPersisted: false,
        };

        this.activeMatches.set(matchId, match);
        this.callbacks.onQueueUpdated?.(a.uid, this.getQueueStatus(a.uid, nowMs));
        this.callbacks.onQueueUpdated?.(bestMatch.uid, this.getQueueStatus(bestMatch.uid, nowMs));
        this.callbacks.onMatchFound?.({
          matchId,
          whiteUid,
          blackUid,
          timeControlId: tc.id,
          startsAtMs: match.startsAtMs!,
        });
        this.callbacks.onMatchUpdated?.(matchId);
        this.callbacks.onLobbyUpdated?.();
      }
    }
  }

  // -------------------- Presence & Reconnection --------------------

  markUserConnected(uid: string, nowMs = Date.now()): void {
    const count = (this.userSockets.get(uid) ?? 0) + 1;
    this.userSockets.set(uid, count);
    for (const match of this.activeMatches.values()) {
      let changed = false;
      if (match.whiteUid === uid && match.whiteDisconnectedAtMs !== null) {
        match.whiteDisconnectedAtMs = null;
        changed = true;
      }
      if (match.blackUid === uid && match.blackDisconnectedAtMs !== null) {
        match.blackDisconnectedAtMs = null;
        changed = true;
      }
      if (changed) {
        this.callbacks.onMatchUpdated?.(match.matchId);
      }
    }
    void nowMs;
  }

  markUserDisconnected(uid: string, nowMs = Date.now()): void {
    const count = Math.max(0, (this.userSockets.get(uid) ?? 1) - 1);
    if (count === 0) {
      this.userSockets.delete(uid);
      // Clean up stale queue entries on disconnect
      if (this.queue.has(uid)) {
        this.leaveQueue(uid);
      }
      for (const match of this.activeMatches.values()) {
        if (match.status === 'active' || match.status === 'starting') {
          let changed = false;
          if (match.whiteUid === uid) {
            match.whiteDisconnectedAtMs = nowMs;
            changed = true;
          }
          if (match.blackUid === uid) {
            match.blackDisconnectedAtMs = nowMs;
            changed = true;
          }
          if (changed) {
            this.callbacks.onMatchUpdated?.(match.matchId);
          }
        }
        if (match.spectatorUids.delete(uid)) {
          this.callbacks.onMatchUpdated?.(match.matchId);
          this.callbacks.onLobbyUpdated?.();
        }
      }
    } else {
      this.userSockets.set(uid, count);
    }
  }

  private activateMatch(match: InternalMatchState, nowMs: number): void {
    match.status = 'active';
    match.startedAtMs = nowMs;
    match.lastClockTickMs = match.pool === 'unlimited' ? null : nowMs;
  }

  private checkAndHandleTimeout(match: InternalMatchState, nowMs: number): boolean {
    if (match.pool === 'unlimited' || match.status !== 'active') return false;
    const clocks = this.computeLiveClocks(match, nowMs);
    const turn = this.getTurnFromFen(match.fen);
    const chess = new Chess(match.fen);

    if (turn === 'w' && clocks.whiteTimeMs <= 0) {
      match.whiteTimeMs = 0;
      const blackInsufficient = isInsufficientMaterialForSide(chess, 'b');
      this.finalizeMatch(
        match,
        blackInsufficient ? 'draw' : 'b',
        blackInsufficient ? 'timeout_insufficient' : 'timeout',
        nowMs,
      );
      return true;
    }

    if (turn === 'b' && clocks.blackTimeMs <= 0) {
      match.blackTimeMs = 0;
      const whiteInsufficient = isInsufficientMaterialForSide(chess, 'w');
      this.finalizeMatch(
        match,
        whiteInsufficient ? 'draw' : 'w',
        whiteInsufficient ? 'timeout_insufficient' : 'timeout',
        nowMs,
      );
      return true;
    }
    return false;
  }

  runPeriodicSweep(nowMs = Date.now()): void {
    // 1. Expire old queue entries and expand matchmaking ranges
    let queueChanged = false;
    for (const [uid, entry] of this.queue.entries()) {
      if (nowMs >= entry.expiresAtMs) {
        this.queue.delete(uid);
        this.callbacks.onQueueUpdated?.(uid, this.getQueueStatus(uid, nowMs));
        queueChanged = true;
      }
    }
    if (this.queue.size >= 2) {
      this.tryPairQueue(nowMs);
    }
    void queueChanged;

    // 2. Advance starting matches, check clock timeouts & disconnect grace periods
    for (const match of this.activeMatches.values()) {
      if (match.status === 'starting' && match.startsAtMs !== null && nowMs >= match.startsAtMs) {
        this.activateMatch(match, nowMs);
        this.callbacks.onMatchUpdated?.(match.matchId);
        this.callbacks.onLobbyUpdated?.();
      }

      if (match.status === 'active') {
        if (this.checkAndHandleTimeout(match, nowMs)) {
          this.callbacks.onMatchUpdated?.(match.matchId);
          this.callbacks.onLobbyUpdated?.();
          continue;
        }

        if (
          match.whiteDisconnectedAtMs !== null &&
          nowMs - match.whiteDisconnectedAtMs >= this.gracePeriodMs
        ) {
          this.finalizeMatch(match, 'b', 'abandonment', nowMs);
          this.callbacks.onMatchUpdated?.(match.matchId);
          this.callbacks.onLobbyUpdated?.();
          continue;
        }

        if (
          match.blackDisconnectedAtMs !== null &&
          nowMs - match.blackDisconnectedAtMs >= this.gracePeriodMs
        ) {
          this.finalizeMatch(match, 'w', 'abandonment', nowMs);
          this.callbacks.onMatchUpdated?.(match.matchId);
          this.callbacks.onLobbyUpdated?.();
        }
      }

      // Clean up long-finished in-memory rooms (10 min after finish)
      if (
        (match.status === 'finished' || match.status === 'aborted') &&
        match.finishedAtMs !== null &&
        nowMs - match.finishedAtMs > 10 * 60_000
      ) {
        this.activeMatches.delete(match.matchId);
      }

      // Expire stale waiting matches (15 min)
      if (match.status === 'waiting' && nowMs - match.createdAtMs > 15 * 60_000) {
        this.matchIdByCode.delete(match.code);
        this.activeMatches.delete(match.matchId);
      }
    }
  }

  private finalizeMatch(
    match: InternalMatchState,
    winner: 'w' | 'b' | 'draw',
    reason: MatchEndReason,
    nowMs: number,
  ): void {
    // Guard: strictly finalize & apply Elo ONLY ONCE per match!
    if (match.status === 'finished' || match.status === 'aborted') return;

    const clocks = this.computeLiveClocks(match, nowMs);
    match.whiteTimeMs = clocks.whiteTimeMs;
    match.blackTimeMs = clocks.blackTimeMs;
    match.lastClockTickMs = null;
    match.status = 'finished';
    match.winner = winner;
    match.endReason = reason;
    match.finishedAtMs = nowMs;
    match.drawOfferBy = null;
    this.matchIdByCode.delete(match.code);

    if (!match.ratingApplied && match.whiteUid && match.blackUid) {
      const white = this.playersByUid.get(match.whiteUid);
      const black = this.playersByUid.get(match.blackUid);
      if (white && black) {
        const wPool = white.ratings[match.pool];
        const bPool = black.ratings[match.pool];
        const elo = computeEloUpdate({
          whiteRating: wPool.rating,
          whiteGames: wPool.games,
          blackRating: bPool.rating,
          blackGames: bPool.games,
          winner,
        });

        wPool.rating = elo.whiteAfter;
        wPool.games += 1;
        bPool.rating = elo.blackAfter;
        bPool.games += 1;

        if (winner === 'w') {
          wPool.wins += 1;
          bPool.losses += 1;
        } else if (winner === 'b') {
          bPool.wins += 1;
          wPool.losses += 1;
        } else {
          wPool.draws += 1;
          bPool.draws += 1;
        }

        white.ratingHistory.push({
          matchId: match.matchId,
          pool: match.pool,
          ratingBefore: elo.whiteBefore,
          ratingAfter: elo.whiteAfter,
          delta: elo.whiteDelta,
          result: winner === 'w' ? 'win' : winner === 'draw' ? 'draw' : 'loss',
          timestamp: nowMs,
        });
        black.ratingHistory.push({
          matchId: match.matchId,
          pool: match.pool,
          ratingBefore: elo.blackBefore,
          ratingAfter: elo.blackAfter,
          delta: elo.blackDelta,
          result: winner === 'b' ? 'win' : winner === 'draw' ? 'draw' : 'loss',
          timestamp: nowMs,
        });

        if (white.ratingHistory.length > MAX_RATING_HISTORY_PER_USER) {
          white.ratingHistory = white.ratingHistory.slice(-MAX_RATING_HISTORY_PER_USER);
        }
        if (black.ratingHistory.length > MAX_RATING_HISTORY_PER_USER) {
          black.ratingHistory = black.ratingHistory.slice(-MAX_RATING_HISTORY_PER_USER);
        }

        match.ratingApplied = true;
        match.ratingChange = elo;

        if (!match.completedMatchPersisted) {
          const tc = TIME_CONTROL_MAP[match.timeControlId];
          const summary: CompletedMatchSummary = {
            matchId: match.matchId,
            pool: match.pool,
            timeControlId: match.timeControlId,
            timeControlLabel: tc.label,
            visibility: match.visibility,
            white: {
              publicId: white.publicId,
              username: white.username,
              avatarId: white.avatarId,
              ratingBefore: elo.whiteBefore,
              ratingDelta: elo.whiteDelta,
              ratingAfter: elo.whiteAfter,
            },
            black: {
              publicId: black.publicId,
              username: black.username,
              avatarId: black.avatarId,
              ratingBefore: elo.blackBefore,
              ratingDelta: elo.blackDelta,
              ratingAfter: elo.blackAfter,
            },
            winner,
            endReason: reason,
            moveCount: Math.ceil(match.moves.length / 2),
            finishedAtMs: nowMs,
            pgn: match.pgn,
            finalFen: match.fen,
            moves: match.moves.map((m) => ({ ...m })),
          };
          this.completedMatches.unshift(summary);
          if (this.completedMatches.length > MAX_COMPLETED_MATCHES_STORED) {
            this.completedMatches.length = MAX_COMPLETED_MATCHES_STORED;
          }
          this.matchParticipants.set(match.matchId, {
            whiteUid: match.whiteUid,
            blackUid: match.blackUid,
          });
          match.completedMatchPersisted = true;
        }

        this.schedulePersist();
      }
    }
  }

  // -------------------- Leaderboard --------------------

  getLeaderboard(params: {
    pool: TimePool;
    timeframe: 'all' | 'weekly' | 'monthly';
    page?: number;
    pageSize?: number;
    viewerUid: string;
  }): LeaderboardResponse {
    const pool: TimePool = ['bullet', 'blitz', 'rapid', 'unlimited'].includes(params.pool)
      ? params.pool
      : 'blitz';
    const timeframe =
      params.timeframe === 'weekly' || params.timeframe === 'monthly' ? params.timeframe : 'all';
    const pageSize = Math.min(50, Math.max(5, Math.floor(params.pageSize ?? 20)));
    const page = Math.max(1, Math.floor(params.page ?? 1));
    const now = Date.now();
    const cutoffMs =
      timeframe === 'weekly' ? now - 7 * 86_400_000 : timeframe === 'monthly' ? now - 30 * 86_400_000 : 0;

    const ranked: Omit<LeaderboardEntry, 'rank'>[] = [];
    for (const player of this.playersByUid.values()) {
      const poolStats = player.ratings[pool];
      if (timeframe === 'all') {
        if (poolStats.games === 0) continue;
        ranked.push({
          publicId: player.publicId,
          username: player.username,
          avatarId: player.avatarId,
          rating: poolStats.rating,
          games: poolStats.games,
          wins: poolStats.wins,
          losses: poolStats.losses,
          draws: poolStats.draws,
          winPercent: Math.round((poolStats.wins / poolStats.games) * 100),
          isCurrentUser: player.uid === params.viewerUid,
        });
      } else {
        const events = player.ratingHistory.filter((e) => e.pool === pool && e.timestamp >= cutoffMs);
        if (events.length === 0) continue;
        const wins = events.filter((e) => e.result === 'win').length;
        const losses = events.filter((e) => e.result === 'loss').length;
        const draws = events.filter((e) => e.result === 'draw').length;
        ranked.push({
          publicId: player.publicId,
          username: player.username,
          avatarId: player.avatarId,
          rating: poolStats.rating,
          games: events.length,
          wins,
          losses,
          draws,
          winPercent: Math.round((wins / events.length) * 100),
          isCurrentUser: player.uid === params.viewerUid,
        });
      }
    }

    ranked.sort((a, b) => b.rating - a.rating || b.wins - a.wins || a.username.localeCompare(b.username));

    const withRank: LeaderboardEntry[] = ranked.map((entry, idx) => ({
      ...entry,
      rank: idx + 1,
    }));

    const start = (page - 1) * pageSize;
    const entries = withRank.slice(start, start + pageSize);
    const currentUserEntry = withRank.find((e) => e.isCurrentUser) ?? null;

    return {
      pool,
      timeframe,
      page,
      pageSize,
      totalPlayers: withRank.length,
      entries,
      currentUserEntry,
    };
  }

  getAudienceUidsForMatch(matchId: string): { players: string[]; spectators: string[] } {
    const match = this.activeMatches.get(matchId);
    if (!match) return { players: [], spectators: [] };
    const players: string[] = [];
    if (match.whiteUid) players.push(match.whiteUid);
    if (match.blackUid) players.push(match.blackUid);
    return { players, spectators: Array.from(match.spectatorUids) };
  }

  getTimeControls() {
    return TIME_CONTROLS;
  }

  private toPlayerBadge(
    match: InternalMatchState,
    player: StoredPlayerRecord,
    side: 'w' | 'b',
  ): PublicPlayerBadge {
    const disconnectedAt = side === 'w' ? match.whiteDisconnectedAtMs : match.blackDisconnectedAtMs;
    return {
      publicId: player.publicId,
      username: player.username,
      avatarId: player.avatarId,
      rating: player.ratings[match.pool].rating,
      connected: disconnectedAt === null,
      disconnectedAt,
    };
  }

  private toSnapshot(
    match: InternalMatchState,
    viewerUid: string,
    nowMs: number,
  ): PublicMatchSnapshot {
    const viewerRole: 'w' | 'b' | 'spectator' =
      match.whiteUid === viewerUid ? 'w' : match.blackUid === viewerUid ? 'b' : 'spectator';
    const white = match.whiteUid ? this.playersByUid.get(match.whiteUid) : null;
    const black = match.blackUid ? this.playersByUid.get(match.blackUid) : null;
    const { whiteTimeMs, blackTimeMs } = this.computeLiveClocks(match, nowMs);
    const tc = TIME_CONTROL_MAP[match.timeControlId];
    const chess = new Chess(match.fen);

    return {
      matchId: match.matchId,
      code: viewerRole !== 'spectator' && match.status === 'waiting' ? match.code : null,
      visibility: match.visibility,
      source: match.source,
      status: match.status,
      timeControlId: match.timeControlId,
      pool: match.pool,
      timeControlLabel: tc.label,
      initialMs: tc.initialMs,
      incrementMs: tc.incrementMs,
      rated: tc.rated,
      white: white ? this.toPlayerBadge(match, white, 'w') : null,
      black: black ? this.toPlayerBadge(match, black, 'b') : null,
      fen: match.fen,
      pgn: match.pgn,
      turn: chess.turn(),
      moves: match.moves.map((m) => ({ ...m })),
      lastMove: match.lastMove ? { ...match.lastMove } : null,
      inCheck: chess.inCheck(),
      whiteTimeMs,
      blackTimeMs,
      serverNowMs: nowMs,
      startsAtMs: match.startsAtMs,
      createdAtMs: match.createdAtMs,
      startedAtMs: match.startedAtMs,
      finishedAtMs: match.finishedAtMs,
      winner: match.winner,
      endReason: match.endReason,
      drawOfferBy: match.drawOfferBy,
      rematchOfferedBy: match.rematchOfferedBy,
      rematchMatchId: match.rematchMatchId,
      spectatorCount: match.spectatorUids.size,
      gracePeriodMs: this.gracePeriodMs,
      ratingApplied: match.ratingApplied,
      ratingChange: match.ratingChange ? { ...match.ratingChange } : null,
      viewerRole,
    };
  }
}
