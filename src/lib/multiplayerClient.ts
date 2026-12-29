import { auth } from './firebase';
import type {
  AvatarId,
  ColorChoice,
  CompletedMatchSummary,
  ConnectionState,
  LeaderboardResponse,
  MatchVisibility,
  PublicLiveMatchListing,
  PublicMatchSnapshot,
  PublicProfileSummary,
  QueueStatusPayload,
  TimeControlId,
  TimePool,
} from './mpTypes';

interface PendingRequest {
  resolve: (value: any) => void;
  reject: (err: Error) => void;
  timer: number;
}

export interface AuthOkEvent {
  publicId: string;
  username: string;
  avatarId: AvatarId;
  activeMatchId: string | null;
  queueStatus: QueueStatusPayload;
  serverNowMs: number;
}

type ListenerMap = {
  status: Set<(state: ConnectionState) => void>;
  authOk: Set<(payload: AuthOkEvent) => void>;
  snapshot: Set<(match: PublicMatchSnapshot) => void>;
  matchFound: Set<(match: PublicMatchSnapshot) => void>;
  matchNotFound: Set<(matchId: string) => void>;
  queueStatus: Set<(status: QueueStatusPayload) => void>;
  liveMatches: Set<(matches: PublicLiveMatchListing[]) => void>;
  error: Set<(message: string) => void>;
};

const ACTIVE_MATCH_STORAGE_KEY = 'chesstuner.mp.activeMatchId';

export function saveActiveMatchId(matchId: string | null): void {
  try {
    if (matchId) sessionStorage.setItem(ACTIVE_MATCH_STORAGE_KEY, matchId);
    else sessionStorage.removeItem(ACTIVE_MATCH_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function loadActiveMatchId(): string | null {
  try {
    return sessionStorage.getItem(ACTIVE_MATCH_STORAGE_KEY);
  } catch {
    return null;
  }
}

async function getFreshIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in to play online.');
  return user.getIdToken(false);
}

async function mpFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = await getFreshIdToken();
  const res = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error ?? `Request failed (${res.status}).`);
  }
  return data;
}

export async function fetchMyMpMe(): Promise<{
  profile: PublicProfileSummary;
  activeMatchId: string | null;
  queueStatus: QueueStatusPayload;
}> {
  return mpFetch('/api/mp/me');
}

export async function updateMyMpProfile(params: {
  username?: string;
  avatarId?: AvatarId;
}): Promise<{ profile: PublicProfileSummary }> {
  return mpFetch('/api/mp/profile', {
    method: 'PATCH',
    body: JSON.stringify(params),
  });
}

export async function fetchPublicProfile(publicId: string): Promise<{ profile: PublicProfileSummary }> {
  return mpFetch(`/api/mp/profile/${encodeURIComponent(publicId)}`);
}

export async function fetchLiveMatches(): Promise<{ matches: PublicLiveMatchListing[] }> {
  return mpFetch('/api/mp/live-games');
}

export async function fetchLeaderboard(params: {
  pool: TimePool;
  timeframe: 'all' | 'weekly' | 'monthly';
  page?: number;
  pageSize?: number;
}): Promise<LeaderboardResponse> {
  const qs = new URLSearchParams({
    pool: params.pool,
    timeframe: params.timeframe,
    page: String(params.page ?? 1),
    pageSize: String(params.pageSize ?? 20),
  });
  return mpFetch(`/api/mp/leaderboard?${qs.toString()}`);
}

export async function fetchMyMpGames(): Promise<{ matches: CompletedMatchSummary[] }> {
  return mpFetch('/api/mp/my-games');
}

export async function fetchCompletedMatch(matchId: string): Promise<{ match: CompletedMatchSummary }> {
  return mpFetch(`/api/mp/games/${encodeURIComponent(matchId)}`);
}

export async function fetchActiveMatch(matchId: string): Promise<{ match: PublicMatchSnapshot }> {
  return mpFetch(`/api/mp/active-match/${encodeURIComponent(matchId)}`);
}

