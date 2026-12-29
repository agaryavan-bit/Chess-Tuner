export type BotDifficultyTier =
  | 'Beginner'
  | 'Novice'
  | 'Intermediate'
  | 'Advanced'
  | 'Master';

export type BotPersonalityStyle =
  | 'erratic-beginner'
  | 'cautious-simple'
  | 'balanced-casual'
  | 'developing-tactical'
  | 'tactical-hunter'
  | 'positional-planner'
  | 'aggressive-attacker'
  | 'well-rounded-expert'
  | 'strategic-master'
  | 'grandmaster-precise';

export interface BotEngineConfig {
  /** Stockfish 19 Skill Level (0–20). Used when useUciElo is false. */
  skillLevel: number;
  /** Whether to enable native Stockfish 19 UCI_LimitStrength / UCI_Elo. */
  useUciElo: boolean;
  /** Native UCI_Elo value (valid range in Stockfish 19 Lite: 1320–3190). */
  uciElo: number;
  /** Search depth sent to `go depth`. */
  depth: number;
  /** Optional movetime cap in milliseconds sent to `go movetime`. */
  moveTimeMs: number;
  /** Number of MultiPV candidate lines inspected for calibrated selection. */
  multiPv: number;
  /**
   * Maximum allowed centipawn drop from the best candidate during
   * normal calibrated move picking (prevents absurd illegal/random behavior).
   */
  normalMaxCpLoss: number;
  /** Probability (0–1) of picking a softer inaccuracy/mistake line (lower bots). */
  mistakeChance: number;
  /** Max centipawn loss when a calibrated mistake occurs. */
  mistakeMaxCpLoss: number;
  /**
   * Tight centipawn band inside which personality tie-breaking applies
   * (prevents personality bias from causing blunders on strong bots).
   */
  personalityToleranceCp: number;
  /** Simulated thinking delay bounds in ms (engine runs immediately in background). */
  thinkTimeMinMs: number;
  thinkTimeMaxMs: number;
}

export interface BotCategoryMeta {
  tier: BotDifficultyTier;
  avatarSrc: string;
  accentHex: string;
  personalityTitle: string;
  personalitySummary: string;
  tagline: string;
  traits: [string, string, string];
  ratingRangeLabel: string;
}

export const BOT_CATEGORIES_ORDER: BotDifficultyTier[] = [
  'Beginner',
  'Novice',
  'Intermediate',
  'Advanced',
  'Master',
];

export const BOT_CATEGORY_META: Record<BotDifficultyTier, BotCategoryMeta> = {
  Beginner: {
    tier: 'Beginner',
    avatarSrc: '/src/assets/images/bot_cat_beginner_1798549869488.jpg',
    accentHex: '#a3b18a',
    personalityTitle: 'Curious Apprentice',
    personalitySummary:
      'Warm, easygoing, and still learning piece safety. Plays relaxed moves and welcomes creative play.',
    tagline: '“Every great player started with their first move.”',
    traits: ['Friendly', 'Cautious', 'Learning'],
    ratingRangeLabel: '400 – 600',
  },
  Novice: {
    tier: 'Novice',
    avatarSrc: '/src/assets/images/bot_cat_novice_1798549870316.jpg',
    accentHex: '#38bdf8',
    personalityTitle: 'Eager Competitor',
    personalitySummary:
      'Upbeat and lively on open files and forks. Punishes hanging pieces while keeping games dynamic.',
    tagline: '“Open lines, active pieces, let’s have a real game.”',
    traits: ['Energetic', 'Curious', 'Active'],
    ratingRangeLabel: '800 – 1000',
  },
  Intermediate: {
    tier: 'Intermediate',
    avatarSrc: '/src/assets/images/bot_cat_intermediate_1798549870840.jpg',
    accentHex: '#f59e0b',
    personalityTitle: 'Sharp Sentinel',
    personalitySummary:
      'Fierce, opportunistic, and hungry for initiative. Hunts checks, pressure, and tactical breakthroughs.',
    tagline: '“Spot the weakness, seize the tempo, never let go.”',
    traits: ['Opportunistic', 'Focused', 'Aggressive'],
    ratingRangeLabel: '1200 – 1600',
  },
  Advanced: {
    tier: 'Advanced',
    avatarSrc: '/src/assets/images/bot_cat_advanced_1798549871778.jpg',
    accentHex: '#818cf8',
    personalityTitle: 'Composed Analyst',
    personalitySummary:
      'Disciplined and methodical. Guards structure, calculates deeply, and defends tough positions calmly.',
    tagline: '“Patience wins more games than risky fireworks.”',
    traits: ['Disciplined', 'Methodical', 'Resilient'],
    ratingRangeLabel: '1800',
  },
  Master: {
    tier: 'Master',
    avatarSrc: '/src/assets/images/bot_cat_master_1798549870789.jpg',
    accentHex: '#e2e8f0',
    personalityTitle: 'Stoic Sovereign',
    personalitySummary:
      'Calm, exact, and relentless. Combines deep positional vision with razor-sharp endgame conversion.',
    tagline: '“One small concession is all it takes.”',
    traits: ['Exact', 'Relentless', 'Endgame master'],
    ratingRangeLabel: '2200 – 2600',
  },
};

