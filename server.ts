import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { Chess } from 'chess.js';
import { GoogleGenAI } from '@google/genai';
import { verifyFirebaseIdToken } from './server/authVerify.ts';
import type { AuthIdentity, ColorChoice, MatchVisibility, TimeControlId, TimePool } from './server/mpTypes.ts';
import { MultiplayerStore } from './server/multiplayerStore.ts';
import { attachMultiplayerWsServer, type AttachedWsServer } from './server/wsServer.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

const ai = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

interface LessonRequestBody {
  openingId?: string;
  openingName?: string;
  variationId?: string;
  variationName?: string;
  moves?: string[];
}

interface VerifiedCommonResponse {
  afterMoveNumber: number;
  san: string;
  name: string;
  idea: string;
}

interface LessonEnrichmentPayload {
  overview: string;
  keyPlans: string[];
  explanations: { san: string; explanation: string }[];
  commonResponses: VerifiedCommonResponse[];
}

// In-memory cache keyed by openingId:variationId so repeated opens are instantaneous.
const enrichmentCache = new Map<string, LessonEnrichmentPayload>();

interface ExplainMoveRequestBody {
  openingName?: string;
  fen?: string;
  sideToMove?: 'w' | 'b';
  bestMoveSan?: string;
  evaluationText?: string;
  depth?: number;
  pvSan?: string[];
  alternatives?: { san: string; evaluationText: string }[];
  lastMoveSan?: string;
}

interface ExplainMoveResponsePayload {
  whyBest: string;
  opponentIdea: string;
  alternativeNote: string;
}

const explainMoveCache = new Map<string, ExplainMoveResponsePayload>();

const EXPLAIN_MOVE_SCHEMA = {
  type: 'object',
  properties: {
    whyBest: {
      type: 'string',
      description: '2 crisp beginner-friendly sentences explaining why Stockfish 19 recommends this exact move.',
    },
    opponentIdea: {
      type: 'string',
      description: '1 concise sentence describing what the opponent may play next or what threat to watch for.',
    },
    alternativeNote: {
      type: 'string',
      description: '1 concise sentence comparing the runner-up alternative moves without inventing illegal moves.',
    },
  },
  required: ['whyBest', 'opponentIdea', 'alternativeNote'],
} as const;

const LESSON_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    overview: {
      type: 'string',
      description: 'Concise 1 to 2 sentence strategic summary of this opening variation.',
    },
    keyPlans: {
      type: 'array',
      items: { type: 'string' },
      description: '2 to 4 crisp, practical strategic plans for White.',
    },
    explanations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          san: { type: 'string' },
          explanation: { type: 'string' },
        },
        required: ['san', 'explanation'],
      },
      description: 'Ordered one-sentence instructive explanation for each move in the provided sequence.',
    },
    commonResponses: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          afterMoveNumber: { type: 'integer' },
          san: { type: 'string' },
          name: { type: 'string' },
          idea: { type: 'string' },
        },
        required: ['afterMoveNumber', 'san', 'name', 'idea'],
      },
      description:
        'Up to 3 established legal Black alternative responses at specific plies (1-based ply index BEFORE the Black move).',
    },
  },
  required: ['overview', 'keyPlans', 'explanations', 'commonResponses'],
} as const;

function verifyCommonResponses(
  moves: string[],
  candidates: unknown,
): VerifiedCommonResponse[] {
  if (!Array.isArray(candidates)) return [];

  const verified: VerifiedCommonResponse[] = [];
  for (const item of candidates) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const afterPly = typeof raw.afterMoveNumber === 'number' ? raw.afterMoveNumber : -1;
    const san = typeof raw.san === 'string' ? raw.san.trim() : '';
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    const idea = typeof raw.idea === 'string' ? raw.idea.trim() : '';

    if (!san || !name || !idea || afterPly < 1 || afterPly >= moves.length) continue;

    // Replay the exact verified opening sequence up to afterPly and confirm legality with chess.js.
    const board = new Chess();
    let validPrefix = true;
    for (let i = 0; i < afterPly; i++) {
      if (!board.move(moves[i])) {
        validPrefix = false;
        break;
      }
    }
    if (!validPrefix || board.turn() !== 'b') continue;

    const candidateMove = board.move(san);
    if (!candidateMove) continue;

    // Skip duplicating the exact main line Black move at this ply.
    if (candidateMove.san === moves[afterPly]) continue;

    verified.push({
      afterMoveNumber: afterPly,
      san: candidateMove.san,
      name: name.slice(0, 80),
      idea: idea.slice(0, 220),
    });

    if (verified.length >= 3) break;
  }
  return verified;
}

