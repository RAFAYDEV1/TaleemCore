import { Router, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { eq, and, desc, asc, inArray } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  examinations,
  examinationSubjects,
  studentMarks,
  reportCards,
  studentEnrollments,
  studentAttendance,
  students,
  subjects,
  organizations,
  assignments,
  assignmentSubmissions,
  studyMaterials,
  quizzes,
  quizAttempts,
  notifications,
  type ReportCardSubjectItem,
  type GradingScaleConfig,
  type GradingRuleItem,
} from '../../db/schema.ts';
import { type ErpRequest, hasPermission, requirePermission } from '../rbac.ts';
import { writeAuditLog } from '../audit.ts';

export const examsLmsRouter = Router();

// ============================================================================
// EXAMINATIONS, MARKS ENTRY & REPORT CARD PUBLICATION
// ============================================================================

examsLmsRouter.get(
  '/exams',
  requirePermission('exams.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const examList = await db
        .select()
        .from(examinations)
        .where(
          and(
            eq(examinations.organizationId, ctx.organizationId),
            eq(examinations.campusId, ctx.activeCampusId),
            eq(examinations.academicYearId, ctx.activeAcademicYearId),
          ),
        )
        .orderBy(desc(examinations.startDate));

      const examSubs = await db
        .select()
        .from(examinationSubjects)
        .where(eq(examinationSubjects.organizationId, ctx.organizationId));

      res.json({ examinations: examList, examinationSubjects: examSubs });
    } catch (err) {
      console.error('Get exams error:', err);
      res.status(500).json({ error: 'Unable to load examinations.' });
    }
  },
);

function sanitizeGradingRules(rawRules: unknown): GradingRuleItem[] {
  if (!Array.isArray(rawRules) || rawRules.length === 0) {
    throw new Error('RULES_REQUIRED');
  }
  const parsed: GradingRuleItem[] = rawRules.map((r: any) => {
    const grade = String(r?.grade || '').trim();
    const minPercentage = Number(r?.minPercentage);
    const maxPercentage = Number(r?.maxPercentage);
    const gpaPoint = Number(r?.gpaPoint ?? 0);
    const remarks = String(r?.remarks || '').trim();
    if (!grade) throw new Error('GRADE_LABEL_REQUIRED');
    if (
      Number.isNaN(minPercentage) ||
      Number.isNaN(maxPercentage) ||
      minPercentage < 0 ||
      maxPercentage > 100 ||
      minPercentage > maxPercentage
    ) {
      throw new Error(`INVALID_RANGE:${grade}`);
    }
    return {
      grade,
      minPercentage: Number(minPercentage.toFixed(2)),
      maxPercentage: Number(maxPercentage.toFixed(2)),
      gpaPoint: Number.isNaN(gpaPoint) ? 0 : Number(gpaPoint.toFixed(2)),
      remarks: remarks || grade,
    };
  });
  return parsed.sort((a, b) => b.minPercentage - a.minPercentage);
}

async function computeStudentAttendanceSummaries(params: {
  organizationId: string;
  campusId: string;
  academicYearId: string;
  studentIds: string[];
}) {
  const { organizationId, campusId, academicYearId, studentIds } = params;
  const map: Record<
    string,
    {
      totalDays: number;
      presentDays: number;
      absentDays: number;
      lateDays: number;
      leaveDays: number;
      halfDays: number;
      attendanceRate: number;
    }
  > = {};

  for (const sid of studentIds) {
    map[sid] = {
      totalDays: 0,
      presentDays: 0,
      absentDays: 0,
      lateDays: 0,
      leaveDays: 0,
      halfDays: 0,
      attendanceRate: 100,
    };
  }

  if (studentIds.length === 0) return map;

  const attRows = await db
    .select()
    .from(studentAttendance)
    .where(
      and(
        eq(studentAttendance.organizationId, organizationId),
        eq(studentAttendance.campusId, campusId),
        eq(studentAttendance.academicYearId, academicYearId),
        inArray(studentAttendance.studentId, studentIds),
      ),
    );

  for (const row of attRows) {
    const entry = map[row.studentId];
    if (!entry) continue;
    entry.totalDays += 1;
    if (row.status === 'present') entry.presentDays += 1;
    else if (row.status === 'late') entry.lateDays += 1;
    else if (row.status === 'absent') entry.absentDays += 1;
    else if (row.status === 'leave') entry.leaveDays += 1;
    else if (row.status === 'half_day') entry.halfDays += 1;
  }

  for (const sid of Object.keys(map)) {
    const e = map[sid];
    if (e.totalDays > 0) {
      const attendedUnits = e.presentDays + e.lateDays + e.halfDays * 0.5;
      e.attendanceRate = Number(((attendedUnits / e.totalDays) * 100).toFixed(1));
    }
  }

  return map;
}

examsLmsRouter.get('/exams/grading-scales', requirePermission('exams.view'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);
    res.json({ gradingScales: org?.gradingScales || [] });
  } catch (err) {
    console.error('Get grading scales error:', err);
    res.status(500).json({ error: 'Unable to load grading scales.' });
  }
});