export interface ChessBotProfile {
  id: string;
  order: number;
  name: string;
  /** Exact calibrated bot rating. */
  targetRating: number;
  difficulty: BotDifficultyTier;
  personalityLabel: string;
  style: BotPersonalityStyle;
  description: string;
  /** Subtle neutral/accent tint for the Liquid Glass portrait frame. */
  accentHex: string;
  engine: BotEngineConfig;
}

/**
 * 10 original Chess Tuner bots powered by Stockfish 19 Lite WASM,
 * organized into 5 distinct categories with dedicated avatars and personalities.
 */
export const CHESS_BOTS: ChessBotProfile[] = [
  {
    id: 'rookie',
    order: 1,
    name: 'Rookie',
    targetRating: 400,
    difficulty: 'Beginner',
    personalityLabel: 'Frequent mistakes',
    style: 'erratic-beginner',
    description:
      'Just learning piece coordination. Plays quickly, overlooks hanging pieces, and leaves tactical chances open.',
    accentHex: '#94a3b8',
    engine: {
      skillLevel: 0,
      useUciElo: false,
      uciElo: 1320,
      depth: 1,
      moveTimeMs: 120,
      multiPv: 8,
      normalMaxCpLoss: 260,
      mistakeChance: 0.42,
      mistakeMaxCpLoss: 520,
      personalityToleranceCp: 140,
      thinkTimeMinMs: 360,
      thinkTimeMaxMs: 680,
    },
  },
  {
    id: 'learner',
    order: 2,
    name: 'Learner',
    targetRating: 600,
    difficulty: 'Beginner',
    personalityLabel: 'Simple and cautious',
    style: 'cautious-simple',
    description:
      'Prefers calm pawn moves and basic safety over risk. Avoids wild sacrifices but still misses simple attacks.',
    accentHex: '#a3b18a',
    engine: {
      skillLevel: 1,
      useUciElo: false,
      uciElo: 1320,
      depth: 2,
      moveTimeMs: 160,
      multiPv: 7,
      normalMaxCpLoss: 170,
      mistakeChance: 0.3,
      mistakeMaxCpLoss: 360,
      personalityToleranceCp: 90,
      thinkTimeMinMs: 420,
      thinkTimeMaxMs: 780,
    },
  },
  {
    id: 'casual',
    order: 3,
    name: 'Casual',
    targetRating: 800,
    difficulty: 'Novice',
    personalityLabel: 'Balanced and friendly',
    style: 'balanced-casual',
    description:
      'Plays sensible opening moves and captures loose pieces, yet occasionally overlooks forks and two-move tactics.',
    accentHex: '#7dd3fc',
    engine: {
      skillLevel: 2,
      useUciElo: false,
      uciElo: 1320,
      depth: 3,
      moveTimeMs: 220,
      multiPv: 6,
      normalMaxCpLoss: 115,
      mistakeChance: 0.22,
      mistakeMaxCpLoss: 250,
      personalityToleranceCp: 70,
      thinkTimeMinMs: 500,
      thinkTimeMaxMs: 920,
    },
  },
  {
    id: 'challenger',
    order: 4,
    name: 'Challenger',
    targetRating: 1000,
    difficulty: 'Novice',
    personalityLabel: 'Developing tactics',
    style: 'developing-tactical',
    description:
      'Knows core principles and spots basic pins and skewers. Punishes blunders while still leaving room to outplay.',
    accentHex: '#38bdf8',
    engine: {
      skillLevel: 4,
      useUciElo: false,
      uciElo: 1320,
      depth: 4,
      moveTimeMs: 300,
      multiPv: 5,
      normalMaxCpLoss: 85,
      mistakeChance: 0.14,
      mistakeMaxCpLoss: 190,
      personalityToleranceCp: 55,
      thinkTimeMinMs: 600,
      thinkTimeMaxMs: 1100,
    },
  },
  {
    id: 'tactician',
    order: 5,
    name: 'Tactician',
    targetRating: 1200,
    difficulty: 'Intermediate',
    personalityLabel: 'Tactical opportunist',
    style: 'tactical-hunter',
    description:
      'Actively hunts checks, captures, and forcing combinations. Thrives in open positions and sharp skirmishes.',
    accentHex: '#f59e0b',
    engine: {
      skillLevel: 6,
      useUciElo: false,
      uciElo: 1320,
      depth: 6,
      moveTimeMs: 420,
      multiPv: 5,
      normalMaxCpLoss: 55,
      mistakeChance: 0.08,
      mistakeMaxCpLoss: 140,
      personalityToleranceCp: 75,
      thinkTimeMinMs: 700,
      thinkTimeMaxMs: 1250,
    },
  },
  {
    id: 'strategist',
    order: 6,
    name: 'Strategist',
    targetRating: 1400,
    difficulty: 'Intermediate',
    personalityLabel: 'Positional planner',
    style: 'positional-planner',
    description:
      'Prioritizes healthy pawn structures, king safety, and steady piece improvement over hasty attacks.',
    accentHex: '#34d399',
    engine: {
      skillLevel: 9,
      useUciElo: true,
      uciElo: 1400,
      depth: 8,
      moveTimeMs: 550,
      multiPv: 4,
      normalMaxCpLoss: 40,
      mistakeChance: 0.04,
      mistakeMaxCpLoss: 100,
      personalityToleranceCp: 45,
      thinkTimeMinMs: 820,
      thinkTimeMaxMs: 1450,
    },
  },
  {
    id: 'aggressor',
    order: 7,
    name: 'Aggressor',
    targetRating: 1600,
    difficulty: 'Intermediate',
    personalityLabel: 'Attacking and bold',
    style: 'aggressive-attacker',
    description:
      'Pushes relentlessly toward the enemy king. Favors active pieces, open files, and energetic tactical pressure.',
    accentHex: '#fb7185',
    engine: {
      skillLevel: 12,
      useUciElo: true,
      uciElo: 1600,
      depth: 9,
      moveTimeMs: 700,
      multiPv: 4,
      normalMaxCpLoss: 35,
      mistakeChance: 0.03,
      mistakeMaxCpLoss: 85,
      personalityToleranceCp: 58,
      thinkTimeMinMs: 880,
      thinkTimeMaxMs: 1550,
    },
  },
  {
    id: 'expert',
    order: 8,
    name: 'Expert',
    targetRating: 1800,
    difficulty: 'Advanced',
    personalityLabel: 'Tactical and positional',
    style: 'well-rounded-expert',
    description:
      'Combines disciplined positional play with sharp calculation. Rarely drops material and defends stubbornly.',
    accentHex: '#818cf8',
    engine: {
      skillLevel: 15,
      useUciElo: true,
      uciElo: 1800,
      depth: 11,
      moveTimeMs: 900,
      multiPv: 3,
      normalMaxCpLoss: 22,
      mistakeChance: 0.015,
      mistakeMaxCpLoss: 55,
      personalityToleranceCp: 24,
      thinkTimeMinMs: 980,
      thinkTimeMaxMs: 1700,
    },
  },
  {
    id: 'master',
    order: 9,
    name: 'Master',
    targetRating: 2200,
    difficulty: 'Master',
    personalityLabel: 'Strategic precision',
    style: 'strategic-master',
    description:
      'Deep strategic vision and ruthless endgame technique. Converts small edges methodically under pressure.',
    accentHex: '#c084fc',
    engine: {
      skillLevel: 18,
      useUciElo: true,
      uciElo: 2200,
      depth: 13,
      moveTimeMs: 1200,
      multiPv: 3,
      normalMaxCpLoss: 12,
      mistakeChance: 0,
      mistakeMaxCpLoss: 0,
      personalityToleranceCp: 16,
      thinkTimeMinMs: 1150,
      thinkTimeMaxMs: 1950,
    },
  },
  {
    id: 'grandmaster',
    order: 10,
    name: 'Grandmaster',
    targetRating: 2600,
    difficulty: 'Master',
    personalityLabel: 'Exact and relentless',
    style: 'grandmaster-precise',
    description:
      'Near-flawless tactical defense and precise long-range planning. Demands your highest concentration every move.',
    accentHex: '#f8fafc',
    engine: {
      skillLevel: 20,
      useUciElo: true,
      uciElo: 2600,
      depth: 15,
      moveTimeMs: 1600,
      multiPv: 2,
      normalMaxCpLoss: 5,
      mistakeChance: 0,
      mistakeMaxCpLoss: 0,
      personalityToleranceCp: 8,
      thinkTimeMinMs: 1250,
      thinkTimeMaxMs: 2200,
    },
  },
];

export const BOT_TIME_CONTROLS: { label: string; seconds: number; description: string }[] = [
  { label: '1 min', seconds: 60, description: 'Bullet' },
  { label: '3 min', seconds: 180, description: 'Blitz' },
  { label: '5 min', seconds: 300, description: 'Blitz' },
  { label: '10 min', seconds: 600, description: 'Rapid' },
  { label: '15 min', seconds: 900, description: 'Rapid' },
  { label: 'Unlimited', seconds: 0, description: 'No clock' },
];

export function getBotById(id: string): ChessBotProfile | undefined {
  return CHESS_BOTS.find((b) => b.id === id);
}
