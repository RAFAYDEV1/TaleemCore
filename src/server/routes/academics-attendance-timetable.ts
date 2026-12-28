import { Router, type Response } from 'express';
import { eq, and, desc, asc, inArray, lte, notInArray, isNull } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  academicYears,
  feeStructures,
  classes,
  sections,
  subjects,
  classSubjects,
  teacherAssignments,
  employees,
  studentAttendance,
  staffAttendance,
  studentEnrollments,
  students,
  guardians,
  studentGuardians,
  leaveApplications,
  correctionRequests,
  timetableEntries,
  campuses,
  organizations,
} from '../../db/schema.ts';
import { type ErpRequest, hasPermission, requirePermission } from '../rbac.ts';
import { ATTENDANCE_STATUSES, checkCorrection, decide, familyNotices } from '../approvals.ts';
import { writeAuditLog } from '../audit.ts';
import { checkIds, isoDate, Refused, sendError } from '../guard.ts';
import { campusSection, teacherSections } from '../scope.ts';
import { dispatchSmsInBatches } from '../sms.ts';
import { workingDayTest } from '../approvals.ts';
import { historyStatus } from '../staffAttendance.ts';
import { todayPK, timePK } from '../../lib/today.ts';
import { attendanceRate, attendedDays } from '../../lib/attendanceRate.ts';

export const academicsAttendanceTimetableRouter = Router();
checkIds(academicsAttendanceTimetableRouter, 'id');

// Teachers hold academics.manage for their syllabus; the school's structure also needs timetable.manage.
const manageStructure = [requirePermission('academics.manage'), requirePermission('timetable.manage')];

const required = (value: unknown, label: string): string => {
  const text = String(value ?? '').trim();
  if (!text) throw new Refused(400, `${label} is required.`);
  return text.slice(0, 120);
};

/** The day a register is for: a real date, not in the future. */
const registerDate = (value: unknown): string => {
  const date = isoDate(value);
  if (!date) throw new Refused(400, 'A valid attendance date is required.');
  if (date > todayPK()) throw new Refused(400, 'Attendance cannot be marked for a future date.');
  return date;
};

const checkEntries = (entries: unknown): any[] => {
  if (!Array.isArray(entries)) throw new Refused(400, 'Attendance date and entries are required.');
  const marked = entries.filter((e) => e?.status && e.status !== 'unmarked');
  if (marked.some((e) => !ATTENDANCE_STATUSES.includes(e.status))) throw new Refused(400, 'Unknown attendance status.');
  return marked;
};

// ============================================================================
// ACADEMICS
// ============================================================================

academicsAttendanceTimetableRouter.get(
  '/academics/overview',
  requirePermission('academics.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const years = await db
        .select()
        .from(academicYears)
        .where(eq(academicYears.organizationId, ctx.organizationId))
        .orderBy(desc(academicYears.startDate));

      const campusClasses = await db
        .select()
        .from(classes)
        .where(and(eq(classes.organizationId, ctx.organizationId), eq(classes.campusId, ctx.activeCampusId)))
        .orderBy(asc(classes.numericOrder));

      const campusSections = await db
        .select()
        .from(sections)
        .where(and(eq(sections.organizationId, ctx.organizationId), eq(sections.campusId, ctx.activeCampusId)))
        .orderBy(asc(sections.name));

      const orgSubjects = await db
        .select()
        .from(subjects)
        .where(eq(subjects.organizationId, ctx.organizationId))
        .orderBy(asc(subjects.name));

      const csRows = await db
        .select()
        .from(classSubjects)
        .where(eq(classSubjects.organizationId, ctx.organizationId));

      const allocRows = await db
        .select()
        .from(teacherAssignments)
        .where(
          and(
            eq(teacherAssignments.organizationId, ctx.organizationId),
            eq(teacherAssignments.campusId, ctx.activeCampusId),
            eq(teacherAssignments.academicYearId, ctx.activeAcademicYearId),
          ),
        );

      const teachers = await db
        .select()
        .from(employees)
        .where(
          and(
            eq(employees.organizationId, ctx.organizationId),
            eq(employees.campusId, ctx.activeCampusId),
            eq(employees.isTeacher, true),
          ),
        );

      res.json({
        academicYears: years,
        classes: campusClasses,
        sections: campusSections,
        subjects: orgSubjects,
        classSubjects: csRows,
        teacherAssignments: allocRows,
        teachers,
      });
    } catch (err) {
      console.error('Academics overview error:', err);
      res.status(500).json({ error: 'Unable to load academic configuration.' });
    }
  },
);

academicsAttendanceTimetableRouter.post('/academics/years', manageStructure, async (req: ErpRequest, res: Response) => {
  try {
    const ctx = req.ctx!;
    const name = required(req.body?.name, 'Year name');
    const startDate = isoDate(req.body?.startDate);
    const endDate = isoDate(req.body?.endDate);
    if (!startDate || !endDate || endDate <= startDate) throw new Refused(400, 'Choose a start date and a later end date.');
    const [created] = await db
      .insert(academicYears)
      .values({ organizationId: ctx.organizationId, name, startDate, endDate, isActive: false, isArchived: false })
      .returning();
    res.status(201).json({ academicYear: created });
  } catch (err) {
    sendError(res, err, 'Create academic year error', 'Unable to create academic year.');
  }
});

academicsAttendanceTimetableRouter.post('/academics/years/:id/activate', requirePermission('settings.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const year = await db.transaction(async (tx) => {
      const all = await tx.select().from(academicYears).where(eq(academicYears.organizationId, ctx.organizationId)).for('update');
      const target = all.find((y) => y.id === req.params.id);
      if (!target) throw new Refused(404, 'Academic year not found.');
      await tx.update(academicYears).set({ isActive: false }).where(eq(academicYears.organizationId, ctx.organizationId));
      const [active] = await tx.update(academicYears).set({ isActive: true }).where(eq(academicYears.id, target.id)).returning();
      return active;
    });
    await writeAuditLog({
      organizationId: ctx.organizationId,
      actorUserId: ctx.profileId,
      actorName: ctx.fullName,
      action: 'ACTIVATE_ACADEMIC_YEAR',
      module: 'academics',
      tableName: 'academic_years',
      recordId: year.id,
      newValues: { name: year.name },
    });
    res.json({ academicYear: year });
  } catch (err) {
    sendError(res, err, 'Activate academic year error', 'Unable to activate the academic year.');
  }
});

