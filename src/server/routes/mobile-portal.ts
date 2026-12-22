import { Router } from 'express';
import { eq, and, desc, asc, getTableColumns, inArray, lte, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  organizations,
  campuses,
  students,
  studentEnrollments,
  studentAttendance,
  staffAttendance,
  invoices,
  payments,
  reportCards,
  examinations,
  timetableEntries,
  assignments,
  assignmentSubmissions,
  quizzes,
  quizAttempts,
  bookIssues,
  libraryBooks,
  employees,
  teacherAssignments,
  classes,
  sections,
  subjects,
  leaveApplications,
  correctionRequests,
  expenses,
  admissionApplications,
  auditLogs,
  deviceTokens,
} from '../../db/schema.ts';
import { type ErpRequest, hasPermission, requirePermission } from '../rbac.ts';
import { canDecide } from '../approvals.ts';
import { auditScope } from '../audit.ts';
import { invoiceView, onlinePaymentsLive } from '../invoices.ts';
import { resolveGatewayFlags } from '../paymentGateways.ts';
import { announcementsFor, loadNotifications, markNotificationsRead, notificationFeed } from '../notifications.ts';
import { teacherSections } from '../scope.ts';
import { todayPK } from '../../lib/today.ts';

export const mobilePortalRouter = Router();

function categorizeNotification(eventCode: string): 'fee_alert' | 'attendance_alert' | 'approval_alert' | 'exam_alert' | 'announcement' {
  const code = String(eventCode || '').toUpperCase();
  if (code.includes('FEE') || code.includes('LATE') || code.includes('CHALLAN') || code.includes('PAY')) {
    return 'fee_alert';
  }
  if (code.includes('ATTENDANCE') || code.includes('ABSENT') || code.includes('KIOSK')) {
    return 'attendance_alert';
  }
  if (code.includes('APPROVAL') || code.includes('LEAVE') || code.includes('CORRECTION') || code.includes('EXPENSE')) {
    return 'approval_alert';
  }
  if (code.includes('EXAM') || code.includes('RESULT') || code.includes('HOMEWORK')) {
    return 'exam_alert';
  }
  return 'announcement';
}

type ErpContext = NonNullable<ErpRequest['ctx']>;

