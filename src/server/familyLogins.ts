// A new student gets a student sign-in and their guardian a parent sign-in, both on a temporary password.
import { and, eq, isNotNull } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { guardians, organizations, profiles, roles, students, userRoles } from '../db/schema.ts';
import { createLogin, temporaryPassword } from './tempPassword.ts';

export type FamilyRow = { studentId: string; firstName: string; lastName: string; rollNumber: string; guardianId: string; guardianName: string; guardianPhone: string; hasStudentLogin?: boolean; hasParentLogin?: boolean };
type Scope = { organizationId: string; activeCampusId: string };

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** name-roll@school.com, with -2, -3 ... when two people would share it. Returns the new profile id. */
async function account(ctx: Scope, role: { id: string; code: string }, fullName: string, local: string, domain: string): Promise<string | null> {
  for (let n = 1; n <= 20; n++) {
    const email = `${local}${n > 1 ? `-${n}` : ''}@${domain}`;
    const [taken] = await db.select({ id: profiles.id }).from(profiles).where(eq(profiles.email, email)).limit(1);
    if (taken) continue;
    const [p] = await db
      .insert(profiles)
      .values({ organizationId: ctx.organizationId, campusAccessIds: [ctx.activeCampusId], activeCampusId: ctx.activeCampusId, activeDemoRole: role.code, fullName, email })
      .returning({ id: profiles.id });
    await db.insert(userRoles).values({ userId: p.id, roleId: role.id, organizationId: ctx.organizationId });
    let uid: string | null = null;
    try {
      uid = await createLogin(email, temporaryPassword(p.id));
    } finally {
      if (!uid) {
        await db.delete(userRoles).where(eq(userRoles.userId, p.id));
        await db.delete(profiles).where(eq(profiles.id, p.id));
      }
    }
    if (!uid) continue; // that email already has a sign-in elsewhere
    await db.update(profiles).set({ firebaseUid: uid, mustChangePassword: true }).where(eq(profiles.id, p.id));
    return p.id;
  }
  return null;
}

/** Best effort: a failure leaves the student without a login, which the admin can still add by hand under Users. */
export async function provisionFamilyLogins(ctx: Scope, family: FamilyRow[]): Promise<{ failed: number }> {
  const [org] = await db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, ctx.organizationId));
  const domain = `${slug(org.name) || 'school'}.com`;
  const rolesByCode = Object.fromEntries((await db.select({ id: roles.id, code: roles.code }).from(roles).where(eq(roles.organizationId, ctx.organizationId))).map((r) => [r.code, r]));
  let failed = 0;
  // shortcut: sequential, ~2 sign-in calls per student; a 500-row import takes minutes. Batch if that hurts.
  for (const f of family) {
    try {
      const local = `${slug(f.firstName + f.lastName)}-${slug(f.rollNumber)}`;
      const studentProfile = f.hasStudentLogin ? 'kept' : await account(ctx, rolesByCode.student, `${f.firstName} ${f.lastName}`, local, domain);
      if (studentProfile && !f.hasStudentLogin) await db.update(students).set({ profileId: studentProfile }).where(eq(students.id, f.studentId));
      // Brothers and sisters share a guardian phone, so they share one parent sign-in.
      const [sibling] = f.hasParentLogin ? [] : await db
        .select({ profileId: guardians.profileId })
        .from(guardians)
        .where(and(eq(guardians.organizationId, ctx.organizationId), eq(guardians.primaryPhone, f.guardianPhone), isNotNull(guardians.profileId)))
        .limit(1);
      const parentProfile = f.hasParentLogin ? 'kept' : sibling?.profileId ?? (await account(ctx, rolesByCode.parent, f.guardianName, `parent-${local}`, domain));
      if (parentProfile && !f.hasParentLogin) await db.update(guardians).set({ profileId: parentProfile }).where(eq(guardians.id, f.guardianId));
      if (!studentProfile || !parentProfile) failed++;
    } catch (err) {
      console.error('Family login error:', err);
      failed++;
    }
  }
  return { failed };
}
