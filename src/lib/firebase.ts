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
  type User,
  signOut,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

export const signInWithGoogle = () => signInWithPopup(auth, googleAuthProvider);

// The return link puts a "Continue" button on Firebase's "email verified" page.
async function sendVerification(user: User) {
  try {
    await sendEmailVerification(user, { url: window.location.origin });
  } catch (e: any) {
    if (e?.code !== 'auth/unauthorized-continue-uri') throw e;
    await sendEmailVerification(user); // domain not in Firebase's authorized list: send without it
  }
}

export async function signUpWithEmail(fullName: string, email: string, password: string) {
  const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
  if (fullName.trim()) {
    await updateProfile(credential.user, { displayName: fullName.trim() });
  }
  // The API refuses unverified emails, so send the verification mail right away.
  await sendVerification(credential.user).catch(() => {});
  return credential;
}

export async function resendVerificationEmail() {
  if (!auth.currentUser) throw new Error('Not signed in.');
  await sendVerification(auth.currentUser);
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
  const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
  // Accounts an admin created have had no verification mail yet.
  if (!credential.user.emailVerified) await sendVerification(credential.user).catch(() => {});
  return credential;
}

export async function resetPassword(email: string) {
  return sendPasswordResetEmail(auth, email.trim());
}

// Public read-only demo: a flag for this browser tab, no account involved.
const DEMO_KEY = 'demoGuest';
export const isDemoGuest = () => sessionStorage.getItem(DEMO_KEY) === '1';
export function enterDemo() {
  sessionStorage.setItem(DEMO_KEY, '1');
  window.location.reload();
}

export async function logOut() {
  if (isDemoGuest()) {
    sessionStorage.removeItem(DEMO_KEY);
    window.location.reload();
    return;
  }
  await signOut(auth);
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user && isDemoGuest()) {
    const guestHeaders = new Headers(init.headers);
    guestHeaders.set('x-demo-guest', '1');
    if (typeof init.body === 'string') guestHeaders.set('Content-Type', 'application/json');
    return fetch(input, { ...init, headers: guestHeaders });
  }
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
