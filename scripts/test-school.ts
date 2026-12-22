// Fills a running TEST server with one school and a test user per role, for trying the web and mobile apps by hand.
// Sign-ins are made in the local Firebase Auth emulator only, never in the real project. See docs/test-report.md.
import { newSchool, ROLES, type Caller } from '../tests/school.ts';
import { pool } from '../src/db/index.ts';

const emulator = process.env.FIREBASE_AUTH_EMULATOR_HOST;
if (!emulator) throw new Error('Set FIREBASE_AUTH_EMULATOR_HOST: this script only creates sign-ins in the emulator.');
const api = `${process.env.TEST_API_URL ?? 'http://127.0.0.1:3001'}/api`;
export const TEST_PASSWORD = 'Taleem-Test-1';

const identity = async (method: string, body: object) => {
  const res = await fetch(`http://${emulator}/identitytoolkit.googleapis.com/v1/accounts:${method}?key=test`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer owner' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${method}: ${data?.error?.message}`);
  return data;
};

const as = (email: string): Caller => async (method, path, body, headers = {}) => {
  const { idToken } = await identity('signInWithPassword', { email, password: TEST_PASSWORD, returnSecureToken: true });
  const res = await fetch(api + path, {
    method,
    headers: { authorization: `Bearer ${idToken}`, 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

const tag = process.argv[2] ?? 'test';
for (const role of ['school_admin', ...ROLES]) {
  const { localId } = await identity('signUp', { email: `${role}-${tag}@test.invalid`, password: TEST_PASSWORD });
  await identity('update', { localId, emailVerified: true });
}
const school = await newSchool({ as }, 'Test School', tag);
console.log(`School ready. Sign in with the password in scripts/test-school.ts as:\n${['school_admin', ...ROLES].map(school.email).join('\n')}`);
await pool.end();