/** The student payload shared by the student and parent portals. Callers check access to `targetStudentId` first. */
async function buildStudentPortal(ctx: ErpContext, targetStudentId: string, viewAs: 'student' | 'parent' = 'student') {
  const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);
  const [student] = await db
    .select()
    .from(students)
    .where(and(eq(students.id, targetStudentId), eq(students.organizationId, ctx.organizationId)))
    .limit(1);

  if (!student) return null;

  const [enr] = await db
    .select()
    .from(studentEnrollments)
    .where(and(eq(studentEnrollments.studentId, student.id), eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId)))
    .limit(1);

  const [cls] = enr
    ? await db.select().from(classes).where(eq(classes.id, enr.classId)).limit(1)
    : [null];
  const [sec] = enr
    ? await db.select().from(sections).where(eq(sections.id, enr.sectionId)).limit(1)
    : [null];

  const att = await db
    .select()
    .from(studentAttendance)
    // Up to today: approved leave is recorded ahead of time.
    .where(and(eq(studentAttendance.studentId, student.id), eq(studentAttendance.academicYearId, ctx.activeAcademicYearId), lte(studentAttendance.attendanceDate, todayPK())))
    .orderBy(desc(studentAttendance.attendanceDate));

  const presentDays = att.filter((a) => a.status === 'present' || a.status === 'late').length;
  const lateDays = att.filter((a) => a.status === 'late').length;
  const absentDays = att.filter((a) => a.status === 'absent').length;
  const attendanceRate = att.length > 0 ? Number(((presentDays / att.length) * 100).toFixed(1)) : null;
  const threshold = org?.settings?.attendanceLowThreshold ?? 75;

  // A staff preview shows money only to staff who may see fees.
  const own = ctx.linkedStudentId === student.id || ctx.linkedStudentIds.includes(student.id);
  const seesFees = own || hasPermission(ctx.permissions, 'fees.view');
  const invs = seesFees
    ? (await db.select().from(invoices).where(eq(invoices.studentId, student.id)).orderBy(desc(invoices.billingMonth))).map(invoiceView(org))
    : [];

  const pays = await db
    .select()
    .from(payments)
    .where(eq(payments.studentId, student.id))
    .orderBy(desc(payments.paymentDate))
    .limit(10);

  const totalBilled = invs.reduce((s, i) => s + Number(i.totalAmount), 0);
  const totalPaid = invs.reduce((s, i) => s + Number(i.paidAmount), 0);
  const pendingBalance = Math.max(0, totalBilled - totalPaid);
  const unpaidInvoices = invs.filter((i) => i.status !== 'paid' && i.status !== 'void');

  const reports = await db
    .select({ report: reportCards, exam: examinations })
    .from(reportCards)
    .innerJoin(examinations, eq(reportCards.examinationId, examinations.id))
    .where(eq(reportCards.studentId, student.id));

  const tt = enr
    ? await db.select().from(timetableEntries).where(and(eq(timetableEntries.sectionId, enr.sectionId), eq(timetableEntries.academicYearId, ctx.activeAcademicYearId)))
    : [];
  const hw = enr
    ? await db.select().from(assignments).where(and(eq(assignments.sectionId, enr.sectionId), eq(assignments.academicYearId, ctx.activeAcademicYearId)))
    : [];
  const subs = await db.select().from(assignmentSubmissions).where(eq(assignmentSubmissions.studentId, student.id));
  const quizList = enr ? await db.select().from(quizzes).where(eq(quizzes.sectionId, enr.sectionId)) : [];
  const attempts = await db.select().from(quizAttempts).where(eq(quizAttempts.studentId, student.id));
  const books = await db
    .select({ issue: bookIssues, book: libraryBooks })
    .from(bookIssues)
    .innerJoin(libraryBooks, eq(bookIssues.bookId, libraryBooks.id))
    .where(eq(bookIssues.studentId, student.id));

  // The family's own view even for a staff preview, so the preview shows what the family would see.
  const viewer = { effectiveRole: viewAs, profileId: ctx.profileId, organizationId: ctx.organizationId, linkedStudentId: student.id };
  const orgAnnouncements = await announcementsFor(viewer, 10);

  // Derive live student-specific fee & attendance alerts alongside persisted notifications
  const liveAlerts: any[] = [];
  for (const inv of unpaidInvoices) {
    const bal = Math.max(0, Number(inv.totalAmount) - Number(inv.paidAmount));
    liveAlerts.push({
      id: `live-fee-${inv.id}`,
      category: 'fee_alert',
      severity: inv.status === 'overdue' ? 'critical' : 'warning',
      title: inv.status === 'overdue' ? `Overdue Fee Challan ${inv.invoiceNumber}` : `Fee Challan Due ${inv.invoiceNumber}`,
      message: `Payable PKR ${bal.toLocaleString()} (Due ${inv.dueDate})${Number(inv.lateFineAmount) > 0 ? ` · Includes PKR ${Number(inv.lateFineAmount).toLocaleString()} late surcharge` : ''}`,
      createdAt: inv.createdAt,
      isRead: false,
    });
  }
  if (attendanceRate != null && attendanceRate < threshold) {
    liveAlerts.push({
      id: `live-att-low`,
      category: 'attendance_alert',
      severity: 'critical',
      title: 'Low Attendance Alert',
      message: `Your attendance rate is ${attendanceRate}%, below the school minimum threshold of ${threshold}%.`,
      createdAt: new Date().toISOString(),
      isRead: false,
    });
  }

  const persisted = await loadNotifications(viewer, 30);
  const mappedPersisted = persisted.map((n) => ({
    id: n.id,
    category: categorizeNotification(n.eventCode),
    severity: n.eventCode.includes('LATE') ? 'critical' : 'info',
    title: n.title,
    message: n.message,
    createdAt: n.createdAt,
    isRead: n.isRead,
  }));

  const subjectRows = await db.select().from(subjects).where(eq(subjects.organizationId, ctx.organizationId));
  const subjectNames = new Map(subjectRows.map((x) => [x.id, x.name]));
  const named = <T extends { subjectId: string }>(rows: T[]) => rows.map((x) => ({ ...x, subjectName: subjectNames.get(x.subjectId) || '—' }));

  return {
    portal: 'student' as const,
    student: {
      ...student,
      fullName: `${student.firstName} ${student.lastName}`,
      qrPayload: `TALEEMCORE:STU:${student.admissionNumber}`,
      className: cls?.name || null,
      sectionName: sec?.name || null,
      rollNumber: enr?.rollNumber || null,
    },
    attendanceSummary: {
      presentDays,
      lateDays,
      absentDays,
      totalDays: att.length,
      attendanceRate,
      threshold,
      isLowAttendance: attendanceRate != null && attendanceRate < threshold,
      recentRecords: att.slice(0, 20),
    },
    fees: seesFees && {
      totalBilled,
      totalPaid,
      pendingBalance,
      overdueCount: invs.filter((i) => i.status === 'overdue').length,
      paymentGateways: resolveGatewayFlags(org?.settings?.paymentGateways),
      onlinePaymentsLive: onlinePaymentsLive(org),
      invoices: invs,
      recentPayments: pays,
    },
    academics: {
      timetable: named(tt),
      assignments: named(hw),
      submissions: subs,
      // Answers stay on the server: it does the grading.
      quizzes: named(quizList).map((q) => ({ ...q, questions: q.questions.map(({ correctOptionIndex: _answer, ...rest }) => rest) })),
      quizAttempts: attempts,
      reportCards: reports,
      libraryIssues: books,
    },
    announcements: orgAnnouncements,
    notifications: [...liveAlerts, ...mappedPersisted],
  };
}

