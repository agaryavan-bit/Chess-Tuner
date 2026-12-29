import { Loader2, Play, RefreshCw, Square as StopIcon } from 'lucide-react';
import type { EngineMoveExplanation } from '../lib/explainMoveService';
import {
  describeAdvantage,
  formatEvaluation,
  type StockfishAnalysisResult,
  type StockfishCandidateLine,
} from '../lib/stockfishEngine';

interface StockfishAnalysisPanelProps {
  analysis: StockfishAnalysisResult | null;
  targetDepth: number;
  maxTimeMs: number;
  onChangeDepth: (depth: number) => void;
  onChangeMaxTime: (ms: number) => void;
  onAnalyzeFresh: () => void;
  onStopAnalysis: () => void;
  onPlayCandidate: (candidate: StockfishCandidateLine) => void;
  onPreviewCandidate: (candidate: StockfishCandidateLine | null) => void;
  previewedUci: string | null;
  explanation: EngineMoveExplanation | null;
  isExplaining: boolean;
  explanationError: string | null;
  isGameOver: boolean;
}

const DEPTH_OPTIONS = [12, 15, 18, 20] as const;
const TIME_OPTIONS = [
  { label: 'No limit', value: 0 },
  { label: '3s', value: 3000 },
  { label: '6s', value: 6000 },
  { label: '12s', value: 12000 },
] as const;

