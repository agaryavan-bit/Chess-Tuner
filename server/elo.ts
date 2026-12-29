import type { PoolRatingState } from './mpTypes.ts';

export const DEFAULT_STARTING_RATING = 1200;
export const MIN_RATING = 100;
export const MAX_RATING = 3500;

export interface EloConfig {
  startingRating: number;
  provisionalGamesThreshold: number;
  provisionalK: number;
  standardK: number;
  highRatedThreshold: number;
  highRatedK: number;
}

export const DEFAULT_ELO_CONFIG: EloConfig = {
  startingRating: DEFAULT_STARTING_RATING,
  provisionalGamesThreshold: 30,
  provisionalK: 32,
  standardK: 24,
  highRatedThreshold: 2000,
  highRatedK: 16,
};

export function createInitialPoolRating(
  startingRating = DEFAULT_STARTING_RATING,
): PoolRatingState {
  return {
    rating: startingRating,
    games: 0,
    wins: 0,
    losses: 0,
    draws: 0,
  };
}

export function getKFactor(
  rating: number,
  gamesPlayed: number,
  config: EloConfig = DEFAULT_ELO_CONFIG,
): number {
  if (gamesPlayed < config.provisionalGamesThreshold) return config.provisionalK;
  if (rating >= config.highRatedThreshold) return config.highRatedK;
  return config.standardK;
}

export function expectedScore(ratingA: number, ratingB: number): number {
  return 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));
}

export interface EloMatchResult {
  whiteBefore: number;
  whiteAfter: number;
  whiteDelta: number;
  blackBefore: number;
  blackAfter: number;
  blackDelta: number;
}

/**
 * Pure Elo update applied strictly once per completed match.
 * winner: 'w' | 'b' | 'draw'
 */
export function computeEloUpdate(params: {
  whiteRating: number;
  whiteGames: number;
  blackRating: number;
  blackGames: number;
  winner: 'w' | 'b' | 'draw';
  config?: EloConfig;
}): EloMatchResult {
  const config = params.config ?? DEFAULT_ELO_CONFIG;
  const whiteExpected = expectedScore(params.whiteRating, params.blackRating);
  const blackExpected = 1 - whiteExpected;

  const whiteScore = params.winner === 'w' ? 1 : params.winner === 'draw' ? 0.5 : 0;
  const blackScore = 1 - whiteScore;

  const whiteK = getKFactor(params.whiteRating, params.whiteGames, config);
  const blackK = getKFactor(params.blackRating, params.blackGames, config);

  const rawWhiteDelta = Math.round(whiteK * (whiteScore - whiteExpected));
  const rawBlackDelta = Math.round(blackK * (blackScore - blackExpected));

  const whiteAfter = Math.max(MIN_RATING, Math.min(MAX_RATING, params.whiteRating + rawWhiteDelta));
  const blackAfter = Math.max(MIN_RATING, Math.min(MAX_RATING, params.blackRating + rawBlackDelta));

  return {
    whiteBefore: params.whiteRating,
    whiteAfter,
    whiteDelta: whiteAfter - params.whiteRating,
    blackBefore: params.blackRating,
    blackAfter,
    blackDelta: blackAfter - params.blackRating,
  };
}
