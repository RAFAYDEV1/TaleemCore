// Sign-ins are created over Firebase's REST API with the public web key, so no service account is needed.
import crypto from 'node:crypto';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };

let send: typeof fetch = (...args) => fetch(...args);
export const setIdentityFetch = (f: typeof fetch) => { send = f; };

async function identity(method: string, body: object): Promise<any> {
  const res = await send(`https://identitytoolkit.googleapis.com/v1/accounts:${method}?key=${firebaseConfig.apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const data: any = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || `Identity request failed (${res.status})`);
  return data;
}

// No look-alike characters (0/O, 1/l/I), because people type this by hand.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
export const temporaryPassword = () =>
  `Tc-${Array.from({ length: 10 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('')}`;

/** Creates a sign-in with a new temporary password. Null if the email already has one. */
export async function createLogin(email: string): Promise<string | null> {
  const password = temporaryPassword();
  try {
    await identity('signUp', { email, password });
    return password;
  } catch (err: any) {
    if (String(err.message).startsWith('EMAIL_EXISTS')) return null;
    throw err;
  }
}

/** False once the password was changed by any route (web, mobile, reset email) or no password is in use. */
export async function passwordStillTemporary(idToken: string): Promise<boolean> {
  const [user] = (await identity('lookup', { idToken })).users;
  if (!user.providerUserInfo?.some((p: any) => p.providerId === 'password')) return false;
  return Number(user.passwordUpdatedAt) - Number(user.createdAt) < 5000;
}
