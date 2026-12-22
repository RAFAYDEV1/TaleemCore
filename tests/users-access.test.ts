// Integration test: needs the local Postgres (docker) with the demo school already seeded (log in once).
import 'dotenv/config';
import test, { after } from 'node:test';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import express from 'express';
import { eq } from 'drizzle-orm';
import { db, pool } from '../src/db/index.ts';
import { organizations, campuses, profiles, userRoles } from '../src/db/schema.ts';
import { usersAccessRouter } from '../src/server/routes/users-access.ts';
import { setIdentityFetch } from '../src/server/tempPassword.ts';

setIdentityFetch(async () => new Response(JSON.stringify({ localId: `uid-${Math.random()}` })));

after(() => pool.end());

test('invite, duplicate, role change, self-protection', async (t) => {
  const [org] = await db.select().from(organizations).where(eq(organizations.isDemo, true)).limit(1);
  if (!org) return t.skip('demo school not seeded yet');
  const [campus] = await db.select().from(campuses).where(eq(campuses.organizationId, org.id)).limit(1);
  const email = `test-${Date.now()}@example.com`;

  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.ctx = { organizationId: org.id, profileId: '00000000-0000-0000-0000-000000000001', fullName: 'Test Admin', permissions: ['*'] };
    next();
  });
  app.use(usersAccessRouter);
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${(srv.address() as any).port}`;
  const call = (m: string, p: string, body?: object) =>
    fetch(base + p, { method: m, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });

  try {
    let r = await call('POST', '/settings/users', { email, fullName: 'T User', roleCode: 'teacher', campusIds: [campus.id] });
    assert.equal(r.status, 201);
    const { id, hasTemporaryPassword } = await r.json();
    assert.equal(hasTemporaryPassword, true);
    const added = (await (await call('GET', '/settings/users')).json()).users.find((x: any) => x.id === id);
    assert.match(added.temporaryPassword, /^Tc-/);
    assert.equal(added.hasLoggedIn, false);
    assert.equal((await call('POST', '/settings/users', { email, fullName: 'T', roleCode: 'teacher', campusIds: [campus.id] })).status, 409);
    assert.equal((await call('POST', '/settings/users', { email: 'x@y.com', fullName: 'T', roleCode: 'super_admin', campusIds: [campus.id] })).status, 400);
    assert.equal((await call('POST', '/settings/users', { email: 'z@y.com', fullName: 'T', roleCode: 'teacher', campusIds: [] })).status, 400);
    assert.equal((await call('PATCH', `/settings/users/${id}`, { roleCode: 'accountant', isActive: false })).status, 200);
    const list = await (await call('GET', '/settings/users')).json();
    const u = list.users.find((x: any) => x.id === id);
    assert.equal(u.roleCode, 'accountant');
    assert.equal(u.isActive, false);
    assert.equal((await call('DELETE', '/settings/users/00000000-0000-0000-0000-000000000000')).status, 404);
    assert.equal((await call('DELETE', `/settings/users/${id}`)).status, 200);
    assert.equal((await db.select().from(profiles).where(eq(profiles.id, id))).length, 0);
    assert.equal((await db.select().from(userRoles).where(eq(userRoles.userId, id))).length, 0);
  } finally {
    await db.delete(profiles).where(eq(profiles.email, email));
    srv.close();
  }
});

test('an existing account moves only from no school or the demo school', async (t) => {
  const [demo] = await db.select().from(organizations).where(eq(organizations.isDemo, true)).limit(1);
  if (!demo) return t.skip('demo school not seeded yet');
  const [campus] = await db.select().from(campuses).where(eq(campuses.organizationId, demo.id)).limit(1);
  const [other] = await db.insert(organizations).values({ ...demo, id: crypto.randomUUID(), name: 'Other School', slug: `other-${Date.now()}`, isDemo: false }).returning();
  const person = async (organizationId: string | null) =>
    (await db.insert(profiles).values({ organizationId, fullName: 'Existing', email: `existing-${crypto.randomUUID()}@test.invalid` }).returning())[0];
  const people = [await person(null), await person(other.id), await person(demo.id)];

  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => ((req.ctx = { organizationId: demo.id, profileId: null, fullName: 'Test', permissions: ['*'] }), next()));
  app.use(usersAccessRouter);
  const srv = app.listen(0);
  t.after(async () => {
    srv.close();
    for (const p of people) {
      await db.delete(userRoles).where(eq(userRoles.userId, p.id));
      await db.delete(profiles).where(eq(profiles.id, p.id));
    }
    await db.delete(organizations).where(eq(organizations.id, other.id));
  });
  const add = async (email: string) =>
    (await fetch(`http://127.0.0.1:${(srv.address() as any).port}/settings/users`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, fullName: 'X', roleCode: 'teacher', campusIds: [campus.id] }),
    })).status;

  assert.equal(await add(people[0].email), 201);
  assert.equal(await add(people[1].email), 409);
  assert.equal(await add(people[2].email), 409);
  assert.equal((await db.select().from(profiles).where(eq(profiles.id, people[0].id)))[0].organizationId, demo.id);
});
