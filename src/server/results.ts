import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import {
  classes,
  examinationSubjects,
  examinations,
  organizations,
  reportCards,
  studentEnrollments,
  studentMarks,
  subjects,
  type GradingScaleConfig,
  type ReportCardSubjectItem,
} from '../db/schema.ts';
import { Refused } from './guard.ts';
import type { Tx } from './scope.ts';

type Exam = typeof examinations.$inferSelect;

export function gradeFor(scale: GradingScaleConfig | undefined, pct: number): { grade: string; remarks: string } {
  if (!scale?.rules.length) {
    const grade = pct >= 80 ? 'A' : pct >= 60 ? 'B' : pct >= 40 ? 'C' : 'F';
    return { grade, remarks: grade === 'F' ? 'Needs academic support.' : 'Good academic progress.' };
  }
  const ordered = [...scale.rules].sort((a, b) => b.minPercentage - a.minPercentage);
  const hit = ordered.find((r) => pct >= r.minPercentage) ?? ordered[ordered.length - 1];
  return { grade: hit.grade, remarks: hit.remarks || hit.grade };
}

const autoTeacherRemark = (pct: number, passed: boolean, scaleRemark: string) =>
  pct >= 80
    ? `${scaleRemark} — consistent performance across core subjects.`
    : passed
      ? `${scaleRemark} — steady progress; encourage regular practice.`
      : 'Needs extra academic support in weak subjects.';
const autoPrincipalRemark = (passed: boolean) => (passed ? 'Promising term result.' : 'Parent-teacher conference recommended.');

/** Same score, same position; the next score skips the places used up. */
export const positionOf = (score: number, all: number[]) => 1 + all.filter((s) => s > score).length;

