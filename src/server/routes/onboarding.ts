import type { Response } from 'express';
import { eq, or, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { organizations, campuses, academicYears, profiles, roles, userRoles, accounts } from '../../db/schema.ts';
import type { AuthRequest } from '../../middleware/auth.ts';
import { DEFAULT_ROLE_DEFINITIONS, clearContextCache } from '../rbac.ts';
import { ensureDemoSchoolSeeded } from '../seed.ts';
import { writeAuditLog } from '../audit.ts';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

class Refused extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** The caller's profile id, creating it if new. Refuses anyone who already belongs to a real school. */
async function claimableProfileId(tx: Tx, uid: string, email: string, fullName: string): Promise<string> {
  const [found] = await tx
    .select({ id: profiles.id, isActive: profiles.isActive, isDemo: organizations.isDemo, orgId: profiles.organizationId })
    .from(profiles)
    .leftJoin(organizations, eq(profiles.organizationId, organizations.id))
    .where(or(eq(profiles.firebaseUid, uid), eq(profiles.email, email)))
    .limit(1);
  if (!found) {
    const [created] = await tx.insert(profiles).values({ firebaseUid: uid, email, fullName }).returning({ id: profiles.id });
    return created.id;
  }
  if (!found.isActive) throw new Refused(403, 'Account is deactivated. Contact your school administrator.');
  if (found.orgId && !found.isDemo) throw new Refused(409, 'This account already belongs to a school.');
  return found.id;
}

async function joinDemo(uid: string, email: string, fullName: string): Promise<void> {
  if (process.env.ALLOW_DEMO_SIGNUP !== 'true') throw new Refused(403, 'The demo school is not open for signup.');
  const demoOrgId = await ensureDemoSchoolSeeded();
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${email}))`);
    const profileId = await claimableProfileId(tx, uid, email, fullName);
    const [role] = await tx.select().from(roles).where(sql`${roles.organizationId} = ${demoOrgId} and ${roles.code} = 'school_admin'`).limit(1);
    const demoCampusIds = (await tx.select({ id: campuses.id }).from(campuses).where(eq(campuses.organizationId, demoOrgId)).orderBy(campuses.createdAt)).map((c) => c.id);
    await tx
      .update(profiles)
      .set({ organizationId: demoOrgId, firebaseUid: uid, activeDemoRole: 'school_admin', activeCampusId: demoCampusIds[0] ?? null, campusAccessIds: demoCampusIds })
      .where(eq(profiles.id, profileId));
    await tx.delete(userRoles).where(eq(userRoles.userId, profileId));
    if (role) await tx.insert(userRoles).values({ userId: profileId, roleId: role.id, organizationId: demoOrgId });
  });
}

/** POST /api/session/onboard: runs before resolveUserContext, because a new user has no school yet. */
export async function onboard(req: AuthRequest, res: Response): Promise<void> {
  try {
    const user = req.user!;
    if (!user.email || !user.email_verified) throw new Refused(403, 'Verify your email address to continue.');
    const email = user.email.toLowerCase();
    const text = (v: unknown, fallback = '') => String(v || fallback).trim().slice(0, 120);
    const fullName = text(req.body?.fullName);
    const phone = text(req.body?.phone) || null;

    if (req.body?.mode === 'demo') {
      await joinDemo(user.uid, email, fullName || user.name || email.split('@')[0]);
      clearContextCache();
      res.json({ ok: true });
      return;
    }

    const schoolName = text(req.body?.schoolName);
    const campusName = text(req.body?.campusName, 'Main Campus');
    const city = text(req.body?.city, 'Lahore');
    if (schoolName.length < 3) throw new Refused(400, 'School name must be at least 3 characters.');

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

    // Pakistani school year starts in April.
    const now = new Date();
    const startYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;

    const result = await db.transaction(async (tx) => {
      // Serialise double submits, then re-check inside the lock: one own school per account.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${email}))`);
      const profileId = await claimableProfileId(tx, user.uid, email, fullName || user.name || email.split('@')[0]);
      const [newOrg] = await tx
        .insert(organizations)
        .values({
          name: schoolName,
          slug,
          email: email,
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
          email: email,
          phone: phone || null,
          isMain: true,
          isActive: true,
        })
        .returning();

      await tx.insert(academicYears).values({
        organizationId: newOrg.id,
        name: `${startYear}-${startYear + 1}`,
        startDate: `${startYear}-04-01`,
        endDate: `${startYear + 1}-03-31`,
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
          firebaseUid: user.uid,
          updatedAt: new Date(),
        })
        .where(eq(profiles.id, profileId));

      await tx.delete(userRoles).where(eq(userRoles.userId, profileId));
      if (schoolAdminRole) {
        await tx.insert(userRoles).values({
          userId: profileId,
          roleId: schoolAdminRole.id,
          organizationId: newOrg.id,
        });
      }

      return { profileId, organizationId: newOrg.id, campusId: newCampus.id, schoolName: newOrg.name };
    });

    clearContextCache();
    await writeAuditLog({
      organizationId: result.organizationId,
      campusId: result.campusId,
      actorUserId: result.profileId,
      actorName: fullName || user.name || email,
      action: 'CREATE_SCHOOL_TENANT',
      module: 'settings',
      tableName: 'organizations',
      recordId: result.organizationId,
      newValues: { schoolName: result.schoolName, campusName, city },
    });
    res.status(201).json({ ok: true, organizationId: result.organizationId });
  } catch (err) {
    if (err instanceof Refused) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    console.error('Onboarding error:', err);
    res.status(500).json({ error: 'Unable to set up your school. Please try again.' });
  }
}
