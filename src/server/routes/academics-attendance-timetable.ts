import { Router } from 'express';
import { eq, and, desc, asc, inArray } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  academicYears,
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
  studentMarks,
  timetableEntries,
  campuses,
  organizations,
} from '../../db/schema.ts';
import { type ErpRequest, requirePermission } from '../rbac.ts';
import { writeAuditLog } from '../audit.ts';
import { dispatchSmsNotification } from '../sms.ts';
import { todayPK, timePK } from '../../lib/today.ts';

export const academicsAttendanceTimetableRouter = Router();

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

academicsAttendanceTimetableRouter.post(
  '/academics/years',
  requirePermission('academics.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const { name, startDate, endDate } = req.body;
      if (!name || !startDate || !endDate) {
        res.status(400).json({ error: 'Year name, start date, and end date are required.' });
        return;
      }
      const [created] = await db
        .insert(academicYears)
        .values({
          organizationId: ctx.organizationId,
          name: String(name),
          startDate: String(startDate),
          endDate: String(endDate),
          isActive: false,
          isArchived: false,
        })
        .returning();
      res.status(201).json({ academicYear: created });
    } catch (err) {
      console.error('Create academic year error:', err);
      res.status(500).json({ error: 'Unable to create academic year.' });
    }
  },
);

academicsAttendanceTimetableRouter.post(
  '/academics/years/:id/events',
  requirePermission('academics.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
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
        title: String(req.body.title),
        eventType: req.body.eventType || 'event',
        startDate: String(req.body.startDate),
        endDate: String(req.body.endDate || req.body.startDate),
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
      console.error('Add calendar event error:', err);
      res.status(500).json({ error: 'Unable to add calendar event.' });
    }
  },
);

academicsAttendanceTimetableRouter.post(
  '/academics/classes',
  requirePermission('academics.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const { name, code, numericOrder, capacity } = req.body;
      const [cls] = await db
        .insert(classes)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          name: String(name).trim(),
          code: code ? String(code).trim() : null,
          numericOrder: Number(numericOrder || 10),
          capacity: Number(capacity || 40),
        })
        .returning();
      res.status(201).json({ class: cls });
    } catch (err) {
      console.error('Create class error:', err);
      res.status(500).json({ error: 'Unable to create class (check for duplicate name).' });
    }
  },
);

academicsAttendanceTimetableRouter.post(
  '/academics/sections',
  requirePermission('academics.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const { classId, name, capacity, classTeacherId } = req.body;
      const [sec] = await db
        .insert(sections)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          classId: String(classId),
          name: String(name).trim(),
          capacity: Number(capacity || 35),
          classTeacherId: classTeacherId || null,
        })
        .returning();
      res.status(201).json({ section: sec });
    } catch (err) {
      console.error('Create section error:', err);
      res.status(500).json({ error: 'Unable to create section.' });
    }
  },
);

academicsAttendanceTimetableRouter.post(
  '/academics/subjects',
  requirePermission('academics.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const { name, code, subjectType, defaultMaxMarks, defaultPassingMarks } = req.body;
      const [sub] = await db
        .insert(subjects)
        .values({
          organizationId: ctx.organizationId,
          name: String(name).trim(),
          code: String(code).trim().toUpperCase(),
          subjectType: String(subjectType || 'compulsory'),
          defaultMaxMarks: Number(defaultMaxMarks || 100).toFixed(2),
          defaultPassingMarks: Number(defaultPassingMarks || 33).toFixed(2),
        })
        .returning();
      res.status(201).json({ subject: sub });
    } catch (err) {
      console.error('Create subject error:', err);
      res.status(500).json({ error: 'Unable to create subject (code may already exist).' });
    }
  },
);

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
      const [updated] = await db
        .update(classSubjects)
        .set({ syllabusTopics: req.body.syllabusTopics })
        .where(eq(classSubjects.id, cs.id))
        .returning();
      res.json({ classSubject: updated });
    } catch (err) {
      console.error('Update syllabus error:', err);
      res.status(500).json({ error: 'Unable to update syllabus progress.' });
    }
  },
);

