import { Router } from 'express';
import { eq, and, inArray } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { profiles, roles, userRoles, campuses } from '../../db/schema.ts';
import { type ErpRequest, SYSTEM_ROLES, requirePermission } from '../rbac.ts';
import { writeAuditLog } from '../audit.ts';

export const usersAccessRouter = Router();

const ASSIGNABLE = SYSTEM_ROLES.filter((r) => r !== 'super_admin');
const ORG_WIDE = ['school_admin'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function validCampusIds(orgId: string, ids: unknown): Promise<string[] | null> {
  if (!Array.isArray(ids)) return null;
  const wanted = ids.map(String);
  if (wanted.length === 0) return [];
  const rows = await db
    .select({ id: campuses.id })
    .from(campuses)
    .where(and(eq(campuses.organizationId, orgId), inArray(campuses.id, wanted)));
  return rows.length === new Set(wanted).size ? [...new Set(wanted)] : null;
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
        roleCode: roles.code,
      })
      .from(profiles)
      .leftJoin(userRoles, eq(userRoles.userId, profiles.id))
      .leftJoin(roles, eq(roles.id, userRoles.roleId))
      .where(eq(profiles.organizationId, ctx.organizationId));
    res.json({
      users: rows.map(({ firebaseUid, ...u }) => ({ ...u, hasLoggedIn: Boolean(firebaseUid) })),
    });
  } catch (err) {
    console.error('List users error:', err);
    res.status(500).json({ error: 'Unable to load users.' });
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
    const [existing] = await db.select({ id: profiles.id }).from(profiles).where(eq(profiles.email, email)).limit(1);
    if (existing) {
      res.status(409).json({ error: 'A user with this email already exists.' });
      return;
    }

    const created = await db.transaction(async (tx) => {
      const [p] = await tx
        .insert(profiles)
        .values({
          organizationId: ctx.organizationId,
          fullName,
          email,
          campusAccessIds: campusIds,
          activeCampusId: campusIds[0] ?? null,
          activeDemoRole: roleCode,
          isActive: true,
        })
        .returning();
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
    res.status(201).json({ id: created.id });
  } catch (err) {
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
      set.campusAccessIds = campusIds;
      set.activeCampusId = campusIds.includes(target.activeCampusId ?? '') ? target.activeCampusId : (campusIds[0] ?? null);
    }

    await db.transaction(async (tx) => {
      await tx.update(profiles).set(set).where(eq(profiles.id, id));
      if (newRole) {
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
