import { Router } from 'express';
import { eq, and, desc, asc, inArray } from 'drizzle-orm';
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
  announcements,
  notifications,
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
} from '../../db/schema.ts';
import { type ErpRequest, hasPermission, requirePermission } from '../rbac.ts';
import { deriveOneBillConsumerId, resolveGatewayFlags } from '../paymentGateways.ts';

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

    const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);
    const [student] = await db
      .select()
      .from(students)
      .where(and(eq(students.id, targetStudentId), eq(students.organizationId, ctx.organizationId)))
      .limit(1);

    if (!student) {
      res.status(404).json({ error: 'Student record not found.' });
      return;
    }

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
      .where(eq(studentAttendance.studentId, student.id))
      .orderBy(desc(studentAttendance.attendanceDate));

    const presentDays = att.filter((a) => a.status === 'present' || a.status === 'late').length;
    const lateDays = att.filter((a) => a.status === 'late').length;
    const absentDays = att.filter((a) => a.status === 'absent').length;
    const attendanceRate = att.length > 0 ? Number(((presentDays / att.length) * 100).toFixed(1)) : 100;
    const threshold = org?.settings?.attendanceLowThreshold ?? 75;

    const invs = await db
      .select()
      .from(invoices)
      .where(eq(invoices.studentId, student.id))
      .orderBy(desc(invoices.billingMonth));

    const pays = await db
      .select()
      .from(payments)
      .where(eq(payments.studentId, student.id))
      .orderBy(desc(payments.paymentDate))
      .limit(10);

    const totalBilled = invs.reduce((s, i) => s + Number(i.totalAmount), 0);
    const totalPaid = invs.reduce((s, i) => s + Number(i.paidAmount), 0);
    const pendingBalance = Math.max(0, totalBilled - totalPaid);
    const unpaidInvoices = invs.filter((i) => i.status !== 'paid');

    const reports = await db
      .select({ report: reportCards, exam: examinations })
      .from(reportCards)
      .innerJoin(examinations, eq(reportCards.examinationId, examinations.id))
      .where(eq(reportCards.studentId, student.id));

    const tt = enr ? await db.select().from(timetableEntries).where(eq(timetableEntries.sectionId, enr.sectionId)) : [];
    const hw = enr ? await db.select().from(assignments).where(eq(assignments.sectionId, enr.sectionId)) : [];
    const subs = await db.select().from(assignmentSubmissions).where(eq(assignmentSubmissions.studentId, student.id));
    const quizList = enr ? await db.select().from(quizzes).where(eq(quizzes.sectionId, enr.sectionId)) : [];
    const attempts = await db.select().from(quizAttempts).where(eq(quizAttempts.studentId, student.id));
    const books = await db
      .select({ issue: bookIssues, book: libraryBooks })
      .from(bookIssues)
      .innerJoin(libraryBooks, eq(bookIssues.bookId, libraryBooks.id))
      .where(eq(bookIssues.studentId, student.id));

    const orgNotifs = await db
      .select()
      .from(notifications)
      .where(eq(notifications.organizationId, ctx.organizationId))
      .orderBy(desc(notifications.createdAt))
      .limit(30);

    const orgAnnouncements = await db
      .select()
      .from(announcements)
      .where(eq(announcements.organizationId, ctx.organizationId))
      .orderBy(desc(announcements.publishedAt))
      .limit(10);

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
    if (att.length > 0 && attendanceRate < threshold) {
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

    const mappedPersisted = orgNotifs
      .filter((n) => {
        const lbl = (n.recipientLabel || '').toLowerCase();
        return (
          !n.recipientProfileId ||
          n.recipientProfileId === ctx.profileId ||
          lbl.includes('student') ||
          lbl.includes('all') ||
          lbl.includes(student.admissionNumber.toLowerCase())
        );
      })
      .map((n) => ({
        id: n.id,
        category: categorizeNotification(n.eventCode),
        severity: n.eventCode.includes('LATE') ? 'critical' : 'info',
        title: n.title,
        message: n.message,
        createdAt: n.createdAt,
        isRead: n.isRead,
      }));

    res.json({
      portal: 'student',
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
        isLowAttendance: att.length > 0 && attendanceRate < threshold,
        recentRecords: att.slice(0, 20),
      },
      fees: {
        totalBilled,
        totalPaid,
        pendingBalance,
        overdueCount: invs.filter((i) => i.status === 'overdue').length,
        paymentGateways: resolveGatewayFlags(org?.settings?.paymentGateways),
        invoices: invs.map((inv) => ({
          ...inv,
          oneBillNumber: deriveOneBillConsumerId(inv.invoiceNumber, inv.id),
        })),
        recentPayments: pays,
      },
      academics: {
        timetable: tt,
        assignments: hw,
        submissions: subs,
        quizzes: quizList,
        quizAttempts: attempts,
        reportCards: reports,
        libraryIssues: books,
      },
      announcements: orgAnnouncements,
      notifications: [...liveAlerts, ...mappedPersisted],
    });
  } catch (err) {
    console.error('Mobile student portal error:', err);
    res.status(500).json({ error: 'Unable to load student mobile portal.' });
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

    const sectionIds = Array.from(new Set(tAssigns.map((a) => a.sectionId)));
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
      .where(eq(staffAttendance.employeeId, teacher.id))
      .orderBy(desc(staffAttendance.attendanceDate))
      .limit(15);

    const myLeaves = await db
      .select()
      .from(leaveApplications)
      .where(and(eq(leaveApplications.organizationId, ctx.organizationId), eq(leaveApplications.employeeId, teacher.id)))
      .orderBy(desc(leaveApplications.createdAt));

    const orgNotifs = await db
      .select()
      .from(notifications)
      .where(eq(notifications.organizationId, ctx.organizationId))
      .orderBy(desc(notifications.createdAt))
      .limit(25);

    const orgAnnouncements = await db
      .select()
      .from(announcements)
      .where(eq(announcements.organizationId, ctx.organizationId))
      .orderBy(desc(announcements.publishedAt))
      .limit(10);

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

    const teacherNotifs = orgNotifs
      .filter((n) => {
        const lbl = (n.recipientLabel || '').toLowerCase();
        return !lbl || lbl.includes('teacher') || lbl.includes('staff') || lbl.includes('all');
      })
      .map((n) => ({
        id: n.id,
        category: categorizeNotification(n.eventCode),
        severity: 'info',
        title: n.title,
        message: n.message,
        createdAt: n.createdAt,
        isRead: n.isRead,
      }));

    res.json({
      portal: 'teacher',
      teacher: {
        ...teacher,
        fullName: `${teacher.firstName} ${teacher.lastName}`,
        qrPayload: `TALEEMCORE:EMP:${teacher.employeeCode}`,
      },
      assignedClasses: tAssigns.map((a) => ({
        ...a,
        className: classMap[a.classId] || '—',
        sectionName: sectionMap[a.sectionId] || '—',
        subjectName: subjectMap[a.subjectId] || '—',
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

      const stuRows = await db
        .select()
        .from(students)
        .where(and(eq(students.organizationId, ctx.organizationId), eq(students.campusId, ctx.activeCampusId)));

      const empRows = await db
        .select()
        .from(employees)
        .where(and(eq(employees.organizationId, ctx.organizationId), eq(employees.campusId, ctx.activeCampusId)));

      const invRows = await db
        .select()
        .from(invoices)
        .where(and(eq(invoices.organizationId, ctx.organizationId), eq(invoices.campusId, ctx.activeCampusId)));

      const attRows = await db
        .select()
        .from(studentAttendance)
        .where(and(eq(studentAttendance.organizationId, ctx.organizationId), eq(studentAttendance.campusId, ctx.activeCampusId)));

      const pendingLeaves = await db
        .select()
        .from(leaveApplications)
        .where(and(eq(leaveApplications.organizationId, ctx.organizationId), eq(leaveApplications.status, 'pending')))
        .orderBy(desc(leaveApplications.createdAt));

      const pendingCorrections = await db
        .select()
        .from(correctionRequests)
        .where(and(eq(correctionRequests.organizationId, ctx.organizationId), eq(correctionRequests.status, 'pending')))
        .orderBy(desc(correctionRequests.createdAt));

      const pendingExpenses = await db
        .select()
        .from(expenses)
        .where(and(eq(expenses.organizationId, ctx.organizationId), eq(expenses.status, 'pending')))
        .orderBy(desc(expenses.createdAt));

      const pendingAdmissions = await db
        .select()
        .from(admissionApplications)
        .where(eq(admissionApplications.organizationId, ctx.organizationId));
      const openAdmissions = pendingAdmissions.filter((a) => a.status !== 'enrolled' && a.status !== 'rejected');

      const recentLogs = await db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.organizationId, ctx.organizationId))
        .orderBy(desc(auditLogs.createdAt))
        .limit(15);

      const orgNotifs = await db
        .select()
        .from(notifications)
        .where(eq(notifications.organizationId, ctx.organizationId))
        .orderBy(desc(notifications.createdAt))
        .limit(30);

      const totalBilled = invRows.reduce((s, i) => s + Number(i.totalAmount), 0);
      const totalCollected = invRows.reduce((s, i) => s + Number(i.paidAmount), 0);
      const overdueChallans = invRows.filter((i) => i.status === 'overdue');
      const presentAtt = attRows.filter((a) => a.status === 'present' || a.status === 'late').length;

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
      if (overdueChallans.length > 0) {
        liveAdminAlerts.push({
          id: 'live-admin-overdue',
          category: 'fee_alert',
          severity: 'critical',
          title: `${overdueChallans.length} Overdue Fee Challans`,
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
          activeStudents: stuRows.filter((s) => s.status === 'active').length,
          activeTeachers: empRows.filter((e) => e.isTeacher && e.employmentStatus === 'active').length,
          attendanceRate: attRows.length > 0 ? Number(((presentAtt / attRows.length) * 100).toFixed(1)) : 100,
          totalBilled,
          totalCollected,
          outstandingFees: Math.max(0, totalBilled - totalCollected),
          overdueChallansCount: overdueChallans.length,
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

    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.organizationId, ctx.organizationId))
      .orderBy(desc(notifications.createdAt))
      .limit(60);

    const mapped = rows
      .filter((n) => {
        if (ctx.effectiveRole === 'student' || ctx.effectiveRole === 'parent') {
          const lbl = (n.recipientLabel || '').toLowerCase();
          return !lbl || lbl.includes('all') || lbl.includes('student') || lbl.includes('parent') || n.recipientProfileId === ctx.profileId;
        }
        if (ctx.effectiveRole === 'teacher') {
          const lbl = (n.recipientLabel || '').toLowerCase();
          return !lbl || lbl.includes('all') || lbl.includes('teacher') || lbl.includes('staff') || n.recipientProfileId === ctx.profileId;
        }
        return true;
      })
      .map((n) => ({
        ...n,
        category: categorizeNotification(n.eventCode),
      }))
      .filter((n) => (categoryFilter === 'all' ? true : n.category === categoryFilter));

    res.json({
      role: ctx.effectiveRole,
      unreadCount: mapped.filter((m) => !m.isRead).length,
      notifications: mapped,
    });
  } catch (err) {
    console.error('Mobile notifications error:', err);
    res.status(500).json({ error: 'Unable to load notifications.' });
  }
});

mobilePortalRouter.post('/mobile/notifications/mark-all-read', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(eq(notifications.organizationId, ctx.organizationId));
    res.json({ ok: true });
  } catch (err) {
    console.error('Mark all notifications read error:', err);
    res.status(500).json({ error: 'Unable to mark notifications read.' });
  }
});
