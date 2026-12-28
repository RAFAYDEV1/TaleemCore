import { Router } from 'express';
import { eq, and, desc, asc, lte, notInArray, sql } from 'drizzle-orm';
import { todayPK } from '../../lib/today.ts';
import { db } from '../../db/index.ts';
import {
  organizations,
  campuses,
  academicYears,
  profiles,
  roles,
  userRoles,
  classes,
  sections,
  subjects,
  students,
  employees,
  invoices,
  payments,
  expenses,
  studentAttendance,
  staffAttendance,
  admissionApplications,
  leaveApplications,
  correctionRequests,
  studentEnrollments,
} from '../../db/schema.ts';
import { canDecide } from '../approvals.ts';
import { announcementsFor, notificationFeed } from '../notifications.ts';
import { type ErpRequest, SYSTEM_ROLES, clearContextCache, hasPermission, requirePermission } from '../rbac.ts';
import { writeAuditLog } from '../audit.ts';
import { passwordStillTemporary } from '../tempPassword.ts';

export const sessionDashboardRouter = Router();

sessionDashboardRouter.get('/session/bootstrap', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const oid = ctx.organizationId;
    const [[org], orgCampuses, years, orgClasses, orgSections, orgSubjects, orgRoles, feed] = await Promise.all([
      db.select().from(organizations).where(eq(organizations.id, oid)).limit(1),
      db.select().from(campuses).where(eq(campuses.organizationId, oid)).orderBy(asc(campuses.createdAt)),
      db.select().from(academicYears).where(eq(academicYears.organizationId, oid)).orderBy(desc(academicYears.startDate)),
      db.select().from(classes).where(eq(classes.organizationId, oid)).orderBy(asc(classes.numericOrder)),
      db.select().from(sections).where(eq(sections.organizationId, oid)).orderBy(asc(sections.name)),
      db.select().from(subjects).where(eq(subjects.organizationId, oid)).orderBy(asc(subjects.name)),
      db.select().from(roles).where(eq(roles.organizationId, oid)),
      notificationFeed(ctx),
    ]);

    const visibleCampuses = ctx.orgWideAccess
      ? orgCampuses
      : orgCampuses.filter((c) => ctx.campusAccessIds.includes(c.id));

    const [me] = await db.select({ temp: profiles.mustChangePassword, resetAt: profiles.tempPasswordAt }).from(profiles).where(eq(profiles.id, ctx.profileId));
    let mustChangePassword = Boolean(me?.temp);
    if (mustChangePassword) {
      // If Firebase cannot be asked, keep prompting rather than skip.
      mustChangePassword = await passwordStillTemporary(String(req.headers.authorization).slice('Bearer '.length), me?.resetAt).catch(() => true);
      if (!mustChangePassword) {
        await db.update(profiles).set({ mustChangePassword: false }).where(eq(profiles.id, ctx.profileId));
        clearContextCache();
      }
    }

    res.json({
      user: {
        mustChangePassword,
        profileId: ctx.profileId,
        email: ctx.email,
        fullName: ctx.fullName,
        avatarUrl: ctx.avatarUrl,
        effectiveRole: ctx.effectiveRole,
        permissions: ctx.permissions,
        orgWideAccess: ctx.orgWideAccess,
        activeCampusId: ctx.activeCampusId,
        activeAcademicYearId: ctx.activeAcademicYearId,
        linkedEmployeeId: ctx.linkedEmployeeId,
        linkedStudentId: ctx.linkedStudentId,
        linkedStudentIds: ctx.linkedStudentIds,
      },
      organization: org,
      // Raise to force old mobile builds to update after a breaking API change.
      minAppVersion: process.env.MIN_APP_VERSION || null,
      campuses: visibleCampuses,
      academicYears: years,
      classes: orgClasses,
      sections: orgSections,
      subjects: orgSubjects,
      roles: orgRoles,
      notifications: feed.items.slice(0, 12),
      unreadCount: feed.unreadCount,
    });
  } catch (err) {
    console.error('Bootstrap error:', err);
    res.status(500).json({ error: 'Unable to load workspace bootstrap data.' });
  }
});

