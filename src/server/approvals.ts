import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  academicYears,
  admissionApplications,
  correctionRequests,
  employees,
  examinationSubjects,
  expenses,
  guardians,
  leaveApplications,
  notifications,
  organizations,
  staffAttendance,
  studentAttendance,
  studentEnrollments,
  studentGuardians,
  studentMarks,
  students,
} from '../db/schema.ts';
import { writeAuditLog } from './audit.ts';
import { Refused } from './guard.ts';
import { hasPermission, type ErpUserContext } from './rbac.ts';
import { refreshPublishedResult } from './results.ts';
import type { Tx } from './scope.ts';

export const ATTENDANCE_STATUSES = ['present', 'absent', 'late', 'half_day', 'leave'];

const PERMISSION = {
  leave: 'attendance.approve',
  correction: 'attendance.approve',
  expense: 'accounting.manage',
  admission: 'admissions.manage',
} as const;
export type QueueType = keyof typeof PERMISSION;
export const canDecide = (ctx: ErpUserContext, queue: QueueType) => hasPermission(ctx.permissions, PERMISSION[queue]);

type LeaveRow = typeof leaveApplications.$inferSelect;
type NoticeRow = typeof notifications.$inferInsert;

/** Sends a notice to everyone who can sign in for the student; with no such account it stays labelled for the family. */
export async function familyNotices(tx: Tx | typeof db, studentIds: string[], notice: (s: typeof students.$inferSelect) => { eventCode: string; title: string; message: string }): Promise<void> {
  if (!studentIds.length) return;
  const kids = await tx.select().from(students).where(inArray(students.id, studentIds));
  const parents = await tx
    .select({ studentId: studentGuardians.studentId, profileId: guardians.profileId })
    .from(studentGuardians)
    .innerJoin(guardians, eq(guardians.id, studentGuardians.guardianId))
    .where(inArray(studentGuardians.studentId, studentIds));
  const rows = kids.flatMap((s): NoticeRow[] => {
    const base = {
      organizationId: s.organizationId,
      campusId: s.campusId,
      recipientLabel: `${s.firstName} ${s.lastName} (${s.admissionNumber}) · student · parent`,
      channel: 'in_app',
      deliveryStatus: 'delivered',
      ...notice(s),
    };
    const accounts = new Set([s.profileId, ...parents.filter((p) => p.studentId === s.id).map((p) => p.profileId)].filter((id): id is string => Boolean(id)));
    return accounts.size ? [...accounts].map((recipientProfileId) => ({ ...base, recipientProfileId })) : [base];
  });
  if (rows.length) await tx.insert(notifications).values(rows);
}

/** Whether a YYYY-MM-DD date is a school day: a working weekday that is not a holiday. */
export async function workingDayTest(tx: Pick<Tx, 'select'>, organizationId: string) {
  const [org] = await tx.select({ settings: organizations.settings }).from(organizations).where(eq(organizations.id, organizationId)).limit(1);
  const years = await tx.select({ events: academicYears.calendarEvents }).from(academicYears).where(eq(academicYears.organizationId, organizationId));
  const holidays = years.flatMap((y) => y.events).filter((e) => e.isHoliday);
  const working = org?.settings.workingDays ?? [1, 2, 3, 4, 5, 6];
  return (day: string) => working.includes(new Date(day).getUTCDay()) && !holidays.some((h) => h.startDate <= day && day <= h.endDate);
}

/** Working days inside the leave, holidays left out. */
async function leaveDays(tx: Tx, leave: LeaveRow): Promise<string[]> {
  const isWorking = await workingDayTest(tx, leave.organizationId);
  const days: string[] = [];
  for (let t = Date.parse(leave.startDate); t <= Date.parse(leave.endDate); t += 86_400_000) {
    const day = new Date(t).toISOString().slice(0, 10);
    if (isWorking(day)) days.push(day);
  }
  return days;
}

