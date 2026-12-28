import { and, eq, gt, inArray, isNull, isNotNull, or } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { deviceTokens, guardians, notifications, profiles, roles, studentGuardians, students, userRoles } from '../db/schema.ts';
import { visibleNotificationsFor } from './notifications.ts';

type Payload = { title: string; body: string; data?: Record<string, string> };
/** Sends to the tokens and returns the ones the provider no longer knows. */
type Sender = (tokens: string[], payload: Payload) => Promise<string[]>;

// Safe to fan out to a whole audience: no names or amounts. Fee and approval notices are never broadcast.
const BROADCAST_EVENTS = ['ANNOUNCEMENT', 'EXAM_PUBLISHED'];

// Expo's push service fronts both APNs and FCM, so one token type works for iOS and Android.
export const expoSender: Sender = async (tokens, { title, body, data }) => {
  const dead: string[] = [];
  for (let i = 0; i < tokens.length; i += 100) {
    const batch = tokens.slice(i, i + 100);
    const res = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(batch.map((to) => ({ to, title, body, data }))),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Expo push failed: ${res.status}`);
    const { data: tickets } = (await res.json()) as { data: { details?: { error?: string } }[] };
    dead.push(...batch.filter((_, n) => tickets[n]?.details?.error === 'DeviceNotRegistered'));
  }
  return dead;
};

let send: Sender = expoSender;
export const setPushSender = (s: Sender) => { send = s; };

export async function sendPushToProfiles(profileIds: string[], payload: Payload): Promise<void> {
  try {
    if (!profileIds.length) return;
    const tokens = (await db.select({ token: deviceTokens.token }).from(deviceTokens).where(inArray(deviceTokens.profileId, profileIds))).map((r) => r.token);
    if (!tokens.length) return;
    const dead = await send(tokens, payload);
    if (dead.length) await db.delete(deviceTokens).where(inArray(deviceTokens.token, dead));
  } catch (err) {
    console.error('Push send failed:', err);
  }
}

/** A person whose access was removed keeps the app installed; their phone must stay silent. */
const stillActive = async (profileIds: string[]) =>
  profileIds.length ? (await db.select({ id: profiles.id }).from(profiles).where(and(inArray(profiles.id, profileIds), eq(profiles.isActive, true)))).map((p) => p.id) : [];

async function broadcastRecipients(n: typeof notifications.$inferSelect): Promise<string[]> {
  const holders = await db
    .selectDistinct({ profileId: deviceTokens.profileId, role: roles.code, campusAccessIds: profiles.campusAccessIds })
    .from(deviceTokens)
    .innerJoin(profiles, eq(profiles.id, deviceTokens.profileId))
    .innerJoin(userRoles, eq(userRoles.userId, profiles.id))
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(eq(profiles.organizationId, n.organizationId), eq(profiles.isActive, true)));
  // For a campus notice, a family belongs to the campuses its students attend; staff to the ones they can access.
  const onCampus = new Set<string | null>();
  if (n.campusId) {
    const own = await db.select({ id: students.profileId }).from(students).where(eq(students.campusId, n.campusId));
    const viaGuardian = await db
      .select({ id: guardians.profileId })
      .from(guardians)
      .innerJoin(studentGuardians, eq(studentGuardians.guardianId, guardians.id))
      .innerJoin(students, eq(students.id, studentGuardians.studentId))
      .where(eq(students.campusId, n.campusId));
    for (const r of [...own, ...viaGuardian]) onCampus.add(r.id);
  }
  const reaches = (h: (typeof holders)[number]) => {
    const family = h.role === 'student' || h.role === 'parent';
    const campuses = !n.campusId || ['super_admin', 'school_admin'].includes(h.role)
      ? undefined
      : family ? (onCampus.has(h.profileId) ? [n.campusId] : []) : h.campusAccessIds;
    return visibleNotificationsFor({ effectiveRole: h.role, profileId: h.profileId }, [n], [], campuses).length > 0;
  };
  return [...new Set(holders.filter(reaches).map((h) => h.profileId))];
}

/** The students named "(admission number)" in a homework notice, and their guardians. */
async function homeworkRecipients(n: typeof notifications.$inferSelect): Promise<string[]> {
  const numbers = [...(n.recipientLabel ?? '').matchAll(/\(([^)]+)\)/g)].map((m) => m[1]);
  if (!numbers.length) return [];
  const kids = await db.select({ id: students.id, profileId: students.profileId }).from(students).where(and(eq(students.organizationId, n.organizationId), inArray(students.admissionNumber, numbers)));
  const parents = await db
    .select({ profileId: guardians.profileId })
    .from(studentGuardians)
    .innerJoin(guardians, eq(guardians.id, studentGuardians.guardianId))
    .where(inArray(studentGuardians.studentId, kids.map((k) => k.id)));
  const ids = [...kids, ...parents].map((r) => r.profileId).filter((id): id is string => !!id);
  return stillActive(ids);
}

async function pushNotice(n: typeof notifications.$inferSelect) {
  const to = n.recipientProfileId ? await stillActive([n.recipientProfileId]) : n.eventCode === 'HOMEWORK_NOTICE' ? await homeworkRecipients(n) : await broadcastRecipients(n);
  await sendPushToProfiles(to, { title: n.title, body: n.message, data: { notificationId: n.id, eventCode: n.eventCode } });
}

/**
 * Claims unsent, recent notifications (so each goes out once) and pushes them. Never throws.
 * Claimed a batch at a time: if the function is cut off, the rest stay unsent for the next request.
 */
export async function dispatchPendingPushes(): Promise<void> {
  try {
    for (;;) {
      const next = db
        .select({ id: notifications.id })
        .from(notifications)
        .where(and(
          isNull(notifications.pushedAt),
          gt(notifications.createdAt, new Date(Date.now() - 86_400_000)),
          or(isNotNull(notifications.recipientProfileId), inArray(notifications.eventCode, [...BROADCAST_EVENTS, 'HOMEWORK_NOTICE'])),
        ))
        .limit(100)
        .for('update', { skipLocked: true });
      const claimed = await db.update(notifications).set({ pushedAt: new Date() }).where(inArray(notifications.id, next)).returning();
      if (!claimed.length) return;
      for (let i = 0; i < claimed.length; i += 10) await Promise.all(claimed.slice(i, i + 10).map(pushNotice));
    }
  } catch (err) {
    console.error('Push dispatch failed:', err);
  }
}