// ============================================================================
// STUDENT MOBILE PORTAL DATA (STRICTLY SCOPED TO LINKED STUDENT)
// ============================================================================

mobilePortalRouter.get('/mobile/student', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const canViewOwn = hasPermission(ctx.permissions, 'student_portal.view');
    const canAdminPreview = hasPermission(ctx.permissions, 'students.view');

    if (!canViewOwn && !canAdminPreview) {
      res.status(403).json({ error: 'Forbidden: Student portal access required.' });
      return;
    }

    let targetStudentId = ctx.linkedStudentId;
    if (canAdminPreview && typeof req.query.studentId === 'string' && req.query.studentId) {
      const [asked] = await db
        .select({ campusId: students.campusId })
        .from(students)
        .where(and(eq(students.id, req.query.studentId), eq(students.organizationId, ctx.organizationId)));
      if (!asked || (!ctx.orgWideAccess && !ctx.campusAccessIds.includes(asked.campusId))) {
        res.status(404).json({ error: 'Student record not found.' });
        return;
      }
      targetStudentId = req.query.studentId;
    } else if (!targetStudentId && canAdminPreview) {
      const [firstStu] = await db
        .select({ id: students.id })
        .from(students)
        .where(and(eq(students.organizationId, ctx.organizationId), eq(students.campusId, ctx.activeCampusId)))
        .orderBy(asc(students.createdAt))
        .limit(1);
      targetStudentId = firstStu?.id ?? null;
    }

    if (!targetStudentId) {
      res.json({ portal: 'student', student: null, notifications: [] });
      return;
    }

    const payload = await buildStudentPortal(ctx, targetStudentId);
    if (!payload) {
      res.status(404).json({ error: 'Student record not found.' });
      return;
    }
    res.json(payload);
  } catch (err) {
    console.error('Mobile student portal error:', err);
    res.status(500).json({ error: 'Unable to load student mobile portal.' });
  }
});

