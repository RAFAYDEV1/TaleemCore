// Against the local Postgres (docker), through the real app.
import 'dotenv/config';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db, pool } from '../src/db/index.ts';
import { profiles } from '../src/db/schema.ts';
import { startApp } from './school.ts';

after(() => pool.end());

test('a new Firebase account for the same email starts from nothing', async () => {
  const app = await startApp();
  const email = `gone-${crypto.randomUUID().slice(0, 8)}@test.invalid`;
  const now = () => Math.floor(Date.now() / 1000);
  const call = (path: string, uid: string, auth_time: number, body?: object) =>
    fetch(app.base + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${JSON.stringify({ uid, email, email_verified: true, auth_time })}` },
      body: body && JSON.stringify(body),
    });
  const uids = [crypto.randomUUID(), crypto.randomUUID()];
  try {
    assert.equal((await call('/session/onboard', uids[0], now(), { schoolName: 'Gone School' })).status, 201);
    // A token from before the profile existed clears nothing.
    assert.equal((await call('/session/bootstrap', uids[1], now() - 3600)).status, 401);
    assert.equal((await db.select().from(profiles).where(eq(profiles.email, email))).length, 1);

    const fresh = await call('/session/bootstrap', uids[1], now() + 1);
    assert.match((await fresh.json()).error, /no school is linked/i);
    assert.equal((await db.select().from(profiles).where(eq(profiles.email, email))).length, 0);
    assert.equal((await call('/session/onboard', uids[1], now(), { schoolName: 'New School' })).status, 201);
  } finally {
    app.close();
  }
});