examsLmsRouter.post('/exams/grading-scales', requirePermission('exams.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const name = String(req.body?.name || '').trim();
    const isDefault = Boolean(req.body?.isDefault);
    if (!name) {
      res.status(400).json({ error: 'Grading scale name is required.' });
      return;
    }

    const rules = sanitizeGradingRules(req.body?.rules);
    const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);
    if (!org) {
      res.status(404).json({ error: 'Organization not found.' });
      return;
    }

    const scaleId = `scale-${Date.now().toString(36)}`;
    const existing = org.gradingScales || [];
    const nextScale: GradingScaleConfig = {
      id: scaleId,
      name,
      isDefault: isDefault || existing.length === 0,
      rules,
    };

    const nextScales = [
      ...(nextScale.isDefault ? existing.map((s) => ({ ...s, isDefault: false })) : existing),
      nextScale,
    ];

    await db
      .update(organizations)
      .set({ gradingScales: nextScales, updatedAt: new Date() })
      .where(eq(organizations.id, org.id));

    await writeAuditLog({
      organizationId: ctx.organizationId,
      campusId: ctx.activeCampusId,
      actorUserId: ctx.profileId,
      actorName: ctx.fullName,
      action: 'CREATE_GRADING_SCALE',
      module: 'examinations',
      tableName: 'organizations',
      recordId: org.id,
      newValues: { scaleId, name, rulesCount: rules.length },
    });

    res.status(201).json({ scale: nextScale, gradingScales: nextScales });
  } catch (err: any) {
    if (err?.message === 'RULES_REQUIRED') {
      res.status(400).json({ error: 'At least one grade band rule is required.' });
      return;
    }
    if (err?.message === 'GRADE_LABEL_REQUIRED') {
      res.status(400).json({ error: 'Every grading rule must specify a grade label (e.g. A+).' });
      return;
    }
    if (String(err?.message || '').startsWith('INVALID_RANGE:')) {
      res.status(400).json({ error: `Invalid percentage range for grade ${err.message.split(':')[1]}.` });
      return;
    }
    console.error('Create grading scale error:', err);
    res.status(500).json({ error: 'Unable to create grading scale.' });
  }
});

examsLmsRouter.put('/exams/grading-scales/:scaleId', requirePermission('exams.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const name = String(req.body?.name || '').trim();
    const isDefault = Boolean(req.body?.isDefault);
    if (!name) {
      res.status(400).json({ error: 'Grading scale name is required.' });
      return;
    }

    const rules = sanitizeGradingRules(req.body?.rules);
    const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);
    if (!org) {
      res.status(404).json({ error: 'Organization not found.' });
      return;
    }

    const existing = org.gradingScales || [];
    if (!existing.some((s) => s.id === req.params.scaleId)) {
      res.status(404).json({ error: 'Grading scale not found.' });
      return;
    }

    const nextScales = existing.map((s) => {
      if (s.id === req.params.scaleId) {
        return { ...s, name, isDefault: isDefault || s.isDefault, rules };
      }
      return isDefault ? { ...s, isDefault: false } : s;
    });

    await db
      .update(organizations)
      .set({ gradingScales: nextScales, updatedAt: new Date() })
      .where(eq(organizations.id, org.id));

    await writeAuditLog({
      organizationId: ctx.organizationId,
      campusId: ctx.activeCampusId,
      actorUserId: ctx.profileId,
      actorName: ctx.fullName,
      action: 'UPDATE_GRADING_SCALE',
      module: 'examinations',
      tableName: 'organizations',
      recordId: org.id,
      newValues: { scaleId: req.params.scaleId, name, rulesCount: rules.length },
    });

    res.json({ ok: true, gradingScales: nextScales });
  } catch (err: any) {
    if (err?.message === 'RULES_REQUIRED') {
      res.status(400).json({ error: 'At least one grade band rule is required.' });
      return;
    }
    if (err?.message === 'GRADE_LABEL_REQUIRED') {
      res.status(400).json({ error: 'Every grading rule must specify a grade label.' });
      return;
    }
    if (String(err?.message || '').startsWith('INVALID_RANGE:')) {
      res.status(400).json({ error: `Invalid percentage range for grade ${err.message.split(':')[1]}.` });
      return;
    }
    console.error('Update grading scale error:', err);
    res.status(500).json({ error: 'Unable to update grading scale.' });
  }
});

examsLmsRouter.delete('/exams/grading-scales/:scaleId', requirePermission('exams.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);
    if (!org) {
      res.status(404).json({ error: 'Organization not found.' });
      return;
    }
    const existing = org.gradingScales || [];
    const target = existing.find((s) => s.id === req.params.scaleId);
    if (!target) {
      res.status(404).json({ error: 'Grading scale not found.' });
      return;
    }
    if (existing.length <= 1) {
      res.status(400).json({ error: 'At least one active grading scale must remain configured.' });
      return;
    }
    if (target.isDefault) {
      res.status(400).json({ error: 'Set another scale as default before removing this grading scale.' });
      return;
    }

    const nextScales = existing.filter((s) => s.id !== req.params.scaleId);
    await db
      .update(organizations)
      .set({ gradingScales: nextScales, updatedAt: new Date() })
      .where(eq(organizations.id, org.id));

    res.json({ ok: true, gradingScales: nextScales });
  } catch (err) {
    console.error('Delete grading scale error:', err);
    res.status(500).json({ error: 'Unable to delete grading scale.' });
  }
});

examsLmsRouter.post(
  '/exams',
  requirePermission('exams.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const b = req.body;
      if (!b.name || !b.startDate || !b.endDate) {
        res.status(400).json({ error: 'Exam name, start date, and end date are required.' });
        return;
      }
      const [created] = await db
        .insert(examinations)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          academicYearId: ctx.activeAcademicYearId,
          gradingScaleId: b.gradingScaleId || 'scale-bise',
          name: String(b.name).trim(),
          examType: String(b.examType || 'term'),
          startDate: String(b.startDate),
          endDate: String(b.endDate),
          status: String(b.status || 'marks_entry'),
        })
        .returning();

      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'CREATE_EXAM',
        module: 'examinations',
        tableName: 'examinations',
        recordId: created.id,
        newValues: { name: created.name, gradingScaleId: created.gradingScaleId },
      });

      res.status(201).json({ examination: created });
    } catch (err) {
      console.error('Create exam error:', err);
      res.status(500).json({ error: 'Unable to create examination.' });
    }
  },
);

