import { Router, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { eq, ne, and, desc, asc, inArray, lte, notInArray } from 'drizzle-orm';
import { todayPK } from '../../lib/today.ts';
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
  teacherAssignments,
  sections,
  type GradingScaleConfig,
  type GradingRuleItem,
} from '../../db/schema.ts';
import { type ErpRequest, type ErpUserContext, hasPermission, requirePermission } from '../rbac.ts';
import { writeAuditLog } from '../audit.ts';
import { checkIds, isoDate, Refused, sendError, UUID } from '../guard.ts';
import { buildReportCards } from '../results.ts';
import { campusSection, teacherSections } from '../scope.ts';
import { attendanceRate } from '../../lib/attendanceRate.ts';

export const examsLmsRouter = Router();
checkIds(examsLmsRouter, 'id', 'reportCardId');

/** The exam, if it belongs to the campus the user is working on. */
async function campusExam(ctx: ErpUserContext, id: string) {
  const [exam] = await db
    .select()
    .from(examinations)
    .where(and(eq(examinations.id, id), eq(examinations.organizationId, ctx.organizationId), eq(examinations.campusId, ctx.activeCampusId)));
  if (!exam) throw new Refused(404, 'Examination not found.');
  return exam;
}

async function examPaper(ctx: ErpUserContext, examId: string, paperId: unknown) {
  const exam = await campusExam(ctx, examId);
  const [paper] = UUID.test(String(paperId))
    ? await db.select().from(examinationSubjects).where(and(eq(examinationSubjects.id, String(paperId)), eq(examinationSubjects.examinationId, exam.id)))
    : [];
  if (!paper) throw new Refused(404, 'Exam paper not found.');
  return { exam, paper };
}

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
        lte(studentAttendance.attendanceDate, todayPK()),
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
      e.attendanceRate = attendanceRate(e.presentDays + e.lateDays + e.halfDays * 0.5, e.totalDays)!;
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
      const startDate = isoDate(b.startDate);
      const endDate = isoDate(b.endDate);
      if (!String(b.name || '').trim() || !startDate || !endDate || endDate < startDate) {
        res.status(400).json({ error: 'Exam name, a start date, and an end date that is not before it are required.' });
        return;
      }
      const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);
      const scales = org?.gradingScales ?? [];
      const scale = scales.find((g) => g.id === b.gradingScaleId) ?? scales.find((g) => g.isDefault) ?? scales[0];
      const [created] = await db
        .insert(examinations)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          academicYearId: ctx.activeAcademicYearId,
          gradingScaleId: scale?.id ?? 'scale-bise',
          name: String(b.name).trim(),
          examType: String(b.examType || 'term'),
          startDate,
          endDate,
          status: b.status === 'draft' || b.status === 'scheduled' ? b.status : 'marks_entry',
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

examsLmsRouter.post('/exams/:id/subjects', requirePermission('exams.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const b = req.body ?? {};
    const exam = await campusExam(ctx, String(req.params.id));
    if (!b.classId || !b.subjectId) throw new Refused(400, 'Class and subject are required.');
    const total = Number(b.totalMarks ?? 100);
    const passing = Number(b.passingMarks ?? 33);
    if (!(passing > 0 && passing <= total && total < 10_000)) throw new Refused(400, 'Passing marks must be above 0 and not more than the total marks.');
    const [created] = await db
      .insert(examinationSubjects)
      .values({
        organizationId: ctx.organizationId,
        examinationId: exam.id,
        classId: String(b.classId),
        subjectId: String(b.subjectId),
        totalMarks: total.toFixed(2),
        passingMarks: passing.toFixed(2),
        examDate: isoDate(b.examDate),
        startTime: b.startTime || null,
        endTime: b.endTime || null,
        roomName: b.roomName || null,
      })
      .returning();
    res.status(201).json({ examinationSubject: created });
  } catch (err) {
    sendError(res, err, 'Add exam subject error', 'Unable to add the paper.', 'Subject is already scheduled for this class in this exam.');
  }
});