/** Shows an approved leave in attendance. A day the person was marked as attending is left alone. */
async function applyLeave(tx: Tx, ctx: ErpUserContext, leave: LeaveRow): Promise<void> {
  const days = await leaveDays(tx, leave);
  if (!days.length) return;
  const common = { organizationId: leave.organizationId, campusId: leave.campusId, status: 'leave', source: 'leave', markedBy: ctx.profileId, remarks: `Approved ${leave.leaveType} leave` };
  if (leave.employeeId) {
    await tx
      .insert(staffAttendance)
      .values(days.map((attendanceDate) => ({ ...common, employeeId: leave.employeeId!, attendanceDate })))
      .onConflictDoUpdate({
        target: [staffAttendance.employeeId, staffAttendance.attendanceDate],
        set: { status: 'leave', source: 'leave', lateMinutes: 0, remarks: common.remarks, markedBy: ctx.profileId },
        setWhere: eq(staffAttendance.status, 'absent'),
      });
    return;
  }
  const [enr] = await tx
    .select()
    .from(studentEnrollments)
    .where(
      and(
        eq(studentEnrollments.studentId, leave.studentId!),
        eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId),
        eq(studentEnrollments.isCurrent, true),
      ),
    )
    .limit(1);
  if (!enr) throw new Refused(409, 'This student has no current class, so the leave cannot be recorded.');
  await tx
    .insert(studentAttendance)
    .values(
      days.map((attendanceDate) => ({
        ...common,
        academicYearId: enr.academicYearId,
        enrollmentId: enr.id,
        studentId: enr.studentId,
        classId: enr.classId,
        sectionId: enr.sectionId,
        attendanceDate,
      })),
    )
    .onConflictDoUpdate({
      target: [studentAttendance.studentId, studentAttendance.attendanceDate],
      set: { status: 'leave', source: 'leave', remarks: common.remarks, markedBy: ctx.profileId, updatedAt: new Date() },
      setWhere: eq(studentAttendance.status, 'absent'),
    });
}

/** Refuses a corrected value that the target record cannot hold. Used when the request is made and again when it is approved. */
export async function checkCorrection(tx: Tx | typeof db, organizationId: string, campusId: string, type: string, targetId: string, value: string): Promise<void> {
  if (type === 'student_attendance') {
    if (!ATTENDANCE_STATUSES.includes(value)) throw new Refused(400, `Attendance can only be corrected to: ${ATTENDANCE_STATUSES.join(', ')}.`);
    const [row] = await tx
      .select({ id: studentAttendance.id })
      .from(studentAttendance)
      .where(and(eq(studentAttendance.id, targetId), eq(studentAttendance.organizationId, organizationId), eq(studentAttendance.campusId, campusId)));
    if (!row) throw new Refused(404, 'The attendance record to correct no longer exists.');
    return;
  }
  if (type !== 'student_marks') throw new Refused(400, 'Unknown correction type.');
  const [row] = await tx
    .select({ total: examinationSubjects.totalMarks })
    .from(studentMarks)
    .innerJoin(examinationSubjects, eq(examinationSubjects.id, studentMarks.examinationSubjectId))
    .innerJoin(students, eq(students.id, studentMarks.studentId))
    .where(and(eq(studentMarks.id, targetId), eq(studentMarks.organizationId, organizationId), eq(students.campusId, campusId)));
  if (!row) throw new Refused(404, 'The marks to correct no longer exist.');
  const marks = value.trim() === '' ? NaN : Number(value);
  if (!(marks >= 0 && marks <= Number(row.total))) throw new Refused(400, `Marks must be between 0 and ${Number(row.total)}.`);
}

/** The person who raised a voucher cannot be the one to approve it; the school admin, who has nobody above, can. */
export function refuseOwnVoucher(ctx: ErpUserContext, voucher: { createdBy: string | null }) {
  if (voucher.createdBy === ctx.profileId && !['super_admin', 'school_admin'].includes(ctx.effectiveRole)) {
    throw new Refused(403, 'You raised this voucher, so someone else has to approve it.');
  }
}

