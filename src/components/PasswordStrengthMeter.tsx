import { Check } from 'lucide-react';
import { motion } from 'framer-motion';
import type { PasswordStrength } from '../lib/validation';

interface PasswordStrengthMeterProps {
  strength: PasswordStrength;
}

const SEGMENT_COLORS: Record<PasswordStrength['score'], string> = {
  0: 'rgba(255, 255, 255, 0.12)',
  1: '#FDA4AF',
  2: '#FCD34D',
  3: '#CBD5E1',
  4: '#6EE7B7',
};

const LABEL_COLORS: Record<PasswordStrength['score'], string> = {
  0: 'text-white/45',
  1: 'text-rose-300',
  2: 'text-amber-200',
  3: 'text-slate-200',
  4: 'text-emerald-300',
};

export function PasswordStrengthMeter({ strength }: PasswordStrengthMeterProps) {
  const activeColor = SEGMENT_COLORS[strength.score];

  return (
    <motion.div
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
      className="pt-1.5 space-y-2.5"
      aria-live="polite"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-1">
          {[1, 2, 3, 4].map((segment) => {
            const isActive = segment <= strength.score;
            return (
              <div
                key={segment}
                className="h-[3px] flex-1 rounded-full overflow-hidden bg-white/[0.1]"
              >
                <div
                  className="h-full w-full rounded-full transition-opacity duration-200"
                  style={{
                    backgroundColor: activeColor,
                    opacity: isActive ? 1 : 0,
                  }}
                />
              </div>
            );
          })}
        </div>
        <span className={`text-[12px] font-medium whitespace-nowrap ${LABEL_COLORS[strength.score]}`}>
          {strength.label}
        </span>
      </div>

      <ul className="grid grid-cols-2 gap-x-3 gap-y-1">
        {strength.rules.map((rule) => (
          <li
            key={rule.id}
            className={`flex items-center gap-1.5 text-[11.5px] leading-tight transition-colors duration-150 ${
              rule.met ? 'text-white/80' : 'text-white/40'
            }`}
          >
            <span
              className={`flex items-center justify-center w-3.5 h-3.5 rounded-full shrink-0 transition-colors duration-150 ${
                rule.met ? 'bg-emerald-300/20 text-emerald-300' : 'bg-white/[0.06] text-white/25'
              }`}
              aria-hidden="true"
            >
              <Check className="w-2.5 h-2.5" strokeWidth={2.5} />
            </span>
            <span className="truncate">{rule.label}</span>
          </li>
        ))}
      </ul>
    </motion.div>
  );
}