// A new year starts with last year's fee structures and teacher allocations; nothing is overwritten.
academicsAttendanceTimetableRouter.post('/academics/years/:id/copy-setup', requirePermission('settings.manage'), async (req: ErpRequest, res: Response) => {
  try {
    const ctx = req.ctx!;
    const years = await db.select({ id: academicYears.id }).from(academicYears).where(and(eq(academicYears.organizationId, ctx.organizationId), inArray(academicYears.id, [String(req.params.id), String(req.body?.fromYearId)])));
    if (years.length !== 2 || String(req.params.id) === String(req.body?.fromYearId)) throw new Refused(400, 'Choose a different year of your school to copy from.');
    const to = String(req.params.id);
    const from = String(req.body.fromYearId);
    const result = await db.transaction(async (tx) => {
      const have = await tx.select().from(feeStructures).where(and(eq(feeStructures.academicYearId, to), eq(feeStructures.campusId, ctx.activeCampusId)));
      const old = await tx.select().from(feeStructures).where(and(eq(feeStructures.academicYearId, from), eq(feeStructures.campusId, ctx.activeCampusId), eq(feeStructures.isActive, true)));
      const fresh = old.filter((o) => !have.some((h) => h.name === o.name && h.classId === o.classId));
      if (fresh.length) await tx.insert(feeStructures).values(fresh.map(({ id, createdAt, ...o }) => ({ ...o, academicYearId: to })));
      const alloc = await tx.select().from(teacherAssignments).where(and(eq(teacherAssignments.academicYearId, from), eq(teacherAssignments.campusId, ctx.activeCampusId)));
      if (alloc.length) await tx.insert(teacherAssignments).values(alloc.map(({ id, ...a }) => ({ ...a, academicYearId: to }))).onConflictDoNothing();
      return { feeStructures: fresh.length, teacherAllocations: alloc.length };
    });
    await writeAuditLog({ organizationId: ctx.organizationId, campusId: ctx.activeCampusId, actorUserId: ctx.profileId, actorName: ctx.fullName, action: 'COPY_YEAR_SETUP', module: 'academics', tableName: 'academic_years', recordId: to, newValues: { from, ...result } });
    res.json(result);
  } catch (err) {
    sendError(res, err, 'Copy year setup error', 'Unable to copy last year\'s setup.');
  }
});

academicsAttendanceTimetableRouter.post(
  '/academics/years/:id/events',
  manageStructure,
  async (req: ErpRequest, res: Response) => {
    try {
      const ctx = req.ctx!;
      const title = required(req.body?.title, 'Event title');
      const startDate = isoDate(req.body?.startDate);
      const endDate = isoDate(req.body?.endDate || req.body?.startDate);
      if (!startDate || !endDate || endDate < startDate) throw new Refused(400, 'Choose valid event dates.');
      const [year] = await db
        .select()
        .from(academicYears)
        .where(and(eq(academicYears.id, req.params.id), eq(academicYears.organizationId, ctx.organizationId)))
        .limit(1);
      if (!year) {
        res.status(404).json({ error: 'Academic year not found.' });
        return;
      }
      const ev = {
        id: `ev-${Date.now()}`,
        title,
        eventType: req.body.eventType || 'event',
        startDate,
        endDate,
        isHoliday: Boolean(req.body.isHoliday),
        description: req.body.description ? String(req.body.description) : undefined,
      };
      const [updated] = await db
        .update(academicYears)
        .set({ calendarEvents: [...year.calendarEvents, ev] })
        .where(eq(academicYears.id, year.id))
        .returning();
      res.status(201).json({ academicYear: updated });
    } catch (err) {
      sendError(res, err, 'Add calendar event error', 'Unable to add calendar event.');
    }
  },
);

academicsAttendanceTimetableRouter.post('/academics/classes', manageStructure, async (req: ErpRequest, res: Response) => {
  try {
    const ctx = req.ctx!;
    const { code, numericOrder, capacity } = req.body ?? {};
    const [cls] = await db
      .insert(classes)
      .values({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        name: required(req.body?.name, 'Class name'),
        code: code ? String(code).trim() : null,
        numericOrder: Number(numericOrder) || 10,
        capacity: Number(capacity) || 40,
      })
      .returning();
    res.status(201).json({ class: cls });
  } catch (err) {
    sendError(res, err, 'Create class error', 'Unable to create class.', 'A class with this name already exists on this campus.');
  }
});

/** The id of an active teacher on this campus, or null for "no class teacher". */
async function classTeacher(ctx: NonNullable<ErpRequest['ctx']>, id: unknown): Promise<string | null> {
  if (!id) return null;
  const [teacher] = await db
    .select({ id: employees.id })
    .from(employees)
    .where(and(eq(employees.id, String(id)), eq(employees.campusId, ctx.activeCampusId), eq(employees.isTeacher, true), eq(employees.employmentStatus, 'active')));
  if (!teacher) throw new Refused(400, 'Choose an active teacher of this campus.');
  return teacher.id;
}

academicsAttendanceTimetableRouter.post('/academics/sections', manageStructure, async (req: ErpRequest, res: Response) => {
  try {
    const ctx = req.ctx!;
    const { classId, capacity, classTeacherId } = req.body ?? {};
    const name = required(req.body?.name, 'Section name');
    const [cls] = await db
      .select({ id: classes.id })
      .from(classes)
      .where(and(eq(classes.id, required(classId, 'Class')), eq(classes.campusId, ctx.activeCampusId)));
    if (!cls) throw new Refused(400, 'Selected class does not exist on this campus.');
    const [sec] = await db
      .insert(sections)
      .values({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        classId: cls.id,
        name,
        capacity: Number(capacity) || 35,
        classTeacherId: await classTeacher(ctx, classTeacherId),
      })
      .returning();
    res.status(201).json({ section: sec });
  } catch (err) {
    sendError(res, err, 'Create section error', 'Unable to create section.', 'This class already has a section with that name.');
  }
});

academicsAttendanceTimetableRouter.patch('/academics/sections/:id', manageStructure, async (req: ErpRequest, res: Response) => {
  try {
    const ctx = req.ctx!;
    const b = req.body ?? {};
    const section = await campusSection(db, ctx.organizationId, ctx.activeCampusId, req.params.id);
    const capacity = b.capacity === undefined ? section.capacity : Number(b.capacity);
    if (!Number.isInteger(capacity) || capacity < 1) throw new Refused(400, 'Capacity must be a whole number above 0.');
    const [updated] = await db
      .update(sections)
      .set({
        name: b.name === undefined ? section.name : required(b.name, 'Section name'),
        capacity,
        classTeacherId: b.classTeacherId === undefined ? section.classTeacherId : await classTeacher(ctx, b.classTeacherId),
      })
      .where(eq(sections.id, section.id))
      .returning();
    res.json({ section: updated });
  } catch (err) {
    sendError(res, err, 'Update section error', 'Unable to update section.', 'This class already has a section with that name.');
  }
});

academicsAttendanceTimetableRouter.post('/academics/subjects', manageStructure, async (req: ErpRequest, res: Response) => {
  try {
    const ctx = req.ctx!;
    const { subjectType, defaultMaxMarks, defaultPassingMarks } = req.body ?? {};
    const max = Number(defaultMaxMarks ?? 100);
    const passing = Number(defaultPassingMarks ?? 33);
    if (!(passing > 0 && passing <= max && max < 10_000)) throw new Refused(400, 'Passing marks must be above 0 and not more than the maximum marks.');
    const [sub] = await db
      .insert(subjects)
      .values({
        organizationId: ctx.organizationId,
        name: required(req.body?.name, 'Subject name'),
        code: required(req.body?.code, 'Subject code').toUpperCase(),
        subjectType: String(subjectType || 'compulsory'),
        defaultMaxMarks: max.toFixed(2),
        defaultPassingMarks: passing.toFixed(2),
      })
      .returning();
    res.status(201).json({ subject: sub });
  } catch (err) {
    sendError(res, err, 'Create subject error', 'Unable to create subject.', 'A subject with this code already exists.');
  }
});

