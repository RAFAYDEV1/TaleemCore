import assert from 'node:assert/strict';
import test from 'node:test';
import { dayStatus, distanceMetres, historyStatus } from '../src/server/staffAttendance.ts';
import { newSchool, startApp } from './school.ts';
import { pool } from '../src/db/index.ts';

const hours = { schoolStartTime: '08:00', schoolEndTime: '14:00', lateGraceMinutes: 15, halfDayAfterMinutes: 120 };

test('present, late and half day come from the check-in time', () => {
  assert.deepEqual(dayStatus(hours, '07:50'), { status: 'present', lateMinutes: 0, leftEarly: false });
  assert.deepEqual(dayStatus(hours, '08:15'), { status: 'present', lateMinutes: 0, leftEarly: false });
  assert.deepEqual(dayStatus(hours, '08:16'), { status: 'late', lateMinutes: 16, leftEarly: false });
  assert.deepEqual(dayStatus(hours, '10:00'), { status: 'half_day', lateMinutes: 120, leftEarly: false });
});

test('leaving early is flagged, and under half the day is a half day', () => {
  assert.deepEqual(dayStatus(hours, '08:00', '14:00'), { status: 'present', lateMinutes: 0, leftEarly: false });
  assert.deepEqual(dayStatus(hours, '08:00', '12:00'), { status: 'present', lateMinutes: 0, leftEarly: true });
  assert.deepEqual(dayStatus(hours, '08:00', '10:59'), { status: 'half_day', lateMinutes: 0, leftEarly: true });
});

test('a day with no record is off, pending or absent', () => {
  const at = { today: '2026-12-24', now: '09:00', endTime: '14:00' };
  assert.equal(historyStatus({ ...at, date: '2026-12-23', working: true }), 'absent');
  assert.equal(historyStatus({ ...at, date: '2026-12-20', working: false }), 'off');
  assert.equal(historyStatus({ ...at, date: '2026-12-24', working: true }), 'pending');
  assert.equal(historyStatus({ ...at, date: '2026-12-24', now: '14:01', working: true }), 'absent');
});

test('distance between two points is in metres', () => {
  const school = { latitude: 31.5204, longitude: 74.3587 };
  assert.equal(Math.round(distanceMetres(school, school)), 0);
  const north = distanceMetres(school, { latitude: 31.5214, longitude: 74.3587 });
  assert.ok(north > 108 && north < 114, String(north));
});

test('admin sets the location once; staff check in and out only from there', async () => {
  const app = await startApp();
  try {
    const school = await newSchool(app);
    const { school_admin: admin, teacher, parent, hr_manager } = school.users;
    const here = { latitude: 31.5204, longitude: 74.3587, accuracy: 10 };
    assert.equal((await admin('PATCH', '/settings/organization', { settings: { workingDays: [0, 1, 2, 3, 4, 5, 6] } })).status, 200);

    let mine = (await teacher('GET', '/mobile/my-attendance')).body;
    assert.equal(mine.locationSet, false);
    assert.equal((await teacher('POST', '/mobile/check-in', here)).status, 409, 'no location yet');

    assert.equal((await teacher('PUT', '/mobile/campus-location', here)).status, 403);
    assert.equal((await admin('PUT', '/mobile/campus-location', { ...here, accuracy: 900 })).status, 400);
    assert.equal((await admin('PUT', '/mobile/campus-location', here)).status, 200);

    assert.equal((await admin('GET', '/mobile/my-attendance')).body.exempt, true);
    assert.equal((await admin('POST', '/mobile/check-in', here)).status, 403, 'admins do not check in');
    assert.equal((await parent('POST', '/mobile/check-in', here)).status, 403);
    assert.equal((await hr_manager('POST', '/mobile/check-in', here)).status, 409, 'no staff record linked');

    assert.equal((await teacher('POST', '/mobile/check-out', here)).status, 409, 'not checked in');
    assert.equal((await teacher('POST', '/mobile/check-in', { ...here, latitude: 31.6 })).status, 403, 'too far');
    assert.equal((await teacher('POST', '/mobile/check-in', { ...here, mocked: true })).status, 403, 'fake GPS');
    const inReply = await teacher('POST', '/mobile/check-in', here);
    assert.equal(inReply.status, 200, JSON.stringify(inReply.body));
    assert.equal((await teacher('POST', '/mobile/check-in', here)).status, 409, 'already in');
    assert.equal((await teacher('POST', '/mobile/check-out', here)).status, 200);
    assert.equal((await teacher('POST', '/mobile/check-out', here)).status, 409, 'already out');

    mine = (await teacher('GET', '/mobile/my-attendance')).body;
    assert.match(mine.today.checkIn, /^\d\d:\d\d$/);
    assert.match(mine.today.checkOut, /^\d\d:\d\d$/);

    const roster = (await admin('GET', '/attendance/staff')).body.roster;
    const row = roster.find((r: any) => r.employeeId === school.teacher.id);
    assert.equal(row.checkIn, mine.today.checkIn);
    const changed = { ...row, status: row.status === 'absent' ? 'present' : 'absent' };
    const noReason = await admin('POST', '/attendance/staff/bulk', { date: mine.date, entries: [{ ...changed, remarks: '' }] });
    assert.equal(noReason.status, 400, 'a correction needs a reason');
    assert.equal((await admin('POST', '/attendance/staff/bulk', { date: mine.date, entries: [{ ...changed, remarks: 'Was on duty elsewhere' }] })).status, 200);
  } finally {
    app.close();
    await pool.end();
  }
});