/** Approves or rejects one item. Every approval screen (web and mobile) goes through here, so they cannot disagree. */
export async function decide(ctx: ErpUserContext, queue: QueueType, id: string, decision: 'approved' | 'rejected', note: string | null) {
  if (!canDecide(ctx, queue)) throw new Refused(403, `Forbidden: Missing permission (${PERMISSION[queue]})`);
  const verb = decision === 'approved' ? 'Approved' : 'Rejected';
  const noteText = note ? ` Note: ${note}` : '';

  const done = await db.transaction(async (tx) => {
    const table = { leave: leaveApplications, correction: correctionRequests, expense: expenses, admission: admissionApplications }[queue] as typeof leaveApplications;
    const [locked] = await tx
      .select()
      .from(table)
      .where(and(eq(table.id, id), eq(table.organizationId, ctx.organizationId), eq(table.campusId, ctx.activeCampusId)))
      .for('update');
    if (!locked) throw new Refused(404, 'Approval item not found.');
    const settled = queue === 'admission' ? ['approved', 'enrolled', 'rejected'].includes(locked.status) : locked.status !== 'pending';
    if (settled) throw new Refused(409, `This request is already ${locked.status}.`);

    let title = '';
    let message = '';
    let item: any;
    // Everyone the decision is about: who asked, and the staff member it concerns.
    const people: (string | null)[] = [];

    if (queue === 'leave') {
      const leave = locked;
      [item] = await tx.update(leaveApplications).set({ status: decision, reviewedBy: ctx.profileId, reviewNotes: note }).where(eq(leaveApplications.id, id)).returning();
      if (decision === 'approved') await applyLeave(tx, ctx, leave);
      title = `Leave Request ${verb}`;
      message = `${leave.leaveType} leave (${leave.startDate} to ${leave.endDate}) was ${decision} by ${ctx.fullName}.${noteText}`;
      people.push(leave.submittedBy);
      if (leave.employeeId) {
        const [emp] = await tx.select({ profileId: employees.profileId }).from(employees).where(eq(employees.id, leave.employeeId));
        people.push(emp?.profileId ?? null);
      }
      if (leave.studentId) await familyNotices(tx, [leave.studentId], () => ({ eventCode: 'LEAVE_DECISION', title, message }));
    } else if (queue === 'correction') {
      const c = locked as unknown as typeof correctionRequests.$inferSelect;
      if (decision === 'approved') {
        await checkCorrection(tx, ctx.organizationId, ctx.activeCampusId, c.correctionType, c.targetId, c.requestedValue);
        const remarks = note ?? `Corrected by ${ctx.fullName}`;
        if (c.correctionType === 'student_attendance') {
          await tx
            .update(studentAttendance)
            .set({ status: c.requestedValue, remarks, markedBy: ctx.profileId, updatedAt: new Date() })
            .where(eq(studentAttendance.id, c.targetId));
        } else {
          const [mark] = await tx
            .update(studentMarks)
            .set({ obtainedMarks: Number(c.requestedValue).toFixed(2), isAbsent: false, remarks, updatedAt: new Date() })
            .where(eq(studentMarks.id, c.targetId))
            .returning();
          await refreshPublishedResult(tx, mark.examinationSubjectId);
        }
      }
      [item] = await tx.update(correctionRequests).set({ status: decision, approvedBy: ctx.profileId }).where(eq(correctionRequests.id, id)).returning();
      title = `Correction Request ${verb}`;
      message = `${c.targetLabel} (${c.previousValue} -> ${c.requestedValue}) was ${decision} by ${ctx.fullName}.${noteText}`;
      people.push(c.requestedBy);
    } else if (queue === 'expense') {
      const e = locked as unknown as typeof expenses.$inferSelect;
      if (decision === 'approved') refuseOwnVoucher(ctx, e);
      [item] = await tx.update(expenses).set({ status: decision, approvedBy: ctx.profileId }).where(eq(expenses.id, id)).returning();
      title = `Expense Voucher ${verb}`;
      message = `${e.title} (PKR ${Number(e.amount).toLocaleString()}) was ${decision} by ${ctx.fullName}.${noteText}`;
      people.push(e.createdBy);
    } else {
      const a = locked as unknown as typeof admissionApplications.$inferSelect;
      [item] = await tx
        .update(admissionApplications)
        .set({
          status: decision,
          reviewRemarks: note ?? a.reviewRemarks,
          statusLogs: sql`${admissionApplications.statusLogs} || ${JSON.stringify([{ from: a.status, to: decision, by: ctx.fullName, at: new Date().toISOString(), ...(note ? { remarks: note } : {}) }])}::jsonb`,
          updatedAt: new Date(),
        })
        .where(eq(admissionApplications.id, id))
        .returning();
      title = `Admission Application ${verb}`;
      message = `Application ${a.applicationNo} (${a.firstName} ${a.lastName}) was ${decision} by ${ctx.fullName}.${noteText}`;
    }

    const base = { organizationId: ctx.organizationId, campusId: ctx.activeCampusId, channel: 'in_app', deliveryStatus: 'delivered', eventCode: 'APPROVAL_DECISION', title, message };
    const personal = [...new Set(people)].filter((p): p is string => Boolean(p) && p !== ctx.profileId);
    await tx.insert(notifications).values([{ ...base, recipientLabel: 'office' }, ...personal.map((recipientProfileId) => ({ ...base, recipientProfileId }))]);
    return { item, before: locked.status, tableName: { leave: 'leave_applications', correction: 'correction_requests', expense: 'expenses', admission: 'admission_applications' }[queue] };
  });

  await writeAuditLog({
    organizationId: ctx.organizationId,
    campusId: ctx.activeCampusId,
    actorUserId: ctx.profileId,
    actorName: ctx.fullName,
    action: `APPROVAL_${queue.toUpperCase()}_${decision.toUpperCase()}`,
    module: queue === 'expense' ? 'accounting' : queue === 'admission' ? 'admissions' : 'governance',
    tableName: done.tableName,
    recordId: id,
    previousValues: { status: done.before },
    newValues: { status: decision, reviewNotes: note },
  });
  return done.item;
}