examsLmsRouter.patch(
  '/exams/:id',
  requirePermission('exams.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const [existing] = await db
        .select()
        .from(examinations)
        .where(
          and(
            eq(examinations.id, req.params.id),
            eq(examinations.organizationId, ctx.organizationId),
            eq(examinations.campusId, ctx.activeCampusId),
          ),
        )
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Examination not found.' });
        return;
      }

      const [updated] = await db
        .update(examinations)
        .set({
          ...(req.body?.gradingScaleId ? { gradingScaleId: String(req.body.gradingScaleId) } : {}),
          ...(req.body?.name ? { name: String(req.body.name).trim() } : {}),
          ...(req.body?.examType ? { examType: String(req.body.examType) } : {}),
        })
        .where(eq(examinations.id, existing.id))
        .returning();

      res.json({ examination: updated });
    } catch (err) {
      console.error('Update exam error:', err);
      res.status(500).json({ error: 'Unable to update examination.' });
    }
  },
);

examsLmsRouter.post(
  '/exams/:id/subjects',
  requirePermission('exams.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const b = req.body;
      const [created] = await db
        .insert(examinationSubjects)
        .values({
          organizationId: ctx.organizationId,
          examinationId: req.params.id,
          classId: String(b.classId),
          subjectId: String(b.subjectId),
          totalMarks: Number(b.totalMarks || 100).toFixed(2),
          passingMarks: Number(b.passingMarks || 33).toFixed(2),
          examDate: b.examDate || null,
          startTime: b.startTime || null,
          endTime: b.endTime || null,
          roomName: b.roomName || null,
        })
        .returning();
      res.status(201).json({ examinationSubject: created });
    } catch (err) {
      console.error('Add exam subject error:', err);
      res.status(500).json({ error: 'Subject is already scheduled for this class in this exam.' });
    }
  },
);

examsLmsRouter.get(
  '/exams/:id/marks',
  requirePermission('exams.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const examSubjectId = String(req.query.examinationSubjectId || '');
      const [examSub] = await db
        .select()
        .from(examinationSubjects)
        .where(
          and(
            eq(examinationSubjects.id, examSubjectId),
            eq(examinationSubjects.examinationId, req.params.id),
            eq(examinationSubjects.organizationId, ctx.organizationId),
          ),
        )
        .limit(1);

      if (!examSub) {
        res.status(404).json({ error: 'Scheduled exam paper not found.' });
        return;
      }

      const enrs = await db
        .select({
          enrollment: studentEnrollments,
          student: students,
        })
        .from(studentEnrollments)
        .innerJoin(students, eq(studentEnrollments.studentId, students.id))
        .where(
          and(
            eq(studentEnrollments.organizationId, ctx.organizationId),
            eq(studentEnrollments.campusId, ctx.activeCampusId),
            eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId),
            eq(studentEnrollments.classId, examSub.classId),
            eq(studentEnrollments.isCurrent, true),
          ),
        )
        .orderBy(asc(studentEnrollments.rollNumber));

      const marks = await db
        .select()
        .from(studentMarks)
        .where(eq(studentMarks.examinationSubjectId, examSub.id));

      const marksMap = Object.fromEntries(marks.map((m) => [m.studentId, m]));

      res.json({
        examSubject: examSub,
        students: enrs.map((e) => ({
          studentId: e.student.id,
          enrollmentId: e.enrollment.id,
          rollNumber: e.enrollment.rollNumber,
          admissionNumber: e.student.admissionNumber,
          fullName: `${e.student.firstName} ${e.student.lastName}`,
          markId: marksMap[e.student.id]?.id || null,
          obtainedMarks: marksMap[e.student.id]?.obtainedMarks ?? '',
          isAbsent: marksMap[e.student.id]?.isAbsent ?? false,
          remarks: marksMap[e.student.id]?.remarks ?? '',
          status: marksMap[e.student.id]?.status ?? 'draft',
        })),
      });
    } catch (err) {
      console.error('Fetch exam marks error:', err);
      res.status(500).json({ error: 'Unable to fetch marks sheet.' });
    }
  },
);

examsLmsRouter.post(
  '/exams/:id/marks/bulk',
  requirePermission('exams.marks'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const { examinationSubjectId, entries } = req.body;
      const [examSub] = await db
        .select()
        .from(examinationSubjects)
        .where(
          and(
            eq(examinationSubjects.id, examinationSubjectId),
            eq(examinationSubjects.examinationId, req.params.id),
            eq(examinationSubjects.organizationId, ctx.organizationId),
          ),
        )
        .limit(1);

      if (!examSub) {
        res.status(404).json({ error: 'Exam paper not found.' });
        return;
      }

      const maxAllowed = Number(examSub.totalMarks);
      await db.transaction(async (tx) => {
        for (const row of entries || []) {
          const isAbsent = Boolean(row.isAbsent);
          const rawScore = row.obtainedMarks === '' || row.obtainedMarks === null ? null : Number(row.obtainedMarks);
          if (!isAbsent && rawScore !== null && (Number.isNaN(rawScore) || rawScore < 0 || rawScore > maxAllowed)) {
            throw new Error(`INVALID_MARKS:${maxAllowed}`);
          }
          await tx
            .insert(studentMarks)
            .values({
              organizationId: ctx.organizationId,
              campusId: ctx.activeCampusId,
              examinationId: req.params.id,
              examinationSubjectId,
              enrollmentId: row.enrollmentId,
              studentId: row.studentId,
              obtainedMarks: isAbsent || rawScore === null ? null : rawScore.toFixed(2),
              isAbsent,
              status: 'submitted',
              remarks: row.remarks || null,
              enteredBy: ctx.profileId,
            })
            .onConflictDoUpdate({
              target: [studentMarks.examinationSubjectId, studentMarks.studentId],
              set: {
                obtainedMarks: isAbsent || rawScore === null ? null : rawScore.toFixed(2),
                isAbsent,
                status: 'submitted',
                remarks: row.remarks || null,
                enteredBy: ctx.profileId,
                updatedAt: new Date(),
              },
            });
        }
      });

      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'SAVE_EXAM_MARKS',
        module: 'examinations',
        tableName: 'student_marks',
        recordId: req.params.id,
        newValues: { examinationSubjectId, count: (entries || []).length },
      });

      res.json({ ok: true });
    } catch (err: any) {
      if (String(err?.message || '').startsWith('INVALID_MARKS:')) {
        res.status(400).json({ error: `Marks must be between 0 and ${err.message.split(':')[1]}.` });
        return;
      }
      console.error('Save exam marks error:', err);
      res.status(500).json({ error: 'Unable to save examination marks.' });
    }
  },
);