examsLmsRouter.get(
  '/exams/:id/marks',
  requirePermission('exams.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const { exam, paper: examSub } = await examPaper(ctx, String(req.params.id), req.query.examinationSubjectId);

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
            eq(studentEnrollments.academicYearId, exam.academicYearId),
            eq(studentEnrollments.classId, examSub.classId),
            notInArray(studentEnrollments.status, ['transferred', 'withdrawn']),
          ),
        )
        .orderBy(asc(studentEnrollments.sectionId), asc(studentEnrollments.rollNumber));

      const marks = await db
        .select()
        .from(studentMarks)
        .where(eq(studentMarks.examinationSubjectId, examSub.id));
      // The sheet is saved as a whole, so a teacher gets only the sections they may enter marks for.
      const own = await teacherSections(ctx);

      const marksMap = Object.fromEntries(marks.map((m) => [m.studentId, m]));

      res.json({
        examSubject: examSub,
        students: enrs.filter((e) => !own || own.has(e.enrollment.sectionId)).map((e) => ({
          studentId: e.student.id,
          enrollmentId: e.enrollment.id,
          sectionId: e.enrollment.sectionId,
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
      sendError(res, err, 'Fetch exam marks error', 'Unable to fetch marks sheet.');
    }
  },
);

examsLmsRouter.post(
  '/exams/:id/marks/bulk',
  requirePermission('exams.marks'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const { exam, paper } = await examPaper(ctx, String(req.params.id), req.body?.examinationSubjectId);
      const entries: any[] = Array.isArray(req.body?.entries) ? req.body.entries : [];
      if (!entries.length) throw new Refused(400, 'There are no marks to save.');

      const ids = [...new Set(entries.map((e) => String(e?.studentId)))];
      const enrolled = await db
        .select()
        .from(studentEnrollments)
        .where(
          and(
            eq(studentEnrollments.campusId, ctx.activeCampusId),
            eq(studentEnrollments.academicYearId, exam.academicYearId),
            eq(studentEnrollments.classId, paper.classId),
            inArray(studentEnrollments.studentId, ids),
          ),
        );
      if (enrolled.length !== ids.length) throw new Refused(400, 'Some students are not in the class of this paper. Reload the marks sheet.');
      const own = await teacherSections(ctx);
      if (own && enrolled.some((e) => !own.has(e.sectionId))) throw new Refused(403, 'You can only enter marks for your own sections.');
      const enrolmentOf = new Map(enrolled.map((e) => [e.studentId, e.id]));

      const maxAllowed = Number(paper.totalMarks);
      const rows = entries.map((row) => {
        const isAbsent = Boolean(row.isAbsent);
        const blank = row.obtainedMarks === '' || row.obtainedMarks === null || row.obtainedMarks === undefined;
        const score = isAbsent || blank ? null : Number(row.obtainedMarks);
        if (score !== null && !(score >= 0 && score <= maxAllowed)) throw new Refused(400, `Marks must be between 0 and ${maxAllowed}.`);
        return { studentId: String(row.studentId), obtainedMarks: score === null ? null : score.toFixed(2), isAbsent, remarks: row.remarks ? String(row.remarks).slice(0, 600) : null };
      });

      await db.transaction(async (tx) => {
        for (const { studentId, ...mark } of rows) {
          const set = { ...mark, status: 'submitted', enteredBy: ctx.profileId, updatedAt: new Date() };
          await tx
            .insert(studentMarks)
            .values({
              organizationId: ctx.organizationId,
              campusId: ctx.activeCampusId,
              examinationId: exam.id,
              examinationSubjectId: paper.id,
              enrollmentId: enrolmentOf.get(studentId)!,
              studentId,
              ...set,
            })
            .onConflictDoUpdate({ target: [studentMarks.examinationSubjectId, studentMarks.studentId], set });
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
        recordId: exam.id,
        newValues: { examinationSubjectId: paper.id, count: rows.length },
      });

      res.json({ ok: true });
    } catch (err) {
      sendError(res, err, 'Save exam marks error', 'Unable to save examination marks.');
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
              eq(examinations.id, String(req.params.id)),
              eq(examinations.organizationId, ctx.organizationId),
              eq(examinations.campusId, ctx.activeCampusId),
            ),
          )
          .for('update');
        if (!exam) throw new Refused(404, 'Examination not found.');

        if (requestedScaleId && requestedScaleId !== exam.gradingScaleId) {
          await tx.update(examinations).set({ gradingScaleId: requestedScaleId }).where(eq(examinations.id, exam.id));
          exam.gradingScaleId = requestedScaleId;
        }

        const papers = await tx.select({ classId: examinationSubjects.classId }).from(examinationSubjects).where(eq(examinationSubjects.examinationId, exam.id));
        const classIds = [...new Set(papers.map((p) => p.classId))].filter((id) => !targetClassId || id === targetClassId);
        if (!classIds.length) throw new Refused(409, 'Add the exam papers before publishing results.');

        const before = await tx
          .selectDistinct({ classId: studentEnrollments.classId })
          .from(reportCards)
          .innerJoin(studentEnrollments, eq(studentEnrollments.id, reportCards.enrollmentId))
          .where(eq(reportCards.examinationId, exam.id));
        const generated = await buildReportCards(tx, exam, classIds, preserveExistingRemarks);
        if (!generated) throw new Refused(409, 'There are no students in these classes to publish results for.');

        await tx
          .update(examinations)
          .set({ status: 'published', publishedAt: new Date(), publishedBy: ctx.profileId })
          .where(eq(examinations.id, exam.id));

        // Publishing again after a fix is not news.
        if (classIds.some((id) => !before.some((b) => b.classId === id))) {
          await tx.insert(notifications).values({
            organizationId: ctx.organizationId,
            campusId: ctx.activeCampusId,
            recipientLabel: 'All Exam Parents & Students',
            channel: 'in_app',
            deliveryStatus: 'delivered',
            eventCode: 'EXAM_PUBLISHED',
            title: `${exam.name} Results Published`,
            message: `${exam.name} report cards with class and section positions are now available.`,
          });
        }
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
        recordId: String(req.params.id),
        newValues: { reportCardsGenerated: count, gradingScaleId: requestedScaleId || undefined },
      });

      res.json({ ok: true, reportCardsGenerated: count });
    } catch (err) {
      sendError(res, err, 'Publish exam error', 'Unable to publish examination results.');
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

/** Only the remark fields that were sent, and only those this user may write. */
function remarkChanges(ctx: ErpUserContext, body: any): { teacherRemarks?: string; principalRemarks?: string } {
  const set: { teacherRemarks?: string; principalRemarks?: string } = {};
  for (const [field, permission] of [['teacherRemarks', 'exams.marks'], ['principalRemarks', 'exams.publish']] as const) {
    if (typeof body?.[field] !== 'string') continue;
    if (!hasPermission(ctx.permissions, permission)) throw new Refused(403, `Forbidden: Missing permission (${permission})`);
    set[field] = body[field].trim().slice(0, 600);
  }
  return set;
}

async function saveRemarks(ctx: ErpUserContext, examId: string, entries: any[]) {
  const changes = entries.map((e) => ({ id: String(e?.reportCardId || ''), set: remarkChanges(ctx, e) })).filter((c) => Object.keys(c.set).length);
  if (!changes.length) throw new Refused(400, 'No remarks were changed.');
  if (!changes.every((c) => UUID.test(c.id))) throw new Refused(404, 'Report card not found.');
  const cards = await db
    .select({ card: reportCards, sectionId: studentEnrollments.sectionId })
    .from(reportCards)
    .innerJoin(studentEnrollments, eq(studentEnrollments.id, reportCards.enrollmentId))
    .where(
      and(
        inArray(reportCards.id, changes.map((c) => c.id)),
        eq(reportCards.examinationId, examId),
        eq(reportCards.organizationId, ctx.organizationId),
        eq(reportCards.campusId, ctx.activeCampusId),
      ),
    );
  if (cards.length !== new Set(changes.map((c) => c.id)).size) throw new Refused(404, 'Report card not found.');
  const own = await teacherSections(ctx);
  if (own && cards.some((c) => !own.has(c.sectionId))) throw new Refused(403, 'You can only write remarks for your own sections.');
  const updated = await db.transaction(async (tx) => {
    const rows: (typeof reportCards.$inferSelect)[] = [];
    for (const c of changes) rows.push(...(await tx.update(reportCards).set(c.set).where(eq(reportCards.id, c.id)).returning()));
    return rows;
  });
  await writeAuditLog({
    organizationId: ctx.organizationId,
    campusId: ctx.activeCampusId,
    actorUserId: ctx.profileId,
    actorName: ctx.fullName,
    action: 'UPDATE_REPORT_CARD_REMARKS',
    module: 'examinations',
    tableName: 'report_cards',
    recordId: changes.length === 1 ? changes[0].id : examId,
    previousValues: { remarks: cards.map(({ card }) => ({ id: card.id, teacherRemarks: card.teacherRemarks, principalRemarks: card.principalRemarks })) },
    newValues: { remarks: changes },
  });
  return updated;
}

examsLmsRouter.patch('/exams/:id/report-cards/:reportCardId', async (req: ErpRequest, res) => {
  try {
    const [reportCard] = await saveRemarks(req.ctx!, String(req.params.id), [{ ...req.body, reportCardId: req.params.reportCardId }]);
    res.json({ ok: true, reportCard });
  } catch (err) {
    sendError(res, err, 'Update report card remarks error', 'Unable to save report card remarks.');
  }
});

examsLmsRouter.post('/exams/:id/report-cards/bulk-remarks', async (req: ErpRequest, res) => {
  try {
    const updated = await saveRemarks(req.ctx!, String(req.params.id), Array.isArray(req.body?.entries) ? req.body.entries : []);
    res.json({ ok: true, savedCount: updated.length });
  } catch (err) {
    sendError(res, err, 'Bulk report card remarks error', 'Unable to save bulk report card remarks.');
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
      .where(
        and(
          eq(assignments.organizationId, ctx.organizationId),
          eq(assignments.campusId, ctx.activeCampusId),
          eq(assignments.academicYearId, ctx.activeAcademicYearId),
        ),
      )
      .orderBy(desc(assignments.createdAt));

    const subs = hw.length
      ? await db.select().from(assignmentSubmissions).where(inArray(assignmentSubmissions.assignmentId, hw.map((h) => h.id)))
      : [];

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

    const attempts = quizList.length
      ? await db.select().from(quizAttempts).where(inArray(quizAttempts.quizId, quizList.map((q) => q.id)))
      : [];

    const own = await teacherSections(ctx);
    // Null: may set work for any section.
    res.json({ assignments: hw, submissions: subs, materials, quizzes: quizList, quizAttempts: attempts, ownSectionIds: own && [...own] });
  } catch (err) {
    console.error('LMS overview error:', err);
    res.status(500).json({ error: 'Unable to load LMS workspace.' });
  }
});

/** The section, subject and teacher a piece of homework or a quiz belongs to. */
async function lmsOwner(ctx: ErpUserContext, b: any) {
  const section = await campusSection(db, ctx.organizationId, ctx.activeCampusId, b?.sectionId);
  const subjectId = String(b?.subjectId || '');
  if (!subjectId) throw new Refused(400, 'Choose a subject.');
  const own = await teacherSections(ctx);
  if (own && !own.has(section.id)) throw new Refused(403, 'You can only set work for your own sections.');
  const title = String(b?.title || '').trim().slice(0, 200);
  if (!title) throw new Refused(400, 'A title is required.');
  let teacherId = own ? ctx.linkedEmployeeId : String(b?.teacherId || '') || ctx.linkedEmployeeId;
  if (!teacherId) {
    const [assigned] = await db
      .select({ id: teacherAssignments.teacherId })
      .from(teacherAssignments)
      .where(
        and(
          eq(teacherAssignments.sectionId, section.id),
          eq(teacherAssignments.subjectId, subjectId),
          eq(teacherAssignments.academicYearId, ctx.activeAcademicYearId),
        ),
      )
      .limit(1);
    teacherId = assigned?.id ?? null;
  }
  if (!teacherId) throw new Refused(400, 'No teacher is assigned to this section and subject. Assign one in Academics first.');
  return { sectionId: section.id, subjectId, teacherId, title };
}

examsLmsRouter.post('/lms/assignments', requirePermission('lms.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const b = req.body ?? {};
    const owner = await lmsOwner(ctx, b);
    const maxMarks = Number(b.maxMarks ?? 10);
    if (!(maxMarks > 0 && maxMarks < 10_000)) throw new Refused(400, 'Total marks must be above 0.');
    // A date without a time means the end of that day in Pakistan.
    const plainDate = /^\d{4}-\d{2}-\d{2}$/.test(String(b.dueAt));
    const dueAt = new Date(b.dueAt ? (plainDate ? `${b.dueAt}T23:59:59+05:00` : b.dueAt) : Date.now() + 3 * 86400000);
    if (Number.isNaN(dueAt.getTime()) || dueAt.getTime() < Date.now()) throw new Refused(400, 'Choose a due date that has not passed.');
    const [created] = await db
      .insert(assignments)
      .values({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        academicYearId: ctx.activeAcademicYearId,
        ...owner,
        instructions: b.instructions || null,
        maxMarks: maxMarks.toFixed(2),
        dueAt,
      })
      .returning();
    res.status(201).json({ assignment: created });
  } catch (err) {
    sendError(res, err, 'Create assignment error', 'Unable to publish assignment.');
  }
});

