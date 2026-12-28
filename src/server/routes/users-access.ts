import { Router } from 'express';
import { eq, and, desc, inArray, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { profiles, roles, userRoles, campuses, organizations, students, guardians, studentGuardians, employees, studentEnrollments, deviceTokens, notificationReads } from '../../db/schema.ts';
import { type ErpRequest, SYSTEM_ROLES, clearContextCache, requirePermission } from '../rbac.ts';
import { writeAuditLog } from '../audit.ts';
import { createLogin, deleteUnusedLogin, temporaryPassword } from '../tempPassword.ts';
import { checkIds, UUID } from '../guard.ts';
import { adminAuth } from '../../lib/firebase-admin.ts';

export const usersAccessRouter = Router();
checkIds(usersAccessRouter, 'id');

class Refused extends Error {}

const ASSIGNABLE = SYSTEM_ROLES.filter((r) => r !== 'super_admin');
const ORG_WIDE = ['school_admin'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function validCampusIds(orgId: string, ids: unknown): Promise<string[] | null> {
  if (!Array.isArray(ids)) return null;
  const wanted = ids.map(String);
  if (wanted.length === 0) return [];
  if (!wanted.every((id) => UUID.test(id))) return null;
  const rows = await db
    .select({ id: campuses.id })
    .from(campuses)
    .where(and(eq(campuses.organizationId, orgId), inArray(campuses.id, wanted)));
  return rows.length === new Set(wanted).size ? [...new Set(wanted)] : null;
}

// Which school record a sign-in belongs to: parents pick a child, students themselves, everyone else a staff member.
async function loadRecords(orgId: string) {
  const [kids, links, staff, enrolments] = await Promise.all([
    db.select().from(students).where(eq(students.organizationId, orgId)),
    db
      .select({ studentId: studentGuardians.studentId, profileId: guardians.profileId })
      .from(studentGuardians)
      .innerJoin(guardians, eq(studentGuardians.guardianId, guardians.id))
      .where(eq(studentGuardians.organizationId, orgId)),
    db.select().from(employees).where(eq(employees.organizationId, orgId)),
    db.select().from(studentEnrollments).where(and(eq(studentEnrollments.organizationId, orgId), eq(studentEnrollments.isCurrent, true))),
  ]);
  const place = new Map(enrolments.map((e) => [e.studentId, { classId: e.classId, sectionId: e.sectionId }]));
  const studentName = (s: (typeof kids)[number]) => `${s.firstName} ${s.lastName} (${s.admissionNumber})`;
  return {
    student: kids.map((s) => ({ id: s.id, name: studentName(s), profileIds: s.profileId ? [s.profileId] : [], ...place.get(s.id) })),
    parent: kids.map((s) => ({ id: s.id, name: studentName(s), profileIds: links.filter((l) => l.studentId === s.id && l.profileId).map((l) => l.profileId!), ...place.get(s.id) })),
    staff: staff.map((e) => ({ id: e.id, name: `${e.firstName} ${e.lastName} (${e.employeeCode})`, profileIds: e.profileId ? [e.profileId] : [] })),
  };
}

usersAccessRouter.get('/settings/users', requirePermission('settings.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const rows = await db
      .select({
        id: profiles.id,
        fullName: profiles.fullName,
        email: profiles.email,
        isActive: profiles.isActive,
        firebaseUid: profiles.firebaseUid,
        campusAccessIds: profiles.campusAccessIds,
        lastLoginAt: profiles.lastLoginAt,
        mustChangePassword: profiles.mustChangePassword,
        roleCode: roles.code,
      })
      .from(profiles)
      .leftJoin(userRoles, eq(userRoles.userId, profiles.id))
      .leftJoin(roles, eq(roles.id, userRoles.roleId))
      .where(eq(profiles.organizationId, ctx.organizationId));
    res.json({
      users: rows.map(({ firebaseUid, mustChangePassword, ...u }) => ({
        ...u,
        hasLoggedIn: Boolean(u.lastLoginAt),
        // Only for a sign-in we created that nobody has used yet.
        temporaryPassword: mustChangePassword && firebaseUid && !u.lastLoginAt ? temporaryPassword(u.id) : null,
      })),
      records: await loadRecords(ctx.organizationId),
    });
  } catch (err) {
    console.error('List users error:', err);
    res.status(500).json({ error: 'Unable to load users.' });
  }
});

usersAccessRouter.put('/settings/users/:id/record', requirePermission('settings.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const recordId = req.body?.recordId ? String(req.body.recordId) : null;
    const [user] = await db
      .select({ id: profiles.id, roleCode: roles.code })
      .from(profiles)
      .innerJoin(userRoles, eq(userRoles.userId, profiles.id))
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(and(eq(profiles.id, String(req.params.id)), eq(profiles.organizationId, ctx.organizationId)))
      .limit(1);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const kind = user.roleCode === 'parent' || user.roleCode === 'student' ? user.roleCode : 'staff';
    const record = recordId ? (await loadRecords(ctx.organizationId))[kind].find((r) => r.id === recordId) : null;
    if (recordId && !record) {
      res.status(400).json({ error: 'That record is not part of your school.' });
      return;
    }
    if (record?.profileIds.some((p) => p !== user.id)) {
      res.status(409).json({ error: 'That record is already linked to another user.' });
      return;
    }

    await db.transaction(async (tx) => {
      // A parent collects children one by one; an empty choice unlinks everything.
      if (kind !== 'parent' || !recordId) {
        for (const table of [students, guardians, employees]) {
          await tx.update(table).set({ profileId: null }).where(and(eq(table.organizationId, ctx.organizationId), eq(table.profileId, user.id)));
        }
      }
      if (!recordId) return;
      if (kind === 'parent') {
        const links = await tx
          .select({ guardianId: studentGuardians.guardianId, isPrimary: studentGuardians.isPrimary })
          .from(studentGuardians)
          .where(and(eq(studentGuardians.organizationId, ctx.organizationId), eq(studentGuardians.studentId, recordId)));
        const link = links.find((l) => l.isPrimary) ?? links[0];
        if (!link) throw new Error('NO_GUARDIAN');
        await tx.update(guardians).set({ profileId: user.id }).where(eq(guardians.id, link.guardianId));
      } else {
        const table = kind === 'student' ? students : employees;
        await tx.update(table).set({ profileId: user.id }).where(eq(table.id, recordId));
      }
    });

    await writeAuditLog({
      organizationId: ctx.organizationId,
      actorUserId: ctx.profileId,
      actorName: ctx.fullName,
      action: 'LINK_USER_RECORD',
      module: 'settings',
      tableName: 'profiles',
      recordId: user.id,
      newValues: { kind, recordId },
    });
    res.json({ ok: true });
  } catch (err: any) {
    if (err?.message === 'NO_GUARDIAN') {
      res.status(400).json({ error: 'That student has no guardian on file.' });
      return;
    }
    console.error('Link record error:', err);
    res.status(500).json({ error: 'Unable to link the record.' });
  }
});