examsLmsRouter.post(
  '/exams/:id/publish',
  requirePermission('exams.publish'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const requestedScaleId = req.body?.gradingScaleId ? String(req.body.gradingScaleId) : null;
      const targetClassId = req.body?.classId ? String(req.body.classId) : null;
      const preserveExistingRemarks = req.body?.preserveExistingRemarks !== false;

      const count = await db.transaction(async (tx) => {
        const [exam] = await tx
          .select()
          .from(examinations)
          .where(
            and(
              eq(examinations.id, req.params.id),
              eq(examinations.organizationId, ctx.organizationId),
              eq(examinations.campusId, ctx.activeCampusId),
            ),
          )
          .limit(1);
        if (!exam) throw new Error('NOT_FOUND');

        const [org] = await tx
          .select()
          .from(organizations)
          .where(eq(organizations.id, ctx.organizationId))
          .limit(1);

        const activeScaleId = requestedScaleId || exam.gradingScaleId;
        const scale =
          org?.gradingScales.find((g) => g.id === activeScaleId) ||
          org?.gradingScales.find((g) => g.isDefault) ||
          org?.gradingScales[0];

        if (requestedScaleId && requestedScaleId !== exam.gradingScaleId) {
          await tx
            .update(examinations)
            .set({ gradingScaleId: requestedScaleId })
            .where(eq(examinations.id, exam.id));
        }

        const resolveGradeRule = (pct: number): { grade: string; remarks: string } => {
          if (!scale || !scale.rules.length) {
            const g = pct >= 80 ? 'A' : pct >= 60 ? 'B' : pct >= 40 ? 'C' : 'F';
            return { grade: g, remarks: g === 'F' ? 'Needs academic support.' : 'Good academic progress.' };
          }
          const ordered = [...scale.rules].sort((a, b) => b.minPercentage - a.minPercentage);
          const hit =
            ordered.find((r) => pct >= r.minPercentage && pct <= r.maxPercentage) ||
            ordered.find((r) => pct >= r.minPercentage) ||
            ordered[ordered.length - 1];
          return { grade: hit.grade, remarks: hit.remarks || hit.grade };
        };

        const examSubs = await tx
          .select()
          .from(examinationSubjects)
          .where(eq(examinationSubjects.examinationId, exam.id));

        const allSubs = await tx
          .select()
          .from(subjects)
          .where(eq(subjects.organizationId, ctx.organizationId));
        const subMap = Object.fromEntries(allSubs.map((s) => [s.id, s]));

        const marks = await tx
          .select()
          .from(studentMarks)
          .where(eq(studentMarks.examinationId, exam.id));

        const existingReports = await tx
          .select()
          .from(reportCards)
          .where(eq(reportCards.examinationId, exam.id));
        const existingReportByStudent = Object.fromEntries(existingReports.map((r) => [r.studentId, r]));

        const allClassIds = Array.from(new Set(examSubs.map((s) => s.classId)));
        const classIds = targetClassId ? allClassIds.filter((id) => id === targetClassId) : allClassIds;
        let generated = 0;

        for (const clsId of classIds) {
          const clsExamSubs = examSubs.filter((s) => s.classId === clsId);
          const enrs = await tx
            .select()
            .from(studentEnrollments)
            .where(
              and(
                eq(studentEnrollments.organizationId, ctx.organizationId),
                eq(studentEnrollments.campusId, ctx.activeCampusId),
                eq(studentEnrollments.academicYearId, exam.academicYearId),
                eq(studentEnrollments.classId, clsId),
                eq(studentEnrollments.isCurrent, true),
              ),
            );

          const stuAggs = enrs.map((enr) => {
            let totalM = 0;
            let obtM = 0;
            const breakdown: ReportCardSubjectItem[] = [];
            for (const es of clsExamSubs) {
              const m = marks.find((mk) => mk.examinationSubjectId === es.id && mk.studentId === enr.studentId);
              const sub = subMap[es.subjectId];
              const max = Number(es.totalMarks);
              const pass = Number(es.passingMarks);
              const score = m && !m.isAbsent && m.obtainedMarks !== null ? Number(m.obtainedMarks) : 0;
              const isAbsent = Boolean(m?.isAbsent);
              totalM += max;
              obtM += score;
              const pct = max > 0 ? (score / max) * 100 : 0;
              breakdown.push({
                subjectId: es.subjectId,
                subjectName: sub?.name || 'Subject',
                subjectCode: sub?.code || 'SUB',
                totalMarks: max,
                passingMarks: pass,
                obtainedMarks: isAbsent ? null : score,
                isAbsent,
                grade: isAbsent ? 'AB' : resolveGradeRule(pct).grade,
                passed: !isAbsent && score >= pass,
              });
            }
            const overallPct = totalM > 0 ? Number(((obtM / totalM) * 100).toFixed(2)) : 0;
            const overallRule = resolveGradeRule(overallPct);
            return {
              enr,
              totalM,
              obtM,
              overallPct,
              grade: overallRule.grade,
              scaleRemark: overallRule.remarks,
              isPassed: breakdown.length > 0 && breakdown.every((b) => b.passed),
              breakdown,
            };
          });

          // Rank within class
          stuAggs.sort((a, b) => b.obtM - a.obtM);
          let classRank = 0;
          let prevScore = -1;
          for (let i = 0; i < stuAggs.length; i++) {
            const agg = stuAggs[i];
            if (agg.obtM !== prevScore) {
              classRank = i + 1;
              prevScore = agg.obtM;
            }
            const secPeers = stuAggs.filter((x) => x.enr.sectionId === agg.enr.sectionId);
            const secRank = secPeers.findIndex((x) => x.enr.studentId === agg.enr.studentId) + 1;
            const prevReport = existingReportByStudent[agg.enr.studentId];

            const defaultTeacherRemark =
              agg.overallPct >= 80
                ? `${agg.scaleRemark} — consistent performance across core subjects.`
                : agg.isPassed
                  ? `${agg.scaleRemark} — steady progress; encourage regular practice.`
                  : 'Needs extra academic support in weak subjects.';
            const defaultPrincipalRemark = agg.isPassed ? 'Promising term result.' : 'Parent-teacher conference recommended.';

            const nextTeacherRemarks =
              preserveExistingRemarks && prevReport?.teacherRemarks ? prevReport.teacherRemarks : defaultTeacherRemark;
            const nextPrincipalRemarks =
              preserveExistingRemarks && prevReport?.principalRemarks ? prevReport.principalRemarks : defaultPrincipalRemark;

            await tx
              .insert(reportCards)
              .values({
                organizationId: ctx.organizationId,
                campusId: ctx.activeCampusId,
                examinationId: exam.id,
                enrollmentId: agg.enr.id,
                studentId: agg.enr.studentId,
                totalMarks: agg.totalM.toFixed(2),
                obtainedMarks: agg.obtM.toFixed(2),
                percentage: agg.overallPct.toFixed(2),
                grade: agg.grade,
                isPassed: agg.isPassed,
                classPosition: classRank,
                sectionPosition: secRank,
                teacherRemarks: nextTeacherRemarks,
                principalRemarks: nextPrincipalRemarks,
                subjectBreakdown: agg.breakdown,
              })
              .onConflictDoUpdate({
                target: [reportCards.examinationId, reportCards.studentId],
                set: {
                  totalMarks: agg.totalM.toFixed(2),
                  obtainedMarks: agg.obtM.toFixed(2),
                  percentage: agg.overallPct.toFixed(2),
                  grade: agg.grade,
                  isPassed: agg.isPassed,
                  classPosition: classRank,
                  sectionPosition: secRank,
                  teacherRemarks: nextTeacherRemarks,
                  principalRemarks: nextPrincipalRemarks,
                  subjectBreakdown: agg.breakdown,
                  publishedAt: new Date(),
                },
              });
            generated++;
          }
        }

        await tx
          .update(studentMarks)
          .set({ status: 'published' })
          .where(eq(studentMarks.examinationId, exam.id));

        await tx
          .update(examinations)
          .set({ status: 'published', publishedAt: new Date(), publishedBy: ctx.profileId })
          .where(eq(examinations.id, exam.id));

        await tx.insert(notifications).values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          recipientLabel: 'All Exam Parents & Students',
          channel: 'in_app',
          deliveryStatus: 'delivered',
          eventCode: 'EXAM_PUBLISHED',
          title: `${exam.name} Results Published`,
          message: `${generated} report cards with class and section positions are now published.`,
        });

        return generated;
      });

      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'PUBLISH_EXAM_RESULTS',
        module: 'examinations',
        tableName: 'examinations',
        recordId: req.params.id,
        newValues: { reportCardsGenerated: count, gradingScaleId: requestedScaleId || undefined },
      });

      res.json({ ok: true, reportCardsGenerated: count });
    } catch (err: any) {
      if (err?.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Examination not found.' });
        return;
      }
      console.error('Publish exam error:', err);
      res.status(500).json({ error: 'Unable to publish examination results.' });
    }
  },
);

