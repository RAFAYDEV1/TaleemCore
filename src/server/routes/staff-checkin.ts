// Staff check themselves in and out from their phone, at school. School admins set where "school" is.
import { Router } from 'express';
import { and, eq, gte, inArray, isNull, lte } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { employees, organizations, staffAttendance } from '../../db/schema.ts';
import { type ErpRequest, hasPermission, requirePermission } from '../rbac.ts';
import { workingDayTest } from '../approvals.ts';
import { writeAuditLog } from '../audit.ts';
import { Refused, sendError } from '../guard.ts';
import { dayStatus, distanceMetres, historyStatus } from '../staffAttendance.ts';
import { timePK, todayPK } from '../../lib/today.ts';

export const staffCheckinRouter = Router();

const EXEMPT = ['super_admin', 'school_admin', 'campus_admin'];
const NOT_STAFF = ['parent', 'student'];
const DEFAULT_RADIUS = 200;
/** A fix vaguer than this cannot say whether someone is inside the school. */
const MAX_ACCURACY = 150;

const clock = (at: Date | null) =>
  at ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at) : null;

const getOrg = async (id: string) => (await db.select().from(organizations).where(eq(organizations.id, id)).limit(1))[0];

function readFix(body: any) {
  const latitude = Number(body?.latitude);
  const longitude = Number(body?.longitude);
  const accuracy = Number(body?.accuracy);
  if (typeof body?.latitude !== 'number' || typeof body?.longitude !== 'number' || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    throw new Refused(400, 'Your location is missing. Turn on location and try again.');
  }
  if (body.mocked === true) throw new Refused(403, 'Turn off the fake location app, then try again.');
  if (!(accuracy >= 0 && accuracy <= MAX_ACCURACY)) throw new Refused(400, 'Your location is not precise enough. Step outside or turn on precise location.');
  return { latitude, longitude };
}

/** The signed-in person's staff record, refusing anyone who does not check in. */
async function staffOf(req: ErpRequest) {
  const ctx = req.ctx!;
  if (EXEMPT.includes(ctx.effectiveRole) || NOT_STAFF.includes(ctx.effectiveRole)) throw new Refused(403, 'Your account does not check in.');
  const [employee] = ctx.linkedEmployeeId ? await db.select().from(employees).where(eq(employees.id, ctx.linkedEmployeeId)).limit(1) : [];
  if (!employee) throw new Refused(409, 'Your account is not linked to a staff record. Ask your school admin to link it.');
  return employee;
}

/** Checks that the school has a location for this person's campus and that the phone is at it. */
async function atSchool(req: ErpRequest) {
  const fix = readFix(req.body);
  const employee = await staffOf(req);
  const org = await getOrg(req.ctx!.organizationId);
  const campus = org.settings.campusLocations?.[employee.campusId];
  if (!campus) throw new Refused(409, 'The school location has not been set yet. Ask your school admin to set it.');
  const away = Math.round(distanceMetres(campus, fix));
  if (away > campus.radius) throw new Refused(403, `You are ${away} m from school. Check in from within ${campus.radius} m.`);
  return { employee, org };
}

const todaysRow = async (employeeId: string) =>
  (await db.select().from(staffAttendance).where(and(eq(staffAttendance.employeeId, employeeId), eq(staffAttendance.attendanceDate, todayPK()))).limit(1))[0];

staffCheckinRouter.put('/mobile/campus-location', requirePermission('settings.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const fix = readFix(req.body);
    const radius = Math.min(2000, Math.max(50, Number(req.body.radius) || DEFAULT_RADIUS));
    const org = await getOrg(ctx.organizationId);
    const all = org.settings.campusLocations ?? {};
    // Days before the first location was set are never counted as absences.
    const location = { ...fix, radius, since: all[ctx.activeCampusId]?.since ?? todayPK() };
    await db.update(organizations)
      .set({ settings: { ...org.settings, campusLocations: { ...all, [ctx.activeCampusId]: location } }, updatedAt: new Date() })
      .where(eq(organizations.id, org.id));
    await writeAuditLog({
      organizationId: ctx.organizationId, campusId: ctx.activeCampusId, actorUserId: ctx.profileId, actorName: ctx.fullName,
      action: 'SET_CAMPUS_LOCATION', module: 'attendance', tableName: 'organizations', recordId: ctx.organizationId, newValues: location,
    });
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err, 'Set campus location error', 'Unable to save the school location.');
  }
});

