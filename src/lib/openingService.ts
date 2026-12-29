import { Chess } from 'chess.js';
import type { EnrichedOpeningResponse, OpeningDefinition, OpeningVariation } from '../data/openings.types';

export async function fetchOpeningEnrichment(
  opening: OpeningDefinition,
  variation: OpeningVariation,
  signal?: AbortSignal,
): Promise<EnrichedOpeningResponse> {
  const response = await fetch('/api/openings/lesson', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      openingId: opening.id,
      openingName: opening.name,
      variationId: variation.id,
      variationName: variation.name,
      moves: variation.moves.map((m) => m.san),
    }),
  });

  if (!response.ok) {
    const errBody = await response.json().catch(() => null);
    const message =
      errBody && typeof errBody.error === 'string'
        ? errBody.error
        : 'Unable to load opening theory insights right now.';
    throw new Error(message);
  }

  const data = (await response.json()) as EnrichedOpeningResponse;

  // Double-check every returned common response on the client with chess.js too.
  const verifiedResponses = Array.isArray(data.commonResponses)
    ? data.commonResponses.filter((resp) => {
        if (!resp || typeof resp.afterMoveNumber !== 'number' || typeof resp.san !== 'string') {
          return false;
        }
        const check = new Chess();
        for (let i = 0; i < resp.afterMoveNumber && i < variation.moves.length; i++) {
          if (!check.move(variation.moves[i].san)) return false;
        }
        return check.turn() === 'b' && Boolean(check.move(resp.san));
      })
    : [];

  return {
    overview: typeof data.overview === 'string' ? data.overview : '',
    keyPlans: Array.isArray(data.keyPlans) ? data.keyPlans : [],
    explanations: Array.isArray(data.explanations) ? data.explanations : [],
    commonResponses: verifiedResponses,
  };
}