// Most homework is handwritten, so the teacher only announces it: the section's students and their parents get a notice.
examsLmsRouter.post('/lms/homework-notice', requirePermission('lms.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const owner = await lmsOwner(ctx, req.body);
    const details = String(req.body?.details || '').trim().slice(0, 1000);
    const due = req.body?.dueDate ? isoDate(req.body.dueDate) : null;
    if (req.body?.dueDate && !due) throw new Refused(400, 'Choose a valid due date.');
    const [subject] = await db.select({ name: subjects.name }).from(subjects).where(eq(subjects.id, owner.subjectId));
    const kids = await db
      .select({ no: students.admissionNumber })
      .from(studentEnrollments)
      .innerJoin(students, eq(students.id, studentEnrollments.studentId))
      .where(and(eq(studentEnrollments.sectionId, owner.sectionId), eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId), eq(studentEnrollments.isCurrent, true), eq(students.status, 'active')));
    // A label naming "(admission number)" is how a notice reaches just those families.
    const noticeGroup = crypto.randomUUID();
    const notice = {
      noticeGroup,
      organizationId: ctx.organizationId,
      campusId: ctx.activeCampusId,
      channel: 'in_app',
      deliveryStatus: 'delivered',
      eventCode: 'HOMEWORK_NOTICE',
      title: `Homework: ${subject?.name ?? 'Subject'} - ${owner.title}`,
      message: [details, due && `Due ${due}.`].filter(Boolean).join(' ') || 'Check your notebook for today\'s homework.',
    };
    // The second row is the sender's own copy: teachers only see notices addressed to them or to their audience.
    const [created] = await db
      .insert(notifications)
      .values([
        { ...notice, recipientLabel: `Homework ${kids.map((k) => `(${k.no})`).join(' ')}` },
        { ...notice, recipientProfileId: ctx.profileId, pushedAt: new Date(), recipientLabel: 'Homework you announced', title: `Sent: ${notice.title}` },
      ])
      .returning();
    res.status(201).json({ notice: created, notified: kids.length });
  } catch (err) {
    sendError(res, err, 'Homework notice error', 'Unable to send the homework notice.');
  }
});

