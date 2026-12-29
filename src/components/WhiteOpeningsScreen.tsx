import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, CheckCircle2, ChevronRight } from 'lucide-react';
import type { OpeningDefinition, OpeningFamily, OpeningSide } from '../data/openings.types';
import { WHITE_OPENINGS } from '../data/whiteOpenings';
import type { LessonProgressRecord } from '../lib/lessonProgress';
import { LiquidBackdrop } from './LiquidBackdrop';

interface WhiteOpeningsScreenProps {
  openings?: OpeningDefinition[];
  side?: OpeningSide;
  progressMap: Record<string, LessonProgressRecord>;
  onBack: () => void;
  onSelectOpening: (opening: OpeningDefinition) => void;
}

type FamilyFilter = 'All' | OpeningFamily;

const FAMILY_FILTERS: FamilyFilter[] = [
  'All',
  "King's Pawn",
  'Sicilian',
  "Queen's Pawn",
  'Flank',
];

export function WhiteOpeningsScreen({
  openings = WHITE_OPENINGS,
  side = 'white',
  progressMap,
  onBack,
  onSelectOpening,
}: WhiteOpeningsScreenProps) {
  const [selectedFamily, setSelectedFamily] = useState<FamilyFilter>('All');

  const filteredOpenings = useMemo(() => {
    if (selectedFamily === 'All') return openings;
    return openings.filter((opening) => opening.family === selectedFamily);
  }, [openings, selectedFamily]);

  const completedCount = useMemo(
    () => openings.filter((op) => progressMap[op.id]?.completed).length,
    [openings, progressMap],
  );

  const heading = side === 'white' ? 'White Openings' : 'Black Openings';
  const totalCount = openings.length;

  return (
    <main className="relative min-h-screen w-full overflow-y-auto overflow-x-hidden bg-[#070709] px-5 sm:px-8 py-8 sm:py-10">
      <LiquidBackdrop />

      <div className="relative z-10 mx-auto w-full max-w-[1160px] space-y-7">
        <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-5">
          <div className="space-y-3">
            <button
              type="button"
              onClick={onBack}
              className="liquid-glass-control inline-flex items-center gap-2 h-9 px-3.5 rounded-full text-[13px] font-medium text-white/80 hover:text-white whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              Back
            </button>

            <div>
              <h1 className="text-[clamp(1.75rem,3vw,2.4rem)] font-semibold tracking-[-0.03em] text-[#F6F8FC] leading-tight">
                {heading}
              </h1>
              <p className="mt-1.5 text-[14px] text-white/55 tabular-nums">
                {totalCount} openings · {completedCount} of {totalCount} completed
              </p>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Filter openings by family"
            className="liquid-glass-track inline-flex items-center gap-1 p-1 rounded-full overflow-x-auto max-w-full"
          >
            {FAMILY_FILTERS.map((family) => {
              const isActive = selectedFamily === family;
              return (
                <button
                  key={family}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setSelectedFamily(family)}
                  className={`relative z-10 h-8 px-3.5 rounded-full text-[12.5px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/35 ${
                    isActive ? 'text-white' : 'text-white/52 hover:text-white/85'
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId={`opening-family-thumb-${side}`}
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="liquid-glass-thumb absolute inset-0 rounded-full -z-10"
                    />
                  )}
                  {family}
                </button>
              );
            })}
          </div>
        </header>

        <section
          aria-label={`${heading} lessons`}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4 pb-8"
        >
          {filteredOpenings.map((opening, index) => {
            const record = progressMap[opening.id];
            const isCompleted = Boolean(record?.completed);
            const hasStarted = Boolean(record && record.bestStep > 0 && !isCompleted);
            const variationCount = opening.variations.length;

            return (
              <motion.button
                key={opening.id}
                type="button"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.28,
                  delay: Math.min(index * 0.018, 0.24),
                  ease: [0.16, 1, 0.3, 1],
                }}
                onClick={() => onSelectOpening(opening)}
                className="liquid-glass-tile group relative rounded-[20px] p-4 sm:p-5 text-left flex flex-col justify-between min-h-[122px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-[12px] font-medium text-white/42 tabular-nums">
                    {String(opening.number).padStart(2, '0')} · {opening.eco}
                  </span>
                  {isCompleted ? (
                    <CheckCircle2
                      className="w-4 h-4 text-emerald-300 shrink-0"
                      aria-label="Completed"
                    />
                  ) : (
                    <ChevronRight
                      className="w-4 h-4 text-white/30 group-hover:text-white/75 group-hover:translate-x-0.5 transition-all shrink-0"
                      aria-hidden="true"
                    />
                  )}
                </div>

                <div className="mt-3 space-y-1">
                  <h2 className="text-[15.5px] font-semibold tracking-[-0.015em] text-[#F4F6FA] leading-snug">
                    {opening.name}
                  </h2>
                  <p className="text-[12px] text-white/48 tabular-nums">
                    {opening.family} · {variationCount}{' '}
                    {variationCount === 1 ? 'line' : 'lines'}
                    {hasStarted && record
                      ? ` · ${Math.round((record.bestStep / record.totalSteps) * 100)}%`
                      : ''}
                    {isCompleted ? ' · Completed' : ''}
                  </p>
                </div>
              </motion.button>
            );
          })}
        </section>
      </div>
    </main>
  );
}
