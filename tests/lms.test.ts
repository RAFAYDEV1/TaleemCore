// Integration tests against the local Postgres (docker) with the demo school seeded.
import 'dotenv/config';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import { eq } from 'drizzle-orm';
import { db, pool } from '../src/db/index.ts';
import {
  organizations, campuses, academicYears, students, studentEnrollments, sections, subjects, employees, assignments, assignmentSubmissions, quizzes, quizAttempts,
} from '../src/db/schema.ts';
import { examsLmsRouter } from '../src/server/routes/exams-lms.ts';

const [org] = await db.select().from(organizations).where(eq(organizations.isDemo, true)).limit(1);
const skip = org ? false : 'demo school not seeded yet';

const ctxs: Record<string, any> = {};
let kids: (typeof students.$inferSelect)[] = [];
let assignmentId = '';
let quizId = '';
let base = '';
let server: any;

before(async () => {
  if (skip) return;
  const [campus] = await db.select().from(campuses).where(eq(campuses.organizationId, org.id)).limit(1);
  kids = await db.select().from(students).where(eq(students.organizationId, org.id)).limit(2);
  // Homework goes to the student's own section, so use the one they are enrolled in.
  const [enrolled] = await db.select().from(studentEnrollments).where(eq(studentEnrollments.studentId, kids[0].id)).limit(1);
  const [year] = await db.select().from(academicYears).where(eq(academicYears.id, enrolled.academicYearId));
  const [section] = await db.select().from(sections).where(eq(sections.id, enrolled.sectionId));
  const [subject] = await db.select().from(subjects).where(eq(subjects.organizationId, org.id)).limit(1);
  const [teacher] = await db.select().from(employees).where(eq(employees.organizationId, org.id)).limit(1);
  const common = { organizationId: org.id, campusId: campus.id, sectionId: section.id, subjectId: subject.id, teacherId: teacher.id, title: 'authz test' };
  [{ id: assignmentId }] = await db.insert(assignments).values({ ...common, academicYearId: year.id, dueAt: new Date() }).returning();
  [{ id: quizId }] = await db.insert(quizzes).values({ ...common, questions: [] }).returning();

  const ctx = (permissions: string[], linkedStudentId: string | null, organizationId = org.id) => ({ organizationId, permissions, linkedStudentId, activeAcademicYearId: year.id });
  ctxs.student = ctx(['student_portal.view', 'lms.submit'], kids[0].id);
  ctxs.teacher = ctx(['lms.view', 'lms.manage'], null);
  ctxs.parent = ctx(['parent_portal.view'], null);
  ctxs.outsider = ctx(['student_portal.view', 'lms.submit'], kids[0].id, crypto.randomUUID());

  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => { req.ctx = ctxs[String(req.headers['x-test-user'])]; next(); });
  app.use(examsLmsRouter);
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server?.close();
  if (assignmentId) await db.delete(assignments).where(eq(assignments.id, assignmentId));
  if (quizId) await db.delete(quizzes).where(eq(quizzes.id, quizId));
  await pool.end();
});

async function post(user: string, path: string, body: object) {
  const res = await fetch(base + path, { method: 'POST', headers: { 'x-test-user': user, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return res.status;
}

const submissions = () => db.select().from(assignmentSubmissions).where(eq(assignmentSubmissions.assignmentId, assignmentId));
const attempts = () => db.select().from(quizAttempts).where(eq(quizAttempts.quizId, quizId));

test('nobody can submit homework or a quiz as another student', { skip }, async () => {
  for (const user of ['student', 'teacher', 'parent']) {
    assert.equal(await post(user, `/lms/assignments/${assignmentId}/submit`, { studentId: kids[1].id, submissionText: 'x' }), 403);
    assert.equal(await post(user, `/lms/quizzes/${quizId}/attempt`, { studentId: kids[1].id, answers: {} }), 403);
  }
  assert.equal((await submissions()).length, 0);
  assert.equal((await attempts()).length, 0);
});

test('an assignment of another organization cannot be submitted to', { skip }, async () => {
  assert.equal(await post('outsider', `/lms/assignments/${assignmentId}/submit`, { submissionText: 'x' }), 404);
  assert.equal((await submissions()).length, 0);
});

test('a student submits as themselves', { skip }, async () => {
  assert.equal(await post('student', `/lms/assignments/${assignmentId}/submit`, { submissionText: 'mine' }), 201);
  assert.equal(await post('student', `/lms/quizzes/${quizId}/attempt`, { answers: {} }), 201);
  assert.deepEqual((await submissions()).map((s) => s.studentId), [kids[0].id]);
  assert.deepEqual((await attempts()).map((a) => a.studentId), [kids[0].id]);
});
