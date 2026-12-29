// Against the local Postgres (docker), through the real app.
import 'dotenv/config';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db, pool } from '../src/db/index.ts';
import { employees, profiles } from '../src/db/schema.ts';
import { setIdentityFetch } from '../src/server/tempPassword.ts';
import { newSchool, startApp } from './school.ts';

after(() => pool.end());

test('a new teacher gets a sign-in; other staff do not', async () => {
  const app = await startApp();
  try {
    const name = `Teach ${crypto.randomUUID().slice(0, 8)}`;
    const school = await newSchool(app, name);
    // Every sign-up gets its own uid, as Firebase does.
    setIdentityFetch(async () => new Response(JSON.stringify({ localId: crypto.randomUUID() })));
    const loginOf = async (employeeId: string) => {
      const [e] = await db.select().from(employees).where(eq(employees.id, employeeId));
      return e.profileId ? (await db.select().from(profiles).where(eq(profiles.id, e.profileId)))[0] : null;
    };
    const teacher = await school.addStaff('Nadia');
    const login = await loginOf(teacher.id);
    assert.match(login!.email, /^nadiastaff-emp\d+(-\d+)?@teach[0-9a-f]{8}\.com$/);
    assert.equal(login!.mustChangePassword, true);
    const clerk = await school.addStaff('Clerk', { isTeacher: false });
    assert.equal(await loginOf(clerk.id), null);

    await db.update(employees).set({ profileId: null }).where(eq(employees.id, teacher.id));
    const retry = await school.users.school_admin('POST', '/staff/provision-logins');
    assert.equal(retry.body.failed, 0);
    assert.ok(await loginOf(teacher.id));
  } finally {
    app.close();
  }
});