academicsAttendanceTimetableRouter.patch(
  '/academics/class-subjects/:id/syllabus',
  requirePermission('academics.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const [cs] = await db
        .select()
        .from(classSubjects)
        .where(and(eq(classSubjects.id, req.params.id), eq(classSubjects.organizationId, ctx.organizationId)))
        .limit(1);
      if (!cs) {
        res.status(404).json({ error: 'Class subject mapping not found.' });
        return;
      }
      const own = await teacherSections(ctx);
      if (own) {
        const classSections = await db.select({ id: sections.id }).from(sections).where(eq(sections.classId, cs.classId));
        if (!classSections.some((s) => own.has(s.id))) throw new Refused(403, 'You can only update the syllabus of your own classes.');
      }
      if (!Array.isArray(req.body?.syllabusTopics)) throw new Refused(400, 'Syllabus topics are required.');
      const syllabusTopics = req.body.syllabusTopics.slice(0, 200).map((t: any, i: number) => ({
        id: String(t?.id || `topic-${Date.now()}-${i}`),
        title: required(t?.title, 'Topic title'),
        ...(isoDate(t?.targetDate) ? { targetDate: isoDate(t.targetDate)! } : {}),
        status: (['in_progress', 'completed'].includes(t?.status) ? t.status : 'pending') as 'pending' | 'in_progress' | 'completed',
      }));
      const [updated] = await db
        .update(classSubjects)
        .set({ syllabusTopics })
        .where(eq(classSubjects.id, cs.id))
        .returning();
      res.json({ classSubject: updated });
    } catch (err) {
      sendError(res, err, 'Update syllabus error', 'Unable to update syllabus progress.');
    }
  },
);

academicsAttendanceTimetableRouter.post('/academics/teacher-assignments', manageStructure, async (req: ErpRequest, res: Response) => {
  try {
    const ctx = req.ctx!;
    const subjectId = required(req.body?.subjectId, 'Subject');
    const teacherId = await classTeacher(ctx, required(req.body?.teacherId, 'Teacher'));
    const sec = await campusSection(db, ctx.organizationId, ctx.activeCampusId, req.body?.sectionId);
    const created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(teacherAssignments)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          academicYearId: ctx.activeAcademicYearId,
          teacherId: teacherId!,
          classId: sec.classId,
          sectionId: sec.id,
          subjectId,
        })
        .returning();
      // The class now studies this subject, so it needs a syllabus to track.
      await tx.insert(classSubjects).values({ organizationId: ctx.organizationId, classId: sec.classId, subjectId }).onConflictDoNothing();
      return row;
    });
    res.status(201).json({ assignment: created });
  } catch (err) {
    sendError(res, err, 'Assign teacher error', 'Unable to assign the teacher.', 'Teacher is already assigned to this subject & section.');
  }
});

academicsAttendanceTimetableRouter.delete('/academics/teacher-assignments/:id', manageStructure, async (req: ErpRequest, res: Response) => {
  try {
    const ctx = req.ctx!;
    const [gone] = await db
      .delete(teacherAssignments)
      .where(and(eq(teacherAssignments.id, req.params.id), eq(teacherAssignments.organizationId, ctx.organizationId), eq(teacherAssignments.campusId, ctx.activeCampusId)))
      .returning({ id: teacherAssignments.id });
    if (!gone) throw new Refused(404, 'Assignment not found.');
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err, 'Remove teacher assignment error', 'Unable to remove the assignment.');
  }
});

// ============================================================================
// ATTENDANCE, LEAVES & CORRECTIONS
// ============================================================================

academicsAttendanceTimetableRouter.get(
  '/attendance/students',
  requirePermission('attendance.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const dateStr = isoDate(req.query.date) ?? todayPK();
      const sectionId = req.query.sectionId ? String(req.query.sectionId) : null;

      const enrs = await db
        .select({
          enrollment: studentEnrollments,
          student: students,
        })
        .from(studentEnrollments)
        .innerJoin(students, eq(studentEnrollments.studentId, students.id))
        .where(
          and(
            eq(studentEnrollments.organizationId, ctx.organizationId),
            eq(studentEnrollments.campusId, ctx.activeCampusId),
            eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId),
            eq(studentEnrollments.isCurrent, true),
            ...(sectionId ? [eq(studentEnrollments.sectionId, sectionId)] : []),
          ),
        )
        .orderBy(asc(studentEnrollments.rollNumber));

      const marked = await db
        .select()
        .from(studentAttendance)
        .where(
          and(
            eq(studentAttendance.organizationId, ctx.organizationId),
            eq(studentAttendance.campusId, ctx.activeCampusId),
            eq(studentAttendance.attendanceDate, dateStr),
          ),
        );

      const markedMap = Object.fromEntries(marked.map((m) => [m.studentId, m]));

      res.json({
        date: dateStr,
        roster: enrs.map((e) => ({
          studentId: e.student.id,
          enrollmentId: e.enrollment.id,
          classId: e.enrollment.classId,
          sectionId: e.enrollment.sectionId,
          rollNumber: e.enrollment.rollNumber,
          admissionNumber: e.student.admissionNumber,
          fullName: `${e.student.firstName} ${e.student.lastName}`,
          status: markedMap[e.student.id]?.status || 'unmarked',
          remarks: markedMap[e.student.id]?.remarks || '',
          recordId: markedMap[e.student.id]?.id || null,
        })),
      });
    } catch (err) {
      console.error('Get student attendance error:', err);
      res.status(500).json({ error: 'Unable to load attendance roster.' });
    }
  },
);

