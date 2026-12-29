import type { GameMoveReviewItem } from './stockfishBotEngine';
import { formatEvaluation } from './stockfishEngine';

export interface ReviewExplanationResult {
  summary: string;
  keyMomentNotes: {
    ply: number;
    explanation: string;
  }[];
}

export async function fetchGameReviewExplanation(
  params: {
    botName: string;
    botTargetRating: number;
    playerColor: 'w' | 'b';
    result: 'win' | 'loss' | 'draw';
    reason: string;
    whiteAccuracy: number;
    blackAccuracy: number;
    keyMoments: GameMoveReviewItem[];
  },
  signal?: AbortSignal,
): Promise<ReviewExplanationResult> {
  const response = await fetch('/api/bots/explain-review', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      botName: params.botName,
      botTargetRating: params.botTargetRating,
      playerColor: params.playerColor,
      result: params.result,
      reason: params.reason,
      whiteAccuracy: params.whiteAccuracy,
      blackAccuracy: params.blackAccuracy,
      keyMoments: params.keyMoments.slice(0, 6).map((m) => ({
        ply: m.ply,
        moveNumber: m.moveNumber,
        side: m.side,
        playedSan: m.san,
        bestMoveSan: m.bestMoveSan,
        classification: m.classification,
        cpLoss: m.cpLoss,
        evalBeforeText: formatEvaluation(m.evalBeforeCp, m.evalBeforeMate),
        evalAfterText: formatEvaluation(m.evalAfterCp, m.evalAfterMate),
        fenBefore: m.fenBefore,
      })),
    }),
  });

  if (!response.ok) {
    const errBody = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(errBody?.error || 'Could not generate review commentary right now.');
  }

  return (await response.json()) as ReviewExplanationResult;
}
