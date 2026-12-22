import { inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { students } from '../db/schema.ts';

type Viewer = { effectiveRole: string; profileId: string };
type Addressed = { recipientProfileId: string | null; recipientLabel: string | null; eventCode: string };

const STAFF_ONLY_EVENTS = ['VOUCHER_DECISION', 'APPROVAL_DECISION'];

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

/** The same rule for the signed-in user, looking up their own children's admission numbers. */
export async function visibleToUser<T extends Addressed>(
  ctx: Viewer & { linkedStudentId: string | null; linkedStudentIds: string[] },
  rows: T[],
): Promise<T[]> {
  const ids = [...new Set([...ctx.linkedStudentIds, ...(ctx.linkedStudentId ? [ctx.linkedStudentId] : [])])];
  const mine = ids.length
    ? await db.select({ no: students.admissionNumber }).from(students).where(inArray(students.id, ids))
    : [];
  return visibleNotificationsFor(ctx, rows, mine.map((s) => s.no));
}
