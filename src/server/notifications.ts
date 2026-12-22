import { eq, and, or, desc, inArray, isNull, ilike, notLike } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { notifications, notificationReads, students } from '../db/schema.ts';

type Viewer = { effectiveRole: string; profileId: string };
type OrgViewer = Viewer & {
  organizationId: string;
  linkedStudentId?: string | null;
  linkedStudentIds?: string[];
  campusAccessIds?: string[];
};
type Addressed = { recipientProfileId: string | null; recipientLabel: string | null; eventCode: string; campusId?: string | null };

const STAFF_ONLY_EVENTS = ['VOUCHER_DECISION', 'APPROVAL_DECISION'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isFamily = (role: string) => role === 'student' || role === 'parent';
const isScoped = (role: string) => isFamily(role) || role === 'teacher';

/**
 * Which rows a viewer may see. Families and teachers get broadcasts for their audience and campus plus their own;
 * a label with "(…)" names one person, so families need their admission number in it. Other staff see everything.
 */
export function visibleNotificationsFor<T extends Addressed>(viewer: Viewer, rows: T[], admissionNumbers: string[], campusIds?: string[]): T[] {
  if (!isScoped(viewer.effectiveRole)) return rows;
  const family = isFamily(viewer.effectiveRole);
  const audience = family ? ['all', 'student', 'parent'] : ['all', 'teacher', 'staff'];
  return rows.filter((n) => {
    if (n.recipientProfileId) return n.recipientProfileId === viewer.profileId;
    if (family && STAFF_ONLY_EVENTS.includes(n.eventCode)) return false;
    const label = (n.recipientLabel || '').toLowerCase();
    // A notice about one child is theirs whichever campus raised it.
    if (label.includes('(')) return admissionNumbers.some((no) => label.includes(`(${no.toLowerCase()})`));
    if (campusIds && n.campusId && !campusIds.includes(n.campusId)) return false;
    return !label || audience.some((a) => label.includes(a));
  });
}

/** The viewer's own admission numbers and campuses, taken from their linked students. */
async function audienceOf(viewer: OrgViewer): Promise<{ admissionNumbers: string[]; campusIds?: string[] }> {
  if (!isFamily(viewer.effectiveRole)) return { admissionNumbers: [], campusIds: viewer.campusAccessIds };
  const ids = [...(viewer.linkedStudentIds ?? []), ...(viewer.linkedStudentId ? [viewer.linkedStudentId] : [])];
  const own = ids.length
    ? await db
        .select({ no: students.admissionNumber, campusId: students.campusId })
        .from(students)
        .where(and(eq(students.organizationId, viewer.organizationId), inArray(students.id, ids)))
    : [];
  return { admissionNumbers: own.map((s) => s.no), campusIds: own.map((s) => s.campusId) };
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

export async function loadNotifications(viewer: OrgViewer, limit: number) {
  const { admissionNumbers, campusIds } = await audienceOf(viewer);
  // Drop other people's notices in SQL, so a large fee run cannot push the viewer's own out of the newest rows.
  const addressable = isScoped(viewer.effectiveRole)
    ? or(
        eq(notifications.recipientProfileId, viewer.profileId),
        and(
          isNull(notifications.recipientProfileId),
          or(
            isNull(notifications.recipientLabel),
            notLike(notifications.recipientLabel, '%(%'),
            ...admissionNumbers.map((no) => ilike(notifications.recipientLabel, `%(${no})%`)),
          ),
        ),
      )
    : undefined;
  const rows = await db
    .select()
    .from(notifications)
    .where(and(eq(notifications.organizationId, viewer.organizationId), addressable))
    .orderBy(desc(notifications.createdAt))
    // Slack for the audience and campus rules applied below.
    .limit(limit * 5);
  return withReadState(viewer.profileId, visibleNotificationsFor(viewer, rows, admissionNumbers, campusIds).slice(0, limit));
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
      campusId: notifications.campusId,
    })
    .from(notifications)
    .where(and(eq(notifications.organizationId, viewer.organizationId), id ? eq(notifications.id, id) : undefined));
  // One explicit id was already shown to the caller (the web lists the whole feed), so no audience filter there.
  const { admissionNumbers, campusIds } = id ? { admissionNumbers: [], campusIds: undefined } : await audienceOf(viewer);
  const targets = id ? rows : visibleNotificationsFor(viewer, rows, admissionNumbers, campusIds);
  if (!targets.length) return false;
  await db
    .insert(notificationReads)
    .values(targets.map((t) => ({ notificationId: t.id, profileId: viewer.profileId })))
    .onConflictDoNothing();
  return true;
}