examsLmsRouter.get(
  '/exams/:id/report-cards',
  requirePermission('exams.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const classFilter = typeof req.query.classId === 'string' && req.query.classId ? req.query.classId : null;
      const sectionFilter = typeof req.query.sectionId === 'string' && req.query.sectionId ? req.query.sectionId : null;

      const [exam] = await db
        .select()
        .from(examinations)
        .where(
          and(
            eq(examinations.id, req.params.id),
            eq(examinations.organizationId, ctx.organizationId),
            eq(examinations.campusId, ctx.activeCampusId),
          ),
        )
        .limit(1);

      const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);
      const gradingScale =
        org?.gradingScales.find((g) => g.id === exam?.gradingScaleId) ||
        org?.gradingScales.find((g) => g.isDefault) ||
        org?.gradingScales[0] ||
        null;

      const rows = await db
        .select({
          reportCard: reportCards,
          student: students,
          enrollment: studentEnrollments,
        })
        .from(reportCards)
        .innerJoin(students, eq(reportCards.studentId, students.id))
        .innerJoin(studentEnrollments, eq(reportCards.enrollmentId, studentEnrollments.id))
        .where(
          and(
            eq(reportCards.examinationId, req.params.id),
            eq(reportCards.organizationId, ctx.organizationId),
            eq(reportCards.campusId, ctx.activeCampusId),
          ),
        )
        .orderBy(asc(reportCards.classPosition));

      const filteredRows = rows.filter((r) => {
        if (classFilter && r.enrollment.classId !== classFilter) return false;
        if (sectionFilter && r.enrollment.sectionId !== sectionFilter) return false;
        return true;
      });

      const attendanceMap = await computeStudentAttendanceSummaries({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        academicYearId: exam?.academicYearId || ctx.activeAcademicYearId,
        studentIds: filteredRows.map((r) => r.student.id),
      });

      res.json({
        exam: exam || null,
        gradingScale,
        reportCards: filteredRows.map((r) => ({
          ...r,
          attendanceSummary: attendanceMap[r.student.id] || {
            totalDays: 0,
            presentDays: 0,
            absentDays: 0,
            lateDays: 0,
            leaveDays: 0,
            halfDays: 0,
            attendanceRate: 100,
          },
        })),
      });
    } catch (err) {
      console.error('Get report cards error:', err);
      res.status(500).json({ error: 'Unable to load report cards.' });
    }
  },
);