export function StockfishAnalysisPanel({
  analysis,
  targetDepth,
  maxTimeMs,
  onChangeDepth,
  onChangeMaxTime,
  onAnalyzeFresh,
  onStopAnalysis,
  onPlayCandidate,
  onPreviewCandidate,
  previewedUci,
  explanation,
  isExplaining,
  explanationError,
  isGameOver,
}: StockfishAnalysisPanelProps) {
  const best = analysis?.bestMove ?? null;
  const evalText = best ? formatEvaluation(best.scoreCp, best.mate) : '—';
  const advantageText = best
    ? describeAdvantage(best.scoreCp, best.mate)
    : analysis?.isSearching
      ? 'Calculating evaluation…'
      : 'Ready to analyse';

  return (
    <div className="space-y-4">
      {/* Engine Header & Controls */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[12.5px] font-semibold text-[#F4F6FA] truncate">
            {analysis?.isStockfish19
              ? analysis.engineName
              : analysis?.engineName || 'Stockfish 19'}
          </p>
          <p className="text-[11.5px] text-white/48 tabular-nums">
            {analysis?.isSearching
              ? `Analysing · depth ${analysis.depth} / ${analysis.targetDepth}`
              : analysis && analysis.depth > 0
                ? `Depth ${analysis.depth} complete`
                : 'WASM Worker · UCI MultiPV 3'}
          </p>
        </div>

        {analysis?.isSearching ? (
          <button
            type="button"
            onClick={onStopAnalysis}
            className="liquid-glass-control h-8 px-3 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium text-white/85 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <StopIcon className="w-3 h-3 fill-current" aria-hidden="true" />
            Stop
          </button>
        ) : (
          <button
            type="button"
            onClick={onAnalyzeFresh}
            disabled={isGameOver}
            className="liquid-glass-control h-8 px-3 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium text-white/85 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <RefreshCw className="w-3 h-3" aria-hidden="true" />
            Analyse
          </button>
        )}
      </div>

      {/* Depth & Time Configuration */}
      <div className="grid grid-cols-2 gap-2.5">
        <label className="flex items-center justify-between gap-2 rounded-[12px] bg-white/[0.04] px-3 py-1.5 text-[11.5px] text-white/55">
          <span>Depth</span>
          <select
            value={targetDepth}
            onChange={(e) => onChangeDepth(Number(e.target.value))}
            aria-label="Analysis depth"
            className="bg-transparent text-white/90 font-medium outline-none cursor-pointer tabular-nums"
          >
            {DEPTH_OPTIONS.map((d) => (
              <option key={d} value={d} className="bg-[#12141a] text-white">
                {d}
              </option>
            ))}
          </select>
        </label>

        <label className="flex items-center justify-between gap-2 rounded-[12px] bg-white/[0.04] px-3 py-1.5 text-[11.5px] text-white/55">
          <span>Max time</span>
          <select
            value={maxTimeMs}
            onChange={(e) => onChangeMaxTime(Number(e.target.value))}
            aria-label="Maximum analysis time"
            className="bg-transparent text-white/90 font-medium outline-none cursor-pointer tabular-nums"
          >
            {TIME_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value} className="bg-[#12141a] text-white">
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {analysis?.error && (
        <p className="rounded-[12px] bg-white/[0.04] px-3 py-2 text-[12px] text-white/70">
          {analysis.error}
        </p>
      )}

      {/* Position Evaluation Summary (Visual bar sits beside the chessboard) */}
      <div className="flex items-baseline justify-between gap-2 rounded-[12px] bg-white/[0.035] px-3 py-2">
        <div className="min-w-0">
          <p className="text-[12px] text-white/55">Position Evaluation</p>
          <p className="text-[12px] text-white/75 truncate">{advantageText}</p>
        </div>
        <span className="text-[16px] font-semibold text-[#F6F8FC] tabular-nums shrink-0">
          {evalText}
        </span>
      </div>

      {/* Best Move Card */}
      {analysis?.isSearching && !best ? (
        <div className="rounded-[16px] bg-white/[0.04] p-4 flex items-center gap-2.5 text-[13px] text-white/70">
          <Loader2 className="w-4 h-4 animate-spin shrink-0 text-sky-300" aria-hidden="true" />
          <span>Running Stockfish 19 analysis on the current position…</span>
        </div>
      ) : best ? (
        <div
          className="rounded-[16px] p-4 space-y-3"
          style={{
            background:
              'linear-gradient(145deg, rgba(56, 189, 248, 0.1) 0%, rgba(255, 255, 255, 0.03) 100%)',
            boxShadow: 'inset 0 0 0 1px rgba(125, 211, 252, 0.28)',
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-medium tracking-[0.04em] text-sky-200/85">
                {analysis?.isSearching ? 'BEST MOVE SO FAR' : 'BEST MOVE'}
              </p>
              <div className="mt-1 flex items-baseline gap-2.5">
                <span className="text-[22px] font-semibold tracking-[-0.02em] text-white tabular-nums">
                  {best.san}
                </span>
                <span className="text-[12.5px] text-white/55 tabular-nums">
                  {best.from} → {best.to}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onPlayCandidate(best)}
              className="liquid-glass-cta h-9 px-3.5 rounded-full inline-flex items-center gap-1.5 text-[12.5px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3 h-3 fill-current" aria-hidden="true" />
              Play
            </button>
          </div>

          {best.pvSan.length > 1 && (
            <p className="text-[11.5px] text-white/52 tabular-nums leading-relaxed">
              Line: {best.pvSan.join(' ')}
            </p>
          )}
        </div>
      ) : null}

      {/* Other Good Moves (MultiPV up to 3) */}
      {analysis && analysis.candidates.length > 0 && (
        <div className="space-y-2">
          <p className="text-[12px] font-medium text-white/58">Other Good Moves</p>
          <div className="space-y-1.5">
            {analysis.candidates.map((candidate) => {
              const isBest = candidate.multipv === 1;
              const isPreviewed = previewedUci === candidate.uci;
              return (
                <div
                  key={`${candidate.multipv}-${candidate.uci}`}
                  onMouseEnter={() => onPreviewCandidate(candidate)}
                  onMouseLeave={() => onPreviewCandidate(null)}
                  className={`rounded-[12px] px-3 py-2 flex items-center justify-between gap-2 transition-colors ${
                    isPreviewed
                      ? 'bg-white/[0.11] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.2)]'
                      : 'bg-white/[0.035] hover:bg-white/[0.07]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onPreviewCandidate(isPreviewed ? null : candidate)}
                    className="min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2 text-[13px] tabular-nums">
                      <span className="text-white/38 text-[11.5px]">#{candidate.multipv}</span>
                      <span className={`font-semibold ${isBest ? 'text-sky-200' : 'text-white/90'}`}>
                        {candidate.san}
                      </span>
                      <span className="text-[12px] text-white/60">
                        {formatEvaluation(candidate.scoreCp, candidate.mate)}
                      </span>
                    </div>
                    {candidate.pvSan.length > 1 && (
                      <p className="text-[11px] text-white/42 truncate tabular-nums mt-0.5">
                        {candidate.pvSan.slice(0, 5).join(' ')}
                      </p>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onPlayCandidate(candidate)}
                    className="liquid-glass-control h-7 px-2.5 rounded-full text-[11.5px] font-medium text-white/85 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Try
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Why This Move? (Silent Gemini explanation of Stockfish's actual recommendation) */}
      {(best && !analysis?.isSearching) || explanation || isExplaining ? (
        <div className="pt-3 border-t border-white/[0.08] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[12px] font-medium text-white/60">Why This Move?</p>
            {isExplaining && (
              <span className="inline-flex items-center gap-1.5 text-[11px] text-white/42">
                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                Explaining
              </span>
            )}
          </div>

          {explanation ? (
            <div className="space-y-1.5 text-[12.5px] leading-relaxed text-white/74">
              <p>{explanation.whyBest}</p>
              {explanation.opponentIdea && (
                <p className="text-white/58">
                  <span className="font-medium text-white/75">Opponent next:</span>{' '}
                  {explanation.opponentIdea}
                </p>
              )}
              {explanation.alternativeNote && (
                <p className="text-white/55">{explanation.alternativeNote}</p>
              )}
            </div>
          ) : explanationError ? (
            <p className="text-[12px] text-white/48">{explanationError}</p>
          ) : isExplaining ? (
            <p className="text-[12px] text-white/45">
              Generating a concise explanation for {best?.san}…
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