function validateInputMoves(moves: unknown): string[] | null {
  if (!Array.isArray(moves) || moves.length === 0 || moves.length > 40) return null;
  const chess = new Chess();
  const normalized: string[] = [];

  for (const move of moves) {
    if (typeof move !== 'string' || move.length > 12) return null;
    const played = chess.move(move.trim());
    if (!played) return null;
    normalized.push(played.san);
  }
  return normalized;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  // Trusted server-authoritative multiplayer store + WebSocket broadcaster
  let wsHub: AttachedWsServer | null = null;
  const mpStore = new MultiplayerStore({
    callbacks: {
      onMatchUpdated: (matchId) => wsHub?.broadcastMatch(matchId),
      onLobbyUpdated: () => wsHub?.broadcastLobby(),
      onMatchFound: (payload) => wsHub?.notifyMatchFound(payload),
      onQueueUpdated: (uid, status) => wsHub?.notifyQueue(uid, status),
    },
  });
  mpStore.startTimers();

  const requireMpAuth = async (req: Request, res: Response): Promise<AuthIdentity | null> => {
    const authHeader = req.headers.authorization ?? '';
    if (!authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required.' });
      return null;
    }
    const token = authHeader.slice(7).trim();
    const identity = await verifyFirebaseIdToken(token);
    if (!identity) {
      res.status(401).json({ error: 'Invalid or expired authentication token.' });
      return null;
    }
    mpStore.ensurePlayer(identity);
    return identity;
  };

  app.get('/api/mp/health', (_req: Request, res: Response) => {
    res.json({ ok: true, serverNowMs: Date.now() });
  });

  app.get('/api/mp/time-controls', (_req: Request, res: Response) => {
    res.json({ timeControls: mpStore.getTimeControls() });
  });

  app.get('/api/mp/me', async (req: Request, res: Response) => {
    const identity = await requireMpAuth(req, res);
    if (!identity) return;
    res.json({
      profile: mpStore.getPublicProfileByUid(identity.uid),
      activeMatchId: mpStore.getActiveMatchIdForUser(identity.uid),
      queueStatus: mpStore.getQueueStatus(identity.uid),
    });
  });

  app.delete('/api/mp/me', async (req: Request, res: Response) => {
    const identity = await requireMpAuth(req, res);
    if (!identity) return;
    const result = mpStore.deletePlayerData(identity.uid);
    res.json({ ok: true, deleted: result.deleted });
  });

  app.patch('/api/mp/profile', async (req: Request, res: Response) => {
    const identity = await requireMpAuth(req, res);
    if (!identity) return;
    const body = (req.body ?? {}) as { username?: unknown; avatarId?: unknown };
    const result = mpStore.updatePlayerProfile(identity.uid, {
      username: typeof body.username === 'string' ? body.username : undefined,
      avatarId: typeof body.avatarId === 'string' ? body.avatarId : undefined,
    });
    if (!result.ok) {
      res.status(result.code === 'RATE_LIMITED' ? 429 : 400).json({ error: result.message });
      return;
    }
    res.json({ profile: result.data });
  });

  app.get('/api/mp/profile/:publicId', async (req: Request, res: Response) => {
    const identity = await requireMpAuth(req, res);
    if (!identity) return;
    const publicId = String(req.params.publicId ?? '').trim();
    if (!/^p_[a-f0-9]{12}$/.test(publicId)) {
      res.status(400).json({ error: 'Invalid player profile identifier.' });
      return;
    }
    const profile = mpStore.getPublicProfileByPublicId(publicId);
    if (!profile) {
      res.status(404).json({ error: 'Player profile not found.' });
      return;
    }
    res.json({ profile });
  });

  app.get('/api/mp/live-games', async (req: Request, res: Response) => {
    const identity = await requireMpAuth(req, res);
    if (!identity) return;
    res.json({ matches: mpStore.listPublicLiveMatches() });
  });

  app.get('/api/mp/leaderboard', async (req: Request, res: Response) => {
    const identity = await requireMpAuth(req, res);
    if (!identity) return;
    const poolRaw = String(req.query.pool ?? 'blitz');
    const pool: TimePool = ['bullet', 'blitz', 'rapid', 'unlimited'].includes(poolRaw)
      ? (poolRaw as TimePool)
      : 'blitz';
    const timeframeRaw = String(req.query.timeframe ?? 'all');
    const timeframe =
      timeframeRaw === 'weekly' || timeframeRaw === 'monthly' ? timeframeRaw : 'all';
    const page = Number(req.query.page ?? 1) || 1;
    const pageSize = Number(req.query.pageSize ?? 20) || 20;
    res.json(
      mpStore.getLeaderboard({
        pool,
        timeframe,
        page,
        pageSize,
        viewerUid: identity.uid,
      }),
    );
  });

  app.get('/api/mp/my-games', async (req: Request, res: Response) => {
    const identity = await requireMpAuth(req, res);
    if (!identity) return;
    res.json({ matches: mpStore.getMyCompletedMatches(identity.uid) });
  });

  app.get('/api/mp/games/:matchId', async (req: Request, res: Response) => {
    const identity = await requireMpAuth(req, res);
    if (!identity) return;
    const result = mpStore.getCompletedMatchForReplay(String(req.params.matchId ?? ''), identity.uid);
    if (!result.ok) {
      res.status(result.code === 'FORBIDDEN' ? 403 : 404).json({ error: result.message });
      return;
    }
    res.json({ match: result.data });
  });

  app.get('/api/mp/active-match/:matchId', async (req: Request, res: Response) => {
    const identity = await requireMpAuth(req, res);
    if (!identity) return;
    const result = mpStore.getMatchSnapshot(String(req.params.matchId ?? ''), identity.uid);
    if (!result.ok) {
      res.status(result.code === 'FORBIDDEN' ? 403 : 404).json({ error: result.message });
      return;
    }
    res.json({ match: result.data });
  });

  app.post('/api/mp/matches', async (req: Request, res: Response) => {
    const identity = await requireMpAuth(req, res);
    if (!identity) return;
    const body = (req.body ?? {}) as {
      timeControlId?: TimeControlId;
      colorChoice?: ColorChoice;
      visibility?: MatchVisibility;
    };
    const result = mpStore.createMatch(identity, {
      timeControlId: (body.timeControlId ?? 'blitz_5_0') as TimeControlId,
      colorChoice: (body.colorChoice ?? 'random') as ColorChoice,
      visibility: body.visibility === 'public' ? 'public' : 'private',
    });
    if (!result.ok) {
      res.status(result.code === 'RATE_LIMITED' ? 429 : 400).json({ error: result.message, code: result.code });
      return;
    }
    res.json({ match: result.data });
  });

  app.post('/api/mp/matches/join-code', async (req: Request, res: Response) => {
    const identity = await requireMpAuth(req, res);
    if (!identity) return;
    const body = (req.body ?? {}) as { code?: unknown };
    const code = typeof body.code === 'string' ? body.code : '';
    const result = mpStore.joinMatchByCode(identity, code);
    if (!result.ok) {
      const status =
        result.code === 'NOT_FOUND'
          ? 404
          : result.code === 'RATE_LIMITED'
            ? 429
            : result.code === 'CONFLICT' || result.code === 'ALREADY_IN_MATCH'
              ? 409
              : 400;
      res.status(status).json({ error: result.message, code: result.code });
      return;
    }
    res.json({ match: result.data });
  });

  app.post('/api/openings/lesson', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as LessonRequestBody;
    const openingId = typeof body.openingId === 'string' ? body.openingId.trim() : '';
    const openingName = typeof body.openingName === 'string' ? body.openingName.trim() : '';
    const variationId = typeof body.variationId === 'string' ? body.variationId.trim() : '';
    const variationName = typeof body.variationName === 'string' ? body.variationName.trim() : '';

    if (
      !openingId ||
      !openingName ||
      !variationId ||
      !variationName ||
      openingName.length > 100 ||
      variationName.length > 120
    ) {
      res.status(400).json({ error: 'Invalid opening lesson request.' });
      return;
    }

    const verifiedMoves = validateInputMoves(body.moves);
    if (!verifiedMoves) {
      res.status(400).json({ error: 'Opening move sequence failed legality verification.' });
      return;
    }

    const cacheKey = `${openingId}:${variationId}`;
    const cached = enrichmentCache.get(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    if (!ai) {
      res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
      return;
    }

    const numberedMoves = verifiedMoves
      .map((san, idx) => (idx % 2 === 0 ? `${Math.floor(idx / 2) + 1}.${san}` : san))
      .join(' ');

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction: [
          'You are a concise, authoritative chess opening coach referencing established opening theory.',
          'Never invent illegal moves or alter the provided move order.',
          'Every explanation must be crisp (1 sentence, under 26 words), practical, and focused on why the move is played.',
          'For commonResponses, supply 2 to 3 established legal Black deviations where afterMoveNumber is the 1-based ply count right before Black responds (so afterMoveNumber must be an odd integer).',
          'Return strictly valid JSON matching the requested schema.',
        ].join(' '),
        input: [
          `Opening: ${openingName}`,
          `Variation: ${variationName}`,
          `Verified move sequence (${verifiedMoves.length} plies): ${numberedMoves}`,
          `Ordered SAN array: ${JSON.stringify(verifiedMoves)}`,
          'Produce the overview, 3 keyPlans for White, explanations array with the exact same length and SAN order as the array above, and up to 3 commonResponses.',
        ].join('\n'),
        generation_config: {
          thinking_level: 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: LESSON_RESPONSE_SCHEMA,
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'No opening guidance returned by Gemini.' });
        return;
      }

      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      const overview = typeof parsed.overview === 'string' ? parsed.overview.trim().slice(0, 360) : '';
      const keyPlans = Array.isArray(parsed.keyPlans)
        ? parsed.keyPlans
            .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
            .map((p) => p.trim().slice(0, 140))
            .slice(0, 4)
        : [];

      const rawExplanations = Array.isArray(parsed.explanations) ? parsed.explanations : [];
      const explanations = verifiedMoves.map((san, idx) => {
        const entry = rawExplanations[idx] as Record<string, unknown> | undefined;
        const text =
          entry && typeof entry.explanation === 'string'
            ? entry.explanation.trim().slice(0, 220)
            : '';
        return { san, explanation: text };
      });

      const commonResponses = verifyCommonResponses(verifiedMoves, parsed.commonResponses);

      const payload: LessonEnrichmentPayload = {
        overview,
        keyPlans,
        explanations,
        commonResponses,
      };

      enrichmentCache.set(cacheKey, payload);
      res.json(payload);
    } catch (error) {
      console.error('Gemini opening lesson enrichment error:', error);
      res.status(502).json({ error: 'Failed to load live opening theory insights.' });
    }
  });

  app.post('/api/openings/explain-move', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as ExplainMoveRequestBody;
    const fen = typeof body.fen === 'string' ? body.fen.trim() : '';
    const bestMoveSan = typeof body.bestMoveSan === 'string' ? body.bestMoveSan.trim() : '';
    const openingName = typeof body.openingName === 'string' ? body.openingName.trim().slice(0, 100) : 'Chess Position';
    const evaluationText = typeof body.evaluationText === 'string' ? body.evaluationText.trim().slice(0, 24) : '0.00';
    const lastMoveSan = typeof body.lastMoveSan === 'string' ? body.lastMoveSan.trim().slice(0, 12) : '';
    const depth = typeof body.depth === 'number' && Number.isFinite(body.depth) ? Math.round(body.depth) : 18;

    if (!fen || !bestMoveSan || fen.length > 140 || bestMoveSan.length > 12) {
      res.status(400).json({ error: 'Invalid position or move for explanation.' });
      return;
    }

    // Verify FEN and Stockfish's recommended move strictly with chess.js.
    const chess = new Chess();
    try {
      chess.load(fen);
    } catch {
      res.status(400).json({ error: 'Invalid FEN provided.' });
      return;
    }

    const verifiedMove = chess.move(bestMoveSan);
    if (!verifiedMove) {
      res.status(400).json({ error: 'Recommended move is not legal in the current position.' });
      return;
    }

    const sideLabel = verifiedMove.color === 'w' ? 'White' : 'Black';
    const cacheKey = `${fen}:${verifiedMove.san}:${evaluationText}`;
    const cached = explainMoveCache.get(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    if (!ai) {
      res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
      return;
    }

    const pvSan = Array.isArray(body.pvSan)
      ? body.pvSan.filter((s): s is string => typeof s === 'string').slice(0, 8)
      : [];
    const alternatives = Array.isArray(body.alternatives)
      ? body.alternatives
          .filter(
            (a): a is { san: string; evaluationText: string } =>
              Boolean(a) && typeof a.san === 'string' && typeof a.evaluationText === 'string',
          )
          .slice(0, 3)
      : [];

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction: [
          'You are a concise, clear chess coach explaining an ACTUAL Stockfish 19 engine recommendation.',
          'Never contradict, replace, or invent a different best move than the exact move supplied.',
          'Explain tactical and positional ideas in plain, beginner-friendly language.',
          'Return strictly valid JSON matching the requested schema.',
        ].join(' '),
        input: [
          `Opening context: ${openingName}`,
          `FEN: ${fen}`,
          `Side to move: ${sideLabel}`,
          lastMoveSan ? `Previous move just played: ${lastMoveSan}` : null,
          `Stockfish 19 recommended best move (depth ${depth}): ${verifiedMove.san}`,
          `Evaluation (White perspective): ${evaluationText}`,
          pvSan.length > 0 ? `Engine principal variation: ${pvSan.join(' ')}` : null,
          alternatives.length > 0
            ? `Other top candidate moves: ${alternatives.map((a) => `${a.san} (${a.evaluationText})`).join(', ')}`
            : null,
          'Explain why Stockfish 19 favors this exact move, what the opponent may play next, and briefly how it compares to the alternatives.',
        ]
          .filter(Boolean)
          .join('\n'),
        generation_config: {
          thinking_level: 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: EXPLAIN_MOVE_SCHEMA,
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'No explanation returned by Gemini.' });
        return;
      }

      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      const payload: ExplainMoveResponsePayload = {
        whyBest: typeof parsed.whyBest === 'string' ? parsed.whyBest.trim().slice(0, 420) : '',
        opponentIdea:
          typeof parsed.opponentIdea === 'string' ? parsed.opponentIdea.trim().slice(0, 260) : '',
        alternativeNote:
          typeof parsed.alternativeNote === 'string'
            ? parsed.alternativeNote.trim().slice(0, 260)
            : '',
      };

      explainMoveCache.set(cacheKey, payload);
      res.json(payload);
    } catch (error) {
      console.error('Gemini explain-move error:', error);
      res.status(502).json({ error: 'Unable to explain the engine recommendation right now.' });
    }
  });

  const REVIEW_EXPLAIN_SCHEMA = {
    type: 'object',
    properties: {
      summary: {
        type: 'string',
        description: '2 crisp, encouraging sentences summarizing how the game unfolded based strictly on the Stockfish findings provided.',
      },
      keyMomentNotes: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            ply: { type: 'integer' },
            explanation: {
              type: 'string',
              description: '1 to 2 clear, beginner-friendly sentences explaining why Stockfish flagged this played move and why the suggested best move was stronger.',
            },
          },
          required: ['ply', 'explanation'],
        },
      },
    },
    required: ['summary', 'keyMomentNotes'],
  } as const;

  app.post('/api/bots/explain-review', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as {
      botName?: string;
      botTargetRating?: number;
      playerColor?: 'w' | 'b';
      result?: 'win' | 'loss' | 'draw';
      reason?: string;
      whiteAccuracy?: number;
      blackAccuracy?: number;
      keyMoments?: {
        ply?: number;
        moveNumber?: number;
        side?: 'w' | 'b';
        playedSan?: string;
        bestMoveSan?: string;
        classification?: string;
        cpLoss?: number;
        evalBeforeText?: string;
        evalAfterText?: string;
        fenBefore?: string;
      }[];
    };

    if (!ai) {
      res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
      return;
    }

    const botName = typeof body.botName === 'string' ? body.botName.trim().slice(0, 48) : 'Bot';
    const botRating = typeof body.botTargetRating === 'number' ? Math.round(body.botTargetRating) : 1000;
    const playerLabel = body.playerColor === 'b' ? 'Black' : 'White';
    const resultLabel = body.result === 'win' ? 'Win' : body.result === 'loss' ? 'Loss' : 'Draw';
    const reasonLabel = typeof body.reason === 'string' ? body.reason.slice(0, 40) : 'game over';
    const rawMoments = Array.isArray(body.keyMoments) ? body.keyMoments.slice(0, 6) : [];

    // Verify each key moment's played and best moves strictly with chess.js.
    const verifiedMoments: {
      ply: number;
      moveNumber: number;
      side: string;
      playedSan: string;
      bestMoveSan: string;
      classification: string;
      cpLoss: number;
      evalBeforeText: string;
      evalAfterText: string;
    }[] = [];

    for (const m of rawMoments) {
      if (
        typeof m.ply !== 'number' ||
        typeof m.moveNumber !== 'number' ||
        typeof m.playedSan !== 'string' ||
        typeof m.bestMoveSan !== 'string' ||
        typeof m.fenBefore !== 'string'
      ) {
        continue;
      }
      try {
        const c1 = new Chess(m.fenBefore);
        const c2 = new Chess(m.fenBefore);
        const played = c1.move(m.playedSan);
        const best = c2.move(m.bestMoveSan);
        if (!played || !best) continue;
        verifiedMoments.push({
          ply: Math.round(m.ply),
          moveNumber: Math.round(m.moveNumber),
          side: m.side === 'b' ? 'Black' : 'White',
          playedSan: played.san,
          bestMoveSan: best.san,
          classification: typeof m.classification === 'string' ? m.classification.slice(0, 20) : 'mistake',
          cpLoss: typeof m.cpLoss === 'number' ? Math.round(m.cpLoss) : 0,
          evalBeforeText: typeof m.evalBeforeText === 'string' ? m.evalBeforeText.slice(0, 16) : '0.00',
          evalAfterText: typeof m.evalAfterText === 'string' ? m.evalAfterText.slice(0, 16) : '0.00',
        });
      } catch {
        continue;
      }
    }

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction: [
          'You are a supportive, concise chess coach explaining ACTUAL Stockfish 19 post-game analysis findings.',
          'Moves may be classified as brilliant, great, tricky, inaccuracy, mistake, or blunder based strictly on Stockfish 19 MultiPV=2 analysis.',
          'Never invent evaluations, never override Stockfish evaluations, and never suggest moves outside the provided bestMoveSan.',
          'Use clear, plain English suitable for improving club players. Praise brilliant/great/tricky shots and gently clarify errors.',
          'Return strictly valid JSON matching the requested schema.',
        ].join(' '),
        input: [
          `Opponent: ${botName} (approximate target ${botRating})`,
          `User played: ${playerLabel} · Result: ${resultLabel} (${reasonLabel})`,
          `Accuracy — White: ${Math.round(body.whiteAccuracy ?? 0)}%, Black: ${Math.round(body.blackAccuracy ?? 0)}%`,
          verifiedMoments.length > 0
            ? `Stockfish 19 key moments:\n${verifiedMoments
                .map(
                  (m) =>
                    `- ply ${m.ply} (Move ${m.moveNumber} ${m.side}): played ${m.playedSan} [${m.classification}, -${(m.cpLoss / 100).toFixed(2)}]. Stockfish top move: ${m.bestMoveSan}. Eval shifted ${m.evalBeforeText} -> ${m.evalAfterText}.`,
                )
                .join('\n')}`
            : 'No major blunders, mistakes, or tactical sacrifices were flagged by Stockfish 19.',
          'Write a brief summary and one short note for each flagged ply in keyMomentNotes.',
        ].join('\n\n'),
        generation_config: {
          thinking_level: 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: REVIEW_EXPLAIN_SCHEMA,
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'No commentary returned by Gemini.' });
        return;
      }
      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      const summary = typeof parsed.summary === 'string' ? parsed.summary.trim().slice(0, 420) : '';
      const validPlies = new Set(verifiedMoments.map((m) => m.ply));
      const keyMomentNotes = Array.isArray(parsed.keyMomentNotes)
        ? parsed.keyMomentNotes
            .filter(
              (n): n is { ply: number; explanation: string } =>
                Boolean(n) &&
                typeof (n as Record<string, unknown>).ply === 'number' &&
                validPlies.has((n as Record<string, unknown>).ply as number) &&
                typeof (n as Record<string, unknown>).explanation === 'string',
            )
            .map((n) => ({
              ply: Math.round(n.ply),
              explanation: n.explanation.trim().slice(0, 320),
            }))
        : [];

      res.json({ summary, keyMomentNotes });
    } catch (error) {
      console.error('Gemini bot review explanation error:', error);
      res.status(502).json({ error: 'Could not generate review commentary right now.' });
    }
  });

  // Ensure Stockfish WebAssembly binaries always carry the correct MIME type.
  app.use((req, res, next) => {
    if (req.path.endsWith('.wasm')) {
      res.setHeader('Content-Type', 'application/wasm');
    }
    next();
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexPath = path.join(distDir, 'index.html');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const httpServer = http.createServer(app);
  wsHub = attachMultiplayerWsServer(httpServer, mpStore, verifyFirebaseIdToken);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Chess Tuner server listening on http://localhost:${PORT}`);
  });

  const shutdown = () => {
    mpStore.stopTimers();
    wsHub?.close();
    httpServer.close(() => process.exit(0));
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