academicsAttendanceTimetableRouter.post(
  '/attendance/students/bulk',
  requirePermission('attendance.mark'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const date = registerDate(req.body?.date);
      const entries = checkEntries(req.body?.entries);

      // Class and section come from the enrolment, not from the client.
      const ids = [...new Set(entries.map((e) => String(e.studentId)))];
      const enrolled = ids.length
        ? await db
            .select()
            .from(studentEnrollments)
            .where(
              and(
                eq(studentEnrollments.organizationId, ctx.organizationId),
                eq(studentEnrollments.campusId, ctx.activeCampusId),
                eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId),
                eq(studentEnrollments.isCurrent, true),
                inArray(studentEnrollments.studentId, ids),
              ),
            )
        : [];
      if (enrolled.length !== ids.length) throw new Refused(400, 'Some students are no longer enrolled on this campus. Reload the register.');
      const own = await teacherSections(ctx);
      if (own && enrolled.some((e) => !own.has(e.sectionId))) throw new Refused(403, 'You can only mark attendance for your own sections.');
      const enrolmentOf = new Map(enrolled.map((e) => [e.studentId, e]));

      // Parents are texted once: not again when the same register is saved a second time.
      const absentIds = entries.filter((e: any) => e.status === 'absent' && e.studentId).map((e: any) => String(e.studentId));
      const already = absentIds.length
        ? await db
            .select({ id: studentAttendance.studentId })
            .from(studentAttendance)
            .where(
              and(
                eq(studentAttendance.organizationId, ctx.organizationId),
                eq(studentAttendance.attendanceDate, String(date)),
                eq(studentAttendance.status, 'absent'),
                inArray(studentAttendance.studentId, absentIds),
              ),
            )
        : [];
      const alreadyAbsent = new Set(already.map((a) => a.id));
      const stuIds: string[] = absentIds.filter((id: string) => !alreadyAbsent.has(id));
      let smsSent = 0;
      let smsFailed = 0;

      await db.transaction(async (tx) => {
        for (const item of entries) {
          const enr = enrolmentOf.get(String(item.studentId))!;
          await tx
            .insert(studentAttendance)
            .values({
              organizationId: ctx.organizationId,
              campusId: ctx.activeCampusId,
              academicYearId: ctx.activeAcademicYearId,
              enrollmentId: enr.id,
              studentId: enr.studentId,
              classId: enr.classId,
              sectionId: enr.sectionId,
              attendanceDate: date,
              status: String(item.status),
              source: item.source || 'manual',
              markedBy: ctx.profileId,
              remarks: item.remarks || null,
            })
            .onConflictDoUpdate({
              target: [studentAttendance.studentId, studentAttendance.attendanceDate],
              set: {
                status: String(item.status),
                remarks: item.remarks || null,
                markedBy: ctx.profileId,
                updatedAt: new Date(),
              },
            });
        }
        await familyNotices(tx, stuIds, (s) => ({
          eventCode: 'ATTENDANCE_ABSENT',
          title: 'Absent from school',
          message: `${s.firstName} ${s.lastName} was marked absent on ${date}. Please contact the school if this is unexpected.`,
        }));
      });

      const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);
      if (stuIds.length > 0 && org?.settings?.autoNotifyAbsentParents && org?.settings?.notificationChannels?.sms) {
        const stuRows = await db
          .select()
          .from(students)
          .where(and(eq(students.organizationId, ctx.organizationId), inArray(students.id, stuIds)));
        const gLinks = await db
          .select({ studentId: studentGuardians.studentId, phone: guardians.primaryPhone, name: guardians.fullName })
          .from(studentGuardians)
          .innerJoin(guardians, eq(studentGuardians.guardianId, guardians.id))
          .where(inArray(studentGuardians.studentId, stuIds));
        const gMap = new Map(gLinks.map((g) => [g.studentId, g]));

        const sms = await dispatchSmsInBatches(stuRows.flatMap((st) => {
          const g = gMap.get(st.id);
          const phone = g?.phone || st.emergencyContact;
          if (!phone) return [];
          return [{
            organizationId: ctx.organizationId,
            campusId: ctx.activeCampusId,
            recipientPhone: phone,
            recipientName: g?.name || `${st.firstName} ${st.lastName} Guardian`,
            eventCode: 'ATTENDANCE_ABSENT_SMS',
            title: `Absent Alert (${date})`,
            message: `${org.name}: ${st.firstName} ${st.lastName} (${st.admissionNumber}) was marked ABSENT on ${date}. Please contact school administration if unexpected.`,
          }];
        }));
        smsSent = sms.sent;
        // Not reached in time, or no phone number: either way nobody was told.
        smsFailed = sms.failed + sms.skipped + stuRows.filter((st) => !gMap.get(st.id)?.phone && !st.emergencyContact).length;
      }

      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'MARK_STUDENT_ATTENDANCE',
        module: 'attendance',
        tableName: 'student_attendance',
        newValues: { date, count: entries.length },
      });

      res.json({ ok: true, smsSent, smsFailed });
    } catch (err) {
      sendError(res, err, 'Bulk student attendance error', 'Unable to save student attendance.');
    }
  },
);

const pkClock = (at?: Date | null) =>
  at ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at) : null;

academicsAttendanceTimetableRouter.get(
  '/attendance/staff',
  requirePermission('attendance.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const dateStr = isoDate(req.query.date) ?? todayPK();
      const emps = await db
        .select()
        .from(employees)
        .where(
          and(
            eq(employees.organizationId, ctx.organizationId),
            eq(employees.campusId, ctx.activeCampusId),
            eq(employees.employmentStatus, 'active'),
          ),
        )
        .orderBy(asc(employees.employeeCode));

      const marked = await db
        .select()
        .from(staffAttendance)
        .where(
          and(
            eq(staffAttendance.organizationId, ctx.organizationId),
            eq(staffAttendance.campusId, ctx.activeCampusId),
            eq(staffAttendance.attendanceDate, dateStr),
          ),
        );
      const markedMap = Object.fromEntries(marked.map((m) => [m.employeeId, m]));
      // Someone nobody recorded is absent once the school day is over, the same rule the phone app uses.
      const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);
      const since = org.settings.campusLocations?.[ctx.activeCampusId]?.since;
      const working = (await workingDayTest(db, ctx.organizationId))(dateStr);
      const absent = !!since && dateStr >= since && dateStr <= todayPK()
        && historyStatus({ date: dateStr, today: todayPK(), now: timePK(), endTime: org.settings.schoolEndTime, working }) === 'absent';
      const noShow = (e: (typeof emps)[number]) => !markedMap[e.id] && absent && dateStr >= e.joiningDate;

      res.json({
        date: dateStr,
        roster: emps.map((e) => ({
          derived: noShow(e),
          employeeId: e.id,
          employeeCode: e.employeeCode,
          fullName: `${e.firstName} ${e.lastName}`,
          designation: e.designation,
          department: e.department,
          status: markedMap[e.id]?.status || (noShow(e) ? 'absent' : 'unmarked'),
          lateMinutes: markedMap[e.id]?.lateMinutes || 0,
          source: markedMap[e.id]?.source || 'manual',
          remarks: markedMap[e.id]?.remarks || '',
          checkIn: pkClock(markedMap[e.id]?.checkInAt),
          checkOut: pkClock(markedMap[e.id]?.checkOutAt),
        })),
      });
    } catch (err) {
      console.error('Get staff attendance error:', err);
      res.status(500).json({ error: 'Unable to load staff attendance.' });
    }
  },
);

academicsAttendanceTimetableRouter.post(
  '/attendance/staff/bulk',
  requirePermission('attendance.mark'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      if (!hasPermission(ctx.permissions, 'staff.manage') && !hasPermission(ctx.permissions, 'attendance.approve')) {
        throw new Refused(403, 'Forbidden: You cannot mark staff attendance.');
      }
      const date = registerDate(req.body?.date);
      const entries = checkEntries(req.body?.entries);
      const ids = [...new Set(entries.map((e) => String(e.employeeId)))];
      const staff = ids.length
        ? await db.select({ id: employees.id }).from(employees).where(and(eq(employees.campusId, ctx.activeCampusId), inArray(employees.id, ids)))
        : [];
      if (staff.length !== ids.length) throw new Refused(400, 'Some staff members are not on this campus. Reload the register.');
      const existing = ids.length
        ? await db.select().from(staffAttendance).where(and(eq(staffAttendance.attendanceDate, date), inArray(staffAttendance.employeeId, ids)))
        : [];
      const unexplained = entries.some((e) => {
        const row = existing.find((r) => r.employeeId === e.employeeId);
        return row?.checkInAt && row.status !== e.status && !String(e.remarks ?? '').trim();
      });
      if (unexplained) throw new Refused(400, 'Give a reason for changing a day the person checked in.');
      // Rows nobody changed are left alone: rewriting markedBy would stop check-out from working out the day.
      const changed = entries.filter((e) => {
        const row = existing.find((r) => r.employeeId === e.employeeId);
        if (!row) return !(e.derived && e.status === 'absent' && !String(e.remarks ?? '').trim());
        return row.status !== e.status || row.lateMinutes !== (Number(e.lateMinutes) || 0) || (row.remarks ?? '') !== (e.remarks ?? '');
      });
      await db.transaction(async (tx) => {
        for (const item of changed) {
          await tx
            .insert(staffAttendance)
            .values({
              organizationId: ctx.organizationId,
              campusId: ctx.activeCampusId,
              employeeId: item.employeeId,
              attendanceDate: date,
              status: String(item.status),
              lateMinutes: Number(item.lateMinutes) || 0,
              source: item.source || 'manual',
              markedBy: ctx.profileId,
              remarks: item.remarks || null,
            })
            .onConflictDoUpdate({
              target: [staffAttendance.employeeId, staffAttendance.attendanceDate],
              set: {
                status: String(item.status),
                lateMinutes: Number(item.lateMinutes) || 0,
                remarks: item.remarks || null,
                markedBy: ctx.profileId,
              },
            });
        }
      });
      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'MARK_STAFF_ATTENDANCE',
        module: 'attendance',
        tableName: 'staff_attendance',
        newValues: { date, count: changed.length },
      });
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err, 'Bulk staff attendance error', 'Unable to save staff attendance.');
    }
  },
);

