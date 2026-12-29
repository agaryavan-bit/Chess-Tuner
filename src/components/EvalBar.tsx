import { formatEvaluation, getWhiteEvalShare } from '../lib/stockfishEngine';

interface EvalBarProps {
  /** Evaluation normalized to White's perspective in centipawns. */
  scoreCp: number | null;
  /** Mate in N moves normalized to White's perspective. */
  mate: number | null;
  /** Board perspective ('w' = White at bottom, 'b' = Black at bottom). */
  orientation?: 'w' | 'b';
  /** Subtle pulsing sheen while Stockfish is actively refining. */
  isSearching?: boolean;
  /** Optional explicit label (e.g. '1-0', '0-1', '½-½') on finished games. */
  overrideLabel?: string;
}

/**
 * Vertical Liquid Glass evaluation bar designed to sit directly beside every chessboard.
 */
export function EvalBar({
  scoreCp,
  mate,
  orientation = 'w',
  isSearching = false,
  overrideLabel,
}: EvalBarProps) {
  const whiteShare = getWhiteEvalShare(scoreCp, mate);
  const label = overrideLabel ?? (scoreCp !== null || mate !== null ? formatEvaluation(scoreCp, mate) : '0.0');

  const whiteIsAdvantage = mate !== null ? mate > 0 : (scoreCp ?? 0) >= 0;
  // Position label cleanly at the bottom if bottom side has the advantage, otherwise top.
  const bottomIsWhite = orientation === 'w';
  const showLabelAtBottom = bottomIsWhite ? whiteIsAdvantage : !whiteIsAdvantage;

  // Height % of the bottom-anchored fill bar
  const bottomFillPercent = bottomIsWhite ? whiteShare : 100 - whiteShare;
  const bottomColorClass = bottomIsWhite
    ? 'bg-gradient-to-t from-[#dde3ee] via-[#f1f4f9] to-white'
    : 'bg-gradient-to-t from-[#111319] via-[#171a22] to-[#1e222d]';
  const topBgClass = bottomIsWhite ? 'bg-[#12141b]' : 'bg-[#e9edf5]';

  // Ensure label contrast matches its background segment cleanly
  const bottomLabelColor = bottomIsWhite ? 'text-[#0b0d12]' : 'text-[#f2f5fa]';
  const topLabelColor = bottomIsWhite ? 'text-[#f2f5fa]' : 'text-[#0b0d12]';

  return (
    <div
      className="relative self-stretch w-6 sm:w-7 shrink-0 rounded-[12px] overflow-hidden select-none my-[1px]"
      role="meter"
      aria-label={`Position evaluation ${label}`}
      aria-valuemin={-10}
      aria-valuemax={10}
      aria-valuenow={
        mate !== null
          ? mate > 0
            ? 10
            : -10
          : Math.max(-10, Math.min(10, Number(((scoreCp ?? 0) / 100).toFixed(2))))
      }
      style={{
        boxShadow:
          'inset 0 0 0 1px rgba(255, 255, 255, 0.16), 0 12px 28px -12px rgba(0, 0, 0, 0.72)',
      }}
    >
      {/* Full backdrop representing the top side */}
      <div className={`absolute inset-0 ${topBgClass}`} />

      {/* Bottom-anchored sliding bar representing the bottom side */}
      <div
        className={`absolute inset-x-0 bottom-0 ${bottomColorClass} transition-[height] duration-300 ease-out`}
        style={{ height: `${bottomFillPercent}%` }}
      />

      {/* Midline subtle hair tick */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 h-px bg-rose-400/35"
      />

      {/* Subtle glass reflection sheen */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'linear-gradient(90deg, rgba(255,255,255,0.18) 0%, rgba(255,255,255,0) 45%, rgba(0,0,0,0.18) 100%)',
        }}
      />

      {/* Searching shimmer */}
      {isSearching && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-sky-300/75 animate-pulse"
        />
      )}

      {/* Compact numeric score positioned on the advantaged side */}
      <span
        className={`pointer-events-none absolute inset-x-0 flex justify-center text-[8.5px] sm:text-[9px] font-semibold tracking-[-0.02em] leading-none tabular-nums ${
          showLabelAtBottom
            ? `bottom-1.5 ${bottomLabelColor}`
            : `top-1.5 ${topLabelColor}`
        }`}
      >
        {label.replace(/^\+0\.00$/, '0.0').replace(/^-0\.00$/, '0.0').replace(/^\+(\d+\.\d)\d$/, '+$1').replace(/^-(\d+\.\d)\d$/, '-$1')}
      </span>
    </div>
  );
}
