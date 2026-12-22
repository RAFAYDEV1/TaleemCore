import { eq, and, or, desc, inArray, isNull, ilike, notLike } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { announcements, notifications, notificationReads, students } from '../db/schema.ts';
import { UUID } from './guard.ts';

type Viewer = { effectiveRole: string; profileId: string };
type OrgViewer = Viewer & {
  organizationId: string;
  linkedStudentId?: string | null;
  linkedStudentIds?: string[];
  campusAccessIds?: string[];
};
type Addressed = { recipientProfileId: string | null; recipientLabel: string | null; eventCode: string; campusId?: string | null };

const STAFF_ONLY_EVENTS = ['VOUCHER_DECISION', 'APPROVAL_DECISION'];

const isFamily = (role: string) => role === 'student' || role === 'parent';
const isScoped = (role: string) => isFamily(role) || role === 'teacher';
const audienceLabels = (role: string) => (isFamily(role) ? ['all', role] : role === 'teacher' ? ['all', 'teacher', 'staff'] : ['all', 'staff']);

/**
 * Which rows a viewer may see. Families and teachers get broadcasts for their audience and campus plus their own;
 * a label with "(…)" names one person, so families need their admission number in it. Other staff see everything
 * on their campuses except notices sent to one other user.
 */
export function visibleNotificationsFor<T extends Addressed>(viewer: Viewer, rows: T[], admissionNumbers: string[], campusIds?: string[]): T[] {
  if (!isScoped(viewer.effectiveRole)) {
    // The office has its own notice of a leave decision; this one is worded for the family.
    return rows.filter((n) => n.eventCode !== 'LEAVE_DECISION' && (n.recipientProfileId ? n.recipientProfileId === viewer.profileId : !campusIds || !n.campusId || campusIds.includes(n.campusId)));
  }
  const audience = audienceLabels(viewer.effectiveRole);
  return rows.filter((n) => {
    if (n.recipientProfileId) return n.recipientProfileId === viewer.profileId;
    if (STAFF_ONLY_EVENTS.includes(n.eventCode)) return false;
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

/** The newest notices for a viewer, with one unread count so the web bell and the mobile badge always agree. */
export async function notificationFeed(viewer: OrgViewer) {
  const items = await loadNotifications(viewer, 60);
  return { items, unreadCount: items.filter((n) => !n.isRead).length };
}

/** The newest announcements meant for a viewer. `everything` is for the people who publish them. */
export async function announcementsFor(viewer: OrgViewer, limit: number, everything = false) {
  const { campusIds } = await audienceOf(viewer);
  const audience = audienceLabels(viewer.effectiveRole);
  const rows = await db
    .select()
    .from(announcements)
    .where(and(eq(announcements.organizationId, viewer.organizationId), campusIds ? or(isNull(announcements.campusId), inArray(announcements.campusId, campusIds)) : undefined))
    .orderBy(desc(announcements.publishedAt))
    .limit(limit * 5);
  return rows.filter((a) => everything || a.targetRoles.some((r) => audience.includes(r))).slice(0, limit);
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
    : or(isNull(notifications.recipientProfileId), eq(notifications.recipientProfileId, viewer.profileId));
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