academicsAttendanceTimetableRouter.get(
  '/attendance/workflows',
  requirePermission('attendance.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const leaves = await db
        .select()
        .from(leaveApplications)
        .where(
          and(
            eq(leaveApplications.organizationId, ctx.organizationId),
            eq(leaveApplications.campusId, ctx.activeCampusId),
          ),
        )
        .orderBy(desc(leaveApplications.createdAt));

      const corrections = await db
        .select()
        .from(correctionRequests)
        .where(
          and(
            eq(correctionRequests.organizationId, ctx.organizationId),
            eq(correctionRequests.campusId, ctx.activeCampusId),
          ),
        )
        .orderBy(desc(correctionRequests.createdAt));

      res.json({ leaves, corrections });
    } catch (err) {
      console.error('Get attendance workflows error:', err);
      res.status(500).json({ error: 'Unable to load leave & correction requests.' });
    }
  },
);

academicsAttendanceTimetableRouter.post(
  '/attendance/leaves',
  requirePermission('attendance.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const b = req.body ?? {};
      const forStaff = b.applicantType === 'employee';
      const startDate = isoDate(b.startDate);
      const endDate = isoDate(b.endDate || b.startDate);
      if (!startDate || !endDate || endDate < startDate) throw new Refused(400, 'Choose a start date and an end date that is not before it.');
      if (Date.parse(endDate) - Date.parse(startDate) > 365 * 86_400_000) throw new Refused(400, 'A leave cannot be longer than one year.');
      const isTeacher = ctx.effectiveRole === 'teacher';
      let studentId: string | null = null;
      let employeeId: string | null = null;
      if (forStaff) {
        employeeId = b.employeeId || ctx.linkedEmployeeId;
        if (!employeeId) throw new Refused(400, 'Choose the staff member. Your account is not linked to a staff record.');
        if (isTeacher && employeeId !== ctx.linkedEmployeeId) throw new Refused(403, 'You can only request leave for yourself or your students.');
        const [emp] = await db.select({ id: employees.id }).from(employees).where(and(eq(employees.id, employeeId), eq(employees.campusId, ctx.activeCampusId)));
        if (!emp) throw new Refused(400, 'This staff member is not on this campus.');
      } else {
        studentId = b.studentId || null;
        if (!studentId) throw new Refused(400, 'Choose the student.');
        const [enr] = await db
          .select({ sectionId: studentEnrollments.sectionId })
          .from(studentEnrollments)
          .where(
            and(
              eq(studentEnrollments.studentId, studentId),
              eq(studentEnrollments.campusId, ctx.activeCampusId),
              eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId),
              eq(studentEnrollments.isCurrent, true),
            ),
          );
        if (!enr) throw new Refused(400, 'This student is not enrolled on this campus.');
        const own = await teacherSections(ctx);
        if (own && !own.has(enr.sectionId)) throw new Refused(403, 'You can only request leave for yourself or your students.');
      }
      const [created] = await db
        .insert(leaveApplications)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          applicantType: forStaff ? 'employee' : 'student',
          studentId,
          employeeId,
          leaveType: String(b.leaveType || 'casual'),
          startDate,
          endDate,
          reason: String(b.reason || '').trim().slice(0, 1000) || 'Personal leave',
          submittedBy: ctx.profileId,
        })
        .returning();
      res.status(201).json({ leave: created });
    } catch (err) {
      sendError(res, err, 'Create leave error', 'Unable to submit leave application.');
    }
  },
);

academicsAttendanceTimetableRouter.post(
  '/attendance/corrections',
  requirePermission('attendance.mark'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const b = req.body ?? {};
      const correctionType = String(b.correctionType || 'student_attendance');
      const targetId = required(b.targetId, 'The record to correct');
      const requestedValue = required(b.requestedValue, 'The corrected value');
      const reason = required(b.reason, 'A reason');
      await checkCorrection(db, ctx.organizationId, ctx.activeCampusId, correctionType, targetId, requestedValue);
      const [created] = await db
        .insert(correctionRequests)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          correctionType,
          targetId,
          targetLabel: String(b.targetLabel || 'Record Correction').slice(0, 200),
          previousValue: String(b.previousValue || ''),
          requestedValue,
          reason,
          requestedBy: ctx.profileId,
        })
        .returning();
      res.status(201).json({ correction: created });
    } catch (err) {
      sendError(res, err, 'Create correction error', 'Unable to submit correction request.');
    }
  },
);

const reviewOf = (body: any) => {
  if (body?.status !== 'approved' && body?.status !== 'rejected') throw new Refused(400, 'Choose approved or rejected.');
  return { decision: body.status as 'approved' | 'rejected', note: String(body.reviewNotes ?? '').trim().slice(0, 400) || null };
};

academicsAttendanceTimetableRouter.patch('/attendance/leaves/:id', requirePermission('attendance.approve'), async (req: ErpRequest, res) => {
  try {
    const { decision, note } = reviewOf(req.body);
    res.json({ leave: await decide(req.ctx!, 'leave', String(req.params.id), decision, note) });
  } catch (err) {
    sendError(res, err, 'Review leave error', 'Unable to review leave application.');
  }
});

academicsAttendanceTimetableRouter.patch('/attendance/corrections/:id', requirePermission('attendance.approve'), async (req: ErpRequest, res) => {
  try {
    const { decision, note } = reviewOf(req.body);
    res.json({ correction: await decide(req.ctx!, 'correction', String(req.params.id), decision, note) });
  } catch (err) {
    sendError(res, err, 'Review correction error', 'Unable to process correction request.');
  }
});

function parseTimeToMinutes(hhmm: string): number {
  const [h, m] = String(hhmm || '08:00').split(':').map((n) => Number(n));
  if (Number.isNaN(h) || Number.isNaN(m)) return 480;
  return h * 60 + m;
}