/** The sender's own copy of a homework notice, which is what they edit or delete; the families' copy shares its group. */
async function ownHomeworkNotice(ctx: ErpUserContext, id: string) {
  const [mine] = await db
    .select()
    .from(notifications)
    .where(and(eq(notifications.id, id), eq(notifications.organizationId, ctx.organizationId), eq(notifications.eventCode, 'HOMEWORK_NOTICE'), eq(notifications.recipientProfileId, ctx.profileId)));
  if (!mine?.noticeGroup) throw new Refused(404, 'Homework notice not found.');
  return mine;
}

examsLmsRouter.patch('/lms/homework-notice/:id', requirePermission('lms.manage'), async (req: ErpRequest, res) => {
  try {
    const mine = await ownHomeworkNotice(req.ctx!, String(req.params.id));
    const title = String(req.body?.title || '').trim().slice(0, 200);
    const message = String(req.body?.message || '').trim().slice(0, 1200);
    if (!title || !message) throw new Refused(400, 'A title and a message are required.');
    const group = and(eq(notifications.noticeGroup, mine.noticeGroup!), eq(notifications.organizationId, mine.organizationId));
    await db.update(notifications).set({ title, message }).where(and(group, ne(notifications.id, mine.id)));
    await db.update(notifications).set({ title: `Sent: ${title}`, message }).where(eq(notifications.id, mine.id));
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err, 'Edit homework notice error', 'Unable to edit the homework notice.');
  }
});

