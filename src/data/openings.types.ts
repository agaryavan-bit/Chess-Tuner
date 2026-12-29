export type OpeningSide = 'white' | 'black';

export type OpeningFamily =
  | "King's Pawn"
  | 'Sicilian'
  | "Queen's Pawn"
  | 'Flank';

export interface OpeningMoveStep {
  /** Standard algebraic notation verified by chess.js (e.g., "e4", "Nf3", "O-O"). */
  san: string;
  /** Concise explanation of why this move is played and what it threatens/achieves. */
  explanation: string;
}

export interface OpeningVariation {
  id: string;
  name: string;
  isMainline: boolean;
  summary: string;
  keyPlans: string[];
  moves: OpeningMoveStep[];
}

export interface OpeningDefinition {
  id: string;
  number: number;
  name: string;
  side: OpeningSide;
  eco: string;
  family: OpeningFamily;
  summary: string;
  variations: OpeningVariation[];
}

export interface EnrichedOpeningResponse {
  overview: string;
  keyPlans: string[];
  explanations: { san: string; explanation: string }[];
  commonResponses: {
    afterMoveNumber: number;
    san: string;
    name: string;
    idea: string;
  }[];
}
