import { and, eq, gt, inArray, isNull, isNotNull, or } from 'drizzle-orm';
import { getMessaging } from 'firebase-admin/messaging';
import { db } from '../db/index.ts';
import { deviceTokens, notifications, profiles, roles, userRoles } from '../db/schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import { visibleNotificationsFor } from './notifications.ts';

type Payload = { title: string; body: string; data?: Record<string, string> };
/** Sends to the tokens and returns the ones the provider no longer knows. */
type Sender = (tokens: string[], payload: Payload) => Promise<string[]>;

const DEAD = ['messaging/registration-token-not-registered', 'messaging/invalid-registration-token'];
// Safe to fan out to a whole audience: no names or amounts. Fee and approval notices are never broadcast.
const BROADCAST_EVENTS = ['ANNOUNCEMENT', 'EXAM_PUBLISHED'];

const fcmSender: Sender = async (tokens, { title, body, data }) => {
  const res = await getMessaging(adminAuth.app).sendEachForMulticast({ tokens, notification: { title, body }, data });
  return tokens.filter((_, i) => DEAD.includes(res.responses[i]?.error?.code ?? ''));
};

let send = fcmSender;
export const setPushSender = (s: Sender) => { send = s; };

export async function sendPushToProfiles(profileIds: string[], payload: Payload): Promise<void> {
  try {
    if (!profileIds.length) return;
    const tokens = (await db.select({ token: deviceTokens.token }).from(deviceTokens).where(inArray(deviceTokens.profileId, profileIds))).map((r) => r.token);
    for (let i = 0; i < tokens.length; i += 500) {
      const dead = await send(tokens.slice(i, i + 500), payload);
      if (dead.length) await db.delete(deviceTokens).where(inArray(deviceTokens.token, dead));
    }
  } catch (err) {
    console.error('Push send failed:', err);
  }
}

async function broadcastRecipients(n: typeof notifications.$inferSelect): Promise<string[]> {
  const holders = await db
    .selectDistinct({ profileId: deviceTokens.profileId, role: roles.code })
    .from(deviceTokens)
    .innerJoin(profiles, eq(profiles.id, deviceTokens.profileId))
    .innerJoin(userRoles, eq(userRoles.userId, profiles.id))
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(eq(profiles.organizationId, n.organizationId), eq(profiles.isActive, true)));
  return [...new Set(holders.filter((h) => visibleNotificationsFor({ effectiveRole: h.role, profileId: h.profileId }, [n], []).length).map((h) => h.profileId))];
}

/** Claims every unsent, recent notification (so each goes out once) and pushes it. Never throws. */
export async function dispatchPendingPushes(): Promise<void> {
  try {
    const claimed = await db
      .update(notifications)
      .set({ pushedAt: new Date() })
      .where(and(
        isNull(notifications.pushedAt),
        gt(notifications.createdAt, new Date(Date.now() - 86_400_000)),
        or(isNotNull(notifications.recipientProfileId), inArray(notifications.eventCode, BROADCAST_EVENTS)),
      ))
      .returning();
    for (const n of claimed) {
      const to = n.recipientProfileId ? [n.recipientProfileId] : await broadcastRecipients(n);
      await sendPushToProfiles(to, { title: n.title, body: n.message, data: { notificationId: n.id, eventCode: n.eventCode } });
    }
  } catch (err) {
    console.error('Push dispatch failed:', err);
  }
}