examsLmsRouter.delete('/lms/homework-notice/:id', requirePermission('lms.manage'), async (req: ErpRequest, res) => {
  try {
    const mine = await ownHomeworkNotice(req.ctx!, String(req.params.id));
    await db.delete(notifications).where(and(eq(notifications.noticeGroup, mine.noticeGroup!), eq(notifications.organizationId, mine.organizationId)));
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err, 'Delete homework notice error', 'Unable to delete the homework notice.');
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

async function requireInSection(ctx: ErpUserContext, studentId: string, sectionId: string, what: string): Promise<void> {
  const [enr] = await db
    .select({ id: studentEnrollments.id })
    .from(studentEnrollments)
    .where(
      and(
        eq(studentEnrollments.studentId, studentId),
        eq(studentEnrollments.sectionId, sectionId),
        eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId),
        eq(studentEnrollments.isCurrent, true),
      ),
    )
    .limit(1);
  if (!enr) throw new Refused(403, `This ${what} is for another section.`);
}

examsLmsRouter.post('/lms/assignments/:id/submit', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const studentId = submittingStudentId(req, res, 'submit assignment');
    if (!studentId) return;
    const [assignment] = await db
      .select()
      .from(assignments)
      .where(and(eq(assignments.id, String(req.params.id)), eq(assignments.organizationId, ctx.organizationId)))
      .limit(1);
    if (!assignment) throw new Refused(404, 'Assignment not found.');
    await requireInSection(ctx, studentId, assignment.sectionId, 'homework');
    const submissionText = String(req.body?.submissionText || '').trim();
    const attachmentUrl = req.body?.attachmentUrl ? String(req.body.attachmentUrl) : null;
    if (!submissionText && !attachmentUrl) throw new Refused(400, 'Write your answer before submitting.');
    if (attachmentUrl && !/^https?:\/\//i.test(attachmentUrl)) throw new Refused(400, 'The attachment must be a web link.');
    const [sub] = await db
      .insert(assignmentSubmissions)
      .values({ organizationId: ctx.organizationId, assignmentId: assignment.id, studentId, submissionText, attachmentUrl })
      .onConflictDoNothing()
      .returning();
    if (!sub) throw new Refused(409, 'You have already submitted this homework.');
    res.status(201).json({ submission: sub });
  } catch (err) {
    sendError(res, err, 'Submit assignment error', 'Unable to submit homework.');
  }
});

