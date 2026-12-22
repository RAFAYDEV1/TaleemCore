// Needs the local Postgres with the demo school seeded.
import 'dotenv/config';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db, pool } from '../src/db/index.ts';
import { organizations, students } from '../src/db/schema.ts';
import { requireOwnIds } from '../src/server/ownIds.ts';

const [org] = await db.select().from(organizations).where(eq(organizations.isDemo, true)).limit(1);
after(() => pool.end());

async function run(ctx: object, body: object) {
  let status = 200;
  const res: any = { status: (c: number) => ((status = c), res), json: () => res };
  await requireOwnIds({ method: 'POST', body, ctx } as any, res, () => {});
  return status;
}

test('a write cannot name another school or campus', { skip: !org && 'demo school not seeded yet' }, async () => {
  const [kid] = await db.select().from(students).where(eq(students.organizationId, org.id)).limit(1);
  const staff = { organizationId: org.id, effectiveRole: 'school_admin', orgWideAccess: true, campusAccessIds: [] };
  const nested = { entries: [{ studentId: kid.id }] };

  assert.equal(await run(staff, nested), 200);
  assert.equal(await run({ ...staff, organizationId: crypto.randomUUID() }, nested), 400);
  assert.equal(await run(staff, { studentIds: [kid.id, crypto.randomUUID()] }), 400);
  assert.equal(await run({ ...staff, effectiveRole: 'teacher', orgWideAccess: false }, nested), 400);
  assert.equal(await run(staff, { studentId: '', accountId: 'all' }), 200);
});
