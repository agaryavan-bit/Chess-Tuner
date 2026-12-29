export interface EngineMoveExplanation {
  whyBest: string;
  opponentIdea: string;
  alternativeNote: string;
}

export async function fetchEngineMoveExplanation(
  params: {
    openingName: string;
    fen: string;
    sideToMove: 'w' | 'b';
    bestMoveSan: string;
    evaluationText: string;
    depth: number;
    pvSan: string[];
    alternatives: { san: string; evaluationText: string }[];
    lastMoveSan?: string;
  },
  signal?: AbortSignal,
): Promise<EngineMoveExplanation> {
  const response = await fetch('/api/openings/explain-move', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify(params),
  });

  if (!response.ok) {
    const errBody = await response.json().catch(() => null);
    const message =
      errBody && typeof errBody.error === 'string'
        ? errBody.error
        : 'Unable to load explanation for this recommendation.';
    throw new Error(message);
  }

  const data = (await response.json()) as Partial<EngineMoveExplanation>;
  return {
    whyBest: typeof data.whyBest === 'string' ? data.whyBest : '',
    opponentIdea: typeof data.opponentIdea === 'string' ? data.opponentIdea : '',
    alternativeNote: typeof data.alternativeNote === 'string' ? data.alternativeNote : '',
  };
}
