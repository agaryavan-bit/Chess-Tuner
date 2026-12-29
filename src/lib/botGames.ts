import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';

export type BotGameOutcome = 'win' | 'loss' | 'draw';
export type BotGameEndReason =
  | 'checkmate'
  | 'stalemate'
  | 'resignation'
  | 'timeout'
  | 'threefold'
  | 'fifty-move'
  | 'insufficient-material'
  | 'draw';

export interface SavedBotGame {
  userId: string;
  gameId: string;
  botId: string;
  botName: string;
  botTargetRating: number;
  playerColor: 'w' | 'b';
  result: BotGameOutcome;
  reason: BotGameEndReason;
  timeControlSec: number;
  durationSec: number;
  totalMoves: number;
  pgn: string;
  finalFen: string;
  createdAtMs?: number;
}

export async function saveBotGame(
  params: Omit<SavedBotGame, 'userId' | 'gameId' | 'createdAtMs'>,
): Promise<string | null> {
  const uid = auth.currentUser?.uid;
  if (!uid) return null;

  const gameId = `game-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const docPath = `users/${uid}/botGames/${gameId}`;

  const safePgn = params.pgn.slice(0, 8000);
  const safeFen = params.finalFen.slice(0, 140);
  const safeTotalMoves = Math.max(0, Math.min(600, Math.round(params.totalMoves)));
  const safeDurationSec = Math.max(0, Math.min(86400, Math.round(params.durationSec)));
  const safeTimeControl = Math.max(0, Math.min(7200, Math.round(params.timeControlSec)));
  const safeRating = Math.max(100, Math.min(3500, Math.round(params.botTargetRating)));

  try {
    await setDoc(doc(db, 'users', uid, 'botGames', gameId), {
      userId: uid,
      gameId,
      botId: params.botId,
      botName: params.botName.slice(0, 48),
      botTargetRating: safeRating,
      playerColor: params.playerColor,
      result: params.result,
      reason: params.reason,
      timeControlSec: safeTimeControl,
      durationSec: safeDurationSec,
      totalMoves: safeTotalMoves,
      pgn: safePgn,
      finalFen: safeFen,
      createdAt: serverTimestamp(),
    });
    return gameId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
    return null;
  }
}

export async function fetchUserBotGames(maxCount = 20): Promise<SavedBotGame[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];

  const collectionPath = `users/${uid}/botGames`;
  try {
    const q = query(
      collection(db, collectionPath),
      where('userId', '==', uid),
      limit(Math.max(1, Math.min(50, maxCount))),
    );
    const snapshot = await getDocs(q);
    const list: SavedBotGame[] = [];
    snapshot.forEach((docSnap) => {
      const d = docSnap.data();
      if (
        typeof d.gameId === 'string' &&
        typeof d.botId === 'string' &&
        typeof d.botName === 'string' &&
        typeof d.botTargetRating === 'number' &&
        (d.playerColor === 'w' || d.playerColor === 'b') &&
        (d.result === 'win' || d.result === 'loss' || d.result === 'draw') &&
        typeof d.reason === 'string' &&
        typeof d.pgn === 'string' &&
        typeof d.finalFen === 'string'
      ) {
        const ts = d.createdAt as { toMillis?: () => number } | undefined;
        list.push({
          userId: uid,
          gameId: d.gameId,
          botId: d.botId,
          botName: d.botName,
          botTargetRating: d.botTargetRating,
          playerColor: d.playerColor,
          result: d.result,
          reason: d.reason as BotGameEndReason,
          timeControlSec: typeof d.timeControlSec === 'number' ? d.timeControlSec : 0,
          durationSec: typeof d.durationSec === 'number' ? d.durationSec : 0,
          totalMoves: typeof d.totalMoves === 'number' ? d.totalMoves : 0,
          pgn: d.pgn,
          finalFen: d.finalFen,
          createdAtMs: ts?.toMillis ? ts.toMillis() : undefined,
        });
      }
    });
    list.sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0));
    return list;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, collectionPath);
    return [];
  }
}
