// Integration tests against the local Postgres (docker) with the demo school seeded.
import 'dotenv/config';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import { eq, and, inArray } from 'drizzle-orm';
import { db, pool } from '../src/db/index.ts';
import {
  organizations, campuses, academicYears, students, notifications, notificationReads, deviceTokens, studentAttendance, invoices,
} from '../src/db/schema.ts';
import { mobilePortalRouter } from '../src/server/routes/mobile-portal.ts';
import { dispatchPendingPushes, expoSender, sendPushToProfiles, setPushSender } from '../src/server/push.ts';
import { visibleNotificationsFor } from '../src/server/notifications.ts';

const [org] = await db.select().from(organizations).where(eq(organizations.isDemo, true)).limit(1);
const skip = org ? false : 'demo school not seeded yet';
const [campus] = org ? await db.select().from(campuses).where(eq(campuses.organizationId, org.id)).limit(1) : [];
const years = org ? await db.select().from(academicYears).where(eq(academicYears.organizationId, org.id)) : [];
const year = years.find((y) => y.isActive) ?? years[0];
const kids = org ? await db.select().from(students).where(eq(students.organizationId, org.id)).limit(3) : [];

const userA = crypto.randomUUID();
const userB = crypto.randomUUID();
const ctxs: Record<string, any> = {};
function ctx(profileId: string, role: string, permissions: string[], linkedStudentIds: string[] = []) {
  return {
    profileId, effectiveRole: role, permissions, linkedStudentIds,
    organizationId: org.id, activeCampusId: campus.id, activeAcademicYearId: year.id,
    campusAccessIds: [campus.id], linkedStudentId: null, linkedEmployeeId: null, isDemoOrg: true,
  };
}

let base = '';
let server: any;
const created: string[] = [];

before(async () => {
  if (skip) return;
  ctxs.a = ctx(userA, 'school_admin', ['*']);
  ctxs.b = ctx(userB, 'school_admin', ['*']);
  ctxs.parent = ctx(userA, 'parent', ['parent_portal.view'], [kids[0].id, kids[1].id]);
  ctxs.student = ctx(userB, 'student', ['student_portal.view']);
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => { req.ctx = ctxs[String(req.headers['x-test-user'])]; next(); });
  app.use(mobilePortalRouter);
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server?.close();
  if (org) {
    await db.delete(notificationReads).where(inArray(notificationReads.profileId, [userA, userB]));
    await db.delete(deviceTokens).where(inArray(deviceTokens.profileId, [userA, userB]));
    if (created.length) await db.delete(notifications).where(inArray(notifications.id, created));
  }
  await pool.end();
});