class MultiplayerWsClient {
  private ws: WebSocket | null = null;
  private state: ConnectionState = 'offline';
  private intentionalClose = false;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private reqCounter = 0;
  private readonly pending = new Map<string, PendingRequest>();
  private desiredLobbySub = false;
  private desiredMatchId: string | null = null;
  private desiredSpectateId: string | null = null;
  private authReadyPromise: Promise<void> | null = null;
  private resolveAuthReady: (() => void) | null = null;
  private rejectAuthReady: ((err: Error) => void) | null = null;
  private serverOffsetMs = 0;
  private readonly listeners: ListenerMap = {
    status: new Set(),
    authOk: new Set(),
    snapshot: new Set(),
    matchFound: new Set(),
    matchNotFound: new Set(),
    queueStatus: new Set(),
    liveMatches: new Set(),
    error: new Set(),
  };

  getConnectionState(): ConnectionState {
    return this.state;
  }

  getServerNowMs(): number {
    return Date.now() + this.serverOffsetMs;
  }

  private setState(next: ConnectionState): void {
    if (this.state === next) return;
    this.state = next;
    for (const fn of this.listeners.status) fn(next);
  }

  on<K extends keyof ListenerMap>(event: K, fn: ListenerMap[K] extends Set<infer F> ? F : never): () => void {
    const set = this.listeners[event] as Set<any>;
    set.add(fn);
    return () => {
      set.delete(fn);
    };
  }