examsLmsRouter.patch('/exams/:id/report-cards/:reportCardId', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    if (!hasPermission(ctx.permissions, 'exams.marks') && !hasPermission(ctx.permissions, 'exams.publish')) {
      res.status(403).json({ error: 'Forbidden: Missing permission to update report card remarks.' });
      return;
    }

    const [existing] = await db
      .select()
      .from(reportCards)
      .where(
        and(
          eq(reportCards.id, req.params.reportCardId),
          eq(reportCards.examinationId, req.params.id),
          eq(reportCards.organizationId, ctx.organizationId),
          eq(reportCards.campusId, ctx.activeCampusId),
        ),
      )
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: 'Report card not found.' });
      return;
    }

    const teacherRemarks =
      typeof req.body?.teacherRemarks === 'string' ? req.body.teacherRemarks.trim().slice(0, 600) : existing.teacherRemarks;
    const principalRemarks =
      typeof req.body?.principalRemarks === 'string'
        ? req.body.principalRemarks.trim().slice(0, 600)
        : existing.principalRemarks;

    const [updated] = await db
      .update(reportCards)
      .set({ teacherRemarks, principalRemarks })
      .where(eq(reportCards.id, existing.id))
      .returning();

    await writeAuditLog({
      organizationId: ctx.organizationId,
      campusId: ctx.activeCampusId,
      actorUserId: ctx.profileId,
      actorName: ctx.fullName,
      action: 'UPDATE_REPORT_CARD_REMARKS',
      module: 'examinations',
      tableName: 'report_cards',
      recordId: updated.id,
      previousValues: { teacherRemarks: existing.teacherRemarks, principalRemarks: existing.principalRemarks },
      newValues: { teacherRemarks, principalRemarks },
    });

    res.json({ ok: true, reportCard: updated });
  } catch (err) {
    console.error('Update report card remarks error:', err);
    res.status(500).json({ error: 'Unable to save report card remarks.' });
  }
});

examsLmsRouter.post('/exams/:id/report-cards/bulk-remarks', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    if (!hasPermission(ctx.permissions, 'exams.marks') && !hasPermission(ctx.permissions, 'exams.publish')) {
      res.status(403).json({ error: 'Forbidden: Missing permission to update report card remarks.' });
      return;
    }

    const updates = Array.isArray(req.body?.entries) ? req.body.entries : [];
    if (updates.length === 0) {
      res.status(400).json({ error: 'No report card remark entries supplied.' });
      return;
    }

    let savedCount = 0;
    await db.transaction(async (tx) => {
      for (const item of updates) {
        const rcId = String(item?.reportCardId || '');
        if (!rcId) continue;
        const teacherRemarks = typeof item?.teacherRemarks === 'string' ? item.teacherRemarks.trim().slice(0, 600) : null;
        const principalRemarks = typeof item?.principalRemarks === 'string' ? item.principalRemarks.trim().slice(0, 600) : null;
        const [updated] = await tx
          .update(reportCards)
          .set({
            ...(teacherRemarks !== null ? { teacherRemarks } : {}),
            ...(principalRemarks !== null ? { principalRemarks } : {}),
          })
          .where(
            and(
              eq(reportCards.id, rcId),
              eq(reportCards.examinationId, req.params.id),
              eq(reportCards.organizationId, ctx.organizationId),
              eq(reportCards.campusId, ctx.activeCampusId),
            ),
          )
          .returning({ id: reportCards.id });
        if (updated) savedCount++;
      }
    });

    await writeAuditLog({
      organizationId: ctx.organizationId,
      campusId: ctx.activeCampusId,
      actorUserId: ctx.profileId,
      actorName: ctx.fullName,
      action: 'BULK_UPDATE_REPORT_CARD_REMARKS',
      module: 'examinations',
      tableName: 'report_cards',
      recordId: req.params.id,
      newValues: { savedCount },
    });

    res.json({ ok: true, savedCount });
  } catch (err) {
    console.error('Bulk report card remarks error:', err);
    res.status(500).json({ error: 'Unable to save bulk report card remarks.' });
  }
});

// ============================================================================
// LMS: HOMEWORK, STUDY MATERIALS & AUTO-GRADED QUIZZES
// ============================================================================

examsLmsRouter.get('/lms/overview', requirePermission('lms.view'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const hw = await db
      .select()
      .from(assignments)
      .where(and(eq(assignments.organizationId, ctx.organizationId), eq(assignments.campusId, ctx.activeCampusId)))
      .orderBy(desc(assignments.createdAt));

    const subs = await db
      .select()
      .from(assignmentSubmissions)
      .where(eq(assignmentSubmissions.organizationId, ctx.organizationId));

    const materials = await db
      .select()
      .from(studyMaterials)
      .where(and(eq(studyMaterials.organizationId, ctx.organizationId), eq(studyMaterials.campusId, ctx.activeCampusId)))
      .orderBy(desc(studyMaterials.createdAt));

    const quizList = await db
      .select()
      .from(quizzes)
      .where(and(eq(quizzes.organizationId, ctx.organizationId), eq(quizzes.campusId, ctx.activeCampusId)))
      .orderBy(desc(quizzes.createdAt));

    const attempts = await db
      .select()
      .from(quizAttempts)
      .where(eq(quizAttempts.organizationId, ctx.organizationId));

    res.json({ assignments: hw, submissions: subs, materials, quizzes: quizList, quizAttempts: attempts });
  } catch (err) {
    console.error('LMS overview error:', err);
    res.status(500).json({ error: 'Unable to load LMS workspace.' });
  }
});

