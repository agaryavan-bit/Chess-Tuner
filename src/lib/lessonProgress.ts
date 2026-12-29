import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';

export interface LessonProgressRecord {
  userId: string;
  openingId: string;
  variationId: string;
  completed: boolean;
  bestStep: number;
  totalSteps: number;
}

export async function fetchAllLessonProgress(): Promise<Record<string, LessonProgressRecord>> {
  const uid = auth.currentUser?.uid;
  if (!uid) return {};

  const collectionPath = `users/${uid}/lessonProgress`;
  try {
    const q = query(
      collection(db, collectionPath),
      where('userId', '==', uid),
      limit(50),
    );
    const snapshot = await getDocs(q);
    const records: Record<string, LessonProgressRecord> = {};
    snapshot.forEach((docSnap) => {
      const data = docSnap.data() as Partial<LessonProgressRecord>;
      if (
        typeof data.openingId === 'string' &&
        typeof data.variationId === 'string' &&
        typeof data.completed === 'boolean' &&
        typeof data.bestStep === 'number' &&
        typeof data.totalSteps === 'number'
      ) {
        records[data.openingId] = {
          userId: uid,
          openingId: data.openingId,
          variationId: data.variationId,
          completed: data.completed,
          bestStep: data.bestStep,
          totalSteps: data.totalSteps,
        };
      }
    });
    return records;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, collectionPath);
  }
}

export async function saveLessonProgress(params: {
  openingId: string;
  variationId: string;
  completed: boolean;
  bestStep: number;
  totalSteps: number;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;

  const safeTotal = Math.max(1, Math.min(200, Math.round(params.totalSteps)));
  const safeBest = Math.max(0, Math.min(safeTotal, Math.round(params.bestStep)));
  const docPath = `users/${uid}/lessonProgress/${params.openingId}`;

  try {
    await setDoc(doc(db, 'users', uid, 'lessonProgress', params.openingId), {
      userId: uid,
      openingId: params.openingId,
      variationId: params.variationId,
      completed: Boolean(params.completed),
      bestStep: safeBest,
      totalSteps: safeTotal,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}
