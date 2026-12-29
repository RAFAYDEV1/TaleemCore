import type { Response, NextFunction } from 'express';
import { eq, and, asc, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  organizations,
  campuses,
  academicYears,
  profiles,
  roles,
  userRoles,
  employees,
  students,
  guardians,
  studentGuardians,
  deviceTokens,
  notificationReads,
} from '../db/schema.ts';
import type { AuthRequest } from '../middleware/auth.ts';
import { ensureDemoSchoolSeeded } from './seed.ts';

export const SYSTEM_ROLES = [
  'super_admin',
  'school_admin',
  'campus_admin',
  'principal',
  'accountant',
  'teacher',
  'hr_manager',
  'librarian',
  'transport_manager',
  'parent',
  'student',
] as const;

export type SystemRoleCode = (typeof SYSTEM_ROLES)[number];

export const ALL_PERMISSIONS: string[] = [
  'dashboard.view',
  'students.view',
  'students.create',
  'students.edit',
  'students.delete',
  'admissions.view',
  'admissions.manage',
  'academics.view',
  'academics.manage',
  'attendance.view',
  'attendance.mark',
  'attendance.approve',
  'exams.view',
  'exams.manage',
  'exams.marks',
  'exams.publish',
  'fees.view',
  'fees.manage',
  'fees.collect',
  'staff.view',
  'staff.manage',
  'timetable.view',
  'timetable.manage',
  'lms.view',
  'lms.manage',
  'lms.submit',
  'payroll.view',
  'payroll.manage',
  'accounting.view',
  'accounting.manage',
  'library.view',
  'library.manage',
  'transport.view',
  'transport.manage',
  'inventory.view',
  'inventory.manage',
  'communications.view',
  'communications.manage',
  'reports.view',
  'settings.view',
  'settings.manage',
  'parent_portal.view',
  'student_portal.view',
];

export const DEFAULT_ROLE_DEFINITIONS: Array<{
  code: SystemRoleCode;
  name: string;
  description: string;
  permissions: string[];
}> = [
  {
    code: 'super_admin',
    name: 'Super Admin',
    description: 'Platform-level administrator with unrestricted multi-tenant & system access',
    permissions: ['*'],
  },
  {
    code: 'school_admin',
    name: 'School Admin',
    description: 'Organization owner with full access across all school campuses',
    permissions: [...ALL_PERMISSIONS],
  },
  {
    code: 'campus_admin',
    name: 'Campus Admin',
    description: 'Campus operations administrator for assigned campus',
    permissions: ALL_PERMISSIONS.filter((p) => p !== 'settings.manage' && p !== 'parent_portal.view' && p !== 'student_portal.view'),
  },
  {
    code: 'principal',
    name: 'Principal',
    description: 'Academic & disciplinary head with approval authority over marks, leaves, and admissions',
    permissions: [
      'dashboard.view',
      'students.view',
      'students.create',
      'students.edit',
      'admissions.view',
      'admissions.manage',
      'academics.view',
      'academics.manage',
      'attendance.view',
      'attendance.mark',
      'attendance.approve',
      'exams.view',
      'exams.manage',
      'exams.marks',
      'exams.publish',
      'fees.view',
      'staff.view',
      'timetable.view',
      'timetable.manage',
      'lms.view',
      'lms.manage',
      'library.view',
      'transport.view',
      'inventory.view',
      'communications.view',
      'communications.manage',
      'reports.view',
      'settings.view',
    ],
  },
  {
    code: 'accountant',
    name: 'Accountant',
    description: 'Fee billing, challans, payments, expenses, payroll disbursement & financial reporting',
    permissions: [
      'dashboard.view',
      'students.view',
      'admissions.view',
      'fees.view',
      'fees.manage',
      'fees.collect',
      'payroll.view',
      'payroll.manage',
      'accounting.view',
      'accounting.manage',
      'inventory.view',
      'communications.view',
      'reports.view',
    ],
  },
  {
    code: 'teacher',
    name: 'Teacher',
    description: 'Class & subject teacher for assigned sections, attendance, marks, and LMS',
    permissions: [
      'dashboard.view',
      'students.view',
      'academics.view',
      'academics.manage',
      'attendance.view',
      'attendance.mark',
      'exams.view',
      'exams.marks',
      'timetable.view',
      'lms.view',
      'lms.manage',
      'library.view',
      'communications.view',
    ],
  },
  {
    code: 'hr_manager',
    name: 'HR Manager',
    description: 'Staff onboarding, attendance, leave approvals, and monthly payroll generation',
    permissions: [
      'dashboard.view',
      'staff.view',
      'staff.manage',
      'attendance.view',
      'attendance.mark',
      'attendance.approve',
      'payroll.view',
      'payroll.manage',
      'communications.view',
      'communications.manage',
      'reports.view',
    ],
  },
  {
    code: 'librarian',
    name: 'Librarian',
    description: 'Library book cataloging, issues, returns, and overdue fines',
    permissions: [
      'dashboard.view',
      'students.view',
      'staff.view',
      'library.view',
      'library.manage',
      'communications.view',
    ],
  },
  {
    code: 'transport_manager',
    name: 'Transport Manager',
    description: 'School buses, routes, stops, driver logs, and student transport allocations',
    permissions: [
      'dashboard.view',
      'students.view',
      'transport.view',
      'transport.manage',
      'communications.view',
    ],
  },
  {
    code: 'parent',
    name: 'Parent / Guardian',
    description: 'Parent portal scoped strictly to linked children',
    permissions: [
      'parent_portal.view',
      'communications.view',
    ],
  },
  {
    code: 'student',
    name: 'Student',
    description: 'Student portal scoped strictly to own academic & fee records',
    permissions: [
      'student_portal.view',
      'lms.submit',
      'communications.view',
    ],
  },
];

