import { and, eq, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { sections, studentEnrollments, teacherAssignments } from '../db/schema.ts';
import { Refused, UUID } from './guard.ts';
import type { ErpUserContext } from './rbac.ts';

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** The sections a teacher may write to this year (assigned, or class teacher). Null means the role is not limited to sections. */
export async function teacherSections(ctx: ErpUserContext): Promise<Set<string> | null> {
  if (ctx.effectiveRole !== 'teacher') return null;
  if (!ctx.linkedEmployeeId) return new Set();
  const [assigned, own] = await Promise.all([
    db
      .select({ id: teacherAssignments.sectionId })
      .from(teacherAssignments)
      .where(and(eq(teacherAssignments.teacherId, ctx.linkedEmployeeId), eq(teacherAssignments.academicYearId, ctx.activeAcademicYearId))),
    db.select({ id: sections.id }).from(sections).where(eq(sections.classTeacherId, ctx.linkedEmployeeId)),
  ]);
  return new Set([...assigned, ...own].map((r) => r.id));
}

/** The section, if it is on this campus; otherwise a refusal. */
export async function campusSection(tx: Tx | typeof db, organizationId: string, campusId: string, sectionId: unknown) {
  const [section] = UUID.test(String(sectionId))
    ? await tx
        .select()
        .from(sections)
        .where(and(eq(sections.id, String(sectionId)), eq(sections.organizationId, organizationId), eq(sections.campusId, campusId)))
        .limit(1)
    : [];
  if (!section) throw new Refused(400, 'Selected section does not exist on this campus.');
  return section;
}

/** Highest roll number in the section plus one. Counting rows would reuse a number after a withdrawal. */
export async function nextRollNumber(tx: Tx, academicYearId: string, sectionId: string): Promise<string> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`roll:${academicYearId}:${sectionId}`}))`);
  const [row] = await tx
    .select({ max: sql<number>`coalesce(max(nullif(regexp_replace(${studentEnrollments.rollNumber}, '[^0-9]', '', 'g'), '')::bigint), 0)::int` })
    .from(studentEnrollments)
    .where(and(eq(studentEnrollments.academicYearId, academicYearId), eq(studentEnrollments.sectionId, sectionId)));
  return String(row.max + 1).padStart(2, '0');
}