academicsAttendanceTimetableRouter.get(
  '/attendance/config',
  requirePermission('attendance.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const [org] = await db
        .select()
        .from(organizations)
        .where(eq(organizations.id, ctx.organizationId))
        .limit(1);

      const s = org?.settings;
      const config = {
        workingDays: s?.workingDays ?? [1, 2, 3, 4, 5, 6],
        schoolStartTime: s?.schoolStartTime ?? '07:45',
        schoolEndTime: s?.schoolEndTime ?? '13:45',
        attendanceLowThreshold: s?.attendanceLowThreshold ?? 75,
        lateGraceMinutes: s?.lateGraceMinutes ?? 15,
        halfDayAfterMinutes: s?.halfDayAfterMinutes ?? 120,
        autoMarkAbsentTime: s?.autoMarkAbsentTime ?? '10:30',
        qrCheckInEnabled: s?.qrCheckInEnabled ?? true,
        kioskAllowStaffCheckIn: s?.kioskAllowStaffCheckIn ?? true,
        biometricSyncMode: s?.biometricSyncMode ?? 'qr_kiosk',
        autoNotifyAbsentParents: s?.autoNotifyAbsentParents ?? false,
        smsConfigured: Boolean(s?.notificationChannels?.sms),
      };

      // Calculate students below configured attendanceLowThreshold
      const enrs = await db
        .select({ enrollment: studentEnrollments, student: students })
        .from(studentEnrollments)
        .innerJoin(students, eq(studentEnrollments.studentId, students.id))
        .where(
          and(
            eq(studentEnrollments.organizationId, ctx.organizationId),
            eq(studentEnrollments.campusId, ctx.activeCampusId),
            eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId),
            eq(studentEnrollments.isCurrent, true),
          ),
        );

      const allStuAtt = await db
        .select()
        .from(studentAttendance)
        .where(
          and(
            eq(studentAttendance.organizationId, ctx.organizationId),
            eq(studentAttendance.campusId, ctx.activeCampusId),
            eq(studentAttendance.academicYearId, ctx.activeAcademicYearId),
            lte(studentAttendance.attendanceDate, todayPK()),
          ),
        );

      const attByStudent: Record<string, { present: number; total: number }> = {};
      for (const row of allStuAtt) {
        if (!attByStudent[row.studentId]) attByStudent[row.studentId] = { present: 0, total: 0 };
        attByStudent[row.studentId].total += 1;
        attByStudent[row.studentId].present += attendedDays([row]);
      }

      const lowAttendanceAlerts = enrs
        .filter((e) => e.student.status === 'active')
        .map((e) => {
          const stats = attByStudent[e.student.id];
          if (!stats || stats.total === 0) return null;
          const pct = attendanceRate(stats.present, stats.total)!;
          if (pct >= config.attendanceLowThreshold) return null;
          return {
            studentId: e.student.id,
            admissionNumber: e.student.admissionNumber,
            fullName: `${e.student.firstName} ${e.student.lastName}`,
            classId: e.enrollment.classId,
            sectionId: e.enrollment.sectionId,
            presentDays: stats.present,
            totalDays: stats.total,
            attendancePct: pct,
          };
        })
        .filter(Boolean);

      const activeStaff = await db
        .select()
        .from(employees)
        .where(
          and(
            eq(employees.organizationId, ctx.organizationId),
            eq(employees.campusId, ctx.activeCampusId),
            eq(employees.employmentStatus, 'active'),
          ),
        )
        .orderBy(asc(employees.employeeCode))
        .limit(4);

      const sampleCodes = [
        ...enrs.slice(0, 4).map((e) => ({
          code: e.student.admissionNumber,
          label: `${e.student.firstName} ${e.student.lastName} (Student)`,
        })),
        ...activeStaff.slice(0, 2).map((st) => ({
          code: st.employeeCode,
          label: `${st.firstName} ${st.lastName} (Staff)`,
        })),
      ];

      res.json({ config, lowAttendanceAlerts, sampleCodes });
    } catch (err) {
      console.error('Get attendance config error:', err);
      res.status(500).json({ error: 'Unable to load attendance portal configuration.' });
    }
  },
);

academicsAttendanceTimetableRouter.patch(
  '/attendance/config',
  requirePermission('attendance.approve'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const b = req.body || {};

      const [org] = await db
        .select()
        .from(organizations)
        .where(eq(organizations.id, ctx.organizationId))
        .limit(1);

      if (!org) {
        res.status(404).json({ error: 'Organization not found.' });
        return;
      }

      const workingDays = Array.isArray(b.workingDays)
        ? b.workingDays.map((d: any) => Number(d)).filter((d: number) => d >= 0 && d <= 6)
        : org.settings.workingDays;

      if (workingDays.length === 0) {
        res.status(400).json({ error: 'Select at least one working day.' });
        return;
      }

      const threshold = Math.min(99, Math.max(40, Number(b.attendanceLowThreshold ?? org.settings.attendanceLowThreshold)));
      const lateGraceMinutes = Math.min(180, Math.max(0, Number(b.lateGraceMinutes ?? org.settings.lateGraceMinutes ?? 15)));
      const halfDayAfterMinutes = Math.min(360, Math.max(15, Number(b.halfDayAfterMinutes ?? org.settings.halfDayAfterMinutes ?? 120)));

      const nextSettings = {
        ...org.settings,
        workingDays,
        schoolStartTime: String(b.schoolStartTime || org.settings.schoolStartTime || '07:45'),
        schoolEndTime: String(b.schoolEndTime || org.settings.schoolEndTime || '13:45'),
        attendanceLowThreshold: threshold,
        lateGraceMinutes,
        halfDayAfterMinutes,
        autoMarkAbsentTime: String(b.autoMarkAbsentTime || org.settings.autoMarkAbsentTime || '10:30'),
        qrCheckInEnabled: Boolean(b.qrCheckInEnabled ?? org.settings.qrCheckInEnabled ?? true),
        kioskAllowStaffCheckIn: Boolean(b.kioskAllowStaffCheckIn ?? org.settings.kioskAllowStaffCheckIn ?? true),
        biometricSyncMode: (['manual', 'qr_kiosk', 'csv_import'].includes(String(b.biometricSyncMode))
          ? String(b.biometricSyncMode)
          : org.settings.biometricSyncMode || 'qr_kiosk') as 'manual' | 'qr_kiosk' | 'csv_import',
        autoNotifyAbsentParents: Boolean(b.autoNotifyAbsentParents ?? org.settings.autoNotifyAbsentParents ?? false),
      };

      const [updated] = await db
        .update(organizations)
        .set({ settings: nextSettings, updatedAt: new Date() })
        .where(eq(organizations.id, org.id))
        .returning();

      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'UPDATE_ATTENDANCE_PORTAL_CONFIG',
        module: 'attendance',
        tableName: 'organizations',
        recordId: org.id,
        previousValues: {
          schoolStartTime: org.settings.schoolStartTime,
          attendanceLowThreshold: org.settings.attendanceLowThreshold,
          lateGraceMinutes: org.settings.lateGraceMinutes ?? 15,
        },
        newValues: {
          schoolStartTime: nextSettings.schoolStartTime,
          attendanceLowThreshold: nextSettings.attendanceLowThreshold,
          lateGraceMinutes: nextSettings.lateGraceMinutes,
          qrCheckInEnabled: nextSettings.qrCheckInEnabled,
        },
      });

      res.json({ ok: true, config: updated.settings });
    } catch (err) {
      console.error('Update attendance config error:', err);
      res.status(500).json({ error: 'Unable to update attendance portal configuration.' });
    }
  },
);