export interface ErpUserContext {
  profileId: string;
  firebaseUid: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  organizationId: string;
  organizationName: string;
  isDemoOrg: boolean;
  isSuperAdmin: boolean;
  effectiveRole: SystemRoleCode;
  permissions: string[];
  activeCampusId: string;
  campusAccessIds: string[];
  orgWideAccess: boolean;
  activeAcademicYearId: string;
  linkedEmployeeId: string | null;
  linkedGuardianId: string | null;
  linkedStudentId: string | null;
  linkedStudentIds: string[];
  mustChangePassword?: boolean;
}

export interface ErpRequest extends AuthRequest {
  ctx?: ErpUserContext;
}

export function hasPermission(permissions: string[], required: string): boolean {
  if (permissions.includes('*')) return true;
  if (permissions.includes(required)) return true;
  const [mod] = required.split('.');
  return permissions.includes(`${mod}.*`);
}

// Short-lived per-process cache of the resolved context for GET requests. Any write request clears it,
// so role/campus/profile changes made on this instance show up at once (other instances: up to the TTL).
const CTX_TTL_MS = 60_000;
const ctxCache = new Map<string, { ctx: NonNullable<ErpRequest['ctx']>; at: number }>();
export const clearContextCache = () => ctxCache.clear();

/** Removes a person's sign-in data: profile, roles, phones and read marks. School records and history stay. */
export async function removeProfile(id: string): Promise<void> {
  await db.transaction(async (tx) => {
    // These two have no foreign key; roles and record links are cleared by the database.
    await tx.delete(deviceTokens).where(eq(deviceTokens.profileId, id));
    await tx.delete(notificationReads).where(eq(notificationReads.profileId, id));
    await tx.delete(profiles).where(eq(profiles.id, id));
  });
}