sessionDashboardRouter.post('/session/switch-demo-role', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    if (!ctx.isDemoOrg) {
      res.status(403).json({ error: 'Demo role switching is disabled in production schools.' });
      return;
    }
    const roleCode = String(req.body?.roleCode || '');
    if (!SYSTEM_ROLES.includes(roleCode as any)) {
      res.status(400).json({ error: 'Invalid role selected.' });
      return;
    }
    await db
      .update(profiles)
      .set({ activeDemoRole: roleCode, updatedAt: new Date() })
      .where(eq(profiles.id, ctx.profileId));

    await writeAuditLog({
      organizationId: ctx.organizationId,
      campusId: ctx.activeCampusId,
      actorUserId: ctx.profileId,
      actorName: ctx.fullName,
      action: 'SWITCH_DEMO_ROLE',
      module: 'settings',
      tableName: 'profiles',
      recordId: ctx.profileId,
      previousValues: { activeDemoRole: ctx.effectiveRole },
      newValues: { activeDemoRole: roleCode },
    });

    res.json({ ok: true, roleCode });
  } catch (err) {
    console.error('Switch demo role error:', err);
    res.status(500).json({ error: 'Unable to switch demo role.' });
  }
});

sessionDashboardRouter.post('/session/switch-campus', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const campusId = String(req.body?.campusId || '');
    const [campus] = ctx.orgWideAccess
      ? await db.select({ id: campuses.id }).from(campuses).where(and(eq(campuses.id, campusId), eq(campuses.organizationId, ctx.organizationId)))
      : ctx.campusAccessIds.filter((id) => id === campusId);
    if (!campus) {
      res.status(403).json({ error: 'You do not have access to this campus.' });
      return;
    }
    await db
      .update(profiles)
      .set({ activeCampusId: campusId, updatedAt: new Date() })
      .where(eq(profiles.id, ctx.profileId));
    res.json({ ok: true, campusId });
  } catch (err) {
    console.error('Switch campus error:', err);
    res.status(500).json({ error: 'Unable to switch campus.' });
  }
});