academicsAttendanceTimetableRouter.post(
  '/attendance/kiosk-checkin',
  requirePermission('attendance.mark'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      let rawCode = String(req.body?.code || '').trim().toUpperCase();
      if (rawCode.startsWith('TALEEMCORE:STU:') || rawCode.startsWith('TALEEMCORE:EMP:')) {
        rawCode = rawCode.split(':').slice(2).join(':').trim();
      }
      let dateStr = registerDate(req.body?.date || todayPK());
      let checkInTime = String(req.body?.checkInTime || timePK());
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(checkInTime)) throw new Refused(400, 'Check-in time must look like 08:15.');

      if (!rawCode) {
        res.status(400).json({ error: 'Enter or scan a Student Admission # or Employee Code.' });
        return;
      }

      const [org] = await db
        .select()
        .from(organizations)
        .where(eq(organizations.id, ctx.organizationId))
        .limit(1);

      const qrEnabled = org?.settings?.qrCheckInEnabled ?? true;
      if (!qrEnabled) {
        res.status(403).json({ error: 'QR / Kiosk check-in is currently disabled in Attendance Portal Configuration.' });
        return;
      }

      // Staff are stamped by the server, and only by whoever manages staff attendance: nobody backdates their own day.
      const managesStaff = hasPermission(ctx.permissions, 'staff.manage') || hasPermission(ctx.permissions, 'attendance.approve');
      const isStaffCode = (await db.select({ code: employees.employeeCode }).from(employees)
        .where(and(eq(employees.organizationId, ctx.organizationId), eq(employees.campusId, ctx.activeCampusId))))
        .some((e) => e.code.toUpperCase() === rawCode);
      if (isStaffCode) {
        if (!managesStaff) throw new Refused(403, 'Forbidden: You cannot mark staff attendance. Check in from the mobile app.');
        dateStr = todayPK();
        checkInTime = timePK();
      }

      const startMins = parseTimeToMinutes(org?.settings?.schoolStartTime || '07:45');
      const graceMins = org?.settings?.lateGraceMinutes ?? 15;
      const actualMins = parseTimeToMinutes(checkInTime);
      const diffMins = Math.max(0, actualMins - startMins);
      const isLate = actualMins > startMins + graceMins;
      const isHalfDay = isLate && diffMins >= (org?.settings?.halfDayAfterMinutes ?? 120);
      const computedStatus = isHalfDay ? 'half_day' : isLate ? 'late' : 'present';
      // A second scan the same day (leaving school, or by mistake) must not turn "present" into "late".
      const arrived = ['present', 'late', 'half_day'];

      // Match student first
      const campusEnrs = await db
        .select({ enrollment: studentEnrollments, student: students })
        .from(studentEnrollments)
        .innerJoin(students, eq(studentEnrollments.studentId, students.id))
        .where(
          and(
            eq(studentEnrollments.organizationId, ctx.organizationId),
            eq(studentEnrollments.campusId, ctx.activeCampusId),
            eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId),
            eq(studentEnrollments.isCurrent, true),
          ),
        );

      const matchedStu = campusEnrs.find((r) => r.student.admissionNumber.toUpperCase() === rawCode);
      if (matchedStu) {
        const [saved] = await db
          .insert(studentAttendance)
          .values({
            organizationId: ctx.organizationId,
            campusId: ctx.activeCampusId,
            academicYearId: ctx.activeAcademicYearId,
            enrollmentId: matchedStu.enrollment.id,
            studentId: matchedStu.student.id,
            classId: matchedStu.enrollment.classId,
            sectionId: matchedStu.enrollment.sectionId,
            attendanceDate: dateStr,
            status: computedStatus,
            source: 'qr_kiosk',
            markedBy: ctx.profileId,
            remarks: `Kiosk check-in at ${checkInTime}${isLate ? ` (${diffMins}m after start)` : ''}`,
          })
          .onConflictDoUpdate({
            target: [studentAttendance.studentId, studentAttendance.attendanceDate],
            set: {
              status: computedStatus,
              source: 'qr_kiosk',
              remarks: `Kiosk check-in at ${checkInTime}${isLate ? ` (${diffMins}m after start)` : ''}`,
              markedBy: ctx.profileId,
              updatedAt: new Date(),
            },
            setWhere: notInArray(studentAttendance.status, arrived),
          })
          .returning({ status: studentAttendance.status });
        const [earlier] = saved
          ? []
          : await db
              .select({ status: studentAttendance.status })
              .from(studentAttendance)
              .where(and(eq(studentAttendance.studentId, matchedStu.student.id), eq(studentAttendance.attendanceDate, dateStr)));

        res.json({
          ok: true,
          alreadyCheckedIn: !saved,
          record: {
            type: 'student',
            code: matchedStu.student.admissionNumber,
            fullName: `${matchedStu.student.firstName} ${matchedStu.student.lastName}`,
            status: (saved ?? earlier).status,
            lateMinutes: saved && isLate ? diffMins : 0,
            checkInTime,
            date: dateStr,
          },
        });
        return;
      }

      // Match employee if allowed
      const campusStaff = await db
        .select()
        .from(employees)
        .where(
          and(
            eq(employees.organizationId, ctx.organizationId),
            eq(employees.campusId, ctx.activeCampusId),
            eq(employees.employmentStatus, 'active'),
          ),
        );

      const matchedEmp = campusStaff.find((e) => e.employeeCode.toUpperCase() === rawCode);
      if (matchedEmp) {
        if (org?.settings?.kioskAllowStaffCheckIn === false) {
          res.status(403).json({ error: 'Staff kiosk check-in is disabled in Portal Configuration.' });
          return;
        }
        const [saved] = await db
          .insert(staffAttendance)
          .values({
            organizationId: ctx.organizationId,
            campusId: ctx.activeCampusId,
            employeeId: matchedEmp.id,
            attendanceDate: dateStr,
            status: computedStatus,
            lateMinutes: isLate ? diffMins : 0,
            source: 'qr_kiosk',
            markedBy: ctx.profileId,
            remarks: `Kiosk check-in at ${checkInTime}`,
            checkInAt: new Date(),
          })
          .onConflictDoUpdate({
            target: [staffAttendance.employeeId, staffAttendance.attendanceDate],
            set: {
              status: computedStatus,
              lateMinutes: isLate ? diffMins : 0,
              source: 'qr_kiosk',
              remarks: `Kiosk check-in at ${checkInTime}`,
              markedBy: ctx.profileId,
              checkInAt: new Date(),
            },
            setWhere: notInArray(staffAttendance.status, arrived),
          })
          .returning({ status: staffAttendance.status });
        // Already marked as arrived by hand: the scan still supplies the time they came in.
        if (!saved) {
          await db.update(staffAttendance).set({ checkInAt: new Date() })
            .where(and(eq(staffAttendance.employeeId, matchedEmp.id), eq(staffAttendance.attendanceDate, dateStr), isNull(staffAttendance.checkInAt), inArray(staffAttendance.status, arrived)));
        }
        const [earlier] = saved
          ? []
          : await db
              .select({ status: staffAttendance.status })
              .from(staffAttendance)
              .where(and(eq(staffAttendance.employeeId, matchedEmp.id), eq(staffAttendance.attendanceDate, dateStr)));

        res.json({
          ok: true,
          alreadyCheckedIn: !saved,
          record: {
            type: 'staff',
            code: matchedEmp.employeeCode,
            fullName: `${matchedEmp.firstName} ${matchedEmp.lastName}`,
            status: (saved ?? earlier).status,
            lateMinutes: saved && isLate ? diffMins : 0,
            checkInTime,
            date: dateStr,
          },
        });
        return;
      }

      res.status(404).json({ error: `No active student or staff member found with code "${rawCode}" in this campus.` });
    } catch (err) {
      sendError(res, err, 'Kiosk check-in error', 'Unable to process kiosk check-in.');
    }
  },
);