// "Invite" = pre-create the profile. The person signs in with this (verified) email and is linked on first login.
usersAccessRouter.post('/settings/users', requirePermission('settings.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const email = String(req.body?.email || '').trim().toLowerCase();
    const fullName = String(req.body?.fullName || '').trim();
    const roleCode = String(req.body?.roleCode || '');
    if (!EMAIL_RE.test(email) || !fullName) {
      res.status(400).json({ error: 'A valid email and full name are required.' });
      return;
    }
    if (!ASSIGNABLE.includes(roleCode as any)) {
      res.status(400).json({ error: 'Invalid role.' });
      return;
    }
    const campusIds = await validCampusIds(ctx.organizationId, req.body?.campusIds ?? []);
    if (!campusIds || (!ORG_WIDE.includes(roleCode) && campusIds.length === 0)) {
      res.status(400).json({ error: 'Choose at least one valid campus for this role.' });
      return;
    }
    const [role] = await db
      .select()
      .from(roles)
      .where(and(eq(roles.organizationId, ctx.organizationId), eq(roles.code, roleCode)))
      .limit(1);
    if (!role) {
      res.status(400).json({ error: 'Role is not configured for this school.' });
      return;
    }
    const access = {
      organizationId: ctx.organizationId,
      campusAccessIds: campusIds,
      activeCampusId: campusIds[0] ?? null,
      activeDemoRole: roleCode,
    };
    const created = await db.transaction(async (tx) => {
      // Same lock as onboarding, so this person cannot be creating a school at this moment.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${email}))`);
      const [found] = await tx
        .select({
          id: profiles.id,
          orgId: profiles.organizationId,
          isDemo: organizations.isDemo,
          isActive: profiles.isActive,
          isSuperAdmin: profiles.isSuperAdmin,
        })
        .from(profiles)
        .leftJoin(organizations, eq(profiles.organizationId, organizations.id))
        .where(eq(profiles.email, email))
        .limit(1);

      let p: { id: string };
      if (!found) {
        [p] = await tx.insert(profiles).values({ ...access, fullName, email }).returning({ id: profiles.id });
      } else {
        if (found.orgId === ctx.organizationId) throw new Refused('This person is already a user of your school.');
        // Only an account with no school, or one parked in the demo school, may move. Never take another school's user.
        if (!found.isActive || found.isSuperAdmin || (found.orgId && !found.isDemo)) {
          throw new Refused('This account belongs to another school and cannot be added.');
        }
        // Whatever it was linked to in the demo school stays behind.
        for (const table of [students, guardians, employees]) {
          await tx.update(table).set({ profileId: null }).where(eq(table.profileId, found.id));
        }
        await tx.delete(userRoles).where(eq(userRoles.userId, found.id));
        await tx.update(profiles).set({ ...access, updatedAt: new Date() }).where(eq(profiles.id, found.id));
        p = found;
      }
      await tx.insert(userRoles).values({ userId: p.id, roleId: role.id, organizationId: ctx.organizationId });
      return p;
    });

    await writeAuditLog({
      organizationId: ctx.organizationId,
      actorUserId: ctx.profileId,
      actorName: ctx.fullName,
      action: 'INVITE_USER',
      module: 'settings',
      tableName: 'profiles',
      recordId: created.id,
      newValues: { email, roleCode, campusIds },
    });
    // School admins set up their own sign-in; everyone else new gets a one-time password.
    let hasTemporaryPassword = false;
    let loginError = false;
    if (roleCode !== 'school_admin') {
      try {
        const uid = await createLogin(email, temporaryPassword(created.id));
        if (uid) {
          // Linked by uid now, so this sign-in works without verifying the email.
          await db.update(profiles).set({ firebaseUid: uid, mustChangePassword: true }).where(eq(profiles.id, created.id));
          hasTemporaryPassword = true;
        }
      } catch (err) {
        console.error('Create login error:', err);
        loginError = true; // The user is still added and can use "Create Account".
      }
    }
    res.status(201).json({ id: created.id, hasTemporaryPassword, loginError });
  } catch (err) {
    if (err instanceof Refused) {
      res.status(409).json({ error: err.message });
      return;
    }
    console.error('Invite user error:', err);
    res.status(500).json({ error: 'Unable to add user.' });
  }
});