// ============================================================================
// PARENT MOBILE PORTAL (LINKED CHILDREN ONLY)
// ============================================================================

mobilePortalRouter.get('/mobile/parent', requirePermission('parent_portal.view'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const linked = ctx.linkedStudentIds;
    const requested = typeof req.query.studentId === 'string' ? req.query.studentId : '';
    if (requested && !linked.includes(requested)) {
      res.status(403).json({ error: 'Forbidden: This student is not linked to your account.' });
      return;
    }

    const rows = linked.length
      ? await db
          .select({ student: students, className: classes.name, sectionName: sections.name })
          .from(students)
          .leftJoin(studentEnrollments, and(eq(studentEnrollments.studentId, students.id), eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId)))
          .leftJoin(classes, eq(classes.id, studentEnrollments.classId))
          .leftJoin(sections, eq(sections.id, studentEnrollments.sectionId))
          .where(and(eq(students.organizationId, ctx.organizationId), inArray(students.id, linked)))
          .orderBy(asc(students.firstName))
      : [];
    const children = rows.map((r) => ({
      id: r.student.id,
      fullName: `${r.student.firstName} ${r.student.lastName}`,
      className: r.className,
      sectionName: r.sectionName,
    }));
    const selectedId = requested || children[0]?.id;
    const selected = selectedId ? await buildStudentPortal(ctx, selectedId, 'parent') : null;
    res.json({ portal: 'parent', children, selected, notifications: selected?.notifications ?? [] });
  } catch (err) {
    console.error('Mobile parent portal error:', err);
    res.status(500).json({ error: 'Unable to load parent portal.' });
  }
});

// ============================================================================
// TEACHER MOBILE PORTAL DATA (SCOPED TO ASSIGNED TEACHER & SECTIONS)
// ============================================================================