// ============================================================================
// TIMETABLE WITH DB-ENFORCED CONFLICT PREVENTION
// ============================================================================

academicsAttendanceTimetableRouter.get(
  '/timetable',
  requirePermission('timetable.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const [campus] = await db
        .select()
        .from(campuses)
        .where(eq(campuses.id, ctx.activeCampusId))
        .limit(1);

      const entries = await db
        .select()
        .from(timetableEntries)
        .where(
          and(
            eq(timetableEntries.organizationId, ctx.organizationId),
            eq(timetableEntries.campusId, ctx.activeCampusId),
            eq(timetableEntries.academicYearId, ctx.activeAcademicYearId),
          ),
        );

      const teachers = await db
        .select()
        .from(employees)
        .where(
          and(
            eq(employees.organizationId, ctx.organizationId),
            eq(employees.campusId, ctx.activeCampusId),
            eq(employees.isTeacher, true),
          ),
        );

      res.json({
        periods: campus?.periods || [],
        classrooms: campus?.classrooms || [],
        entries,
        teachers,
      });
    } catch (err) {
      console.error('Get timetable error:', err);
      res.status(500).json({ error: 'Unable to load timetable.' });
    }
  },
);

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

academicsAttendanceTimetableRouter.patch('/timetable/setup', requirePermission('timetable.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const b = req.body ?? {};
    const unique = (codes: string[], what: string) => {
      if (new Set(codes.map((c) => c.toUpperCase())).size !== codes.length) throw new Refused(400, `Each ${what} needs its own code.`);
    };
    const saved = await db.transaction(async (tx) => {
      const [campus] = await tx.select().from(campuses).where(eq(campuses.id, ctx.activeCampusId)).for('update');
      let { periods, classrooms } = campus;
      if (Array.isArray(b.periods)) {
        periods = b.periods.slice(0, 20).map((p: any, i: number) => {
          const startTime = String(p?.startTime ?? '');
          const endTime = String(p?.endTime ?? '');
          if (!HHMM.test(startTime) || !HHMM.test(endTime) || endTime <= startTime) throw new Refused(400, 'Each period needs a start time and a later end time.');
          return { id: required(p?.id, 'Period code'), name: required(p?.name, 'Period name'), periodOrder: i + 1, startTime, endTime, isBreak: Boolean(p?.isBreak) };
        });
        unique(periods.map((p) => p.id), 'period');
      }
      if (Array.isArray(b.classrooms)) {
        classrooms = b.classrooms.slice(0, 300).map((r: any) => {
          const roomCode = required(r?.roomCode, 'Room code');
          return { id: String(r?.id || roomCode), roomCode, name: String(r?.name || '').trim() || roomCode, capacity: Math.max(1, Math.round(Number(r?.capacity)) || 35), isLab: Boolean(r?.isLab) };
        });
        unique(classrooms.map((r) => r.roomCode), 'room');
      }
      const used = await tx
        .select({ period: timetableEntries.periodCode, room: timetableEntries.classroomCode })
        .from(timetableEntries)
        .where(and(eq(timetableEntries.campusId, campus.id), eq(timetableEntries.academicYearId, ctx.activeAcademicYearId)));
      const lostPeriod = used.find((u) => !periods.some((p) => p.id === u.period && !p.isBreak));
      if (lostPeriod) throw new Refused(409, `Period ${lostPeriod.period} is used in the timetable. Remove those lessons first.`);
      const lostRoom = used.find((u) => !classrooms.some((r) => r.roomCode === u.room));
      if (lostRoom) throw new Refused(409, `Room ${lostRoom.room} is used in the timetable. Remove those lessons first.`);
      const [updated] = await tx.update(campuses).set({ periods, classrooms }).where(eq(campuses.id, campus.id)).returning();
      return updated;
    });
    res.json({ periods: saved.periods, classrooms: saved.classrooms });
  } catch (err) {
    sendError(res, err, 'Timetable setup error', 'Unable to save periods and rooms.');
  }
});

academicsAttendanceTimetableRouter.post(
  '/timetable',
  requirePermission('timetable.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const { sectionId, dayOfWeek, periodCode, subjectId, teacherId, classroomCode } = req.body ?? {};
      if (!sectionId || !dayOfWeek || !periodCode || !subjectId || !teacherId || !classroomCode) {
        res.status(400).json({ error: 'Section, day, period, subject, teacher, and classroom are required.' });
        return;
      }
      const section = await campusSection(db, ctx.organizationId, ctx.activeCampusId, sectionId);
      const day = Number(dayOfWeek);
      if (!Number.isInteger(day) || day < 1 || day > 7) throw new Refused(400, 'Choose a day of the week.');
      const [campus] = await db.select().from(campuses).where(eq(campuses.id, ctx.activeCampusId));
      if (!campus.periods.some((p) => p.id === periodCode && !p.isBreak)) throw new Refused(400, 'Choose a teaching period of this campus.');
      if (!campus.classrooms.some((r) => r.roomCode === classroomCode)) throw new Refused(400, 'Choose a room of this campus.');

      const [created] = await db
        .insert(timetableEntries)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          academicYearId: ctx.activeAcademicYearId,
          sectionId: section.id,
          dayOfWeek: day,
          periodCode: String(periodCode),
          subjectId,
          teacherId: (await classTeacher(ctx, teacherId))!,
          classroomCode: String(classroomCode),
        })
        .returning();

      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'CREATE_TIMETABLE_SLOT',
        module: 'timetable',
        tableName: 'timetable_entries',
        recordId: created.id,
        newValues: { dayOfWeek: day, periodCode, classroomCode },
      });

      res.status(201).json({ entry: created });
    } catch (err: any) {
      const index = String((err?.cause ?? err)?.constraint || '');
      sendError(
        res,
        err,
        'Create timetable error',
        'Unable to schedule timetable slot.',
        index.includes('teacher')
          ? 'Schedule Conflict: Selected teacher is already assigned to another class in this period.'
          : index.includes('room')
            ? 'Room Conflict: Selected classroom is already booked in this period.'
            : 'Section Conflict: This section already has a subject scheduled in this period.',
      );
    }
  },
);

academicsAttendanceTimetableRouter.delete(
  '/timetable/:id',
  requirePermission('timetable.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      await db
        .delete(timetableEntries)
        .where(
          and(
            eq(timetableEntries.id, req.params.id),
            eq(timetableEntries.organizationId, ctx.organizationId),
            eq(timetableEntries.campusId, ctx.activeCampusId),
          ),
        );
      res.json({ ok: true });
    } catch (err) {
      console.error('Delete timetable error:', err);
      res.status(500).json({ error: 'Unable to remove timetable entry.' });
    }
  },
);
