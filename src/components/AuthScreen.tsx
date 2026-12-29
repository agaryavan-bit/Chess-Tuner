import { useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, ArrowLeft, CheckCircle2, Loader2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { getAuthErrorMessage } from '../lib/authErrors';
import {
  evaluatePasswordStrength,
  validateConfirmPassword,
  validateEmail,
  validateFullName,
  validateLoginPassword,
  validateSignupPassword,
} from '../lib/validation';
import { ChessTunerMark } from './ChessTunerMark';
import { GlassAuthCard } from './GlassAuthCard';
import { GlassInput } from './GlassInput';
import { PasswordStrengthMeter } from './PasswordStrengthMeter';

type AuthMode = 'login' | 'signup' | 'forgot';

interface FormNotice {
  tone: 'error' | 'success';
  message: string;
}

const BACKDROP_SRC = '/src/assets/images/liquid_obsidian_backdrop_1798111227740.jpg';

const VIEW_TRANSITION = {
  duration: 0.24,
  ease: [0.16, 1, 0.3, 1] as const,
};

export function AuthScreen() {
  const { logIn, signUp, sendPasswordReset } = useAuth();

  const [mode, setMode] = useState<AuthMode>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [fieldErrors, setFieldErrors] = useState<Record<string, string | null>>({});
  const [notice, setNotice] = useState<FormNotice | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccessLocked, setIsSuccessLocked] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [backdropFailed, setBackdropFailed] = useState(false);

  const passwordStrength = evaluatePasswordStrength(password);
  const isBusy = isSubmitting || isSuccessLocked;

  const switchMode = (nextMode: AuthMode) => {
    if (isBusy || nextMode === mode) return;
    setMode(nextMode);
    setFieldErrors({});
    setNotice(null);
    setResetSent(false);
    setPassword('');
    setConfirmPassword('');
  };

  const clearFieldError = (field: string) => {
    if (fieldErrors[field]) {
      setFieldErrors((prev) => ({ ...prev, [field]: null }));
    }
    if (notice?.tone === 'error') {
      setNotice(null);
    }
  };

  const handleLoginSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isBusy) return;

    const emailErr = validateEmail(email);
    const passwordErr = validateLoginPassword(password);

    if (emailErr || passwordErr) {
      setFieldErrors({ email: emailErr, password: passwordErr });
      return;
    }

    setFieldErrors({});
    setNotice(null);
    setIsSubmitting(true);

    try {
      await logIn({ email, password });
      setIsSuccessLocked(true);
      setNotice({ tone: 'success', message: 'Signed in successfully.' });
    } catch (error) {
      setNotice({ tone: 'error', message: getAuthErrorMessage(error) });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSignupSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isBusy) return;

    const nameErr = validateFullName(fullName);
    const emailErr = validateEmail(email);
    const passwordErr = validateSignupPassword(password);
    const confirmErr = validateConfirmPassword(password, confirmPassword);

    if (nameErr || emailErr || passwordErr || confirmErr) {
      setFieldErrors({
        fullName: nameErr,
        email: emailErr,
        password: passwordErr,
        confirmPassword: confirmErr,
      });
      return;
    }

    setFieldErrors({});
    setNotice(null);
    setIsSubmitting(true);

    try {
      await signUp({ fullName, email, password });
      setIsSuccessLocked(true);
      setNotice({ tone: 'success', message: 'Account created successfully.' });
    } catch (error) {
      setNotice({ tone: 'error', message: getAuthErrorMessage(error) });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleForgotSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isBusy) return;

    const emailErr = validateEmail(email);
    if (emailErr) {
      setFieldErrors({ email: emailErr });
      return;
    }

    setFieldErrors({});
    setNotice(null);
    setIsSubmitting(true);

    try {
      await sendPasswordReset(email);
      setResetSent(true);
      setNotice({
        tone: 'success',
        message: 'If an account exists for this email, a password reset link has been sent.',
      });
    } catch (error) {
      setNotice({ tone: 'error', message: getAuthErrorMessage(error) });
    } finally {
      setIsSubmitting(false);
    }
  };

  const subtitle =
    mode === 'login'
      ? 'Sign in to continue to your account.'
      : mode === 'signup'
        ? 'Create an account to get started.'
        : 'Enter your email to receive a reset link.';

  return (
    <div className="relative min-h-screen w-full overflow-hidden flex items-center justify-center px-5 py-10 bg-[#070709]">
      {/* Sculpted dark glass atmosphere with fallback gradient mesh */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 80% 60% at 50% 0%, rgba(148, 163, 184, 0.12) 0%, transparent 65%), radial-gradient(ellipse 70% 55% at 85% 90%, rgba(203, 213, 225, 0.08) 0%, transparent 60%), #070709',
          }}
        />
        {!backdropFailed && (
          <img
            src={BACKDROP_SRC}
            alt=""
            referrerPolicy="no-referrer"
            onError={() => setBackdropFailed(true)}
            className="absolute inset-0 w-full h-full object-cover opacity-80 scale-[1.03]"
          />
        )}
        {/* Measured dark vignette ensuring crisp contrast behind the frosted card */}
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(circle at 50% 50%, rgba(7, 7, 9, 0.25) 0%, rgba(7, 7, 9, 0.68) 72%, rgba(5, 5, 7, 0.92) 100%)',
          }}
        />
      </div>

      {/* Main Liquid Glass Authentication Surface */}
      <motion.main
        initial={{ opacity: 0, y: 14, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
        className="relative z-10 w-full flex justify-center"
      >
        <GlassAuthCard>
          {/* Brand Header */}
          <header className="flex flex-col items-center text-center mb-7">
            <ChessTunerMark />
            <h1 className="mt-4 text-[26px] font-semibold tracking-[-0.025em] text-[#F6F8FC] leading-tight">
              Chess Tuner
            </h1>
            <p className="mt-1.5 text-[14px] text-white/55 leading-relaxed">
              {subtitle}
            </p>
          </header>

          {/* Segmented Control (Log In / Sign Up) */}
          {mode !== 'forgot' ? (
            <div
              role="tablist"
              aria-label="Authentication mode"
              className="liquid-glass-track relative grid grid-cols-2 p-1 rounded-full mb-6"
            >
              {(['login', 'signup'] as const).map((tab) => {
                const isActive = mode === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    disabled={isBusy}
                    onClick={() => switchMode(tab)}
                    className={`relative z-10 h-9 rounded-full text-[13.5px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/35 ${
                      isActive ? 'text-white' : 'text-white/52 hover:text-white/80'
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="auth-mode-thumb"
                        transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                        className="liquid-glass-thumb absolute inset-0 rounded-full -z-10"
                      />
                    )}
                    {tab === 'login' ? 'Log In' : 'Sign Up'}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="mb-5">
              <button
                type="button"
                onClick={() => switchMode('login')}
                disabled={isBusy}
                className="inline-flex items-center gap-1.5 text-[13px] font-medium text-white/65 hover:text-white transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 rounded-md px-1 -ml-1 py-1"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                Back to Log In
              </button>
            </div>
          )}

          {/* Feedback Notice */}
          <AnimatePresence initial={false}>
            {notice && (
              <motion.div
                key={notice.message}
                role={notice.tone === 'error' ? 'alert' : 'status'}
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                className={`mb-5 flex items-start gap-2.5 rounded-[14px] px-3.5 py-3 text-[13px] leading-snug ${
                  notice.tone === 'error'
                    ? 'liquid-glass-notice-error text-rose-200'
                    : 'liquid-glass-notice-success text-emerald-200'
                }`}
              >
                {notice.tone === 'error' ? (
                  <AlertCircle className="w-4 h-4 mt-[1px] shrink-0 text-rose-300" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 mt-[1px] shrink-0 text-emerald-300" aria-hidden="true" />
                )}
                <span>{notice.message}</span>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Forms */}
          <AnimatePresence mode="wait" initial={false}>
            {mode === 'login' && (
              <motion.form
                key="login-form"
                onSubmit={handleLoginSubmit}
                noValidate
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={VIEW_TRANSITION}
                className="space-y-4"
              >
                <GlassInput
                  id="login-email"
                  label="Email address"
                  type="email"
                  name="email"
                  autoComplete="email"
                  placeholder="name@example.com"
                  value={email}
                  disabled={isBusy}
                  error={fieldErrors.email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    clearFieldError('email');
                  }}
                  onBlur={() => {
                    if (email.trim()) {
                      setFieldErrors((prev) => ({ ...prev, email: validateEmail(email) }));
                    }
                  }}
                />

                <GlassInput
                  id="login-password"
                  label="Password"
                  type="password"
                  name="password"
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  value={password}
                  disabled={isBusy}
                  error={fieldErrors.password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    clearFieldError('password');
                  }}
                  labelAction={
                    <button
                      type="button"
                      onClick={() => switchMode('forgot')}
                      disabled={isBusy}
                      className="text-[12.5px] font-medium text-white/55 hover:text-white/90 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 rounded"
                    >
                      Forgot password?
                    </button>
                  }
                />

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={isBusy}
                    className="liquid-glass-cta w-full h-12 rounded-full text-[14.5px] font-semibold tracking-[-0.01em] flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap disabled:opacity-75 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b0c10]"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        <span>Logging in...</span>
                      </>
                    ) : isSuccessLocked ? (
                      <>
                        <CheckCircle2 className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                        <span>Authenticated</span>
                      </>
                    ) : (
                      <span>Log In</span>
                    )}
                  </button>
                </div>

                <p className="pt-2 text-center text-[13px] text-white/50">
                  Don&apos;t have an account?{' '}
                  <button
                    type="button"
                    onClick={() => switchMode('signup')}
                    disabled={isBusy}
                    className="font-medium text-white/85 hover:text-white underline underline-offset-4 decoration-white/25 hover:decoration-white/60 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Sign up
                  </button>
                </p>
              </motion.form>
            )}

            {mode === 'signup' && (
              <motion.form
                key="signup-form"
                onSubmit={handleSignupSubmit}
                noValidate
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={VIEW_TRANSITION}
                className="space-y-4"
              >
                <GlassInput
                  id="signup-name"
                  label="Full name"
                  type="text"
                  name="fullName"
                  autoComplete="name"
                  placeholder="Alex Mercer"
                  value={fullName}
                  disabled={isBusy}
                  error={fieldErrors.fullName}
                  onChange={(e) => {
                    setFullName(e.target.value);
                    clearFieldError('fullName');
                  }}
                  onBlur={() => {
                    if (fullName.trim()) {
                      setFieldErrors((prev) => ({
                        ...prev,
                        fullName: validateFullName(fullName),
                      }));
                    }
                  }}
                />

                <GlassInput
                  id="signup-email"
                  label="Email address"
                  type="email"
                  name="email"
                  autoComplete="email"
                  placeholder="name@example.com"
                  value={email}
                  disabled={isBusy}
                  error={fieldErrors.email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    clearFieldError('email');
                  }}
                  onBlur={() => {
                    if (email.trim()) {
                      setFieldErrors((prev) => ({ ...prev, email: validateEmail(email) }));
                    }
                  }}
                />

                <div>
                  <GlassInput
                    id="signup-password"
                    label="Password"
                    type="password"
                    name="password"
                    autoComplete="new-password"
                    placeholder="Create a strong password"
                    value={password}
                    disabled={isBusy}
                    error={fieldErrors.password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      clearFieldError('password');
                      if (confirmPassword) {
                        clearFieldError('confirmPassword');
                      }
                    }}
                  />
                  <AnimatePresence initial={false}>
                    {password.length > 0 && (
                      <PasswordStrengthMeter strength={passwordStrength} />
                    )}
                  </AnimatePresence>
                </div>

                <GlassInput
                  id="signup-confirm-password"
                  label="Confirm password"
                  type="password"
                  name="confirmPassword"
                  autoComplete="new-password"
                  placeholder="Re-enter your password"
                  value={confirmPassword}
                  disabled={isBusy}
                  error={fieldErrors.confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    clearFieldError('confirmPassword');
                  }}
                  onBlur={() => {
                    if (confirmPassword) {
                      setFieldErrors((prev) => ({
                        ...prev,
                        confirmPassword: validateConfirmPassword(password, confirmPassword),
                      }));
                    }
                  }}
                />

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={isBusy}
                    className="liquid-glass-cta w-full h-12 rounded-full text-[14.5px] font-semibold tracking-[-0.01em] flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap disabled:opacity-75 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b0c10]"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        <span>Creating account...</span>
                      </>
                    ) : isSuccessLocked ? (
                      <>
                        <CheckCircle2 className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                        <span>Account created</span>
                      </>
                    ) : (
                      <span>Create Account</span>
                    )}
                  </button>
                </div>

                <p className="pt-2 text-center text-[13px] text-white/50">
                  Already have an account?{' '}
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    disabled={isBusy}
                    className="font-medium text-white/85 hover:text-white underline underline-offset-4 decoration-white/25 hover:decoration-white/60 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Log in
                  </button>
                </p>
              </motion.form>
            )}

            {mode === 'forgot' && (
              <motion.form
                key="forgot-form"
                onSubmit={handleForgotSubmit}
                noValidate
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={VIEW_TRANSITION}
                className="space-y-4"
              >
                <GlassInput
                  id="forgot-email"
                  label="Email address"
                  type="email"
                  name="email"
                  autoComplete="email"
                  placeholder="name@example.com"
                  value={email}
                  disabled={isBusy}
                  error={fieldErrors.email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    clearFieldError('email');
                    if (resetSent) setResetSent(false);
                  }}
                />

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={isBusy}
                    className="liquid-glass-cta w-full h-12 rounded-full text-[14.5px] font-semibold tracking-[-0.01em] flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap disabled:opacity-75 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b0c10]"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        <span>Sending link...</span>
                      </>
                    ) : resetSent ? (
                      <span>Resend Reset Link</span>
                    ) : (
                      <span>Send Reset Link</span>
                    )}
                  </button>
                </div>
              </motion.form>
            )}
          </AnimatePresence>
        </GlassAuthCard>
      </motion.main>
    </div>
  );
}