/** Writes the report cards of the given classes and returns how many. Refuses while any mark is missing. */
export async function buildReportCards(tx: Tx, exam: Exam, classIds: string[], keepRemarks: boolean): Promise<number> {
  const [[org], papers, orgSubjects, classRows, enrolled, marks, previous] = await Promise.all([
    tx.select().from(organizations).where(eq(organizations.id, exam.organizationId)).limit(1),
    tx.select().from(examinationSubjects).where(and(eq(examinationSubjects.examinationId, exam.id), inArray(examinationSubjects.classId, classIds))),
    tx.select().from(subjects).where(eq(subjects.organizationId, exam.organizationId)),
    tx.select().from(classes).where(inArray(classes.id, classIds)),
    tx
      .select()
      .from(studentEnrollments)
      .where(
        and(
          eq(studentEnrollments.campusId, exam.campusId),
          eq(studentEnrollments.academicYearId, exam.academicYearId),
          inArray(studentEnrollments.classId, classIds),
          // Not isCurrent: an earlier year's results must still be correctable after promotion.
          notInArray(studentEnrollments.status, ['transferred', 'withdrawn']),
        ),
      ),
    tx.select().from(studentMarks).where(eq(studentMarks.examinationId, exam.id)),
    tx.select().from(reportCards).where(eq(reportCards.examinationId, exam.id)),
  ]);
  const scales = org.gradingScales;
  const scale = scales.find((g) => g.id === exam.gradingScaleId) ?? scales.find((g) => g.isDefault) ?? scales[0];
  const subjectOf = new Map(orgSubjects.map((s) => [s.id, s]));
  const markOf = new Map(marks.map((m) => [`${m.examinationSubjectId}:${m.studentId}`, m]));
  const cardOf = new Map(previous.map((r) => [r.studentId, r]));

  const missing = papers.flatMap((p) => {
    const n = enrolled.filter((e) => {
      const m = e.classId === p.classId ? markOf.get(`${p.id}:${e.studentId}`) : null;
      return m === undefined || (m && !m.isAbsent && m.obtainedMarks === null);
    }).length;
    return n ? [`${classRows.find((c) => c.id === p.classId)?.name ?? 'Class'} ${subjectOf.get(p.subjectId)?.name ?? 'subject'} (${n})`] : [];
  });
  if (missing.length) throw new Refused(409, `Marks are missing for: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ` and ${missing.length - 5} more papers` : ''}. Enter them or mark the students absent.`);

  const cards = enrolled.flatMap((enr) => {
    const own = papers.filter((p) => p.classId === enr.classId);
    if (!own.length) return [];
    const breakdown = own.map((p): ReportCardSubjectItem => {
      const m = markOf.get(`${p.id}:${enr.studentId}`)!;
      const max = Number(p.totalMarks);
      const score = m.isAbsent ? 0 : Number(m.obtainedMarks);
      const subject = subjectOf.get(p.subjectId);
      return {
        subjectId: p.subjectId,
        subjectName: subject?.name || 'Subject',
        subjectCode: subject?.code || 'SUB',
        totalMarks: max,
        passingMarks: Number(p.passingMarks),
        obtainedMarks: m.isAbsent ? null : score,
        isAbsent: m.isAbsent,
        grade: m.isAbsent ? 'AB' : gradeFor(scale, (score / max) * 100).grade,
        passed: !m.isAbsent && score >= Number(p.passingMarks),
      };
    });
    const total = breakdown.reduce((s, b) => s + b.totalMarks, 0);
    const obtained = breakdown.reduce((s, b) => s + (b.obtainedMarks ?? 0), 0);
    return [{ enr, breakdown, total, obtained, pct: Number(((obtained / total) * 100).toFixed(2)), passed: breakdown.every((b) => b.passed) }];
  });
  if (!cards.length) return 0;

  const rows = cards.map((c) => {
    const peers = cards.filter((x) => x.enr.classId === c.enr.classId);
    const rule = gradeFor(scale, c.pct);
    const old = keepRemarks ? cardOf.get(c.enr.studentId) : undefined;
    // An untouched automatic remark describes the old marks, so only text a person wrote is kept.
    const oldAuto = old ? [undefined, ...scales].map((g) => autoTeacherRemark(Number(old.percentage), old.isPassed, gradeFor(g, Number(old.percentage)).remarks)) : [];
    const writtenTeacher = old?.teacherRemarks && !oldAuto.includes(old.teacherRemarks) ? old.teacherRemarks : null;
    const writtenPrincipal = old?.principalRemarks && old.principalRemarks !== autoPrincipalRemark(old.isPassed) ? old.principalRemarks : null;
    return {
      organizationId: exam.organizationId,
      campusId: exam.campusId,
      examinationId: exam.id,
      enrollmentId: c.enr.id,
      studentId: c.enr.studentId,
      totalMarks: c.total.toFixed(2),
      obtainedMarks: c.obtained.toFixed(2),
      percentage: c.pct.toFixed(2),
      grade: rule.grade,
      isPassed: c.passed,
      classPosition: positionOf(c.obtained, peers.map((x) => x.obtained)),
      sectionPosition: positionOf(c.obtained, peers.filter((x) => x.enr.sectionId === c.enr.sectionId).map((x) => x.obtained)),
      teacherRemarks: writtenTeacher ?? autoTeacherRemark(c.pct, c.passed, rule.remarks),
      principalRemarks: writtenPrincipal ?? autoPrincipalRemark(c.passed),
      subjectBreakdown: c.breakdown,
      publishedAt: new Date(),
    };
  });
  const next = (column: string) => sql.raw(`excluded.${column}`);
  await tx
    .insert(reportCards)
    .values(rows)
    .onConflictDoUpdate({
      target: [reportCards.examinationId, reportCards.studentId],
      set: {
        enrollmentId: next('enrollment_id'),
        totalMarks: next('total_marks'),
        obtainedMarks: next('obtained_marks'),
        percentage: next('percentage'),
        grade: next('grade'),
        isPassed: next('is_passed'),
        classPosition: next('class_position'),
        sectionPosition: next('section_position'),
        teacherRemarks: next('teacher_remarks'),
        principalRemarks: next('principal_remarks'),
        subjectBreakdown: next('subject_breakdown'),
        publishedAt: next('published_at'),
      },
    });
  await tx.update(studentMarks).set({ status: 'published' }).where(inArray(studentMarks.examinationSubjectId, papers.map((p) => p.id)));
  return rows.length;
}

/** After an approved correction, the class's published cards and positions must match the new mark. */
export async function refreshPublishedResult(tx: Tx, examinationSubjectId: string): Promise<void> {
  const [row] = await tx
    .select({ exam: examinations, classId: examinationSubjects.classId })
    .from(examinationSubjects)
    .innerJoin(examinations, eq(examinations.id, examinationSubjects.examinationId))
    .where(eq(examinationSubjects.id, examinationSubjectId));
  const [card] = await tx
    .select({ id: reportCards.id })
    .from(reportCards)
    .innerJoin(studentEnrollments, eq(studentEnrollments.id, reportCards.enrollmentId))
    .where(and(eq(reportCards.examinationId, row.exam.id), eq(studentEnrollments.classId, row.classId)))
    .limit(1);
  if (card) await buildReportCards(tx, row.exam, [row.classId], true);
}
