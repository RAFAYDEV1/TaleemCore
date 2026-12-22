import { eq, and, desc, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { notifications, notificationReads } from '../db/schema.ts';

type Viewer = { effectiveRole: string; profileId: string };
type OrgViewer = Viewer & { organizationId: string };
type Addressed = { recipientProfileId: string | null; recipientLabel: string | null; eventCode: string };

const STAFF_ONLY_EVENTS = ['VOUCHER_DECISION', 'APPROVAL_DECISION'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Which rows a viewer may see. Families and teachers get broadcasts for their audience plus their own;
 * a label with "(…)" names one person, so families need their admission number in it. Other staff see everything.
 */
export function visibleNotificationsFor<T extends Addressed>(viewer: Viewer, rows: T[], admissionNumbers: string[]): T[] {
  const family = viewer.effectiveRole === 'student' || viewer.effectiveRole === 'parent';
  if (!family && viewer.effectiveRole !== 'teacher') return rows;
  const audience = family ? ['all', 'student', 'parent'] : ['all', 'teacher', 'staff'];
  return rows.filter((n) => {
    if (n.recipientProfileId) return n.recipientProfileId === viewer.profileId;
    if (family && STAFF_ONLY_EVENTS.includes(n.eventCode)) return false;
    const label = (n.recipientLabel || '').toLowerCase();
    if (label.includes('(')) return admissionNumbers.some((no) => label.includes(`(${no.toLowerCase()})`));
    return !label || audience.some((a) => label.includes(a));
  });
}

/** `isRead` is per user; the old shared flag still counts so earlier reads stay read. */
export async function withReadState<T extends { id: string; isRead: boolean }>(profileId: string, rows: T[]): Promise<T[]> {
  if (!rows.length) return rows;
  const reads = await db
    .select({ id: notificationReads.notificationId })
    .from(notificationReads)
    .where(and(eq(notificationReads.profileId, profileId), inArray(notificationReads.notificationId, rows.map((r) => r.id))));
  const read = new Set(reads.map((r) => r.id));
  return rows.map((r) => ({ ...r, isRead: r.isRead || read.has(r.id) }));
}

export async function loadNotifications(viewer: OrgViewer, admissionNumbers: string[], limit: number) {
  const rows = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, viewer.organizationId))
    .orderBy(desc(notifications.createdAt))
    // shortcut: visibility is filtered in memory over the newest rows; move it into SQL if families miss older items.
    .limit(limit * 5);
  return withReadState(viewer.profileId, visibleNotificationsFor(viewer, rows, admissionNumbers).slice(0, limit));
}

/** Marks one row (by id), or everything the caller may see, as read. Returns false if there was nothing to mark. */
export async function markNotificationsRead(viewer: OrgViewer, id?: string): Promise<boolean> {
  if (id !== undefined && !UUID.test(id)) return false;
  const rows = await db
    .select({
      id: notifications.id,
      recipientProfileId: notifications.recipientProfileId,
      recipientLabel: notifications.recipientLabel,
      eventCode: notifications.eventCode,
    })
    .from(notifications)
    .where(and(eq(notifications.organizationId, viewer.organizationId), id ? eq(notifications.id, id) : undefined));
  // One explicit id was already shown to the caller (the web lists the whole feed), so no audience filter there.
  const targets = id ? rows : visibleNotificationsFor(viewer, rows, []);
  if (!targets.length) return false;
  await db
    .insert(notificationReads)
    .values(targets.map((t) => ({ notificationId: t.id, profileId: viewer.profileId })))
    .onConflictDoNothing();
  return true;
}