mobilePortalRouter.get('/mobile/teacher', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const allowed = hasPermission(ctx.permissions, 'academics.view') || hasPermission(ctx.permissions, 'attendance.mark');
    if (!allowed) {
      res.status(403).json({ error: 'Forbidden: Teacher portal access required.' });
      return;
    }

    let teacherId = ctx.linkedEmployeeId;
    if (!teacherId && hasPermission(ctx.permissions, 'staff.view')) {
      const [firstTeacher] = await db
        .select({ id: employees.id })
        .from(employees)
        .where(
          and(
            eq(employees.organizationId, ctx.organizationId),
            eq(employees.campusId, ctx.activeCampusId),
            eq(employees.isTeacher, true),
            eq(employees.employmentStatus, 'active'),
          ),
        )
        .orderBy(asc(employees.employeeCode))
        .limit(1);
      teacherId = firstTeacher?.id ?? null;
    }

    if (!teacherId) {
      res.json({ portal: 'teacher', teacher: null, assignedClasses: [], timetable: [], notifications: [] });
      return;
    }

    const [teacher] = await db
      .select()
      .from(employees)
      .where(and(eq(employees.id, teacherId), eq(employees.organizationId, ctx.organizationId)))
      .limit(1);

    if (!teacher) {
      res.status(404).json({ error: 'Teacher profile not found.' });
      return;
    }

    const tAssigns = await db
      .select()
      .from(teacherAssignments)
      .where(
        and(
          eq(teacherAssignments.organizationId, ctx.organizationId),
          eq(teacherAssignments.teacherId, teacher.id),
          eq(teacherAssignments.academicYearId, ctx.activeAcademicYearId),
        ),
      );

    const orgClasses = await db.select().from(classes).where(eq(classes.organizationId, ctx.organizationId));
    const orgSections = await db.select().from(sections).where(eq(sections.organizationId, ctx.organizationId));
    const orgSubjects = await db.select().from(subjects).where(eq(subjects.organizationId, ctx.organizationId));
    const classMap = Object.fromEntries(orgClasses.map((c) => [c.id, c.name]));
    const sectionMap = Object.fromEntries(orgSections.map((s) => [s.id, s.name]));
    const subjectMap = Object.fromEntries(orgSubjects.map((s) => [s.id, s.name]));

    // A class teacher marks the register even without teaching a subject there.
    const ownSections = await teacherSections({ ...ctx, effectiveRole: 'teacher', linkedEmployeeId: teacher.id });
    const classTeacherOnly = orgSections
      .filter((s) => ownSections?.has(s.id) && !tAssigns.some((a) => a.sectionId === s.id))
      .map((s) => ({ id: `class-teacher-${s.id}`, classId: s.classId, sectionId: s.id, subjectId: null, teacherId: teacher.id }));
    const taught = [...tAssigns, ...classTeacherOnly];

    const sectionIds = Array.from(new Set(taught.map((a) => a.sectionId)));
    const enrRows =
      sectionIds.length > 0
        ? await db
            .select()
            .from(studentEnrollments)
            .where(
              and(
                eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId),
                eq(studentEnrollments.isCurrent, true),
                inArray(studentEnrollments.sectionId, sectionIds),
              ),
            )
        : [];

    const tt = await db
      .select()
      .from(timetableEntries)
      .where(and(eq(timetableEntries.teacherId, teacher.id), eq(timetableEntries.academicYearId, ctx.activeAcademicYearId)));

    const hwList = await db
      .select()
      .from(assignments)
      .where(and(eq(assignments.teacherId, teacher.id), eq(assignments.academicYearId, ctx.activeAcademicYearId)))
      .orderBy(desc(assignments.dueAt));

    const hwIds = hwList.map((h) => h.id);
    const submissions =
      hwIds.length > 0 ? await db.select().from(assignmentSubmissions).where(inArray(assignmentSubmissions.assignmentId, hwIds)) : [];
    const ungradedCount = submissions.filter((s) => s.marksAwarded === null).length;

    const myAtt = await db
      .select()
      .from(staffAttendance)
      .where(and(eq(staffAttendance.employeeId, teacher.id), lte(staffAttendance.attendanceDate, todayPK())))
      .orderBy(desc(staffAttendance.attendanceDate))
      .limit(15);

    const myLeaves = await db
      .select()
      .from(leaveApplications)
      .where(and(eq(leaveApplications.organizationId, ctx.organizationId), eq(leaveApplications.employeeId, teacher.id)))
      .orderBy(desc(leaveApplications.createdAt));

    const viewer = { effectiveRole: 'teacher', profileId: ctx.profileId, organizationId: ctx.organizationId, campusAccessIds: ctx.campusAccessIds };
    const orgAnnouncements = await announcementsFor(viewer, 10);

    const liveAlerts: any[] = [];
    if (ungradedCount > 0) {
      liveAlerts.push({
        id: 'live-teacher-grading',
        category: 'exam_alert',
        severity: 'warning',
        title: `${ungradedCount} Homework Submissions Pending Review`,
        message: `Students in your assigned sections have submitted ${ungradedCount} ungraded assignment(s).`,
        createdAt: new Date().toISOString(),
        isRead: false,
      });
    }

    const persisted = await loadNotifications(viewer, 25);
    const teacherNotifs = persisted.map((n) => ({
      id: n.id,
      category: categorizeNotification(n.eventCode),
      severity: 'info',
      title: n.title,
      message: n.message,
      createdAt: n.createdAt,
      isRead: n.isRead,
    }));

    const submitterIds = [...new Set(submissions.map((x) => x.studentId))];
    const submitters = submitterIds.length ? await db.select().from(students).where(inArray(students.id, submitterIds)) : [];
    const submitterNames = new Map(submitters.map((x) => [x.id, `${x.firstName} ${x.lastName}`]));

    res.json({
      portal: 'teacher',
      submissions: submissions.map((x) => ({ ...x, studentName: submitterNames.get(x.studentId) || '—' })),
      teacher: {
        ...teacher,
        fullName: `${teacher.firstName} ${teacher.lastName}`,
        qrPayload: `TALEEMCORE:EMP:${teacher.employeeCode}`,
      },
      assignedClasses: taught.map((a) => ({
        ...a,
        className: classMap[a.classId] || '—',
        sectionName: sectionMap[a.sectionId] || '—',
        subjectName: a.subjectId ? subjectMap[a.subjectId] || '—' : 'Class teacher',
        studentCount: enrRows.filter((e) => e.sectionId === a.sectionId).length,
      })),
      timetable: tt.map((t) => ({
        ...t,
        className: classMap[orgSections.find((s) => s.id === t.sectionId)?.classId || ''] || '—',
        sectionName: sectionMap[t.sectionId] || '—',
        subjectName: subjectMap[t.subjectId] || '—',
      })),
      assignments: hwList.map((h) => ({
        ...h,
        sectionName: sectionMap[h.sectionId] || '—',
        subjectName: subjectMap[h.subjectId] || '—',
        submissionCount: submissions.filter((s) => s.assignmentId === h.id).length,
        ungradedCount: submissions.filter((s) => s.assignmentId === h.id && s.marksAwarded === null).length,
      })),
      ungradedSubmissionsCount: ungradedCount,
      attendanceHistory: myAtt,
      leaveApplications: myLeaves,
      announcements: orgAnnouncements,
      notifications: [...liveAlerts, ...teacherNotifs],
    });
  } catch (err) {
    console.error('Mobile teacher portal error:', err);
    res.status(500).json({ error: 'Unable to load teacher mobile portal.' });
  }
});