  connect(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.intentionalClose = false;
    this.setState(this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting');

    this.authReadyPromise = new Promise((resolve, reject) => {
      this.resolveAuthReady = resolve;
      this.rejectAuthReady = reject;
    });
    // Prevent unhandled promise rejections when nobody awaits authReadyPromise directly.
    this.authReadyPromise.catch(() => {});

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws/multiplayer`;
    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    ws.onopen = async () => {
      try {
        const token = await getFreshIdToken();
        if (ws.readyState !== WebSocket.OPEN) return;
        ws.send(JSON.stringify({ type: 'auth', token }));
      } catch (err) {
        for (const fn of this.listeners.error) {
          fn(err instanceof Error ? err.message : 'Unable to authenticate multiplayer session.');
        }
        ws.close();
      }
    };

    ws.onmessage = (event) => {
      let msg: any;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;

      if (typeof msg.serverNowMs === 'number') {
        this.serverOffsetMs = msg.serverNowMs - Date.now();
      }
      if (msg.match && typeof msg.match.serverNowMs === 'number') {
        this.serverOffsetMs = msg.match.serverNowMs - Date.now();
      }

      if (msg.type === 'auth:ok') {
        this.reconnectAttempts = 0;
        this.setState('connected');
        this.resolveAuthReady?.();
        this.resolveAuthReady = null;
        this.rejectAuthReady = null;
        for (const fn of this.listeners.authOk) fn(msg as AuthOkEvent);

        // Re-subscribe cleanly after reconnect
        if (this.desiredLobbySub) {
          ws.send(JSON.stringify({ type: 'lobby:subscribe' }));
        }
        if (this.desiredSpectateId) {
          ws.send(JSON.stringify({ type: 'spectate:join', matchId: this.desiredSpectateId }));
        } else if (this.desiredMatchId) {
          ws.send(JSON.stringify({ type: 'match:sync', matchId: this.desiredMatchId }));
        }
        return;
      }

      if (msg.type === 'auth:error') {
        for (const fn of this.listeners.error) fn(msg.message ?? 'Authentication failed.');
        this.intentionalClose = true;
        ws.close();
        return;
      }

      if (msg.type === 'ack:ok' && msg.reqId) {
        const entry = this.pending.get(msg.reqId);
        if (entry) {
          window.clearTimeout(entry.timer);
          this.pending.delete(msg.reqId);
          entry.resolve(msg);
        }
        return;
      }

      if (msg.type === 'ack:error' && msg.reqId) {
        const entry = this.pending.get(msg.reqId);
        if (entry) {
          window.clearTimeout(entry.timer);
          this.pending.delete(msg.reqId);
          entry.reject(new Error(msg.message ?? 'Action rejected.'));
        }
        return;
      }

      if (msg.type === 'match:snapshot' && msg.match) {
        for (const fn of this.listeners.snapshot) fn(msg.match as PublicMatchSnapshot);
        return;
      }

      if (msg.type === 'match:found' && msg.match) {
        for (const fn of this.listeners.matchFound) fn(msg.match as PublicMatchSnapshot);
        return;
      }

      if (msg.type === 'match:notFound' && typeof msg.matchId === 'string') {
        if (this.desiredMatchId === msg.matchId) this.desiredMatchId = null;
        if (loadActiveMatchId() === msg.matchId) saveActiveMatchId(null);
        for (const fn of this.listeners.matchNotFound) fn(msg.matchId);
        return;
      }

      if (msg.type === 'queue:status' && msg.status) {
        for (const fn of this.listeners.queueStatus) fn(msg.status as QueueStatusPayload);
        return;
      }

      if (msg.type === 'lobby:liveMatches' && Array.isArray(msg.matches)) {
        for (const fn of this.listeners.liveMatches) fn(msg.matches as PublicLiveMatchListing[]);
        return;
      }

      if (msg.type === 'error' && msg.message) {
        for (const fn of this.listeners.error) fn(String(msg.message));
      }
    };

    ws.onclose = () => {
      if (this.ws === ws) this.ws = null;
      this.rejectAuthReady?.(new Error('Live connection closed before ready.'));
      this.resolveAuthReady = null;
      this.rejectAuthReady = null;
      this.rejectAllPending('Connection lost. Reconnecting…');
      if (this.intentionalClose) {
        this.setState('offline');
        return;
      }
      this.setState('reconnecting');
      this.scheduleReconnect();
    };

    ws.onerror = () => {
      // onclose handles retry
    };
  }

  disconnect(): void {
    this.intentionalClose = true;
    this.desiredLobbySub = false;
    this.desiredMatchId = null;
    this.desiredSpectateId = null;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.rejectAllPending('Disconnected.');
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.setState('offline');
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null || this.intentionalClose) return;
    const delays = [800, 1500, 3000, 5000];
    const delay = delays[Math.min(this.reconnectAttempts, delays.length - 1)];
    this.reconnectAttempts += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.intentionalClose && auth.currentUser) {
        this.connect();
      }
    }, delay);
  }

  private rejectAllPending(message: string): void {
    for (const [key, entry] of this.pending.entries()) {
      window.clearTimeout(entry.timer);
      entry.reject(new Error(message));
      this.pending.delete(key);
    }
  }

  private async ensureReady(): Promise<void> {
    if (!this.ws || this.ws.readyState === WebSocket.CLOSED) {
      this.connect();
    }
    if (this.state === 'connected' && this.ws?.readyState === WebSocket.OPEN) {
      return;
    }
    if (this.authReadyPromise) {
      await Promise.race([
        this.authReadyPromise,
        new Promise<void>((_, reject) =>
          window.setTimeout(() => reject(new Error('Could not connect to live game server.')), 8000),
        ),
      ]);
    }
  }

  private async sendRequest<T = any>(payload: Record<string, unknown>): Promise<T> {
    await this.ensureReady();
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('Live connection unavailable.');
    }
    const reqId = `r_${Date.now().toString(36)}_${++this.reqCounter}`;
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(reqId);
        reject(new Error('Server did not respond in time.'));
      }, 9000);
      this.pending.set(reqId, { resolve, reject, timer });
      this.ws!.send(JSON.stringify({ ...payload, reqId }));
    });
  }

  subscribeLobby(enabled: boolean): void {
    this.desiredLobbySub = enabled;
    if (this.ws?.readyState === WebSocket.OPEN && this.state === 'connected') {
      this.ws.send(JSON.stringify({ type: enabled ? 'lobby:subscribe' : 'lobby:unsubscribe' }));
    }
  }

  async createMatch(params: {
    timeControlId: TimeControlId;
    colorChoice: ColorChoice;
    visibility: MatchVisibility;
  }): Promise<PublicMatchSnapshot> {
    try {
      const res = await this.sendRequest<{ match: PublicMatchSnapshot }>({
        type: 'match:create',
        ...params,
      });
      this.desiredMatchId = res.match.matchId;
      this.desiredSpectateId = null;
      saveActiveMatchId(res.match.matchId);
      return res.match;
    } catch {
      const data = await mpFetch<{ match: PublicMatchSnapshot }>('/api/mp/matches', {
        method: 'POST',
        body: JSON.stringify(params),
      });
      this.desiredMatchId = data.match.matchId;
      this.desiredSpectateId = null;
      saveActiveMatchId(data.match.matchId);
      return data.match;
    }
  }

  async cancelMatch(matchId: string): Promise<void> {
    await this.sendRequest({ type: 'match:cancel', matchId });
    if (this.desiredMatchId === matchId) this.desiredMatchId = null;
    saveActiveMatchId(null);
  }

  async joinMatchByCode(code: string): Promise<PublicMatchSnapshot> {
    try {
      const res = await this.sendRequest<{ match: PublicMatchSnapshot }>({
        type: 'match:join',
        code,
      });
      this.desiredMatchId = res.match.matchId;
      this.desiredSpectateId = null;
      saveActiveMatchId(res.match.matchId);
      return res.match;
    } catch (wsErr) {
      if (wsErr instanceof Error && !/connect|respond|unavailable|closed|Connection lost/i.test(wsErr.message)) {
        throw wsErr;
      }
      const data = await mpFetch<{ match: PublicMatchSnapshot }>('/api/mp/matches/join-code', {
        method: 'POST',
        body: JSON.stringify({ code }),
      });
      this.desiredMatchId = data.match.matchId;
      this.desiredSpectateId = null;
      saveActiveMatchId(data.match.matchId);
      return data.match;
    }
  }

  async joinMatchById(matchId: string): Promise<PublicMatchSnapshot> {
    const res = await this.sendRequest<{ match: PublicMatchSnapshot }>({
      type: 'match:join',
      matchId,
    });
    this.desiredMatchId = res.match.matchId;
    this.desiredSpectateId = null;
    saveActiveMatchId(res.match.matchId);
    return res.match;
  }

  async syncMatch(matchId: string): Promise<void> {
    this.desiredMatchId = matchId;
    this.desiredSpectateId = null;
    await this.ensureReady();
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'match:sync', matchId }));
    }
  }

  clearActiveMatchSub(): void {
    this.desiredMatchId = null;
  }

  async sendMove(params: {
    matchId: string;
    from: string;
    to: string;
    promotion?: string;
    expectedPly: number;
    clientMoveId: string;
  }): Promise<PublicMatchSnapshot> {
    const res = await this.sendRequest<{ match: PublicMatchSnapshot }>({
      type: 'match:move',
      ...params,
    });
    return res.match;
  }

  async offerDraw(matchId: string): Promise<void> {
    await this.sendRequest({ type: 'match:offerDraw', matchId });
  }

  async respondDraw(matchId: string, accept: boolean): Promise<void> {
    await this.sendRequest({ type: 'match:respondDraw', matchId, accept });
  }

  async resign(matchId: string): Promise<void> {
    await this.sendRequest({ type: 'match:resign', matchId });
  }

  async requestRematch(matchId: string): Promise<PublicMatchSnapshot> {
    const res = await this.sendRequest<{ match: PublicMatchSnapshot }>({
      type: 'match:rematch',
      matchId,
    });
    this.desiredMatchId = res.match.matchId;
    return res.match;
  }

  async joinQueue(timeControlId: TimeControlId): Promise<QueueStatusPayload> {
    const res = await this.sendRequest<{ status: QueueStatusPayload }>({
      type: 'queue:join',
      timeControlId,
    });
    return res.status;
  }

  async leaveQueue(): Promise<QueueStatusPayload> {
    const res = await this.sendRequest<{ status: QueueStatusPayload }>({
      type: 'queue:leave',
    });
    return res.status;
  }

  async joinSpectate(matchId: string): Promise<PublicMatchSnapshot> {
    this.desiredSpectateId = matchId;
    this.desiredMatchId = null;
    const res = await this.sendRequest<{ match: PublicMatchSnapshot }>({
      type: 'spectate:join',
      matchId,
    });
    return res.match;
  }

  leaveSpectate(): void {
    this.desiredSpectateId = null;
    if (this.ws?.readyState === WebSocket.OPEN && this.state === 'connected') {
      this.ws.send(JSON.stringify({ type: 'spectate:leave' }));
    }
  }
}

export const mpClient = new MultiplayerWsClient();
