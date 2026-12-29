import { useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { LogOut, Trash2, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

interface AccountModalProps {
  onClose: () => void;
}

function formatDeleteError(error: unknown): string {
  const code =
    typeof error === 'object' && error && 'code' in error
      ? String((error as { code?: string }).code)
      : '';
  if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
    return 'Incorrect password. Please try again.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Too many attempts. Please wait a moment and try again.';
  }
  if (code === 'auth/requires-recent-login') {
    return 'Please re-enter your password to confirm account deletion.';
  }
  return error instanceof Error ? error.message : 'Unable to delete account right now.';
}

export function AccountModal({ onClose }: AccountModalProps) {
  const { user, logOut, deleteAccount } = useAuth();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleLogOut = async () => {
    setBusy(true);
    setError(null);
    try {
      await logOut();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign out.');
      setBusy(false);
    }
  };

  const handleDelete = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await deleteAccount(password);
      onClose();
    } catch (err) {
      setError(formatDeleteError(err));
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-4"
      onClick={() => !busy && onClose()}
      role="dialog"
      aria-modal="true"
      aria-label="Account settings"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 10 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        className="liquid-glass-card w-full max-w-[420px] rounded-[28px] p-5 sm:p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[18px] font-semibold text-white">Account</h2>
            <p className="text-[12.5px] text-white/55 truncate mt-0.5">
              {user?.displayName || 'Chess Tuner Player'}
            </p>
            {user?.email && (
              <p className="text-[11.5px] text-white/40 truncate">{user.email}</p>
            )}
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close account modal"
            className="liquid-glass-control w-8 h-8 rounded-full inline-flex items-center justify-center text-white/75 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <AnimatePresence>
          {error && (
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              className="liquid-glass-notice-error rounded-2xl px-3.5 py-2.5 text-[12.5px] text-rose-200"
            >
              {error}
            </motion.div>
          )}
        </AnimatePresence>

        {!confirmingDelete ? (
          <div className="space-y-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={handleLogOut}
              className="liquid-glass-control w-full h-11 rounded-full inline-flex items-center justify-center gap-2 text-[13px] font-medium text-white cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setError(null);
                setConfirmingDelete(true);
              }}
              className="w-full h-11 rounded-full inline-flex items-center justify-center gap-2 text-[13px] font-semibold bg-rose-500/18 hover:bg-rose-500/28 ring-1 ring-rose-300/35 text-rose-200 hover:text-white transition cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
              Delete Account &amp; All Data
            </button>
          </div>
        ) : (
          <form onSubmit={handleDelete} className="space-y-4">
            <div className="rounded-2xl bg-rose-500/12 ring-1 ring-rose-300/30 p-3.5 text-[12.5px] text-rose-100 leading-relaxed">
              This permanently deletes your login account, saved opening progress, bot game history,
              and online multiplayer ratings. This action cannot be undone.
            </div>

            {user?.email && (
              <div>
                <label className="block text-[12px] font-medium text-white/65 mb-1.5">
                  Confirm Password
                </label>
                <div className="liquid-glass-input rounded-2xl px-3.5 py-2.5">
                  <input
                    type="password"
                    required
                    autoFocus
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full bg-transparent text-[14px] text-white placeholder:text-white/30 outline-none"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setConfirmingDelete(false);
                  setPassword('');
                  setError(null);
                }}
                className="liquid-glass-control h-10 rounded-full text-[12.5px] font-medium text-white/85 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="h-10 rounded-full bg-rose-500 hover:bg-rose-400 text-white text-[12.5px] font-semibold transition disabled:opacity-50 cursor-pointer"
              >
                {busy ? 'Deleting…' : 'Permanently Delete'}
              </button>
            </div>
          </form>
        )}
      </motion.div>
    </div>
  );
}