academicsAttendanceTimetableRouter.post(
  '/academics/teacher-assignments',
  requirePermission('academics.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const { teacherId, sectionId, subjectId } = req.body;
      const [sec] = await db.select().from(sections).where(eq(sections.id, sectionId)).limit(1);
      if (!sec) {
        res.status(400).json({ error: 'Invalid section.' });
        return;
      }
      const [created] = await db
        .insert(teacherAssignments)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          academicYearId: ctx.activeAcademicYearId,
          teacherId,
          classId: sec.classId,
          sectionId,
          subjectId,
        })
        .returning();
      res.status(201).json({ assignment: created });
    } catch (err) {
      console.error('Assign teacher error:', err);
      res.status(500).json({ error: 'Teacher is already assigned to this subject & section.' });
    }
  },
);

// ============================================================================
// ATTENDANCE, LEAVES & CORRECTIONS
// ============================================================================

academicsAttendanceTimetableRouter.get(
  '/attendance/students',
  requirePermission('attendance.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const dateStr = String(req.query.date || todayPK());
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
      const { date, entries } = req.body;
      if (!date || !Array.isArray(entries)) {
        res.status(400).json({ error: 'Attendance date and entries are required.' });
        return;
      }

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
          if (!item.studentId || !item.status || item.status === 'unmarked') continue;
          await tx
            .insert(studentAttendance)
            .values({
              organizationId: ctx.organizationId,
              campusId: ctx.activeCampusId,
              academicYearId: ctx.activeAcademicYearId,
              enrollmentId: item.enrollmentId,
              studentId: item.studentId,
              classId: item.classId,
              sectionId: item.sectionId,
              attendanceDate: String(date),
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

        // Ten at a time, so a large school finishes inside the serverless time limit.
        for (let i = 0; i < stuRows.length; i += 10) {
          const results = await Promise.all(
            stuRows.slice(i, i + 10).map((st) => {
              const g = gMap.get(st.id);
              const phone = g?.phone || st.emergencyContact;
              if (!phone) return { sent: false };
              return dispatchSmsNotification({
                organizationId: ctx.organizationId,
                campusId: ctx.activeCampusId,
                recipientPhone: phone,
                recipientName: g?.name || `${st.firstName} ${st.lastName} Guardian`,
                eventCode: 'ATTENDANCE_ABSENT_SMS',
                title: `Absent Alert (${date})`,
                message: `${org.name}: ${st.firstName} ${st.lastName} (${st.admissionNumber}) was marked ABSENT on ${date}. Please contact school administration if unexpected.`,
              }).catch(() => ({ sent: false }));
            }),
          );
          smsSent += results.filter((r) => r.sent).length;
          smsFailed += results.filter((r) => !r.sent).length;
        }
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
      console.error('Bulk student attendance error:', err);
      res.status(500).json({ error: 'Unable to save student attendance.' });
    }
  },
);

academicsAttendanceTimetableRouter.get(
  '/attendance/staff',
  requirePermission('attendance.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const dateStr = String(req.query.date || todayPK());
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

      res.json({
        date: dateStr,
        roster: emps.map((e) => ({
          employeeId: e.id,
          employeeCode: e.employeeCode,
          fullName: `${e.firstName} ${e.lastName}`,
          designation: e.designation,
          department: e.department,
          status: markedMap[e.id]?.status || 'unmarked',
          lateMinutes: markedMap[e.id]?.lateMinutes || 0,
          source: markedMap[e.id]?.source || 'manual',
          remarks: markedMap[e.id]?.remarks || '',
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
      const { date, entries } = req.body;
      await db.transaction(async (tx) => {
        for (const item of entries || []) {
          if (!item.employeeId || !item.status || item.status === 'unmarked') continue;
          await tx
            .insert(staffAttendance)
            .values({
              organizationId: ctx.organizationId,
              campusId: ctx.activeCampusId,
              employeeId: item.employeeId,
              attendanceDate: String(date),
              status: String(item.status),
              lateMinutes: Number(item.lateMinutes || 0),
              source: item.source || 'manual',
              markedBy: ctx.profileId,
              remarks: item.remarks || null,
            })
            .onConflictDoUpdate({
              target: [staffAttendance.employeeId, staffAttendance.attendanceDate],
              set: {
                status: String(item.status),
                lateMinutes: Number(item.lateMinutes || 0),
                remarks: item.remarks || null,
                markedBy: ctx.profileId,
              },
            });
        }
      });
      res.json({ ok: true });
    } catch (err) {
      console.error('Bulk staff attendance error:', err);
      res.status(500).json({ error: 'Unable to save staff attendance.' });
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
      const b = req.body;
      const [created] = await db
        .insert(leaveApplications)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          applicantType: b.applicantType || 'student',
          studentId: b.studentId || null,
          employeeId: b.employeeId || null,
          leaveType: b.leaveType || 'casual',
          startDate: String(b.startDate),
          endDate: String(b.endDate || b.startDate),
          reason: String(b.reason || 'Personal leave'),
          submittedBy: ctx.profileId,
        })
        .returning();
      res.status(201).json({ leave: created });
    } catch (err) {
      console.error('Create leave error:', err);
      res.status(500).json({ error: 'Unable to submit leave application.' });
    }
  },
);

academicsAttendanceTimetableRouter.patch(
  '/attendance/leaves/:id',
  requirePermission('attendance.approve'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const status = req.body.status === 'approved' ? 'approved' : 'rejected';
      const [updated] = await db
        .update(leaveApplications)
        .set({
          status,
          reviewedBy: ctx.profileId,
          reviewNotes: req.body.reviewNotes || null,
        })
        .where(
          and(
            eq(leaveApplications.id, req.params.id),
            eq(leaveApplications.organizationId, ctx.organizationId),
          ),
        )
        .returning();
      res.json({ leave: updated });
    } catch (err) {
      console.error('Review leave error:', err);
      res.status(500).json({ error: 'Unable to review leave application.' });
    }
  },
);

academicsAttendanceTimetableRouter.post(
  '/attendance/corrections',
  requirePermission('attendance.mark'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const b = req.body;
      const [created] = await db
        .insert(correctionRequests)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          correctionType: b.correctionType || 'student_attendance',
          targetId: String(b.targetId),
          targetLabel: String(b.targetLabel || 'Record Correction'),
          previousValue: String(b.previousValue || ''),
          requestedValue: String(b.requestedValue || ''),
          reason: String(b.reason || ''),
          requestedBy: ctx.profileId,
        })
        .returning();
      res.status(201).json({ correction: created });
    } catch (err) {
      console.error('Create correction error:', err);
      res.status(500).json({ error: 'Unable to submit correction request.' });
    }
  },
);

