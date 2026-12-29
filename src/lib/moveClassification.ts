export type MoveClassification =
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'tricky'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder';

export interface MoveClassificationMeta {
  key: MoveClassification;
  label: string;
  symbol: string;
  bgHex: string;
  textClass: string;
  dotClass: string;
  shortDesc: string;
}

export const MOVE_CLASSIFICATION_ORDER: MoveClassification[] = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'tricky',
  'inaccuracy',
  'mistake',
  'blunder',
];

export const MOVE_CLASSIFICATION_META: Record<MoveClassification, MoveClassificationMeta> = {
  brilliant: {
    key: 'brilliant',
    label: 'Brilliant',
    symbol: '!!',
    bgHex: '#1bada6',
    textClass: 'text-cyan-300',
    dotClass: 'bg-[#1bada6]',
    shortDesc: 'Sacrifice that keeps or improves your position',
  },
  great: {
    key: 'great',
    label: 'Great',
    symbol: '!',
    bgHex: '#5c8bb0',
    textClass: 'text-sky-300',
    dotClass: 'bg-[#5c8bb0]',
    shortDesc: 'Found the critical move when alternatives fell short',
  },
  best: {
    key: 'best',
    label: 'Best',
    symbol: '★',
    bgHex: '#6fb042',
    textClass: 'text-emerald-300',
    dotClass: 'bg-[#6fb042]',
    shortDesc: 'Stockfish top engine choice',
  },
  excellent: {
    key: 'excellent',
    label: 'Excellent',
    symbol: '✓',
    bgHex: '#82b453',
    textClass: 'text-lime-300',
    dotClass: 'bg-[#82b453]',
    shortDesc: 'Nearly as strong as the best move',
  },
  good: {
    key: 'good',
    label: 'Good',
    symbol: '●',
    bgHex: '#6d7c74',
    textClass: 'text-slate-300',
    dotClass: 'bg-[#6d7c74]',
    shortDesc: 'Solid move that keeps the game on track',
  },
  tricky: {
    key: 'tricky',
    label: 'Tricky',
    symbol: '!?',
    bgHex: '#9462d4',
    textClass: 'text-violet-300',
    dotClass: 'bg-[#9462d4]',
    shortDesc: 'Sharp, forcing practical complications',
  },
  inaccuracy: {
    key: 'inaccuracy',
    label: 'Inaccuracy',
    symbol: '?!',
    bgHex: '#d4a124',
    textClass: 'text-yellow-300',
    dotClass: 'bg-[#d4a124]',
    shortDesc: 'Small slip that gives up some edge',
  },
  mistake: {
    key: 'mistake',
    label: 'Mistake',
    symbol: '?',
    bgHex: '#d67422',
    textClass: 'text-orange-300',
    dotClass: 'bg-[#d67422]',
    shortDesc: 'Significant error that shifts the evaluation',
  },
  blunder: {
    key: 'blunder',
    label: 'Blunder',
    symbol: '??',
    bgHex: '#c93b49',
    textClass: 'text-rose-400',
    dotClass: 'bg-[#c93b49]',
    shortDesc: 'Major mistake losing material or the game',
  },
};