export const resolveUserContext = async (
  req: ErpRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const firebaseUser = req.user;
    if (!firebaseUser || !firebaseUser.uid) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const cacheKey = [
      firebaseUser.uid,
      firebaseUser.email_verified ? 1 : 0,
      req.headers['x-campus-id'],
      req.headers['x-academic-year-id'],
      req.query.campusId,
    ].join('|');
    if (req.method !== 'GET') {
      res.on('finish', () => ctxCache.clear());
    } else {
      const hit = ctxCache.get(cacheKey);
      if (hit && Date.now() - hit.at < CTX_TTL_MS) {
        req.ctx = hit.ctx;
        next();
        return;
      }
    }

    // Ensure demo school exists lazily on first authenticated request
    const demoOrgId = await ensureDemoSchoolSeeded();

    const email = (firebaseUser.email || `${firebaseUser.uid}@taleemcore.edu.pk`).toLowerCase();
    const displayName = firebaseUser.name || email.split('@')[0] || 'School User';
    const avatarUrl = firebaseUser.picture || null;

    let [profile] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.firebaseUid, firebaseUser.uid))
      .limit(1);

    // An unverified email must never link to, or create, a profile (account takeover / open signup).
    if (!profile && !firebaseUser.email_verified) {
      res.status(403).json({ error: 'Verify your email address to continue.' });
      return;
    }

    if (!profile) {
      [profile] = await db
        .select()
        .from(profiles)
        .where(eq(profiles.email, email))
        .limit(1);

      // Firebase allows one account per email, so a different uid means the old account was deleted there.
      // The person starts again from nothing. A deactivated or super admin account is never cleared this way.
      if (profile?.firebaseUid && profile.isActive && !profile.isSuperAdmin) {
        // A token signed in before this profile existed belongs to the deleted account, not the new one.
        if (!(Number(firebaseUser.auth_time) * 1000 > profile.createdAt.getTime())) {
          res.status(401).json({ error: 'Please sign in again.' });
          return;
        }
        await removeProfile(profile.id);
        clearContextCache();
        profile = undefined as unknown as typeof profile;
      }
    }

    const needsDemoCampuses =
      (!profile?.organizationId || profile.organizationId === demoOrgId) && (!profile?.activeCampusId || !profile?.campusAccessIds?.length);
    const allDemoCampusIds: string[] = needsDemoCampuses
      ? (
          await db
            .select({ id: campuses.id })
            .from(campuses)
            .where(eq(campuses.organizationId, demoOrgId))
            .orderBy(asc(campuses.createdAt))
        ).map((c) => c.id)
      : [];

    if (!profile) {
      // Nobody is added to a school silently: the client offers onboarding (POST /session/onboard).
      res.status(403).json({ error: 'No school is linked to this account yet.' });
      return;
    }

    const updates: Record<string, unknown> = { lastLoginAt: new Date() };
    if (!profile.firebaseUid) updates.firebaseUid = firebaseUser.uid;
    if (!profile.organizationId) updates.organizationId = demoOrgId;
    if (!profile.activeCampusId && allDemoCampusIds[0]) updates.activeCampusId = allDemoCampusIds[0];
    if (needsDemoCampuses && !profile.campusAccessIds?.length) updates.campusAccessIds = allDemoCampusIds;
    if (!profile.activeDemoRole) updates.activeDemoRole = 'school_admin';
    if (
      firebaseUser.name &&
      firebaseUser.name.trim() &&
      (!profile.fullName || profile.fullName === email.split('@')[0] || profile.fullName === 'School User')
    ) {
      updates.fullName = firebaseUser.name.trim();
    }
    const stale = !profile.lastLoginAt || Date.now() - new Date(profile.lastLoginAt).getTime() > 10 * 60_000;
    if (stale || Object.keys(updates).length > 1) {
      const [updated] = await db.update(profiles).set(updates).where(eq(profiles.id, profile.id)).returning();
      profile = updated;
    }

    if (!profile.isActive) {
      res.status(403).json({ error: 'Account is deactivated. Contact your school administrator.' });
      return;
    }

    const orgId = profile.organizationId ?? demoOrgId;
    const [org] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    if (!org || !org.isActive) {
      res.status(403).json({ error: 'Organization is inactive or unavailable.' });
      return;
    }

    // Load assigned role(s)
    const assignedRoles = await db
      .select({
        code: roles.code,
        permissions: roles.permissions,
        campusId: userRoles.campusId,
      })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .where(eq(userRoles.userId, profile.id));

    // Only the demo school has a default role; in a real one a missing role must not mean full access.
    if (!assignedRoles.length && !org.isDemo && !profile.isSuperAdmin) {
      res.status(403).json({ error: 'No role is assigned to this account. Contact your school administrator.' });
      return;
    }

    let effectiveRole: SystemRoleCode =
      (assignedRoles[0]?.code as SystemRoleCode) || (profile.isSuperAdmin ? 'super_admin' : 'school_admin');

    // Demo Role Switcher is strictly restricted to is_demo = true organizations
    if (org.isDemo && profile.activeDemoRole && SYSTEM_ROLES.includes(profile.activeDemoRole as SystemRoleCode)) {
      effectiveRole = profile.activeDemoRole as SystemRoleCode;
    }

    // Load permissions for the effective role from org's roles table (falls back to default matrix)
    const [[roleDef], orgCampuses, years, [ownEmployee], ownGuardians, [ownStudent]] = await Promise.all([
      db.select().from(roles).where(and(eq(roles.organizationId, org.id), eq(roles.code, effectiveRole))).limit(1),
      db.select().from(campuses).where(eq(campuses.organizationId, org.id)).orderBy(asc(campuses.createdAt)),
      db.select().from(academicYears).where(eq(academicYears.organizationId, org.id)),
      db.select({ id: employees.id }).from(employees)
        .where(and(eq(employees.organizationId, org.id), eq(employees.profileId, profile.id))).limit(1),
      db.select({ id: guardians.id }).from(guardians)
        .where(and(eq(guardians.organizationId, org.id), eq(guardians.profileId, profile.id))),
      db.select({ id: students.id }).from(students)
        .where(and(eq(students.organizationId, org.id), eq(students.profileId, profile.id))).limit(1),
    ]);

    const fallbackRoleDef = DEFAULT_ROLE_DEFINITIONS.find((r) => r.code === effectiveRole);
    const permissions =
      effectiveRole === 'super_admin' || profile.isSuperAdmin
        ? ['*']
        : (roleDef?.permissions ?? fallbackRoleDef?.permissions ?? []);

    // Determine org-wide vs campus-scoped access
    const orgCampusIds = orgCampuses.map((c) => c.id);
    const orgWideRoles: SystemRoleCode[] = ['super_admin', 'school_admin'];
    const orgWideAccess = profile.isSuperAdmin || orgWideRoles.includes(effectiveRole);

    const allowedCampusIds = orgWideAccess
      ? orgCampusIds
      : profile.campusAccessIds.filter((id) => orgCampusIds.includes(id));

    const finalAllowedCampusIds =
      allowedCampusIds.length > 0 ? allowedCampusIds : orgCampusIds.slice(0, 1);

    const requestedCampusHeader =
      (req.headers['x-campus-id'] as string | undefined) ||
      (typeof req.query.campusId === 'string' ? req.query.campusId : undefined);

    let activeCampusId = profile.activeCampusId || finalAllowedCampusIds[0] || '';
    if (requestedCampusHeader && requestedCampusHeader !== 'all') {
      if (!finalAllowedCampusIds.includes(requestedCampusHeader)) {
        res.status(403).json({ error: 'Forbidden: No access to the selected campus.' });
        return;
      }
      activeCampusId = requestedCampusHeader;
    } else if (!finalAllowedCampusIds.includes(activeCampusId)) {
      activeCampusId = finalAllowedCampusIds[0] || '';
    }

    // Active academic year
    const requestedYearHeader = req.headers['x-academic-year-id'] as string | undefined;
    const activeYear =
      (requestedYearHeader && years.find((y) => y.id === requestedYearHeader)) ||
      years.find((y) => y.isActive) ||
      years[0];

    // Resolve linked employee / guardian / student identities
    let linkedEmployeeId: string | null = null;
    let linkedGuardianId: string | null = null;
    let linkedStudentId: string | null = null;
    let linkedStudentIds: string[] = [];

    linkedEmployeeId = ownEmployee?.id ?? null;

    if (!linkedEmployeeId && org.isDemo && (effectiveRole === 'teacher' || effectiveRole === 'hr_manager')) {
      const [demoEmp] = await db
        .select({ id: employees.id })
        .from(employees)
        .where(
          and(
            eq(employees.organizationId, org.id),
            eq(employees.campusId, activeCampusId),
            eq(employees.isTeacher, effectiveRole === 'teacher'),
          ),
        )
        .limit(1);
      linkedEmployeeId = demoEmp?.id ?? null;
    }

    linkedGuardianId = ownGuardians[0]?.id ?? null;

    if (!linkedGuardianId && org.isDemo && effectiveRole === 'parent') {
      const [demoGuardian] = await db
        .select({ id: guardians.id })
        .from(guardians)
        .where(eq(guardians.organizationId, org.id))
        .orderBy(asc(guardians.createdAt))
        .limit(1);
      linkedGuardianId = demoGuardian?.id ?? null;
    }

    // Siblings can each have their own guardian record, so a parent may hold several.
    const guardianIds = ownGuardians.length ? ownGuardians.map((g) => g.id) : linkedGuardianId ? [linkedGuardianId] : [];
    if (guardianIds.length) {
      const links = await db
        .select({ studentId: studentGuardians.studentId })
        .from(studentGuardians)
        .where(inArray(studentGuardians.guardianId, guardianIds));
      linkedStudentIds = links.map((l) => l.studentId);
    }

    linkedStudentId = ownStudent?.id ?? null;

    if (!linkedStudentId && org.isDemo && effectiveRole === 'student') {
      const [demoStudent] = await db
        .select({ id: students.id })
        .from(students)
        .where(and(eq(students.organizationId, org.id), eq(students.campusId, activeCampusId)))
        .orderBy(asc(students.createdAt))
        .limit(1);
      linkedStudentId = demoStudent?.id ?? null;
    }

    req.ctx = {
      profileId: profile.id,
      firebaseUid: firebaseUser.uid,
      email,
      fullName: profile.fullName,
      avatarUrl: profile.avatarUrl,
      organizationId: org.id,
      organizationName: org.name,
      isDemoOrg: org.isDemo,
      isSuperAdmin: profile.isSuperAdmin,
      effectiveRole,
      permissions,
      activeCampusId,
      campusAccessIds: finalAllowedCampusIds,
      orgWideAccess,
      activeAcademicYearId: activeYear?.id ?? '',
      linkedEmployeeId,
      linkedGuardianId,
      linkedStudentId,
      linkedStudentIds,
      mustChangePassword: profile.mustChangePassword,
    };

    // The bootstrap route is where a changed password is noticed, so it stays open.
    if (profile.mustChangePassword) {
      if (req.path !== '/session/bootstrap') {
        res.status(403).json({ error: 'Choose your own password to continue.', code: 'PASSWORD_CHANGE_REQUIRED' });
        return;
      }
    } else if (req.method === 'GET') {
      ctxCache.set(cacheKey, { ctx: req.ctx, at: Date.now() });
    }
    next();
  } catch (err) {
    console.error('Error resolving user context:', err);
    res.status(500).json({ error: 'Unable to initialize session context.' });
  }
};

