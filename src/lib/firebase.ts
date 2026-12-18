import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  sendPasswordResetEmail,
  sendEmailVerification,
  signOut,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

export const signInWithGoogle = () => signInWithPopup(auth, googleAuthProvider);

export async function signUpWithEmail(fullName: string, email: string, password: string) {
  const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
  if (fullName.trim()) {
    await updateProfile(credential.user, { displayName: fullName.trim() });
  }
  // The API refuses unverified emails, so send the verification mail right away.
  await sendEmailVerification(credential.user).catch(() => {});
  return credential;
}

export async function resendVerificationEmail() {
  if (!auth.currentUser) throw new Error('Not signed in.');
  await sendEmailVerification(auth.currentUser);
}

// Pulls the latest verified flag from Firebase and forces a fresh token that carries it.
export async function refreshEmailVerified(): Promise<boolean> {
  const user = auth.currentUser;
  if (!user) return false;
  await user.reload();
  await user.getIdToken(true);
  return user.emailVerified;
}

export async function signInWithEmail(email: string, password: string) {
  return signInWithEmailAndPassword(auth, email.trim(), password);
}

export async function resetPassword(email: string) {
  return sendPasswordResetEmail(auth, email.trim());
}

export const logOut = () => signOut(auth);

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('User must be signed in.');
  }
  const token = await user.getIdToken(Boolean((init as any)._retried));
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(input, { ...init, headers });
  if (res.status === 403 && !user.emailVerified && !(init as any)._retried) {
    // The user may have just verified their email: refresh the cached token and retry once.
    await user.reload();
    if (user.emailVerified) return authFetch(input, { ...init, _retried: true } as RequestInit);
  }
  return res;
}