examsLmsRouter.post('/lms/assignments', requirePermission('lms.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const b = req.body;
    const [created] = await db
      .insert(assignments)
      .values({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        academicYearId: ctx.activeAcademicYearId,
        sectionId: String(b.sectionId),
        subjectId: String(b.subjectId),
        teacherId: String(b.teacherId || ctx.linkedEmployeeId),
        title: String(b.title).trim(),
        instructions: b.instructions || null,
        maxMarks: Number(b.maxMarks || 10).toFixed(2),
        dueAt: new Date(b.dueAt || Date.now() + 3 * 86400000),
      })
      .returning();
    res.status(201).json({ assignment: created });
  } catch (err) {
    console.error('Create assignment error:', err);
    res.status(500).json({ error: 'Unable to publish assignment.' });
  }
});

// Homework and quizzes are only ever submitted as oneself; no staff screen submits for a student.
function submittingStudentId(req: ErpRequest, res: Response, action: string): string | null {
  const own = req.ctx!.linkedStudentId;
  if (req.body.studentId && req.body.studentId !== own) {
    res.status(403).json({ error: `Forbidden: You can only ${action} as yourself.` });
    return null;
  }
  if (!own) res.status(400).json({ error: `Student identity required to ${action}.` });
  return own;
}

examsLmsRouter.post('/lms/assignments/:id/submit', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const studentId = submittingStudentId(req, res, 'submit assignment');
    if (!studentId) return;
    const [assignment] = await db
      .select({ id: assignments.id })
      .from(assignments)
      .where(and(eq(assignments.id, req.params.id), eq(assignments.organizationId, ctx.organizationId)))
      .limit(1);
    if (!assignment) {
      res.status(404).json({ error: 'Assignment not found.' });
      return;
    }
    const [sub] = await db
      .insert(assignmentSubmissions)
      .values({
        organizationId: ctx.organizationId,
        assignmentId: req.params.id,
        studentId,
        submissionText: String(req.body.submissionText || ''),
        attachmentUrl: req.body.attachmentUrl || null,
      })
      .onConflictDoUpdate({
        target: [assignmentSubmissions.assignmentId, assignmentSubmissions.studentId],
        set: {
          submissionText: String(req.body.submissionText || ''),
          attachmentUrl: req.body.attachmentUrl || null,
          submittedAt: new Date(),
        },
      })
      .returning();
    res.status(201).json({ submission: sub });
  } catch (err) {
    console.error('Submit assignment error:', err);
    res.status(500).json({ error: 'Unable to submit homework.' });
  }
});

examsLmsRouter.patch('/lms/submissions/:id/grade', requirePermission('lms.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const [updated] = await db
      .update(assignmentSubmissions)
      .set({
        marksAwarded: Number(req.body.marksAwarded || 0).toFixed(2),
        teacherFeedback: req.body.teacherFeedback || null,
      })
      .where(and(eq(assignmentSubmissions.id, req.params.id), eq(assignmentSubmissions.organizationId, ctx.organizationId)))
      .returning();
    res.json({ submission: updated });
  } catch (err) {
    console.error('Grade submission error:', err);
    res.status(500).json({ error: 'Unable to grade submission.' });
  }
});

const MATERIALS_ROOT = path.resolve(process.cwd(), 'uploads', 'study-materials');
const MAX_MATERIAL_BYTES = 10 * 1024 * 1024;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ALLOWED_MATERIAL_TYPES: Record<string, { ext: string; label: string; mime: string }> = {
  '.pdf': { ext: '.pdf', label: 'PDF', mime: 'application/pdf' },
  '.doc': { ext: '.doc', label: 'DOC', mime: 'application/msword' },
  '.docx': {
    ext: '.docx',
    label: 'DOCX',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
  '.ppt': { ext: '.ppt', label: 'PPT', mime: 'application/vnd.ms-powerpoint' },
  '.pptx': {
    ext: '.pptx',
    label: 'PPTX',
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  },
  '.xls': { ext: '.xls', label: 'XLS', mime: 'application/vnd.ms-excel' },
  '.xlsx': {
    ext: '.xlsx',
    label: 'XLSX',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  },
  '.csv': { ext: '.csv', label: 'CSV', mime: 'text/csv; charset=utf-8' },
  '.txt': { ext: '.txt', label: 'TXT', mime: 'text/plain; charset=utf-8' },
  '.png': { ext: '.png', label: 'PNG', mime: 'image/png' },
  '.jpg': { ext: '.jpg', label: 'JPG', mime: 'image/jpeg' },
  '.jpeg': { ext: '.jpg', label: 'JPG', mime: 'image/jpeg' },
  '.webp': { ext: '.webp', label: 'WEBP', mime: 'image/webp' },
  '.zip': { ext: '.zip', label: 'ZIP', mime: 'application/zip' },
};

examsLmsRouter.post('/lms/materials', requirePermission('lms.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const b = req.body || {};
    const title = String(b.title || '').trim();
    if (!title || !b.classId || !b.subjectId) {
      res.status(400).json({ error: 'Class, subject, and material title are required.' });
      return;
    }

    const rawBase64 = typeof b.fileDataBase64 === 'string' ? b.fileDataBase64.trim() : '';

    if (rawBase64) {
      if (process.env.VERCEL) {
        // Serverless disks are read-only/ephemeral and request bodies are capped at 4.5 MB.
        res.status(501).json({ error: 'File upload is not available on this host. Paste a link to the file instead.' });
        return;
      }
      const originalName = path.basename(String(b.fileName || 'material.pdf'));
      const rawExt = path.extname(originalName).toLowerCase();
      const spec = ALLOWED_MATERIAL_TYPES[rawExt];
      if (!spec) {
        res.status(400).json({
          error: 'Unsupported file type. Allowed formats: PDF, DOC/DOCX, PPT/PPTX, XLS/XLSX, CSV, TXT, PNG, JPG, WEBP, ZIP.',
        });
        return;
      }

      const b64Payload = rawBase64.includes(',') ? rawBase64.slice(rawBase64.indexOf(',') + 1) : rawBase64;
      const fileBuffer = Buffer.from(b64Payload, 'base64');
      if (fileBuffer.length === 0 || fileBuffer.length > MAX_MATERIAL_BYTES) {
        res.status(400).json({ error: 'File must be non-empty and at most 10 MB.' });
        return;
      }

      const materialId = crypto.randomUUID();
      const diskName = `${materialId}${spec.ext}`;
      const targetPath = path.resolve(MATERIALS_ROOT, diskName);
      if (!targetPath.startsWith(MATERIALS_ROOT + path.sep)) {
        res.status(400).json({ error: 'Invalid file destination.' });
        return;
      }

      await fs.promises.mkdir(MATERIALS_ROOT, { recursive: true });
      await fs.promises.writeFile(targetPath, fileBuffer);

      const safeDisplayName = originalName.replace(/[^a-zA-Z0-9._ -]+/g, '_').slice(0, 120);
      const [created] = await db
        .insert(studyMaterials)
        .values({
          id: materialId,
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          classId: String(b.classId),
          subjectId: String(b.subjectId),
          title,
          description: b.description ? String(b.description).trim() : safeDisplayName,
          fileUrl: `/api/lms/materials/${materialId}/download`,
          fileType: spec.label,
          uploadedBy: ctx.profileId,
        })
        .returning();

      res.status(201).json({ material: created });
      return;
    }

    const rawUrl = String(b.fileUrl || '').trim();
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      res.status(400).json({ error: 'Select a file from your computer or provide a valid http/https URL.' });
      return;
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      res.status(400).json({ error: 'Only http:// or https:// resource URLs are allowed.' });
      return;
    }

    const [created] = await db
      .insert(studyMaterials)
      .values({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        classId: String(b.classId),
        subjectId: String(b.subjectId),
        title,
        description: b.description || null,
        fileUrl: parsedUrl.toString(),
        fileType: String(b.fileType || 'PDF').slice(0, 16).toUpperCase(),
        uploadedBy: ctx.profileId,
      })
      .returning();
    res.status(201).json({ material: created });
  } catch (err) {
    console.error('Upload study material error:', err);
    res.status(500).json({ error: 'Unable to publish study material.' });
  }
});