sessionDashboardRouter.get(
  '/dashboard/overview',
  requirePermission('dashboard.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const campusFilter = req.query.campusId === 'all' && ctx.orgWideAccess ? null : ctx.activeCampusId;

      const q_allStudents = db
        .select()
        .from(students)
        .where(
          campusFilter
            ? and(eq(students.organizationId, ctx.organizationId), eq(students.campusId, campusFilter))
            : eq(students.organizationId, ctx.organizationId),
        );

      const q_allEmployees = db
        .select()
        .from(employees)
        .where(
          campusFilter
            ? and(eq(employees.organizationId, ctx.organizationId), eq(employees.campusId, campusFilter))
            : eq(employees.organizationId, ctx.organizationId),
        );

      const q_allClasses = db
        .select()
        .from(classes)
        .where(
          campusFilter
            ? and(eq(classes.organizationId, ctx.organizationId), eq(classes.campusId, campusFilter))
            : eq(classes.organizationId, ctx.organizationId),
        )
        .orderBy(asc(classes.numericOrder));

      const q_allEnrollments = db
        .select()
        .from(studentEnrollments)
        .where(
          campusFilter
            ? and(
                eq(studentEnrollments.organizationId, ctx.organizationId),
                eq(studentEnrollments.campusId, campusFilter),
                eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId),
                eq(studentEnrollments.isCurrent, true),
              )
            : and(
                eq(studentEnrollments.organizationId, ctx.organizationId),
                eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId),
                eq(studentEnrollments.isCurrent, true),
              ),
        );

      const q_allInvoices = db
        .select()
        .from(invoices)
        .where(
          campusFilter
            ? and(eq(invoices.organizationId, ctx.organizationId), eq(invoices.campusId, campusFilter))
            : eq(invoices.organizationId, ctx.organizationId),
        );

      const q_allPayments = db
        .select()
        .from(payments)
        .where(
          campusFilter
            ? and(eq(payments.organizationId, ctx.organizationId), eq(payments.campusId, campusFilter))
            : eq(payments.organizationId, ctx.organizationId),
        );

      const q_allExpenses = db
        .select()
        .from(expenses)
        .where(
          campusFilter
            ? and(eq(expenses.organizationId, ctx.organizationId), eq(expenses.campusId, campusFilter))
            : eq(expenses.organizationId, ctx.organizationId),
        );

      // Aggregate in SQL: attendance grows by (students x days), too big to pull into Node.
      const q_stuAtt = db
        .select({
          attendanceDate: studentAttendance.attendanceDate,
          total: sql<number>`count(*)::int`,
          present: sql<number>`count(*) filter (where ${studentAttendance.status} in ('present','late'))::int`,
          absent: sql<number>`count(*) filter (where ${studentAttendance.status} = 'absent')::int`,
        })
        .from(studentAttendance)
        .where(
          and(
            eq(studentAttendance.organizationId, ctx.organizationId),
            campusFilter ? eq(studentAttendance.campusId, campusFilter) : undefined,
            lte(studentAttendance.attendanceDate, todayPK()), // approved leave is recorded ahead of time
          ),
        )
        .groupBy(studentAttendance.attendanceDate);

      const q_staffAtt = db
        .select({
          total: sql<number>`count(*)::int`,
          present: sql<number>`count(*) filter (where ${staffAttendance.status} in ('present','late'))::int`,
        })
        .from(staffAttendance)
        .where(
          and(
            eq(staffAttendance.organizationId, ctx.organizationId),
            campusFilter ? eq(staffAttendance.campusId, campusFilter) : undefined,
            lte(staffAttendance.attendanceDate, todayPK()),
          ),
        );

      const q_admissions = db
        .select()
        .from(admissionApplications)
        .where(
          campusFilter
            ? and(
                eq(admissionApplications.organizationId, ctx.organizationId),
                eq(admissionApplications.campusId, campusFilter),
              )
            : eq(admissionApplications.organizationId, ctx.organizationId),
        );

      const q_pendingLeaves = db
        .select()
        .from(leaveApplications)
        .where(
          and(
            eq(leaveApplications.organizationId, ctx.organizationId),
            campusFilter ? eq(leaveApplications.campusId, campusFilter) : undefined,
            eq(leaveApplications.status, 'pending'),
          ),
        );

      const q_pendingCorrections = db
        .select()
        .from(correctionRequests)
        .where(
          and(
            eq(correctionRequests.organizationId, ctx.organizationId),
            campusFilter ? eq(correctionRequests.campusId, campusFilter) : undefined,
            eq(correctionRequests.status, 'pending'),
          ),
        );

      const q_recentAnnouncements = announcementsFor(ctx, 5, hasPermission(ctx.permissions, 'communications.manage'));

      const [allStudents, allEmployees, allClasses, allEnrollments, allInvoices, allPayments, allExpenses, stuAtt, staffAtt, admissions, pendingLeaves, pendingCorrections, recentAnnouncements] = await Promise.all([q_allStudents, q_allEmployees, q_allClasses, q_allEnrollments, q_allInvoices, q_allPayments, q_allExpenses, q_stuAtt, q_staffAtt, q_admissions, q_pendingLeaves, q_pendingCorrections, q_recentAnnouncements]);
      const activeStudents = allStudents.filter((s) => s.status === 'active');
      // A figure the viewer has no permission for is sent as null, and the page leaves it out.
      const seesFees = hasPermission(ctx.permissions, 'fees.view');
      const seesAccounts = hasPermission(ctx.permissions, 'accounting.view');
      const openAdmissions = admissions.filter((a) => ['new', 'under_review', 'documents_required'].includes(a.status));
      const queues = [
        ...(canDecide(ctx, 'leave') ? pendingLeaves : []),
        ...(canDecide(ctx, 'correction') ? pendingCorrections : []),
        ...(canDecide(ctx, 'expense') ? allExpenses.filter((e) => e.status === 'pending') : []),
        ...(canDecide(ctx, 'admission') ? openAdmissions : []),
      ];
      const decidesAny = (['leave', 'correction', 'expense', 'admission'] as const).some((q) => canDecide(ctx, q));

      const totalBilled = allInvoices.reduce((s, inv) => s + Number(inv.totalAmount), 0);
      const totalCollected = allInvoices.reduce((s, inv) => s + Number(inv.paidAmount), 0);
      const pendingFees = Math.max(0, totalBilled - totalCollected);
      const totalExpensePaid = allExpenses
        .filter((e) => e.status === 'paid')
        .reduce((s, e) => s + Number(e.amount), 0);

      // Attendance rate
      const stuTotal = stuAtt.reduce((n, d) => n + d.total, 0);
      const presentStu = stuAtt.reduce((n, d) => n + d.present, 0);
      const studentAttendanceRate = stuTotal > 0 ? Number(((presentStu / stuTotal) * 100).toFixed(1)) : null;

      const staffTotal = staffAtt[0]?.total ?? 0;
      const staffAttendanceRate = staffTotal > 0 ? Number((((staffAtt[0]?.present ?? 0) / staffTotal) * 100).toFixed(1)) : null;

      // Charts
      const enrollmentByClass = allClasses.map((cls) => ({
        name: cls.name,
        students: allEnrollments.filter((e) => e.classId === cls.id).length,
      }));

      const genderBreakdown = [
        { name: 'Male', value: activeStudents.filter((s) => s.gender === 'male').length },
        { name: 'Female', value: activeStudents.filter((s) => s.gender === 'female').length },
      ];

      const attendanceTrend = [...stuAtt]
        .sort((a, b) => a.attendanceDate.localeCompare(b.attendanceDate))
        .map((d) => ({
          date: d.attendanceDate.slice(5),
          presentPct: d.total ? Math.round((d.present / d.total) * 100) : 0,
          present: d.present,
          absent: d.absent,
        }));

      const billingMonths = Array.from(new Set(allInvoices.map((i) => i.billingMonth))).sort();
      const monthlyFeeChart = billingMonths.map((m) => {
        const mInvs = allInvoices.filter((i) => i.billingMonth === m);
        const collected = mInvs.reduce((s, i) => s + Number(i.paidAmount), 0);
        const billed = mInvs.reduce((s, i) => s + Number(i.totalAmount), 0);
        return {
          month: m.slice(0, 7),
          collected,
          pending: Math.max(0, billed - collected),
        };
      });

      const methodTotals: Record<string, number> = {};
      allPayments.filter((p) => p.status === 'verified').forEach((p) => {
        methodTotals[p.paymentMethod] = (methodTotals[p.paymentMethod] || 0) + Number(p.amount);
      });
      const paymentByMethod = Object.entries(methodTotals).map(([method, amount]) => ({
        name: method.replace('_', ' ').toUpperCase(),
        amount,
      }));

      const expTotals: Record<string, number> = {};
      allExpenses.filter((e) => e.status === 'paid').forEach((e) => {
        expTotals[e.category] = (expTotals[e.category] || 0) + Number(e.amount);
      });
      const expensesByCategory = Object.entries(expTotals).map(([category, amount]) => ({
        name: category,
        amount,
      }));

      res.json({
        kpis: {
          activeStudents: activeStudents.length,
          totalTeachers: allEmployees.filter((e) => e.isTeacher && e.employmentStatus === 'active').length,
          totalStaff: allEmployees.filter((e) => e.employmentStatus === 'active').length,
          studentAttendanceRate,
          staffAttendanceRate,
          totalCollected: seesFees ? totalCollected : null,
          pendingFees: seesFees ? pendingFees : null,
          totalExpensePaid: seesAccounts ? totalExpensePaid : null,
          pendingAdmissions: hasPermission(ctx.permissions, 'admissions.view') ? admissions.filter((a) => a.status !== 'enrolled' && a.status !== 'rejected').length : null,
          pendingApprovals: decidesAny ? queues.length : null,
        },
        charts: {
          enrollmentByClass,
          genderBreakdown,
          attendanceTrend,
          monthlyFeeChart: seesFees ? monthlyFeeChart : null,
          paymentByMethod: seesFees ? paymentByMethod : null,
          expensesByCategory: seesAccounts ? expensesByCategory : null,
        },
        recentAnnouncements,
        pendingApprovals: {
          leaves: canDecide(ctx, 'leave')
            ? pendingLeaves.slice(0, 5).map((l) => {
                const who = allStudents.find((s) => s.id === l.studentId) ?? allEmployees.find((e) => e.id === l.employeeId);
                return { ...l, applicantName: who ? `${who.firstName} ${who.lastName}` : null };
              })
            : null,
          corrections: canDecide(ctx, 'correction') ? pendingCorrections.slice(0, 5) : null,
        },
      });
    } catch (err) {
      console.error('Dashboard overview error:', err);
      res.status(500).json({ error: 'Unable to load dashboard analytics.' });
    }
  },
);
