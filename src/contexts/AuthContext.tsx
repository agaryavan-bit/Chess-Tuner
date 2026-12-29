import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  createUserWithEmailAndPassword,
  deleteUser,
  EmailAuthProvider,
  onAuthStateChanged,
  reauthenticateWithCredential,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { collection, deleteDoc, doc, getDocs, query, serverTimestamp, setDoc, where } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { mpClient, saveActiveMatchId } from '../lib/multiplayerClient';
import { normalizeEmail, PROFILE_CONSTRAINTS } from '../lib/validation';

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  /** True while holding on the auth card briefly to show success feedback before fading to black. */
  isEnteringApp: boolean;
  signUp: (params: { fullName: string; email: string; password: string }) => Promise<void>;
  logIn: (params: { email: string; password: string }) => Promise<void>;
  logOut: () => Promise<void>;
  deleteAccount: (password: string) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const SUCCESS_FEEDBACK_HOLD_MS = 780;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isEnteringApp, setIsEnteringApp] = useState(false);
  const pendingEntryRef = useRef(false);
  const entryTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);

      // Keep auth route protected and reflect authenticated state in URL while preserving invite query params.
      const search = window.location.search || '';
      if (nextUser) {
        if (!pendingEntryRef.current && window.location.pathname !== '/app') {
          window.history.replaceState(null, '', `/app${search}`);
        }
      } else if (window.location.pathname !== '/') {
        window.history.replaceState(null, '', `/${search}`);
      }
    });

    return () => {
      unsubscribe();
      if (entryTimerRef.current !== null) {
        window.clearTimeout(entryTimerRef.current);
      }
    };
  }, []);

  const scheduleEntryTransition = useCallback(() => {
    if (entryTimerRef.current !== null) {
      window.clearTimeout(entryTimerRef.current);
    }
    entryTimerRef.current = window.setTimeout(() => {
      pendingEntryRef.current = false;
      setIsEnteringApp(false);
      const search = window.location.search || '';
      if (window.location.pathname !== '/app') {
        window.history.replaceState(null, '', `/app${search}`);
      }
    }, SUCCESS_FEEDBACK_HOLD_MS);
  }, []);

  const signUp = useCallback(
    async ({
      fullName,
      email,
      password,
    }: {
      fullName: string;
      email: string;
      password: string;
    }) => {
      const cleanName = fullName.trim().slice(0, PROFILE_CONSTRAINTS.fullNameMaxLength);
      const cleanEmail = normalizeEmail(email).slice(0, PROFILE_CONSTRAINTS.emailMaxLength);

      pendingEntryRef.current = true;
      setIsEnteringApp(true);

      try {
        const credential = await createUserWithEmailAndPassword(auth, cleanEmail, password);
        const createdUser = credential.user;

        await updateProfile(createdUser, { displayName: cleanName });

        const profilePath = `users/${createdUser.uid}`;
        try {
          await setDoc(doc(db, 'users', createdUser.uid), {
            uid: createdUser.uid,
            fullName: cleanName,
            email: createdUser.email ?? cleanEmail,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (firestoreError) {
          handleFirestoreError(firestoreError, OperationType.CREATE, profilePath);
        }

        scheduleEntryTransition();
      } catch (error) {
        pendingEntryRef.current = false;
        setIsEnteringApp(false);
        throw error;
      }
    },
    [scheduleEntryTransition],
  );

  const logIn = useCallback(
    async ({ email, password }: { email: string; password: string }) => {
      const cleanEmail = normalizeEmail(email);

      pendingEntryRef.current = true;
      setIsEnteringApp(true);

      try {
        await signInWithEmailAndPassword(auth, cleanEmail, password);
        scheduleEntryTransition();
      } catch (error) {
        pendingEntryRef.current = false;
        setIsEnteringApp(false);
        throw error;
      }
    },
    [scheduleEntryTransition],
  );

  const sendPasswordReset = useCallback(async (email: string) => {
    const cleanEmail = normalizeEmail(email);
    await sendPasswordResetEmail(auth, cleanEmail);
  }, []);

  const logOut = useCallback(async () => {
    mpClient.disconnect();
    saveActiveMatchId(null);
    await signOut(auth);
  }, []);

  const deleteAccount = useCallback(async (password: string) => {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      throw new Error('You must be signed in to delete your account.');
    }

    // Re-authenticate first so we never partially wipe data before failing on auth/requires-recent-login.
    if (currentUser.email) {
      if (!password) {
        throw new Error('Enter your password to confirm account deletion.');
      }
      const credential = EmailAuthProvider.credential(currentUser.email, password);
      await reauthenticateWithCredential(currentUser, credential);
    }

    const uid = currentUser.uid;
    const idToken = await currentUser.getIdToken(true);

    // 1. Wipe server-side multiplayer profile, ratings, and queue state.
    try {
      await fetch('/api/mp/me', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idToken}` },
      });
    } catch {
      // Non-fatal if server store has no record for this user
    }
    mpClient.disconnect();
    saveActiveMatchId(null);

    // 2. Delete all private Firestore subcollections and the user profile doc.
    const deleteCollectionDocs = async (subcollection: string) => {
      const q = query(collection(db, 'users', uid, subcollection), where('userId', '==', uid));
      const snap = await getDocs(q);
      await Promise.all(snap.docs.map((d) => deleteDoc(d.ref)));
    };
    await deleteCollectionDocs('lessonProgress');
    await deleteCollectionDocs('botGames');
    await deleteDoc(doc(db, 'users', uid));

    // 3. Permanently delete the Firebase Authentication account.
    await deleteUser(currentUser);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      authReady,
      isEnteringApp,
      signUp,
      logIn,
      logOut,
      deleteAccount,
      sendPasswordReset,
    }),
    [user, authReady, isEnteringApp, signUp, logIn, logOut, deleteAccount, sendPasswordReset],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider.');
  }
  return ctx;
}
