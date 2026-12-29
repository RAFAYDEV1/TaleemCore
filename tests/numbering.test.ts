// Needs the local Postgres with the demo school seeded.
import 'dotenv/config';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { eq, inArray } from 'drizzle-orm';
import { db, pool } from '../src/db/index.ts';
import { organizations, campuses, academicYears, sections, students, studentGuardians, guardians, profiles } from '../src/db/schema.ts';
import { admissionsStudentsRouter } from '../src/server/routes/admissions-students.ts';

const [org] = await db.select().from(organizations).where(eq(organizations.isDemo, true)).limit(1);
after(() => pool.end());

test('two enrolments at once get different numbers with the school prefix', { skip: !org && 'demo school not seeded yet' }, async (t) => {
  const [campus] = await db.select().from(campuses).where(eq(campuses.organizationId, org.id)).limit(1);
  const [year] = await db.select().from(academicYears).where(eq(academicYears.organizationId, org.id)).limit(1);
  const [section] = (await db.select().from(sections).where(eq(sections.organizationId, org.id))).filter((s) => s.campusId === campus.id);
  const [me] = await db.select().from(profiles).where(eq(profiles.organizationId, org.id)).limit(1);

  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => ((req.ctx = { organizationId: org.id, activeCampusId: campus.id, activeAcademicYearId: year.id, profileId: me.id, fullName: 'Test', permissions: ['students.create'] }), next()));
  app.use(admissionsStudentsRouter);
  const server = app.listen(0);
  const made: any[] = [];
  t.after(async () => {
    server.close();
    const ids = made.map((s) => s.id);
    if (!ids.length) return;
    const links = await db.select().from(studentGuardians).where(inArray(studentGuardians.studentId, ids));
    await db.delete(students).where(inArray(students.id, ids));
    if (links.length) await db.delete(guardians).where(inArray(guardians.id, links.map((l) => l.guardianId)));
  });

  const enrol = async (firstName: string) => {
    const res = await fetch(`http://127.0.0.1:${(server.address() as any).port}/students`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ firstName, lastName: 'Numbering', dateOfBirth: '2015-05-01', sectionId: section.id, guardianName: 'G', guardianPhone: '03000000000' }),
    });
    assert.equal(res.status, 201);
    made.push(((await res.json()) as any).student);
  };
  await Promise.all([enrol('One'), enrol('Two')]);
  assert.equal(new Set(made.map((s) => s.admissionNumber)).size, 2);
  assert.ok(made.every((s) => s.admissionNumber.startsWith(`${org.admissionPrefix}-`)));
});
