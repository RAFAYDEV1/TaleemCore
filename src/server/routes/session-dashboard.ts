import { Router } from 'express';
import { eq, and, desc, asc, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  organizations,
  campuses,
  academicYears,
  profiles,
  roles,
  userRoles,
  accounts,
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
  announcements,
  notifications,
  studentEnrollments,
} from '../../db/schema.ts';
import { type ErpRequest, SYSTEM_ROLES, DEFAULT_ROLE_DEFINITIONS, requirePermission } from '../rbac.ts';
import { writeAuditLog } from '../audit.ts';

export const sessionDashboardRouter = Router();

sessionDashboardRouter.get('/session/bootstrap', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const oid = ctx.organizationId;
    const [[org], orgCampuses, years, orgClasses, orgSections, orgSubjects, orgRoles, recentNotifs] = await Promise.all([
      db.select().from(organizations).where(eq(organizations.id, oid)).limit(1),
      db.select().from(campuses).where(eq(campuses.organizationId, oid)).orderBy(asc(campuses.createdAt)),
      db.select().from(academicYears).where(eq(academicYears.organizationId, oid)).orderBy(desc(academicYears.startDate)),
      db.select().from(classes).where(eq(classes.organizationId, oid)).orderBy(asc(classes.numericOrder)),
      db.select().from(sections).where(eq(sections.organizationId, oid)).orderBy(asc(sections.name)),
      db.select().from(subjects).where(eq(subjects.organizationId, oid)).orderBy(asc(subjects.name)),
      db.select().from(roles).where(eq(roles.organizationId, oid)),
      db.select().from(notifications).where(eq(notifications.organizationId, oid)).orderBy(desc(notifications.createdAt)).limit(12),
    ]);

    const visibleCampuses = ctx.orgWideAccess
      ? orgCampuses
      : orgCampuses.filter((c) => ctx.campusAccessIds.includes(c.id));

    res.json({
      user: {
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
      campuses: visibleCampuses,
      academicYears: years,
      classes: orgClasses,
      sections: orgSections,
      subjects: orgSubjects,
      roles: orgRoles,
      notifications: recentNotifs,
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
    if (!ctx.campusAccessIds.includes(campusId) && !ctx.orgWideAccess) {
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

sessionDashboardRouter.post('/session/register', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const fullName = String(req.body?.fullName || '').trim();
    const phone = req.body?.phone ? String(req.body.phone).trim() : null;
    const workspaceMode = req.body?.workspaceMode === 'new_school' ? 'new_school' : 'demo';

    if (workspaceMode === 'demo') {
      const requestedRole = String(req.body?.demoRole || 'school_admin');
      const safeRole = SYSTEM_ROLES.includes(requestedRole as any) ? requestedRole : 'school_admin';
      await db
        .update(profiles)
        .set({
          ...(fullName ? { fullName } : {}),
          ...(phone ? { phone } : {}),
          ...(ctx.isDemoOrg ? { activeDemoRole: safeRole } : {}),
          updatedAt: new Date(),
        })
        .where(eq(profiles.id, ctx.profileId));

      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: fullName || ctx.fullName,
        action: 'SIGNUP_DEMO_ONBOARDING',
        module: 'settings',
        tableName: 'profiles',
        recordId: ctx.profileId,
        newValues: { fullName: fullName || ctx.fullName, workspaceMode: 'demo', role: safeRole },
      });

      res.json({ ok: true, workspaceMode: 'demo' });
      return;
    }

    // Create a brand new isolated school organization for this user
    const schoolName = String(req.body?.schoolName || '').trim();
    const campusName = String(req.body?.campusName || 'Main Campus').trim();
    const city = String(req.body?.city || 'Lahore').trim();
    if (!schoolName || schoolName.length < 3) {
      res.status(400).json({ error: 'School name must be at least 3 characters.' });
      return;
    }

    const baseSlug = schoolName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 32);
    const slug = `${baseSlug || 'school'}-${Date.now().toString(36)}`;
    const derivedPrefix =
      schoolName
        .split(/\s+/)
        .map((w) => w[0])
        .join('')
        .replace(/[^a-zA-Z]/g, '')
        .toUpperCase()
        .slice(0, 4) || 'SCH';

    const result = await db.transaction(async (tx) => {
      const [newOrg] = await tx
        .insert(organizations)
        .values({
          name: schoolName,
          slug,
          email: ctx.email,
          phone: phone || null,
          city,
          country: 'Pakistan',
          currencyCode: 'PKR',
          admissionPrefix: derivedPrefix,
          planCode: 'standard',
          subscriptionStatus: 'active',
          isDemo: false,
          isActive: true,
          settings: {
            workingDays: [1, 2, 3, 4, 5, 6],
            schoolStartTime: '08:00',
            schoolEndTime: '14:00',
            attendanceLowThreshold: 75,
            lateGraceMinutes: 15,
            halfDayAfterMinutes: 120,
            autoMarkAbsentTime: '10:30',
            qrCheckInEnabled: true,
            kioskAllowStaffCheckIn: true,
            biometricSyncMode: 'qr_kiosk',
            autoNotifyAbsentParents: false,
            feeDueDay: 10,
            lateFeeGraceDays: 5,
            lateFeeType: 'fixed',
            lateFeeValue: 500,
            challanInstructions: `Payable before the 10th of each month at designated bank counters or school accounts office.`,
            notificationChannels: { inApp: true, email: true, sms: false, whatsapp: false },
            paymentGateways: { jazzcashConfigured: false, easypaisaConfigured: false, bank1LinkConfigured: false },
          },
          feeCategories: [
            { id: 'cat-tuition', name: 'Monthly Tuition Fee', code: 'TUI', isRecurring: true, isActive: true },
            { id: 'cat-lab', name: 'Computer & Science Lab', code: 'LAB', isRecurring: true, isActive: true },
            { id: 'cat-transport', name: 'School Bus Transport', code: 'TRN', isRecurring: true, isActive: true },
            { id: 'cat-exam', name: 'Examination Fund', code: 'EXM', isRecurring: false, isActive: true },
            { id: 'cat-adm', name: 'Admission Fee', code: 'ADM', isRecurring: false, isActive: true },
          ],
          discounts: [
            { id: 'disc-sibling', name: 'Sibling Concession (15%)', discountScope: 'sibling', calcType: 'percentage', value: 15, isActive: true },
            { id: 'disc-merit', name: 'Merit Scholarship (25%)', discountScope: 'merit', calcType: 'percentage', value: 25, isActive: true },
          ],
          gradingScales: [
            {
              id: 'scale-bise',
              name: 'Pakistan BISE Standard Scale',
              isDefault: true,
              rules: [
                { grade: 'A+', minPercentage: 90, maxPercentage: 100, gpaPoint: 4.0, remarks: 'Outstanding' },
                { grade: 'A', minPercentage: 80, maxPercentage: 89.99, gpaPoint: 3.7, remarks: 'Excellent' },
                { grade: 'B', minPercentage: 70, maxPercentage: 79.99, gpaPoint: 3.2, remarks: 'Very Good' },
                { grade: 'C', minPercentage: 60, maxPercentage: 69.99, gpaPoint: 2.7, remarks: 'Good' },
                { grade: 'D', minPercentage: 50, maxPercentage: 59.99, gpaPoint: 2.2, remarks: 'Satisfactory' },
                { grade: 'F', minPercentage: 0, maxPercentage: 49.99, gpaPoint: 0.0, remarks: 'Needs Improvement' },
              ],
            },
          ],
        })
        .returning();

      const [newCampus] = await tx
        .insert(campuses)
        .values({
          organizationId: newOrg.id,
          name: campusName,
          code: `${derivedPrefix}-01`,
          city,
          email: ctx.email,
          phone: phone || null,
          isMain: true,
          isActive: true,
        })
        .returning();

      await tx.insert(academicYears).values({
        organizationId: newOrg.id,
        name: '2026-2027',
        startDate: '2026-04-01',
        endDate: '2027-03-31',
        isActive: true,
        isArchived: false,
      });

      const insertedRoles = await tx
        .insert(roles)
        .values(
          DEFAULT_ROLE_DEFINITIONS.map((r) => ({
            organizationId: newOrg.id,
            code: r.code,
            name: r.name,
            description: r.description,
            permissions: r.permissions,
            isSystem: true,
          })),
        )
        .returning();

      const schoolAdminRole = insertedRoles.find((r) => r.code === 'school_admin');

      await tx.insert(accounts).values([
        {
          organizationId: newOrg.id,
          campusId: newCampus.id,
          accountName: 'Cash Counter Main Campus',
          accountType: 'cash',
          openingBalance: '0.00',
          currentBalance: '0.00',
          isActive: true,
        },
        {
          organizationId: newOrg.id,
          campusId: newCampus.id,
          accountName: `${schoolName} Operating Bank A/C`,
          accountType: 'bank',
          bankName: 'Meezan Bank',
          openingBalance: '0.00',
          currentBalance: '0.00',
          isActive: true,
        },
      ]);

      await tx
        .update(profiles)
        .set({
          organizationId: newOrg.id,
          activeCampusId: newCampus.id,
          campusAccessIds: [newCampus.id],
          activeDemoRole: null,
          isSuperAdmin: false,
          ...(fullName ? { fullName } : {}),
          ...(phone ? { phone } : {}),
          updatedAt: new Date(),
        })
        .where(eq(profiles.id, ctx.profileId));

      await tx.delete(userRoles).where(eq(userRoles.userId, ctx.profileId));
      if (schoolAdminRole) {
        await tx.insert(userRoles).values({
          userId: ctx.profileId,
          roleId: schoolAdminRole.id,
          organizationId: newOrg.id,
        });
      }

      return { organizationId: newOrg.id, campusId: newCampus.id, schoolName: newOrg.name };
    });

    await writeAuditLog({
      organizationId: result.organizationId,
      campusId: result.campusId,
      actorUserId: ctx.profileId,
      actorName: fullName || ctx.fullName,
      action: 'CREATE_SCHOOL_TENANT',
      module: 'settings',
      tableName: 'organizations',
      recordId: result.organizationId,
      newValues: { schoolName: result.schoolName, campusName, city },
    });

    res.status(201).json({ ok: true, workspaceMode: 'new_school', ...result });
  } catch (err) {
    console.error('Register session error:', err);
    res.status(500).json({ error: 'Unable to complete account registration.' });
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
          campusFilter
            ? and(eq(studentAttendance.organizationId, ctx.organizationId), eq(studentAttendance.campusId, campusFilter))
            : eq(studentAttendance.organizationId, ctx.organizationId),
        )
        .groupBy(studentAttendance.attendanceDate);

      const q_staffAtt = db
        .select({
          total: sql<number>`count(*)::int`,
          present: sql<number>`count(*) filter (where ${staffAttendance.status} in ('present','late'))::int`,
        })
        .from(staffAttendance)
        .where(
          campusFilter
            ? and(eq(staffAttendance.organizationId, ctx.organizationId), eq(staffAttendance.campusId, campusFilter))
            : eq(staffAttendance.organizationId, ctx.organizationId),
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
            eq(leaveApplications.status, 'pending'),
          ),
        );

      const q_pendingCorrections = db
        .select()
        .from(correctionRequests)
        .where(
          and(
            eq(correctionRequests.organizationId, ctx.organizationId),
            eq(correctionRequests.status, 'pending'),
          ),
        );

      const q_recentAnnouncements = db
        .select()
        .from(announcements)
        .where(eq(announcements.organizationId, ctx.organizationId))
        .orderBy(desc(announcements.publishedAt))
        .limit(5);

      const [allStudents, allEmployees, allClasses, allEnrollments, allInvoices, allPayments, allExpenses, stuAtt, staffAtt, admissions, pendingLeaves, pendingCorrections, recentAnnouncements] = await Promise.all([q_allStudents, q_allEmployees, q_allClasses, q_allEnrollments, q_allInvoices, q_allPayments, q_allExpenses, q_stuAtt, q_staffAtt, q_admissions, q_pendingLeaves, q_pendingCorrections, q_recentAnnouncements]);
      const activeStudents = allStudents.filter((s) => s.status === 'active');

      const totalBilled = allInvoices.reduce((s, inv) => s + Number(inv.totalAmount), 0);
      const totalCollected = allInvoices.reduce((s, inv) => s + Number(inv.paidAmount), 0);
      const pendingFees = Math.max(0, totalBilled - totalCollected);
      const totalExpensePaid = allExpenses
        .filter((e) => e.status === 'paid')
        .reduce((s, e) => s + Number(e.amount), 0);

      // Attendance rate
      const stuTotal = stuAtt.reduce((n, d) => n + d.total, 0);
      const presentStu = stuAtt.reduce((n, d) => n + d.present, 0);
      const studentAttendanceRate = stuTotal > 0 ? Number(((presentStu / stuTotal) * 100).toFixed(1)) : 94.2;

      const staffTotal = staffAtt[0]?.total ?? 0;
      const staffAttendanceRate = staffTotal > 0 ? Number((((staffAtt[0]?.present ?? 0) / staffTotal) * 100).toFixed(1)) : 97.5;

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
      allPayments.forEach((p) => {
        methodTotals[p.paymentMethod] = (methodTotals[p.paymentMethod] || 0) + Number(p.amount);
      });
      const paymentByMethod = Object.entries(methodTotals).map(([method, amount]) => ({
        name: method.replace('_', ' ').toUpperCase(),
        amount,
      }));

      const expTotals: Record<string, number> = {};
      allExpenses.forEach((e) => {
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
          totalCollected,
          pendingFees,
          totalExpensePaid,
          pendingAdmissions: admissions.filter((a) => a.status !== 'enrolled' && a.status !== 'rejected').length,
          pendingApprovals: pendingLeaves.length + pendingCorrections.length,
        },
        charts: {
          enrollmentByClass,
          genderBreakdown,
          attendanceTrend,
          monthlyFeeChart,
          paymentByMethod,
          expensesByCategory,
        },
        recentAnnouncements,
        pendingApprovals: {
          leaves: pendingLeaves.slice(0, 5),
          corrections: pendingCorrections.slice(0, 5),
        },
      });
    } catch (err) {
      console.error('Dashboard overview error:', err);
      res.status(500).json({ error: 'Unable to load dashboard analytics.' });
    }
  },
);