export const requirePermission = (permission: string) => {
  return (req: ErpRequest, res: Response, next: NextFunction): void => {
    if (!req.ctx) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    if (!hasPermission(req.ctx.permissions, permission)) {
      res.status(403).json({ error: `Forbidden: Missing permission (${permission})` });
      return;
    }
    next();
  };
};

// Public demo: no account, read-only, and nothing that lists the people who have signed up.
const GUEST_BLOCKED = /^\/(settings|governance|mobile\/(?!notifications)|lms\/materials\/[^/]+\/download)/i;
const GUEST_PERMISSIONS = ALL_PERMISSIONS.filter(
  (p) => p.endsWith('.view') && !['settings.view', 'parent_portal.view', 'student_portal.view'].includes(p),
);

export const resolveDemoGuest = async (req: ErpRequest, res: Response, next: NextFunction): Promise<void> => {
  if (req.method !== 'GET') {
    res.status(403).json({ error: 'The demo is read-only. Create an account to make changes.' });
    return;
  }
  if (GUEST_BLOCKED.test(req.path)) {
    res.status(403).json({ error: 'Not available in the demo.' });
    return;
  }
  try {
    const orgId = await ensureDemoSchoolSeeded();
    const [[org], orgCampuses, years] = await Promise.all([
      db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1),
      db.select().from(campuses).where(eq(campuses.organizationId, orgId)).orderBy(asc(campuses.createdAt)),
      db.select().from(academicYears).where(eq(academicYears.organizationId, orgId)),
    ]);
    const campusIds = orgCampuses.map((c) => c.id);
    const wanted = String(req.headers['x-campus-id'] || req.query.campusId || '');
    const year = years.find((y) => y.id === req.headers['x-academic-year-id']) ?? years.find((y) => y.isActive) ?? years[0];
    req.ctx = {
      profileId: '00000000-0000-0000-0000-000000000000',
      firebaseUid: 'demo-guest',
      email: '',
      fullName: 'Demo Visitor',
      avatarUrl: null,
      organizationId: orgId,
      organizationName: org.name,
      isDemoOrg: true,
      isSuperAdmin: false,
      effectiveRole: 'school_admin',
      permissions: GUEST_PERMISSIONS,
      activeCampusId: campusIds.includes(wanted) ? wanted : campusIds[0],
      campusAccessIds: campusIds,
      orgWideAccess: true,
      activeAcademicYearId: year?.id ?? '',
      linkedEmployeeId: null,
      linkedGuardianId: null,
      linkedStudentId: null,
      linkedStudentIds: [],
    };
    next();
  } catch (err) {
    console.error('Demo guest error:', err);
    res.status(500).json({ error: 'Unable to open the demo school.' });
  }
};