staffCheckinRouter.post('/mobile/check-in', async (req: ErpRequest, res) => {
  try {
    const { employee, org } = await atSchool(req);
    const date = todayPK();
    const isWorking = await workingDayTest(db, org.id);
    if (!isWorking(date)) throw new Refused(409, 'Today is a holiday or off day, so there is nothing to check in to.');
    const time = timePK();
    const { status, lateMinutes } = dayStatus(org.settings, time);
    const [saved] = await db.insert(staffAttendance)
      .values({
        organizationId: org.id, campusId: employee.campusId, employeeId: employee.id, attendanceDate: date,
        status, lateMinutes, checkInAt: new Date(), source: 'mobile', markedBy: req.ctx!.profileId,
      })
      .onConflictDoNothing()
      .returning();
    if (saved) {
      res.json({ ok: true, status, checkIn: time, lateMinutes });
      return;
    }
    // Marked as arrived by the office without a time: record the time and keep their status.
    const [filled] = await db.update(staffAttendance)
      .set({ checkInAt: new Date() })
      .where(and(eq(staffAttendance.employeeId, employee.id), eq(staffAttendance.attendanceDate, date), isNull(staffAttendance.checkInAt), inArray(staffAttendance.status, ['present', 'late', 'half_day'])))
      .returning();
    if (!filled) {
      const row = await todaysRow(employee.id);
      throw new Refused(409, row.checkInAt ? 'You have already checked in today.' : `Today is already marked as ${row.status.replace('_', ' ')}. Ask your school admin.`);
    }
    res.json({ ok: true, status: filled.status, checkIn: time, lateMinutes: filled.lateMinutes });
  } catch (err) {
    sendError(res, err, 'Check-in error', 'Unable to check you in.');
  }
});

staffCheckinRouter.post('/mobile/check-out', async (req: ErpRequest, res) => {
  try {
    const { employee, org } = await atSchool(req);
    const row = await todaysRow(employee.id);
    if (!row?.checkInAt) throw new Refused(409, 'You have not checked in today.');
    const time = timePK();
    const day = dayStatus(org.settings, clock(row.checkInAt)!, time);
    // An admin's correction of the status stands; only a status the check-in produced is worked out again.
    const [saved] = await db.update(staffAttendance)
      .set({ checkOutAt: new Date(), ...(row.source === 'mobile' && row.markedBy === req.ctx!.profileId ? { status: day.status } : {}) })
      .where(and(eq(staffAttendance.id, row.id), isNull(staffAttendance.checkOutAt)))
      .returning();
    if (!saved) throw new Refused(409, 'You have already checked out today.');
    res.json({ ok: true, status: saved.status, checkOut: time, leftEarly: day.leftEarly });
  } catch (err) {
    sendError(res, err, 'Check-out error', 'Unable to check you out.');
  }
});

/** This month so far, newest first, with the days nobody recorded filled in. */
staffCheckinRouter.get('/mobile/my-attendance', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    if (NOT_STAFF.includes(ctx.effectiveRole)) throw new Refused(403, 'Your account does not check in.');
    const org = await getOrg(ctx.organizationId);
    const exempt = EXEMPT.includes(ctx.effectiveRole);
    const [employee] = !exempt && ctx.linkedEmployeeId ? await db.select().from(employees).where(eq(employees.id, ctx.linkedEmployeeId)).limit(1) : [];
    const location = org.settings.campusLocations?.[employee?.campusId ?? ctx.activeCampusId];
    const today = todayPK();
    const base = { date: today, exempt, linked: !!employee, locationSet: !!location, canSetLocation: hasPermission(ctx.permissions, 'settings.manage') };
    if (!employee) {
      res.json({ ...base, working: false, today: null, days: [] });
      return;
    }

    const month = `${today.slice(0, 7)}-01`;
    const rows = await db.select().from(staffAttendance)
      .where(and(eq(staffAttendance.employeeId, employee.id), gte(staffAttendance.attendanceDate, month), lte(staffAttendance.attendanceDate, today)));
    const byDate = new Map(rows.map((r) => [r.attendanceDate, r]));
    const isWorking = await workingDayTest(db, org.id);
    // Absences are counted from the day both the location existed and the person had joined.
    const from = [month, location?.since ?? today, employee.joiningDate].sort().pop()!;
    const days = [];
    for (let t = Date.parse(today); t >= Date.parse(month); t -= 86_400_000) {
      const date = new Date(t).toISOString().slice(0, 10);
      const row = byDate.get(date);
      if (row) {
        const checkIn = clock(row.checkInAt);
        const checkOut = clock(row.checkOutAt);
        days.push({
          date, status: row.status, checkIn, checkOut, lateMinutes: row.lateMinutes,
          leftEarly: !!checkIn && !!checkOut && dayStatus(org.settings, checkIn, checkOut).leftEarly,
          missingCheckOut: !!checkIn && !checkOut && date < today,
        });
      } else if (date >= from) {
        const status = historyStatus({ date, today, now: timePK(), endTime: org.settings.schoolEndTime, working: isWorking(date) });
        if (status !== 'off') days.push({ date, status, checkIn: null, checkOut: null, lateMinutes: 0, leftEarly: false, missingCheckOut: false });
      }
    }
    res.json({ ...base, working: isWorking(today), today: days.find((d) => d.date === today) ?? null, days });
  } catch (err) {
    sendError(res, err, 'My attendance error', 'Unable to load your attendance.');
  }
});