usersAccessRouter.patch('/settings/users/:id', requirePermission('settings.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const id = String(req.params.id);
    const [target] = await db
      .select()
      .from(profiles)
      .where(and(eq(profiles.id, id), eq(profiles.organizationId, ctx.organizationId)))
      .limit(1);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (target.isSuperAdmin) {
      res.status(403).json({ error: 'Super admin accounts cannot be modified here.' });
      return;
    }

    const set: Record<string, unknown> = { updatedAt: new Date() };
    if (typeof req.body?.isActive === 'boolean') {
      if (id === ctx.profileId && !req.body.isActive) {
        res.status(400).json({ error: 'You cannot deactivate your own account.' });
        return;
      }
      set.isActive = req.body.isActive;
    }
    if (typeof req.body?.fullName === 'string' && req.body.fullName.trim()) set.fullName = req.body.fullName.trim();

    let newRole: typeof roles.$inferSelect | undefined;
    if (req.body?.roleCode !== undefined) {
      const roleCode = String(req.body.roleCode);
      if (!ASSIGNABLE.includes(roleCode as any)) {
        res.status(400).json({ error: 'Invalid role.' });
        return;
      }
      if (id === ctx.profileId) {
        res.status(400).json({ error: 'You cannot change your own role.' });
        return;
      }
      [newRole] = await db
        .select()
        .from(roles)
        .where(and(eq(roles.organizationId, ctx.organizationId), eq(roles.code, roleCode)))
        .limit(1);
      if (!newRole) {
        res.status(400).json({ error: 'Role is not configured for this school.' });
        return;
      }
      set.activeDemoRole = roleCode;
    }
    if (req.body?.campusIds !== undefined) {
      const campusIds = await validCampusIds(ctx.organizationId, req.body.campusIds);
      if (!campusIds) {
        res.status(400).json({ error: 'Invalid campus selection.' });
        return;
      }
      const [current] = await db.select({ code: roles.code }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId)).where(eq(userRoles.userId, id)).limit(1);
      if (!campusIds.length && !ORG_WIDE.includes(newRole?.code ?? current?.code ?? '')) {
        res.status(400).json({ error: 'Choose at least one valid campus for this role.' });
        return;
      }
      set.campusAccessIds = campusIds;
      set.activeCampusId = campusIds.includes(target.activeCampusId ?? '') ? target.activeCampusId : (campusIds[0] ?? null);
    }

    await db.transaction(async (tx) => {
      await tx.update(profiles).set(set).where(eq(profiles.id, id));
      if (newRole) {
        for (const table of [students, guardians, employees]) {
          await tx.update(table).set({ profileId: null }).where(and(eq(table.organizationId, ctx.organizationId), eq(table.profileId, id)));
        }
        await tx.delete(userRoles).where(eq(userRoles.userId, id));
        await tx.insert(userRoles).values({ userId: id, roleId: newRole.id, organizationId: ctx.organizationId });
      }
    });

    await writeAuditLog({
      organizationId: ctx.organizationId,
      actorUserId: ctx.profileId,
      actorName: ctx.fullName,
      action: 'UPDATE_USER_ACCESS',
      module: 'settings',
      tableName: 'profiles',
      recordId: id,
      newValues: { ...req.body },
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('Update user error:', err);
    res.status(500).json({ error: 'Unable to update user.' });
  }
});

