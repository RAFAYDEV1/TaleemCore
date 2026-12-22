// Needs the local Postgres with the demo school seeded.
import 'dotenv/config';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import { eq } from 'drizzle-orm';
import { db, pool } from '../src/db/index.ts';
import { organizations, profiles, roles, userRoles, students, guardians, studentGuardians } from '../src/db/schema.ts';
import { usersAccessRouter } from '../src/server/routes/users-access.ts';

const [org] = await db.select().from(organizations).where(eq(organizations.isDemo, true)).limit(1);
after(() => pool.end());

test('an admin can link a parent to a child', { skip: !org && 'demo school not seeded yet' }, async (t) => {
  const [role] = (await db.select().from(roles).where(eq(roles.organizationId, org.id))).filter((r) => r.code === 'parent');
  const [me] = await db.insert(profiles).values({ organizationId: org.id, fullName: 'Link Test', email: `${crypto.randomUUID()}@test.invalid`, campusAccessIds: [] }).returning();
  await db.insert(userRoles).values({ userId: me.id, roleId: role.id, organizationId: org.id });
  const [kid] = await db.insert(students).values({ organizationId: org.id, campusId: (await db.select().from(students).where(eq(students.organizationId, org.id)).limit(1))[0].campusId, admissionNumber: `T-${crypto.randomUUID()}`, firstName: 'Link', lastName: 'Kid', gender: 'male', dateOfBirth: '2015-01-01', admissionDate: '2026-01-01', address: 'x', city: 'x', emergencyContact: '0300' }).returning();
  const [guardian] = await db.insert(guardians).values({ organizationId: org.id, fullName: 'G', primaryPhone: '0300' }).returning();
  await db.insert(studentGuardians).values({ organizationId: org.id, studentId: kid.id, guardianId: guardian.id, relationship: 'father', isPrimary: true });

  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => ((req.ctx = { organizationId: org.id, profileId: null, fullName: 'Test', permissions: ['settings.manage'] }), next()));
  app.use(usersAccessRouter);
  const server = app.listen(0);
  t.after(async () => {
    server.close();
    await db.delete(students).where(eq(students.id, kid.id));
    await db.delete(guardians).where(eq(guardians.id, guardian.id));
    await db.delete(userRoles).where(eq(userRoles.userId, me.id));
    await db.delete(profiles).where(eq(profiles.id, me.id));
  });

  const put = async (recordId: string) =>
    (await fetch(`http://127.0.0.1:${(server.address() as any).port}/settings/users/${me.id}/record`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ recordId }) })).status;
  const linked = async () => (await db.select().from(guardians).where(eq(guardians.id, guardian.id)))[0].profileId;

  assert.equal(await put(crypto.randomUUID()), 400);
  assert.equal(await put(kid.id), 200);
  assert.equal(await linked(), me.id);
  assert.equal(await put(''), 200);
  assert.equal(await linked(), null);
});
