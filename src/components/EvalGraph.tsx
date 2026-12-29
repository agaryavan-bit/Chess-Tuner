import type { GameMoveReviewItem } from '../lib/stockfishBotEngine';
import { MOVE_CLASSIFICATION_META } from '../lib/moveClassification';

interface EvalGraphProps {
  items: GameMoveReviewItem[];
  activePly: number;
  onSelectPly: (ply: number) => void;
}

function evalToGraphY(cp: number | null, mate: number | null, height: number): number {
  const half = height / 2;
  if (mate !== null) {
    return mate > 0 ? 4 : height - 4;
  }
  const clamped = Math.max(-700, Math.min(700, cp ?? 0));
  // Smooth sigmoid-ish scaling so small advantages are still readable
  const norm = Math.tanh(clamped / 320); // -1..1
  return half - norm * (half - 4);
}

/**
 * Compact interactive SVG evaluation swing graph for Game Review.
 * Click any position along the curve to jump directly to that move.
 */
export function EvalGraph({ items, activePly, onSelectPly }: EvalGraphProps) {
  if (items.length === 0) return null;

  const width = 320;
  const height = 74;
  const midY = height / 2;

  const points = [
    { ply: 0, x: 0, y: evalToGraphY(20, null, height), item: null as GameMoveReviewItem | null },
    ...items.map((item, idx) => ({
      ply: item.ply,
      x: ((idx + 1) / items.length) * width,
      y: evalToGraphY(item.evalAfterCp, item.evalAfterMate, height),
      item,
    })),
  ];

  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const whiteAreaPath = `${linePath} L ${width} ${midY} L 0 ${midY} Z`;

  const activePoint = points.find((p) => p.ply === activePly) ?? points[points.length - 1];

  const keyDots = points.filter(
    (p) =>
      p.item &&
      (p.item.classification === 'brilliant' ||
        p.item.classification === 'great' ||
        p.item.classification === 'tricky' ||
        p.item.classification === 'blunder'),
  );

  return (
    <div className="rounded-[14px] bg-white/[0.04] p-2.5 space-y-1.5">
      <div className="flex items-center justify-between text-[11px] text-white/45 px-0.5">
        <span>Advantage Swing</span>
        <span className="tabular-nums">White ↑ · Black ↓</span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-[74px] rounded-[8px] overflow-hidden cursor-pointer bg-[#12141b]"
        role="img"
        aria-label="Game evaluation advantage graph"
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
          const idx = Math.round(ratio * items.length);
          const targetPly = idx === 0 ? 0 : items[Math.min(items.length - 1, idx - 1)].ply;
          onSelectPly(targetPly);
        }}
      >
        {/* Black background half */}
        <rect x="0" y="0" width={width} height={height} fill="#101218" />

        {/* White advantage fill above midline */}
        <clipPath id="eval-graph-top">
          <rect x="0" y="0" width={width} height={midY} />
        </clipPath>
        <path d={whiteAreaPath} fill="rgba(241, 245, 249, 0.85)" clipPath="url(#eval-graph-top)" />

        {/* Midline */}
        <line x1="0" y1={midY} x2={width} y2={midY} stroke="rgba(148,163,184,0.35)" strokeWidth="1" />

        {/* Curve line */}
        <path d={linePath} fill="none" stroke="rgba(255,255,255,0.68)" strokeWidth="1.4" strokeLinejoin="round" />

        {/* Highlight dots for Brilliant, Great, Tricky, Blunder */}
        {keyDots.map((p) =>
          p.item ? (
            <circle
              key={p.ply}
              cx={p.x}
              cy={p.y}
              r={2.8}
              fill={MOVE_CLASSIFICATION_META[p.item.classification].bgHex}
              stroke="#0a0b0e"
              strokeWidth="0.9"
            />
          ) : null,
        )}

        {/* Active cursor line & marker */}
        {activePoint && (
          <>
            <line
              x1={activePoint.x}
              y1="0"
              x2={activePoint.x}
              y2={height}
              stroke="rgba(125,211,252,0.75)"
              strokeWidth="1.2"
              strokeDasharray="2 2"
            />
            <circle
              cx={activePoint.x}
              cy={activePoint.y}
              r={3.8}
              fill={
                activePoint.item
                  ? MOVE_CLASSIFICATION_META[activePoint.item.classification].bgHex
                  : '#f8fafc'
              }
              stroke="#ffffff"
              strokeWidth="1.4"
            />
          </>
        )}
      </svg>
    </div>
  );
}