async function call(user: string, path: string, method = 'GET', body?: object) {
  const res = await fetch(base + path, {
    method,
    headers: { 'x-test-user': user, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}

async function addNotification(values: Partial<typeof notifications.$inferInsert>) {
  const [row] = await db.insert(notifications).values({
    organizationId: org.id, eventCode: 'ANNOUNCEMENT', title: 'T', message: 'M', ...values,
  }).returning();
  created.push(row.id);
  return row;
}

test('mark-all-read by user A leaves user B unread', { skip }, async () => {
  const n = await addNotification({ recipientLabel: 'all' });
  const find = async (u: string) => (await call(u, '/mobile/notifications')).body.notifications.find((x: any) => x.id === n.id);
  assert.equal((await find('a')).isRead, false);
  assert.equal((await call('a', '/mobile/notifications/mark-all-read', 'POST')).status, 200);
  assert.equal((await find('a')).isRead, true);
  assert.equal((await find('b')).isRead, false);
});

test('one notification can be marked read', { skip }, async () => {
  const n = await addNotification({ recipientLabel: 'all' });
  assert.equal((await call('b', `/mobile/notifications/${n.id}/read`, 'POST')).status, 200);
  const row = (await call('b', '/mobile/notifications')).body.notifications.find((x: any) => x.id === n.id);
  assert.equal(row.isRead, true);
  assert.equal((await call('b', `/mobile/notifications/not-a-uuid/read`, 'POST')).status, 404);
});

test('a family never sees another student\'s or staff notifications', () => {
  const row = (id: string, recipientLabel: string, eventCode = 'X', recipientProfileId: string | null = null) =>
    ({ id, recipientLabel, eventCode, recipientProfileId });
  const rows = [
    row('mine', 'Ali Khan (ADM-1) · student · parent'),
    row('other', 'Sara Ali (ADM-2) · student · parent · accountant'),
    row('sms', 'Guardian (+923001234567)'),
    row('voucher', 'all', 'VOUCHER_DECISION'),
    row('approval', 'all', 'APPROVAL_DECISION'),
    row('broadcast', 'student, parent'),
    row('direct', 'whoever', 'X', 'me'),
    row('theirs', 'all', 'X', 'someone-else'),
  ];
  const ids = (role: string) => visibleNotificationsFor({ effectiveRole: role, profileId: 'me' } as any, rows, ['ADM-1']).map((r) => r.id);
  assert.deepEqual(ids('parent'), ['mine', 'broadcast', 'direct']);
  assert.deepEqual(ids('student'), ['mine', 'broadcast', 'direct']);
});

test('parent sees only linked children', { skip }, async () => {
  const res = await call('parent', '/mobile/parent');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.children.map((c: any) => c.id).sort(), [kids[0].id, kids[1].id].sort());
  assert.equal((await call('parent', `/mobile/parent?studentId=${kids[1].id}`)).body.selected.student.id, kids[1].id);
  assert.equal((await call('parent', `/mobile/parent?studentId=${kids[2].id}`)).status, 403);
  assert.equal((await call('student', '/mobile/parent')).status, 403);
});

test('admin KPIs match a row-by-row computation', { skip }, async () => {
  const scope = (t: typeof invoices | typeof studentAttendance) => and(eq(t.organizationId, org.id), eq(t.campusId, campus.id));
  // Other test files bill the same demo campus in parallel: read until the rows hold still around the request.
  const rows = async () => ({
    inv: await db.select().from(invoices).where(scope(invoices)).orderBy(invoices.id),
    att: await db.select().from(studentAttendance).where(scope(studentAttendance)).orderBy(studentAttendance.id),
  });
  let before, after, kpis;
  do {
    before = await rows();
    kpis = (await call('a', '/mobile/admin')).body.kpis;
    after = await rows();
  } while (JSON.stringify(before) !== JSON.stringify(after));
  const { inv, att } = after;
  assert.equal(kpis.totalBilled, inv.reduce((s, i) => s + Number(i.totalAmount), 0));
  assert.equal(kpis.totalCollected, inv.reduce((s, i) => s + Number(i.paidAmount), 0));
  assert.equal(kpis.overdueChallansCount, inv.filter((i) => i.status === 'overdue').length);
  const present = att.filter((a) => a.status === 'present' || a.status === 'late').length;
  assert.equal(kpis.attendanceRate, att.length ? Number(((present / att.length) * 100).toFixed(1)) : 100);
});

test('device token registration moves a token to the newest owner', { skip }, async () => {
  const token = `tok-${crypto.randomUUID()}`;
  for (const user of ['a', 'a', 'b']) assert.equal((await call(user, '/mobile/devices', 'POST', { token, platform: 'android' })).status, 200);
  const rows = await db.select().from(deviceTokens).where(eq(deviceTokens.token, token));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].profileId, userB);
  assert.equal((await call('b', '/mobile/devices', 'POST', { token, platform: 'windows' })).status, 400);
  // Only the owner can remove it.
  await call('a', `/mobile/devices/${token}`, 'DELETE');
  assert.equal((await db.select().from(deviceTokens).where(eq(deviceTokens.token, token))).length, 1);
  await call('b', `/mobile/devices/${token}`, 'DELETE');
  assert.equal((await db.select().from(deviceTokens).where(eq(deviceTokens.token, token))).length, 0);
});

test('push drops unregistered tokens and sends each direct notification once', { skip }, async () => {
  const good = `good-${crypto.randomUUID()}`;
  const dead = `dead-${crypto.randomUUID()}`;
  await db.insert(deviceTokens).values([{ token: good, profileId: userA, platform: 'ios' }, { token: dead, profileId: userA, platform: 'ios' }]);
  const sent: string[][] = [];
  setPushSender(async (tokens, payload) => {
    sent.push([payload.title, ...tokens]);
    return tokens.filter((t) => t.startsWith('dead-'));
  });
  await sendPushToProfiles([userA], { title: 'hi', body: 'b' });
  assert.equal((await db.select().from(deviceTokens).where(eq(deviceTokens.token, dead))).length, 0);
  await addNotification({ recipientProfileId: userA, title: 'direct-push' });
  await dispatchPendingPushes();
  await dispatchPendingPushes();
  assert.equal(sent.filter((s) => s[0] === 'direct-push').length, 1);
  setPushSender(async () => { throw new Error('fcm down'); });
  await addNotification({ recipientProfileId: userA });
  await dispatchPendingPushes(); // must not throw
});

test('student payload names subjects and never ships quiz answers', { skip }, async () => {
  const { academics } = (await call('a', '/mobile/student')).body;
  assert.ok(academics.timetable.every((t: any) => t.subjectName));
  assert.ok(academics.quizzes.every((q: any) => q.questions.every((x: any) => !('correctOptionIndex' in x))));
});

test('teacher payload lists submissions with the student name', { skip }, async () => {
  const { submissions } = (await call('a', '/mobile/teacher')).body;
  assert.ok(Array.isArray(submissions));
  assert.ok(submissions.every((s: any) => s.studentName));
});

test('expo sender reports only unregistered devices as dead', async () => {
  const real = globalThis.fetch;
  let sent: any;
  globalThis.fetch = (async (_url: any, init: any) => {
    sent = JSON.parse(init.body);
    return new Response(JSON.stringify({ data: [{ status: 'ok' }, { status: 'error', details: { error: 'DeviceNotRegistered' } }, { status: 'error', details: { error: 'MessageRateExceeded' } }] }));
  }) as typeof fetch;
  try {
    assert.deepEqual(await expoSender(['a', 'b', 'c'], { title: 't', body: 'b' }), ['b']);
    assert.equal(sent.length, 3);
    assert.equal(sent[1].to, 'b');
  } finally {
    globalThis.fetch = real;
  }
});