academicsAttendanceTimetableRouter.patch(
  '/attendance/corrections/:id',
  requirePermission('attendance.approve'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const nextStatus = req.body.status === 'approved' ? 'approved' : 'rejected';

      const updated = await db.transaction(async (tx) => {
        const [corr] = await tx
          .select()
          .from(correctionRequests)
          .where(
            and(
              eq(correctionRequests.id, req.params.id),
              eq(correctionRequests.organizationId, ctx.organizationId),
            ),
          )
          .limit(1);
        if (!corr) throw new Error('NOT_FOUND');

        if (nextStatus === 'approved' && corr.correctionType === 'student_marks') {
          const val = Number(corr.requestedValue);
          if (!Number.isNaN(val)) {
            await tx
              .update(studentMarks)
              .set({ obtainedMarks: val.toFixed(2), updatedAt: new Date() })
              .where(and(eq(studentMarks.id, corr.targetId), eq(studentMarks.organizationId, ctx.organizationId)));
          }
        }

        const [saved] = await tx
          .update(correctionRequests)
          .set({ status: nextStatus, approvedBy: ctx.profileId })
          .where(eq(correctionRequests.id, corr.id))
          .returning();
        return saved;
      });

      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: `CORRECTION_${nextStatus.toUpperCase()}`,
        module: 'attendance',
        tableName: 'correction_requests',
        recordId: updated.id,
      });

      res.json({ correction: updated });
    } catch (err) {
      console.error('Review correction error:', err);
      res.status(500).json({ error: 'Unable to process correction request.' });
    }
  },
);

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
          ),
        );

      const attByStudent: Record<string, { present: number; total: number }> = {};
      for (const row of allStuAtt) {
        if (!attByStudent[row.studentId]) attByStudent[row.studentId] = { present: 0, total: 0 };
        attByStudent[row.studentId].total += 1;
        if (row.status === 'present' || row.status === 'late') {
          attByStudent[row.studentId].present += 1;
        }
      }

      const lowAttendanceAlerts = enrs
        .filter((e) => e.student.status === 'active')
        .map((e) => {
          const stats = attByStudent[e.student.id];
          if (!stats || stats.total === 0) return null;
          const pct = Number(((stats.present / stats.total) * 100).toFixed(1));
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
      const dateStr = String(req.body?.date || todayPK());
      const checkInTime = String(req.body?.checkInTime || timePK());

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

      const startMins = parseTimeToMinutes(org?.settings?.schoolStartTime || '07:45');
      const graceMins = org?.settings?.lateGraceMinutes ?? 15;
      const actualMins = parseTimeToMinutes(checkInTime);
      const diffMins = Math.max(0, actualMins - startMins);
      const isLate = actualMins > startMins + graceMins;
      const computedStatus = isLate ? 'late' : 'present';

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
        await db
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
          });

        res.json({
          ok: true,
          record: {
            type: 'student',
            code: matchedStu.student.admissionNumber,
            fullName: `${matchedStu.student.firstName} ${matchedStu.student.lastName}`,
            status: computedStatus,
            lateMinutes: isLate ? diffMins : 0,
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
        await db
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
          })
          .onConflictDoUpdate({
            target: [staffAttendance.employeeId, staffAttendance.attendanceDate],
            set: {
              status: computedStatus,
              lateMinutes: isLate ? diffMins : 0,
              source: 'qr_kiosk',
              remarks: `Kiosk check-in at ${checkInTime}`,
              markedBy: ctx.profileId,
            },
          });

        res.json({
          ok: true,
          record: {
            type: 'staff',
            code: matchedEmp.employeeCode,
            fullName: `${matchedEmp.firstName} ${matchedEmp.lastName}`,
            status: computedStatus,
            lateMinutes: isLate ? diffMins : 0,
            checkInTime,
            date: dateStr,
          },
        });
        return;
      }

      res.status(404).json({ error: `No active student or staff member found with code "${rawCode}" in this campus.` });
    } catch (err) {
      console.error('Kiosk check-in error:', err);
      res.status(500).json({ error: 'Unable to process kiosk check-in.' });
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

academicsAttendanceTimetableRouter.post(
  '/timetable',
  requirePermission('timetable.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const { sectionId, dayOfWeek, periodCode, subjectId, teacherId, classroomCode } = req.body;
      if (!sectionId || !dayOfWeek || !periodCode || !subjectId || !teacherId || !classroomCode) {
        res.status(400).json({ error: 'Section, day, period, subject, teacher, and classroom are required.' });
        return;
      }

      const [created] = await db
        .insert(timetableEntries)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          academicYearId: ctx.activeAcademicYearId,
          sectionId,
          dayOfWeek: Number(dayOfWeek),
          periodCode: String(periodCode),
          subjectId,
          teacherId,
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
        newValues: { dayOfWeek, periodCode, classroomCode },
      });

      res.status(201).json({ entry: created });
    } catch (err: any) {
      if (err?.code === '23505') {
        const cName = String(err?.constraint || '');
        if (cName.includes('teacher')) {
          res.status(409).json({ error: 'Schedule Conflict: Selected teacher is already assigned to another class in this period.' });
          return;
        }
        if (cName.includes('room')) {
          res.status(409).json({ error: 'Room Conflict: Selected classroom is already booked in this period.' });
          return;
        }
        res.status(409).json({ error: 'Section Conflict: This section already has a subject scheduled in this period.' });
        return;
      }
      console.error('Create timetable error:', err);
      res.status(500).json({ error: 'Unable to schedule timetable slot.' });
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
