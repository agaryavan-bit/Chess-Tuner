import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { verifyFirebaseIdToken } from './authVerify.ts';
import type {
  AuthIdentity,
  ColorChoice,
  MatchVisibility,
  TimeControlId,
} from './mpTypes.ts';
import type { MultiplayerStore } from './multiplayerStore.ts';

interface ClientSocket extends WebSocket {
  isAlive?: boolean;
  identity?: AuthIdentity;
  subscribedMatchId?: string | null;
  subscribedLobby?: boolean;
}

export type TokenVerifierFn = (token: string) => Promise<AuthIdentity | null>;

interface WsInboundMessage {
  type: string;
  reqId?: string;
  token?: string;
  matchId?: string;
  code?: string;
  timeControlId?: TimeControlId;
  colorChoice?: ColorChoice;
  visibility?: MatchVisibility;
  from?: string;
  to?: string;
  promotion?: string;
  expectedPly?: number;
  clientMoveId?: string;
  accept?: boolean;
}

function sendJson(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export interface AttachedWsServer {
  wss: WebSocketServer;
  broadcastMatch: (matchId: string) => void;
  broadcastLobby: () => void;
  notifyMatchFound: (payload: {
    matchId: string;
    whiteUid: string;
    blackUid: string;
    timeControlId: TimeControlId;
    startsAtMs: number;
  }) => void;
  notifyQueue: (uid: string, status: unknown) => void;
  close: () => void;
}

export function attachMultiplayerWsServer(
  httpServer: HttpServer,
  store: MultiplayerStore,
  verifyToken: TokenVerifierFn = verifyFirebaseIdToken,
): AttachedWsServer {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
  const socketsByUid = new Map<string, Set<ClientSocket>>();

  const addSocketForUser = (uid: string, ws: ClientSocket) => {
    let set = socketsByUid.get(uid);
    if (!set) {
      set = new Set();
      socketsByUid.set(uid, set);
    }
    set.add(ws);
    store.markUserConnected(uid);
  };

  const removeSocketForUser = (ws: ClientSocket) => {
    const uid = ws.identity?.uid;
    if (!uid) return;
    if (ws.subscribedMatchId) {
      store.leaveSpectator(ws.subscribedMatchId, uid);
      ws.subscribedMatchId = null;
    }
    const set = socketsByUid.get(uid);
    if (set) {
      set.delete(ws);
      if (set.size === 0) socketsByUid.delete(uid);
    }
    store.markUserDisconnected(uid);
  };

  const broadcastMatch = (matchId: string) => {
    const audience = store.getAudienceUidsForMatch(matchId);
    const targets = new Set([...audience.players, ...audience.spectators]);
    // Also notify any socket subscribed directly to this match (e.g. right after finish).
    for (const client of wss.clients) {
      const sock = client as ClientSocket;
      if (sock.readyState !== WebSocket.OPEN || !sock.identity) continue;
      if (targets.has(sock.identity.uid) || sock.subscribedMatchId === matchId) {
        const snap = store.getMatchSnapshot(matchId, sock.identity.uid);
        if (snap.ok) {
          sendJson(sock, { type: 'match:snapshot', match: snap.data });
        }
      }
    }
  };

  const broadcastLobby = () => {
    const liveMatches = store.listPublicLiveMatches();
    for (const client of wss.clients) {
      const sock = client as ClientSocket;
      if (sock.readyState === WebSocket.OPEN && sock.identity && sock.subscribedLobby) {
        sendJson(sock, { type: 'lobby:liveMatches', matches: liveMatches });
      }
    }
  };

  const notifyMatchFound = (payload: {
    matchId: string;
    whiteUid: string;
    blackUid: string;
    timeControlId: TimeControlId;
    startsAtMs: number;
  }) => {
    for (const uid of [payload.whiteUid, payload.blackUid]) {
      const sockets = socketsByUid.get(uid);
      if (!sockets) continue;
      const snap = store.getMatchSnapshot(payload.matchId, uid);
      if (!snap.ok) continue;
      for (const sock of sockets) {
        sock.subscribedMatchId = payload.matchId;
        sendJson(sock, {
          type: 'match:found',
          match: snap.data,
        });
      }
    }
  };

  const notifyQueue = (uid: string, status: unknown) => {
    const sockets = socketsByUid.get(uid);
    if (!sockets) return;
    for (const sock of sockets) {
      sendJson(sock, { type: 'queue:status', status });
    }
  };

  // Only handle upgrade requests explicitly targeting /ws/multiplayer so Vite upgrades remain intact.
  const upgradeListener = (req: { url?: string }, socket: any, head: Buffer) => {
    const pathname = (req.url ?? '').split('?')[0];
    if (pathname !== '/ws/multiplayer') return;
    wss.handleUpgrade(req as any, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  };
  httpServer.on('upgrade', upgradeListener);

  wss.on('connection', (rawWs) => {
    const ws = rawWs as ClientSocket;
    ws.isAlive = true;
    ws.subscribedMatchId = null;
    ws.subscribedLobby = false;

    const authTimeout = setTimeout(() => {
      if (!ws.identity) {
        sendJson(ws, { type: 'error', code: 'UNAUTHORIZED', message: 'Authentication timed out.' });
        ws.close(4401, 'Unauthorized');
      }
    }, 10_000);
    authTimeout.unref?.();

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', async (rawData) => {
      let msg: WsInboundMessage;
      try {
        msg = JSON.parse(rawData.toString()) as WsInboundMessage;
      } catch {
        sendJson(ws, { type: 'error', code: 'INVALID_INPUT', message: 'Malformed JSON payload.' });
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;

      if (msg.type === 'ping') {
        sendJson(ws, { type: 'pong', serverNowMs: Date.now() });
        return;
      }

      if (msg.type === 'auth') {
        const token = typeof msg.token === 'string' ? msg.token : '';
        const identity = await verifyToken(token);
        if (!identity) {
          sendJson(ws, {
            type: 'auth:error',
            code: 'UNAUTHORIZED',
            message: 'Invalid or expired Firebase authentication token.',
          });
          ws.close(4401, 'Unauthorized');
          return;
        }
        clearTimeout(authTimeout);
        if (ws.identity?.uid && ws.identity.uid !== identity.uid) {
          removeSocketForUser(ws);
        }
        ws.identity = identity;
        const profile = store.ensurePlayer(identity);
        addSocketForUser(identity.uid, ws);

        const activeMatchId = store.getActiveMatchIdForUser(identity.uid);
        sendJson(ws, {
          type: 'auth:ok',
          publicId: profile.publicId,
          username: profile.username,
          avatarId: profile.avatarId,
          activeMatchId,
          queueStatus: store.getQueueStatus(identity.uid),
          serverNowMs: Date.now(),
        });
        return;
      }

      // Every subsequent event strictly requires a verified identity.
      if (!ws.identity) {
        sendJson(ws, {
          type: 'error',
          reqId: msg.reqId,
          code: 'UNAUTHORIZED',
          message: 'Please authenticate first.',
        });
        return;
      }

      const identity = ws.identity;
      const replyError = (reqId: string | undefined, code: string, message: string) => {
        sendJson(ws, { type: 'ack:error', reqId, code, message });
      };

      switch (msg.type) {
        case 'lobby:subscribe': {
          ws.subscribedLobby = true;
          sendJson(ws, {
            type: 'lobby:liveMatches',
            matches: store.listPublicLiveMatches(),
          });
          break;
        }
        case 'lobby:unsubscribe': {
          ws.subscribedLobby = false;
          break;
        }
        case 'match:create': {
          const result = store.createMatch(identity, {
            timeControlId: (msg.timeControlId ?? 'blitz_5_0') as TimeControlId,
            colorChoice: (msg.colorChoice ?? 'random') as ColorChoice,
            visibility: msg.visibility === 'public' ? 'public' : 'private',
          });
          if (!result.ok) {
            replyError(msg.reqId, result.code, result.message);
            return;
          }
          ws.subscribedMatchId = result.data.matchId;
          sendJson(ws, { type: 'ack:ok', reqId: msg.reqId, match: result.data });
          sendJson(ws, { type: 'match:snapshot', match: result.data });
          break;
        }
        case 'match:cancel': {
          const result = store.cancelWaitingMatch(identity.uid, msg.matchId ?? '');
          if (!result.ok) {
            replyError(msg.reqId, result.code, result.message);
            return;
          }
          ws.subscribedMatchId = null;
          sendJson(ws, { type: 'ack:ok', reqId: msg.reqId, cancelled: true });
          break;
        }
        case 'match:join': {
          const result = msg.code
            ? store.joinMatchByCode(identity, msg.code)
            : store.joinMatchById(identity, msg.matchId ?? '');
          if (!result.ok) {
            replyError(msg.reqId, result.code, result.message);
            return;
          }
          ws.subscribedMatchId = result.data.matchId;
          sendJson(ws, { type: 'ack:ok', reqId: msg.reqId, match: result.data });
          sendJson(ws, { type: 'match:snapshot', match: result.data });
          break;
        }
        case 'match:sync': {
          const requestedMatchId = msg.matchId ?? '';
          const result = store.getMatchSnapshot(requestedMatchId, identity.uid);
          if (!result.ok) {
            if (result.code === 'NOT_FOUND') {
              if (ws.subscribedMatchId === requestedMatchId) {
                ws.subscribedMatchId = null;
              }
              sendJson(ws, {
                type: 'match:notFound',
                matchId: requestedMatchId,
                message: result.message,
              });
            }
            replyError(msg.reqId, result.code, result.message);
            return;
          }
          ws.subscribedMatchId = result.data.matchId;
          sendJson(ws, { type: 'match:snapshot', match: result.data });
          break;
        }
        case 'match:move': {
          const result = store.submitMove(identity.uid, {
            matchId: msg.matchId ?? '',
            from: msg.from ?? '',
            to: msg.to ?? '',
            promotion: msg.promotion,
            expectedPly: msg.expectedPly,
            clientMoveId: msg.clientMoveId,
          });
          if (!result.ok) {
            replyError(msg.reqId, result.code, result.message);
            // Send latest authoritative state back on conflict/out-of-turn/illegal so board snaps cleanly.
            const latest = store.getMatchSnapshot(msg.matchId ?? '', identity.uid);
            if (latest.ok) {
              sendJson(ws, { type: 'match:snapshot', match: latest.data });
            }
            return;
          }
          sendJson(ws, { type: 'ack:ok', reqId: msg.reqId, match: result.data });
          break;
        }
        case 'match:offerDraw': {
          const result = store.offerDraw(identity.uid, msg.matchId ?? '');
          if (!result.ok) replyError(msg.reqId, result.code, result.message);
          else sendJson(ws, { type: 'ack:ok', reqId: msg.reqId });
          break;
        }
        case 'match:respondDraw': {
          const result = store.respondDraw(identity.uid, msg.matchId ?? '', Boolean(msg.accept));
          if (!result.ok) replyError(msg.reqId, result.code, result.message);
          else sendJson(ws, { type: 'ack:ok', reqId: msg.reqId });
          break;
        }
        case 'match:resign': {
          const result = store.resign(identity.uid, msg.matchId ?? '');
          if (!result.ok) replyError(msg.reqId, result.code, result.message);
          else sendJson(ws, { type: 'ack:ok', reqId: msg.reqId });
          break;
        }
        case 'match:rematch': {
          const result = store.proposeRematch(identity.uid, msg.matchId ?? '');
          if (!result.ok) replyError(msg.reqId, result.code, result.message);
          else {
            ws.subscribedMatchId = result.data.matchId;
            sendJson(ws, { type: 'ack:ok', reqId: msg.reqId, match: result.data });
          }
          break;
        }
        case 'queue:join': {
          const result = store.joinQueue(identity, (msg.timeControlId ?? 'blitz_5_0') as TimeControlId);
          if (!result.ok) replyError(msg.reqId, result.code, result.message);
          else sendJson(ws, { type: 'ack:ok', reqId: msg.reqId, status: result.data });
          break;
        }
        case 'queue:leave': {
          const status = store.leaveQueue(identity.uid);
          sendJson(ws, { type: 'ack:ok', reqId: msg.reqId, status });
          break;
        }
        case 'spectate:join': {
          if (ws.subscribedMatchId && ws.subscribedMatchId !== msg.matchId) {
            store.leaveSpectator(ws.subscribedMatchId, identity.uid);
          }
          const result = store.joinSpectator(msg.matchId ?? '', identity.uid);
          if (!result.ok) {
            replyError(msg.reqId, result.code, result.message);
            return;
          }
          ws.subscribedMatchId = result.data.matchId;
          sendJson(ws, { type: 'ack:ok', reqId: msg.reqId, match: result.data });
          sendJson(ws, { type: 'match:snapshot', match: result.data });
          break;
        }
        case 'spectate:leave': {
          if (ws.subscribedMatchId) {
            store.leaveSpectator(ws.subscribedMatchId, identity.uid);
            ws.subscribedMatchId = null;
          }
          sendJson(ws, { type: 'ack:ok', reqId: msg.reqId });
          break;
        }
        default: {
          replyError(msg.reqId, 'INVALID_INPUT', 'Unsupported multiplayer action.');
        }
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      removeSocketForUser(ws);
    });

    ws.on('error', () => {
      clearTimeout(authTimeout);
      removeSocketForUser(ws);
    });
  });

  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      const sock = client as ClientSocket;
      if (sock.isAlive === false) {
        sock.terminate();
        continue;
      }
      sock.isAlive = false;
      sock.ping();
    }
  }, 25_000);
  heartbeat.unref?.();

  return {
    wss,
    broadcastMatch,
    broadcastLobby,
    notifyMatchFound,
    notifyQueue,
    close: () => {
      clearInterval(heartbeat);
      httpServer.off('upgrade', upgradeListener);
      wss.close();
    },
  };
}
