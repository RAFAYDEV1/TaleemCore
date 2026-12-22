// Integration test against the local Postgres (docker).
import 'dotenv/config';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { eq } from 'drizzle-orm';
import { db, pool } from '../src/db/index.ts';
import { organizations, campuses, academicYears, profiles, roles, userRoles, accounts, auditLogs } from '../src/db/schema.ts';
import { resolveUserContext } from '../src/server/rbac.ts';
import { onboard } from '../src/server/routes/onboarding.ts';
import { sessionDashboardRouter } from '../src/server/routes/session-dashboard.ts';

after(() => pool.end());

test('new user creates a school, is its admin, and cannot create a second', async () => {
  process.env.ALLOW_DEMO_SIGNUP = 'false';
  const stamp = Date.now();
  const user = { uid: `own-${stamp}`, email: `own-${stamp}@example.com`, email_verified: true };
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.user = { ...user, email_verified: req.headers['x-unverified'] ? false : true };
    next();
  });
  app.post('/session/onboard', onboard);
  app.use(resolveUserContext, sessionDashboardRouter);
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${(srv.address() as any).port}`;
  const post = (body: object, headers = {}) =>
    fetch(`${base}/session/onboard`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const school = { mode: 'new_school', schoolName: `Test School ${stamp}` };
  let orgId: string | undefined;
  try {
    const before = await fetch(`${base}/session/bootstrap`);
    assert.equal(before.status, 403);
    assert.match((await before.json()).error, /no school is linked/i);

    assert.equal((await post(school, { 'x-unverified': '1' })).status, 403);
    assert.equal((await post({ mode: 'demo' })).status, 403);
    assert.equal((await post({ mode: 'new_school', schoolName: 'ab' })).status, 400);

    const both = await Promise.all([post(school), post(school)]);
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
    orgId = (await both.find((r) => r.status === 201)!.json()).organizationId;

    const boot = await fetch(`${base}/session/bootstrap`);
    assert.equal(boot.status, 200);
    const data = await boot.json();
    assert.equal(data.organization.id, orgId);
    assert.equal(data.user.effectiveRole, 'school_admin');
    assert.equal(data.campuses.length, 1);
    assert.equal((await fetch(`${base}/dashboard/overview`)).status, 200);
  } finally {
    srv.close();
    const [p] = await db.select().from(profiles).where(eq(profiles.email, user.email));
    if (p) await db.delete(userRoles).where(eq(userRoles.userId, p.id));
    if (orgId) {
      for (const t of [auditLogs, accounts, academicYears, roles] as const) await db.delete(t).where(eq(t.organizationId, orgId));
    }
    if (p) await db.delete(profiles).where(eq(profiles.id, p.id));
    if (orgId) {
      await db.delete(campuses).where(eq(campuses.organizationId, orgId));
      await db.delete(organizations).where(eq(organizations.id, orgId));
    }
  }
});