// The school record (student, guardian, staff) and past activity stay; only the account's access goes.
// Two children of one family got two parent sign-ins: give this child the other child's parent sign-in, and drop the unused extra one.
usersAccessRouter.put('/settings/students/:id/parent-login', requirePermission('settings.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const primary = async (studentId: unknown) => {
      if (!UUID.test(String(studentId))) return null;
      const [row] = await db
        .select({ guardianId: guardians.id, profileId: guardians.profileId })
        .from(studentGuardians)
        .innerJoin(guardians, eq(guardians.id, studentGuardians.guardianId))
        .where(and(eq(studentGuardians.organizationId, ctx.organizationId), eq(studentGuardians.studentId, String(studentId))))
        .orderBy(desc(studentGuardians.isPrimary))
        .limit(1);
      return row ?? null;
    };
    const mine = await primary(req.params.id);
    const other = await primary(req.body?.fromStudentId);
    if (!mine || !other?.profileId) {
      res.status(400).json({ error: 'Choose a child whose parent already has a sign-in.' });
      return;
    }
    const old = mine.profileId && mine.profileId !== other.profileId ? mine.profileId : null;
    await db.update(guardians).set({ profileId: other.profileId }).where(eq(guardians.id, mine.guardianId));
    if (old) {
      const [extra] = await db.select().from(profiles).where(and(eq(profiles.id, old), eq(profiles.organizationId, ctx.organizationId)));
      const stillUsed = await db.select({ id: guardians.id }).from(guardians).where(eq(guardians.profileId, old)).limit(1);
      if (extra && stillUsed.length === 0 && extra.mustChangePassword && !extra.lastLoginAt) {
        await db.transaction(async (tx) => {
          await tx.delete(deviceTokens).where(eq(deviceTokens.profileId, old));
          await tx.delete(notificationReads).where(eq(notificationReads.profileId, old));
          await tx.delete(profiles).where(eq(profiles.id, old));
        });
        await deleteUnusedLogin(extra.email, temporaryPassword(old)).catch((err) => console.error('Unused sign-in not removed:', err));
      }
    }
    await writeAuditLog({ organizationId: ctx.organizationId, actorUserId: ctx.profileId, actorName: ctx.fullName, action: 'MERGE_PARENT_LOGIN', module: 'settings', tableName: 'guardians', recordId: mine.guardianId, newValues: { profileId: other.profileId } });
    res.json({ ok: true });
  } catch (err) {
    console.error('Merge parent login error:', err);
    res.status(500).json({ error: 'Unable to merge the parent sign-ins.' });
  }
});