examsLmsRouter.patch('/lms/submissions/:id/grade', requirePermission('lms.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const [row] = await db
      .select({ id: assignmentSubmissions.id, maxMarks: assignments.maxMarks, sectionId: assignments.sectionId })
      .from(assignmentSubmissions)
      .innerJoin(assignments, eq(assignments.id, assignmentSubmissions.assignmentId))
      .where(and(eq(assignmentSubmissions.id, String(req.params.id)), eq(assignments.organizationId, ctx.organizationId), eq(assignments.campusId, ctx.activeCampusId)));
    if (!row) throw new Refused(404, 'Submission not found.');
    const own = await teacherSections(ctx);
    if (own && !own.has(row.sectionId)) throw new Refused(403, 'You can only grade work of your own sections.');
    const raw = req.body?.marksAwarded;
    const marks = raw === '' || raw === null || raw === undefined ? NaN : Number(raw);
    if (!(marks >= 0 && marks <= Number(row.maxMarks))) throw new Refused(400, `Marks must be between 0 and ${Number(row.maxMarks)}.`);
    const [updated] = await db
      .update(assignmentSubmissions)
      .set({ marksAwarded: marks.toFixed(2), teacherFeedback: String(req.body?.teacherFeedback || '').trim() || null })
      .where(eq(assignmentSubmissions.id, row.id))
      .returning();
    res.json({ submission: updated });
  } catch (err) {
    sendError(res, err, 'Grade submission error', 'Unable to grade submission.');
  }
});