// ============================================================================
// ADMIN MOBILE PORTAL DATA (EXECUTIVE KPIs, APPROVALS, FEE ALERTS, AUDIT)
// ============================================================================

mobilePortalRouter.get(
  '/mobile/admin',
  requirePermission('dashboard.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const canAdmin =
        hasPermission(ctx.permissions, 'settings.view') ||
        hasPermission(ctx.permissions, 'attendance.approve') ||
        hasPermission(ctx.permissions, 'fees.view');
      if (!canAdmin) {
        res.status(403).json({ error: 'Forbidden: Admin portal access required.' });
        return;
      }

      const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);
      const [campus] = await db.select().from(campuses).where(eq(campuses.id, ctx.activeCampusId)).limit(1);

      const count = sql<number>`count(*)::int`;
      const [stuAgg] = await db
        .select({ active: count })
        .from(students)
        .where(and(eq(students.organizationId, ctx.organizationId), eq(students.campusId, ctx.activeCampusId), eq(students.status, 'active')));
      const [empAgg] = await db
        .select({ teachers: count })
        .from(employees)
        .where(and(eq(employees.organizationId, ctx.organizationId), eq(employees.campusId, ctx.activeCampusId), eq(employees.isTeacher, true), eq(employees.employmentStatus, 'active')));
      const [invAgg] = await db
        .select({
          billed: sql<string>`coalesce(sum(${invoices.totalAmount}), 0)`,
          collected: sql<string>`coalesce(sum(${invoices.paidAmount}), 0)`,
          overdue: sql<number>`(count(*) filter (where ${invoices.status} <> 'void' and ${invoices.totalAmount} - ${invoices.paidAmount} > 0.01 and ${invoices.dueDate} < ${todayPK()}))::int`,
        })
        .from(invoices)
        .where(and(eq(invoices.organizationId, ctx.organizationId), eq(invoices.campusId, ctx.activeCampusId)));
      const [attAgg] = await db
        .select({ total: count, present: sql<number>`(count(*) filter (where ${studentAttendance.status} in ('present', 'late')))::int` })
        .from(studentAttendance)
        .where(and(eq(studentAttendance.organizationId, ctx.organizationId), eq(studentAttendance.campusId, ctx.activeCampusId), lte(studentAttendance.attendanceDate, todayPK())));

      // Only what this person can decide, on the campus they are looking at.
      const waiting = (t: typeof leaveApplications | typeof correctionRequests | typeof expenses) =>
        and(eq(t.organizationId, ctx.organizationId), eq(t.campusId, ctx.activeCampusId), eq(t.status, 'pending'));
      const pendingLeaves = canDecide(ctx, 'leave')
        ? await db
            .select({
              ...getTableColumns(leaveApplications),
              applicantName: sql<string | null>`coalesce(${students.firstName} || ' ' || ${students.lastName}, ${employees.firstName} || ' ' || ${employees.lastName})`,
            })
            .from(leaveApplications)
            .leftJoin(students, eq(students.id, leaveApplications.studentId))
            .leftJoin(employees, eq(employees.id, leaveApplications.employeeId))
            .where(waiting(leaveApplications))
            .orderBy(desc(leaveApplications.createdAt))
        : [];
      const pendingCorrections = canDecide(ctx, 'correction')
        ? await db.select().from(correctionRequests).where(waiting(correctionRequests)).orderBy(desc(correctionRequests.createdAt))
        : [];
      const pendingExpenses = canDecide(ctx, 'expense')
        ? await db.select().from(expenses).where(waiting(expenses)).orderBy(desc(expenses.createdAt))
        : [];
      const openAdmissions = canDecide(ctx, 'admission')
        ? await db
            .select()
            .from(admissionApplications)
            .where(
              and(
                eq(admissionApplications.organizationId, ctx.organizationId),
                eq(admissionApplications.campusId, ctx.activeCampusId),
                inArray(admissionApplications.status, ['new', 'under_review', 'documents_required']),
              ),
            )
            .orderBy(desc(admissionApplications.createdAt))
        : [];

      const recentLogs = await db
        .select()
        .from(auditLogs)
        .where(auditScope(ctx))
        .orderBy(desc(auditLogs.createdAt))
        .limit(15);

      const orgNotifs = await loadNotifications(ctx, 30);

      const totalBilled = Number(invAgg.billed);
      const totalCollected = Number(invAgg.collected);
      const seesFees = hasPermission(ctx.permissions, 'fees.view');

      const totalPendingApprovals =
        pendingLeaves.length + pendingCorrections.length + pendingExpenses.length + openAdmissions.length;

      const liveAdminAlerts: any[] = [];
      if (totalPendingApprovals > 0) {
        liveAdminAlerts.push({
          id: 'live-admin-approvals',
          category: 'approval_alert',
          severity: 'warning',
          title: `${totalPendingApprovals} Pending Approvals Awaiting Review`,
          message: `${pendingLeaves.length} leaves · ${pendingCorrections.length} corrections · ${pendingExpenses.length} expenses · ${openAdmissions.length} admissions`,
          createdAt: new Date().toISOString(),
          isRead: false,
        });
      }
      if (seesFees && invAgg.overdue > 0) {
        liveAdminAlerts.push({
          id: 'live-admin-overdue',
          category: 'fee_alert',
          severity: 'critical',
          title: `${invAgg.overdue} Overdue Fee Challans`,
          message: `Outstanding receivables total PKR ${Math.max(0, totalBilled - totalCollected).toLocaleString()} in ${campus?.name || 'campus'}.`,
          createdAt: new Date().toISOString(),
          isRead: false,
        });
      }

      res.json({
        portal: 'admin',
        organization: { id: org?.id, name: org?.name, currencyCode: org?.currencyCode || 'PKR' },
        campus: { id: campus?.id, name: campus?.name },
        kpis: {
          activeStudents: stuAgg.active,
          activeTeachers: empAgg.teachers,
          attendanceRate: attAgg.total > 0 ? Number(((attAgg.present / attAgg.total) * 100).toFixed(1)) : null,
          totalBilled: seesFees ? totalBilled : null,
          totalCollected: seesFees ? totalCollected : null,
          outstandingFees: seesFees ? Math.max(0, totalBilled - totalCollected) : null,
          overdueChallansCount: seesFees ? invAgg.overdue : null,
          pendingApprovalsCount: totalPendingApprovals,
        },
        pendingApprovals: {
          leaves: pendingLeaves.slice(0, 10),
          corrections: pendingCorrections.slice(0, 10),
          expenses: pendingExpenses.slice(0, 10),
          admissions: openAdmissions.slice(0, 10),
        },
        recentAuditLogs: recentLogs,
        notifications: [
          ...liveAdminAlerts,
          ...orgNotifs.map((n) => ({
            id: n.id,
            category: categorizeNotification(n.eventCode),
            severity: n.eventCode.includes('LATE') ? 'critical' : 'info',
            title: n.title,
            message: n.message,
            createdAt: n.createdAt,
            isRead: n.isRead,
          })),
        ],
      });
    } catch (err) {
      console.error('Mobile admin portal error:', err);
      res.status(500).json({ error: 'Unable to load admin mobile portal.' });
    }
  },
);

