// Everything a student or parent screen shows about a child, for the web and mobile portals alike.
import { and, desc, eq, inArray, lte } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  assignments, assignmentSubmissions, bookIssues, examinations, invoices, libraryBooks, payments,
  quizAttempts, quizzes, reportCards, studentAttendance, studentEnrollments, students, studyMaterials, timetableEntries,
} from '../db/schema.ts';
import { todayPK } from '../lib/today.ts';

/** Callers check access to the ids first. Invoices are returned as stored: pass them through invoiceView. */
export async function studentRecords(ctx: { organizationId: string; activeAcademicYearId: string }, studentIds: string[]) {
  if (!studentIds.length) return [];
  const kids = await db.select().from(students).where(and(eq(students.organizationId, ctx.organizationId), inArray(students.id, studentIds)));
  if (!kids.length) return [];
  const ids = kids.map((k) => k.id);
  const year = ctx.activeAcademicYearId;

  const enrs = await db.select().from(studentEnrollments)
    .where(and(eq(studentEnrollments.academicYearId, year), inArray(studentEnrollments.studentId, ids)));
  const sectionIds = [...new Set(enrs.map((e) => e.sectionId))];
  const classIds = [...new Set(enrs.map((e) => e.classId))];

  const [attendance, bills, paid, reports, submissions, attempts, books, timetable, homework, quizList, materials] = await Promise.all([
    // Up to today: approved leave is recorded ahead of time.
    db.select().from(studentAttendance)
      .where(and(inArray(studentAttendance.studentId, ids), eq(studentAttendance.academicYearId, year), lte(studentAttendance.attendanceDate, todayPK())))
      .orderBy(desc(studentAttendance.attendanceDate)),
    db.select().from(invoices).where(inArray(invoices.studentId, ids)).orderBy(desc(invoices.billingMonth)),
    db.select().from(payments).where(inArray(payments.studentId, ids)).orderBy(desc(payments.paymentDate)),
    db.select({ report: reportCards, exam: examinations }).from(reportCards)
      .innerJoin(examinations, eq(reportCards.examinationId, examinations.id))
      .where(inArray(reportCards.studentId, ids)),
    db.select().from(assignmentSubmissions).where(inArray(assignmentSubmissions.studentId, ids)),
    db.select().from(quizAttempts).where(inArray(quizAttempts.studentId, ids)),
    db.select({ issue: bookIssues, book: libraryBooks }).from(bookIssues)
      .innerJoin(libraryBooks, eq(bookIssues.bookId, libraryBooks.id))
      .where(inArray(bookIssues.studentId, ids)),
    sectionIds.length ? db.select().from(timetableEntries).where(and(inArray(timetableEntries.sectionId, sectionIds), eq(timetableEntries.academicYearId, year))) : [],
    sectionIds.length ? db.select().from(assignments).where(and(inArray(assignments.sectionId, sectionIds), eq(assignments.academicYearId, year))) : [],
    sectionIds.length ? db.select().from(quizzes).where(inArray(quizzes.sectionId, sectionIds)) : [],
    classIds.length ? db.select().from(studyMaterials).where(inArray(studyMaterials.classId, classIds)) : [],
  ]);

  return kids.map((student) => {
    const enrollment = enrs.find((e) => e.studentId === student.id) ?? null;
    const own = <T extends { studentId: string | null }>(rows: T[]) => rows.filter((r) => r.studentId === student.id);
    const ofSection = <T extends { sectionId: string | null }>(rows: T[]) => rows.filter((r) => enrollment && r.sectionId === enrollment.sectionId);
    return {
      student,
      enrollment,
      attendance: own(attendance),
      invoices: own(bills),
      payments: own(paid),
      reportCards: reports.filter((r) => r.report.studentId === student.id),
      timetable: ofSection(timetable),
      assignments: ofSection(homework),
      submissions: own(submissions),
      materials: materials.filter((m) => enrollment && m.classId === enrollment.classId),
      // The answer key stays on the server: it does the grading.
      quizzes: ofSection(quizList).map((q) => ({ ...q, questions: q.questions.map(({ correctOptionIndex: _, ...rest }) => rest) })),
      quizAttempts: own(attempts),
      libraryIssues: books.filter((b) => b.issue.studentId === student.id),
    };
  });
}
