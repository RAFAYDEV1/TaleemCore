import { and, eq, inArray } from 'drizzle-orm';
import type { NextFunction, Response } from 'express';
import { db } from '../db/index.ts';
import * as s from '../db/schema.ts';
import { UUID } from './guard.ts';
import type { ErpRequest } from './rbac.ts';

// Body fields that point at another row. Add new ones here so they are checked too.
const TABLES: Record<string, any> = {
  studentId: s.students, studentIds: s.students,
  employeeId: s.employees, teacherId: s.employees, classTeacherId: s.employees,
  classId: s.classes, targetClassId: s.classes,
  sectionId: s.sections, targetSectionId: s.sections, toSectionId: s.sections,
  subjectId: s.subjects,
  targetAcademicYearId: s.academicYears,
  campusId: s.campuses, campusIds: s.campuses, toCampusId: s.campuses,
  accountId: s.accounts, sourceAccountId: s.accounts,
  vendorId: s.vendors,
  routeId: s.transportRoutes,
  bookId: s.libraryBooks,
  itemId: s.inventoryItems,
  feeStructureId: s.feeStructures,
  invoiceId: s.invoices,
  enrollmentId: s.studentEnrollments,
  examinationSubjectId: s.examinationSubjects,
};

/** Rejects a write whose body names a row of another school, or of a campus the user can't access. */
export async function requireOwnIds(req: ErpRequest, res: Response, next: NextFunction) {
  if (req.method === 'GET') {
    const bad = Object.entries(req.query).some(([key, v]) => Object.hasOwn(TABLES, key) && v && v !== 'all' && !UUID.test(String(v)));
    if (bad) res.status(400).json({ error: 'A selected record does not exist.' });
    else next();
    return;
  }
  if (!req.body || typeof req.body !== 'object') return next();
  const wanted = new Map<any, Map<string, boolean>>(); // table -> id -> campus must be accessible
  let malformed = false;
  const want = (table: any, value: unknown, sameCampus: boolean) => {
    for (const v of Array.isArray(value) ? value : [value]) {
      // Anything that is not a UUID cannot point at a row, and would only make the query fail.
      if (typeof v !== 'string' || !UUID.test(v)) {
        if (v && v !== 'all' && v !== 'external_cash_deposit') malformed = true;
        continue;
      }
      const ids = wanted.get(table) ?? wanted.set(table, new Map()).get(table)!;
      ids.set(v.toLowerCase(), sameCampus || ids.get(v.toLowerCase()) === true);
    }
  };
  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      // "to…" fields move a record to another campus on purpose.
      if (Object.hasOwn(TABLES, key)) want(TABLES[key], value, !key.startsWith('to'));
      if (value && typeof value === 'object') walk(value);
    }
  };
  walk(req.body);
  if (typeof req.body.targetId === 'string') {
    want(req.body.correctionType === 'student_marks' ? s.studentMarks : s.studentAttendance, req.body.targetId, true);
  }

  if (malformed) {
    res.status(400).json({ error: 'A selected record does not exist.' });
    return;
  }

  try {
    const ctx = req.ctx!;
    // Families are limited to their own children by each route, not by campus.
    const staff = !['student', 'parent'].includes(ctx.effectiveRole);
    for (const [table, ids] of wanted) {
      const rows: { id: string; campusId?: string | null }[] = await db
        .select({ id: table.id, ...(table.campusId ? { campusId: table.campusId } : {}) })
        .from(table)
        .where(and(eq(table.organizationId, ctx.organizationId), inArray(table.id, [...ids.keys()])));
      const blocked =
        rows.length !== ids.size ||
        (staff && !ctx.orgWideAccess && rows.some((r) => ids.get(r.id) && r.campusId && !ctx.campusAccessIds.includes(r.campusId)));
      if (blocked) {
        res.status(400).json({ error: 'A selected record does not belong to your school or campus.' });
        return;
      }
    }
    next();
  } catch (err) {
    console.error('Ownership check error:', err);
    res.status(500).json({ error: 'Unable to verify the selected records.' });
  }
}
