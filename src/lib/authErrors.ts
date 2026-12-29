import { FirebaseError } from 'firebase/app';

export function getAuthErrorMessage(error: unknown): string {
  if (error instanceof FirebaseError) {
    switch (error.code) {
      case 'auth/invalid-credential':
      case 'auth/wrong-password':
      case 'auth/user-not-found':
        return 'Incorrect email or password. Please check your details and try again.';
      case 'auth/invalid-email':
        return 'Please enter a valid email address.';
      case 'auth/email-already-in-use':
        return 'An account with this email already exists. Try logging in instead.';
      case 'auth/weak-password':
        return 'This password is too weak. Choose a stronger password with at least 8 characters.';
      case 'auth/too-many-requests':
        return 'Too many attempts. Please wait a moment before trying again.';
      case 'auth/network-request-failed':
        return 'Network connection interrupted. Check your connection and try again.';
      case 'auth/user-disabled':
        return 'This account has been disabled. Please contact support.';
      case 'auth/missing-password':
        return 'Please enter your password.';
      case 'auth/operation-not-allowed':
        return 'Email and password sign-in is not yet enabled in the Firebase Console. Enable it under Authentication → Sign-in method.';
      default:
        return 'Unable to complete authentication right now. Please try again.';
    }
  }

  if (error instanceof Error && error.message) {
    if (error.message.includes('Missing or insufficient permissions')) {
      return 'Unable to save your account profile due to permissions. Please try again.';
    }
  }

  return 'Something went wrong. Please try again.';
}