const MATERIALS_ROOT = path.resolve(process.cwd(), 'uploads', 'study-materials');
const MAX_MATERIAL_BYTES = 10 * 1024 * 1024;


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

    const materialId = String(req.params.id);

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
    const b = req.body ?? {};
    const owner = await lmsOwner(ctx, b);
    const questions = (Array.isArray(b.questions) ? b.questions.slice(0, 100) : []).map((q: any) => {
      const options = (Array.isArray(q?.options) ? q.options : []).map((o: unknown) => String(o ?? '').trim());
      const correctOptionIndex = Number(q?.correctOptionIndex);
      const marks = Number(q?.marks ?? 1);
      if (!String(q?.questionText || '').trim() || options.length < 2 || options.some((o: string) => !o)) throw new Refused(400, 'Every question needs its text and at least two filled options.');
      if (!Number.isInteger(correctOptionIndex) || !options[correctOptionIndex]) throw new Refused(400, 'Choose the correct option for every question.');
      if (!(marks > 0)) throw new Refused(400, 'Marks for every question must be above 0.');
      return { id: crypto.randomUUID(), questionText: String(q.questionText).trim(), options, correctOptionIndex, marks };
    });
    if (!questions.length) throw new Refused(400, 'Add at least one question.');
    const [created] = await db
      .insert(quizzes)
      .values({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        ...owner,
        timeLimitMinutes: Math.min(300, Math.max(1, Math.round(Number(b.timeLimitMinutes)) || 20)),
        questions,
      })
      .returning();
    res.status(201).json({ quiz: created });
  } catch (err) {
    sendError(res, err, 'Create quiz error', 'Unable to create quiz.');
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
    await requireInSection(ctx, studentId, quiz.sectionId, 'quiz');

    const answers: Record<string, number> = req.body?.answers || {};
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
      .onConflictDoNothing()
      .returning();
    if (!attempt) throw new Refused(409, 'You have already taken this quiz.');

    res.status(201).json({ attempt });
  } catch (err) {
    sendError(res, err, 'Quiz attempt error', 'Unable to submit quiz attempt.');
  }
});
