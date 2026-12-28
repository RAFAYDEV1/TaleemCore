// Sign-ins are created over Firebase's REST API with the public web key, so no service account is needed.
import crypto from 'node:crypto';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import { fallbackSecret } from './paymentGateways.ts';

let send: typeof fetch = (...args) => fetch(...args);
export const setIdentityFetch = (f: typeof fetch) => { send = f; };

async function identity(method: string, body: object): Promise<any> {
  // The same variable firebase-admin uses to verify tokens against a local emulator.
  const emulator = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const origin = emulator ? `http://${emulator}/identitytoolkit.googleapis.com` : 'https://identitytoolkit.googleapis.com';
  const res = await send(`${origin}/v1/accounts:${method}?key=${firebaseConfig.apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const data: any = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || `Identity request failed (${res.status})`);
  return data;
}

// No look-alike characters (0/O, 1/l/I), because people may type this by hand.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

// Derived from the server secret, so the admin can be shown it again without it being stored anywhere.
// shortcut: changing GATEWAY_SIGNING_SECRET makes unused passwords display wrongly; delete and re-add those users.
export function temporaryPassword(profileId: string): string {
  const hash = crypto.createHmac('sha256', fallbackSecret()).update(`temp-password:${profileId}`).digest();
  return `Tc-${[...hash.subarray(0, 10)].map((b) => ALPHABET[b % ALPHABET.length]).join('')}`;
}

/** Creates the sign-in and returns its Firebase uid. Null if the email already has one. */
export async function createLogin(email: string, password: string): Promise<string | null> {
  try {
    return (await identity('signUp', { email, password })).localId;
  } catch (err: any) {
    if (String(err.message).startsWith('EMAIL_EXISTS')) return null;
    throw err;
  }
}

/** Removes a sign-in we created that nobody has used, by signing in with its temporary password. */
export async function deleteUnusedLogin(email: string, password: string): Promise<void> {
  const { idToken } = await identity('signInWithPassword', { email, password, returnSecureToken: true });
  await identity('delete', { idToken });
}

/** False once the password was changed by any route (web, mobile, reset email) or no password is in use. */
export async function passwordStillTemporary(idToken: string, resetAt?: Date | null): Promise<boolean> {
  const [user] = (await identity('lookup', { idToken })).users;
  if (!user.providerUserInfo?.some((p: any) => p.providerId === 'password')) return false;
  // An admin reset moves the starting point from account creation to the reset.
  return Number(user.passwordUpdatedAt) - Math.max(Number(user.createdAt), resetAt?.getTime() ?? 0) < 5000;
}