// For someone who forgot their password: back to their temporary password, and they must choose a new one again.
usersAccessRouter.post('/settings/users/:id/reset-password', requirePermission('settings.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const id = String(req.params.id);
    const [target] = await db.select().from(profiles).where(and(eq(profiles.id, id), eq(profiles.organizationId, ctx.organizationId))).limit(1);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (id === ctx.profileId || target.isSuperAdmin) {
      res.status(403).json({ error: 'Use "Forgot password" on the sign-in page for this account.' });
      return;
    }
    if (!target.firebaseUid) {
      res.status(409).json({ error: 'This person has not signed in or been given a login yet, so there is nothing to reset.' });
      return;
    }
    // The reset time is saved first: the password-changed check compares against it.
    const before = { mustChangePassword: target.mustChangePassword, lastLoginAt: target.lastLoginAt, tempPasswordAt: target.tempPasswordAt };
    await db.update(profiles).set({ mustChangePassword: true, lastLoginAt: null, tempPasswordAt: new Date() }).where(eq(profiles.id, id));
    try {
      await adminAuth.updateUser(target.firebaseUid, { password: temporaryPassword(id) });
      await adminAuth.revokeRefreshTokens(target.firebaseUid);
    } catch (err) {
      console.error('Reset password error:', err);
      await db.update(profiles).set(before).where(eq(profiles.id, id));
      res.status(502).json({ error: 'The server is not allowed to change passwords. Add a Firebase service account (FIREBASE_SERVICE_ACCOUNT) to enable resets.' });
      return;
    }
    clearContextCache();
    await writeAuditLog({ organizationId: ctx.organizationId, actorUserId: ctx.profileId, actorName: ctx.fullName, action: 'RESET_USER_PASSWORD', module: 'settings', tableName: 'profiles', recordId: id });
    res.json({ ok: true });
  } catch (err) {
    console.error('Reset password error:', err);
    res.status(500).json({ error: 'Unable to reset the password.' });
  }
});

usersAccessRouter.delete('/settings/users/:id', requirePermission('settings.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const id = String(req.params.id);
    const [target] = await db
      .select()
      .from(profiles)
      .where(and(eq(profiles.id, id), eq(profiles.organizationId, ctx.organizationId)))
      .limit(1);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (id === ctx.profileId) {
      res.status(400).json({ error: 'You cannot delete your own account.' });
      return;
    }
    if (target.isSuperAdmin) {
      res.status(403).json({ error: 'Super admin accounts cannot be modified here.' });
      return;
    }

    await db.transaction(async (tx) => {
      // These two have no foreign key; roles and record links are cleared by the database.
      await tx.delete(deviceTokens).where(eq(deviceTokens.profileId, id));
      await tx.delete(notificationReads).where(eq(notificationReads.profileId, id));
      await tx.delete(profiles).where(eq(profiles.id, id));
    });

    // A sign-in we made and nobody used would otherwise block adding this email again with a new temporary password.
    if (target.firebaseUid && target.mustChangePassword && !target.lastLoginAt) {
      await deleteUnusedLogin(target.email, temporaryPassword(id)).catch((err) => console.error('Unused sign-in not removed:', err));
    }

    await writeAuditLog({
      organizationId: ctx.organizationId,
      actorUserId: ctx.profileId,
      actorName: ctx.fullName,
      action: 'DELETE_USER',
      module: 'settings',
      tableName: 'profiles',
      recordId: id,
      previousValues: { email: target.email, fullName: target.fullName },
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete user error:', err);
    res.status(500).json({ error: 'Unable to delete user.' });
  }
});