// ============================================================================
// UNIFIED MOBILE NOTIFICATIONS FEED
// ============================================================================

mobilePortalRouter.get('/mobile/notifications', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const categoryFilter = typeof req.query.category === 'string' ? req.query.category : 'all';

    const { items, unreadCount } = await notificationFeed(ctx);
    const mapped = items
      .map((n) => ({ ...n, category: categorizeNotification(n.eventCode) }))
      .filter((n) => (categoryFilter === 'all' ? true : n.category === categoryFilter));

    res.json({
      role: ctx.effectiveRole,
      unreadCount,
      notifications: mapped,
    });
  } catch (err) {
    console.error('Mobile notifications error:', err);
    res.status(500).json({ error: 'Unable to load notifications.' });
  }
});

mobilePortalRouter.post('/mobile/notifications/mark-all-read', async (req: ErpRequest, res) => {
  try {
    await markNotificationsRead(req.ctx!);
    res.json({ ok: true });
  } catch (err) {
    console.error('Mark all notifications read error:', err);
    res.status(500).json({ error: 'Unable to mark notifications read.' });
  }
});

mobilePortalRouter.post('/mobile/notifications/:id/read', async (req: ErpRequest, res) => {
  try {
    if (!(await markNotificationsRead(req.ctx!, req.params.id))) {
      res.status(404).json({ error: 'Notification not found.' });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('Mark notification read error:', err);
    res.status(500).json({ error: 'Unable to mark notification read.' });
  }
});

// ============================================================================
// PUSH DEVICE REGISTRATION
// ============================================================================

mobilePortalRouter.post('/mobile/devices', async (req: ErpRequest, res) => {
  try {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const platform = req.body?.platform;
    if (!token || token.length > 4096 || (platform !== 'ios' && platform !== 'android')) {
      res.status(400).json({ error: 'A device token and platform (ios | android) are required.' });
      return;
    }
    const values = { profileId: req.ctx!.profileId, platform, lastSeenAt: new Date() };
    await db.insert(deviceTokens).values({ token, ...values }).onConflictDoUpdate({ target: deviceTokens.token, set: values });
    res.json({ ok: true });
  } catch (err) {
    console.error('Register device error:', err);
    res.status(500).json({ error: 'Unable to register this device.' });
  }
});

mobilePortalRouter.delete('/mobile/devices/:token', async (req: ErpRequest, res) => {
  try {
    await db.delete(deviceTokens).where(and(eq(deviceTokens.token, req.params.token), eq(deviceTokens.profileId, req.ctx!.profileId)));
    res.json({ ok: true });
  } catch (err) {
    console.error('Remove device error:', err);
    res.status(500).json({ error: 'Unable to remove this device.' });
  }
});
