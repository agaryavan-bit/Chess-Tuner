import { useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';

interface GlassInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  id: string;
  label: string;
  type?: 'text' | 'email' | 'password';
  error?: string | null;
  labelAction?: ReactNode;
}

export function GlassInput({
  id,
  label,
  type = 'text',
  error,
  labelAction,
  disabled,
  className = '',
  ...props
}: GlassInputProps) {
  const [showPassword, setShowPassword] = useState(false);
  const isPassword = type === 'password';
  const inputType = isPassword ? (showPassword ? 'text' : 'password') : type;
  const errorId = `${id}-error`;

  return (
    <div className={`space-y-1.5 ${className}`}>
      <div className="flex items-center justify-between gap-3">
        <label
          htmlFor={id}
          className="text-[13px] font-medium tracking-[0.005em] text-white/75 select-none whitespace-nowrap"
        >
          {label}
        </label>
        {labelAction}
      </div>

      <div
        className={`liquid-glass-input relative flex items-center h-12 rounded-[14px] ${
          error ? 'liquid-glass-input-error' : ''
        } ${disabled ? 'opacity-60' : ''}`}
      >
        <input
          id={id}
          type={inputType}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          className={`w-full h-full bg-transparent text-[15px] text-[#F4F6FA] placeholder:text-white/30 px-4 outline-none rounded-[14px] ${
            isPassword ? 'pr-12' : ''
          }`}
          {...props}
        />

        {isPassword && (
          <button
            type="button"
            onClick={() => setShowPassword((prev) => !prev)}
            disabled={disabled}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-[10px] flex items-center justify-center text-white/50 hover:text-white/90 hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/35 transition-colors cursor-pointer disabled:pointer-events-none"
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={showPassword ? 'visible' : 'hidden'}
                initial={{ opacity: 0, scale: 0.85 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.85 }}
                transition={{ duration: 0.14 }}
                className="flex items-center justify-center"
              >
                {showPassword ? <EyeOff className="w-[17px] h-[17px]" /> : <Eye className="w-[17px] h-[17px]" />}
              </motion.span>
            </AnimatePresence>
          </button>
        )}
      </div>

      <AnimatePresence initial={false}>
        {error && (
          <motion.p
            id={errorId}
            role="alert"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="flex items-start gap-1.5 pt-0.5 text-[12px] leading-snug text-rose-300/95"
          >
            <AlertCircle className="w-3.5 h-3.5 mt-[1px] shrink-0 text-rose-300" aria-hidden="true" />
            <span>{error}</span>
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}