examsLmsRouter.get('/lms/materials/:id/download', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    if (
      !hasPermission(ctx.permissions, 'lms.view') &&
      !hasPermission(ctx.permissions, 'student_portal.view') &&
      !hasPermission(ctx.permissions, 'parent_portal.view')
    ) {
      res.status(403).json({ error: 'Forbidden: Missing permission to access study materials.' });
      return;
    }

    const materialId = String(req.params.id || '');
    if (!UUID_REGEX.test(materialId)) {
      res.status(400).json({ error: 'Invalid study material reference.' });
      return;
    }

    const [material] = await db
      .select()
      .from(studyMaterials)
      .where(and(eq(studyMaterials.id, materialId), eq(studyMaterials.organizationId, ctx.organizationId)))
      .limit(1);

    if (!material) {
      res.status(404).json({ error: 'Study material not found.' });
      return;
    }

    const extKey = `.${String(material.fileType || '').toLowerCase()}`;
    const spec = ALLOWED_MATERIAL_TYPES[extKey];
    if (!spec) {
      res.status(404).json({ error: 'Uploaded file format is unavailable.' });
      return;
    }

    const diskPath = path.resolve(MATERIALS_ROOT, `${material.id}${spec.ext}`);
    if (!diskPath.startsWith(MATERIALS_ROOT + path.sep) || !fs.existsSync(diskPath)) {
      res.status(404).json({ error: 'Uploaded file was not found on storage.' });
      return;
    }

    const baseName = (material.description || material.title || 'study-material')
      .replace(/[^a-zA-Z0-9._ -]+/g, '_')
      .replace(/\s+/g, '_')
      .slice(0, 96);
    const downloadName = baseName.toLowerCase().endsWith(spec.ext) ? baseName : `${baseName}${spec.ext}`;

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', spec.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
    res.sendFile(diskPath);
  } catch (err) {
    console.error('Download study material error:', err);
    res.status(500).json({ error: 'Unable to download study material.' });
  }
});

examsLmsRouter.post('/lms/quizzes', requirePermission('lms.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const b = req.body;
    const [created] = await db
      .insert(quizzes)
      .values({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        sectionId: String(b.sectionId),
        subjectId: String(b.subjectId),
        teacherId: String(b.teacherId || ctx.linkedEmployeeId),
        title: String(b.title).trim(),
        timeLimitMinutes: Number(b.timeLimitMinutes || 20),
        questions: Array.isArray(b.questions) ? b.questions : [],
      })
      .returning();
    res.status(201).json({ quiz: created });
  } catch (err) {
    console.error('Create quiz error:', err);
    res.status(500).json({ error: 'Unable to create quiz.' });
  }
});

examsLmsRouter.post('/lms/quizzes/:id/attempt', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const studentId = submittingStudentId(req, res, 'attempt quiz');
    if (!studentId) return;
    const [quiz] = await db
      .select()
      .from(quizzes)
      .where(and(eq(quizzes.id, req.params.id), eq(quizzes.organizationId, ctx.organizationId)))
      .limit(1);
    if (!quiz) {
      res.status(404).json({ error: 'Quiz not found.' });
      return;
    }

    const answers: Record<string, number> = req.body.answers || {};
    let score = 0;
    for (const q of quiz.questions) {
      if (answers[q.id] === q.correctOptionIndex) {
        score += Number(q.marks || 1);
      }
    }

    const [attempt] = await db
      .insert(quizAttempts)
      .values({
        organizationId: ctx.organizationId,
        quizId: quiz.id,
        studentId,
        answers,
        score: score.toFixed(2),
      })
      .onConflictDoUpdate({
        target: [quizAttempts.quizId, quizAttempts.studentId],
        set: { answers, score: score.toFixed(2), submittedAt: new Date() },
      })
      .returning();

    res.status(201).json({ attempt });
  } catch (err) {
    console.error('Quiz attempt error:', err);
    res.status(500).json({ error: 'Unable to submit quiz attempt.' });
  }
});
