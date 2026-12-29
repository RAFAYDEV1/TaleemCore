import crypto from 'node:crypto';
import { Router } from 'express';
import { eq, and, or, desc, asc, inArray, like, lte, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  admissionApplications,
  organizations,
  students,
  guardians,
  studentGuardians,
  studentEnrollments,
  studentLifecycleEvents,
  studentAttendance,
  invoices,
  payments,
  reportCards,
  studentTransportAssignments,
  bookIssues,
  libraryBooks,
  transportRoutes,
  sections,
  classes,
  academicYears,
} from '../../db/schema.ts';
import { type ErpRequest, type ErpUserContext, hasPermission, requirePermission } from '../rbac.ts';
import { writeAuditLog, sanitizeCsvCell } from '../audit.ts';
import { checkIds, isoDate, Refused, sendError } from '../guard.ts';
import { campusSection, nextRollNumber, type Tx } from '../scope.ts';
import { provisionFamilyLogins, type FamilyRow } from '../familyLogins.ts';
import { todayPK } from '../../lib/today.ts';
import { capitalizeWords, formatBForm, isPhone } from '../../lib/schoolForm.ts';

export const admissionsStudentsRouter = Router();
checkIds(admissionsStudentsRouter, 'id');

const nameOf = (value: unknown) => capitalizeWords(String(value).trim());
const phoneOf = (value: unknown, who = ''): string => {
  const phone = String(value).replace(/[\s-]/g, '');
  if (!isPhone(phone)) throw new Refused(400, `${who}Enter a phone number like 03001234567 or +923001234567.`);
  return phone;
};
const bFormOf = (value: unknown, who = ''): string | null => {
  if (!value) return null;
  const digits = String(value).replace(/[\s-]/g, '');
  if (!/^\d{13}$/.test(digits)) throw new Refused(400, `${who}B-Form must be 13 digits.`);
  return formatBForm(digits);
};

const birthDate = (value: unknown, who = ''): string => {
  const date = isoDate(value);
  if (!date || date > todayPK() || date < '1950-01-01') throw new Refused(400, `${who}A valid date of birth is required.`);
  return date;
};
const genderOf = (value: unknown, who = ''): string => {
  const gender = String(value || 'male').trim().toLowerCase();
  if (gender !== 'male' && gender !== 'female') throw new Refused(400, `${who}Gender must be male or female.`);
  return gender;
};

type NewStudent = Omit<typeof students.$inferInsert, 'id' | 'organizationId' | 'campusId' | 'admissionNumber' | 'admissionDate'> & { admissionNumber?: string };
type NewGuardian = Omit<typeof guardians.$inferInsert, 'id' | 'organizationId'>;

/** Creates students with their guardian and a place in the section. Every way of adding a student goes through here. */
async function enrol(tx: Tx, ctx: ErpUserContext, section: typeof sections.$inferSelect, people: { student: NewStudent; guardian: NewGuardian }[]) {
  const nextNumber = await numbering(tx, ctx.organizationId, 'admission');
  let roll = Number(await nextRollNumber(tx, ctx.activeAcademicYearId, section.id));
  const org = { organizationId: ctx.organizationId };
  const rows = people.map((p) => ({ ...p, studentId: crypto.randomUUID(), guardianId: crypto.randomUUID() }));
  const created = await tx
    .insert(students)
    .values(
      rows.map((r) => ({
        ...r.student,
        ...org,
        id: r.studentId,
        campusId: ctx.activeCampusId,
        admissionNumber: r.student.admissionNumber || nextNumber(),
        admissionDate: todayPK(),
      })),
    )
    .returning();
  await tx.insert(guardians).values(rows.map((r) => ({ ...r.guardian, ...org, id: r.guardianId })));
  await tx.insert(studentGuardians).values(rows.map((r) => ({ ...org, studentId: r.studentId, guardianId: r.guardianId, relationship: 'father', isPrimary: true })));
  const enrollments = await tx
    .insert(studentEnrollments)
    .values(
      rows.map((r) => ({
        ...org,
        campusId: ctx.activeCampusId,
        studentId: r.studentId,
        academicYearId: ctx.activeAcademicYearId,
        classId: section.classId,
        sectionId: section.id,
        rollNumber: String(roll++).padStart(2, '0'),
        enrollmentDate: todayPK(),
        status: 'active',
        isCurrent: true,
      })),
    )
    .returning();
  const family: FamilyRow[] = rows.map((r, i) => ({
    studentId: created[i].id,
    firstName: created[i].firstName,
    lastName: created[i].lastName,
    rollNumber: enrollments[i].rollNumber,
    guardianId: r.guardianId,
    guardianName: r.guardian.fullName,
    guardianPhone: r.guardian.primaryPhone,
  }));
  return { student: created[0], enrollment: enrollments[0], family };
}

// ============================================================================
// ADMISSIONS PIPELINE
// ============================================================================

admissionsStudentsRouter.get(
  '/admissions',
  requirePermission('admissions.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const rows = await db
        .select()
        .from(admissionApplications)
        .where(
          and(
            eq(admissionApplications.organizationId, ctx.organizationId),
            eq(admissionApplications.campusId, ctx.activeCampusId),
          ),
        )
        .orderBy(desc(admissionApplications.createdAt));
      res.json({ applications: rows });
    } catch (err) {
      console.error('Fetch admissions error:', err);
      res.status(500).json({ error: 'Unable to fetch admission records.' });
    }
  },
);

/** Returns a generator for the next admission or application numbers. Holds a per-school lock until the transaction ends. */
async function numbering(tx: Tx, orgId: string, kind: 'admission' | 'application') {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'numbering:' + orgId}))`);
  const [org] = await tx.select({ prefix: organizations.admissionPrefix }).from(organizations).where(eq(organizations.id, orgId));
  const year = todayPK().slice(0, 4);
  const [table, column, start] =
    kind === 'admission'
      ? ([students, students.admissionNumber, `${org.prefix}-${year.slice(2)}-`] as const)
      : ([admissionApplications, admissionApplications.applicationNo, `ADM-${year}-`] as const);
  const rows = await tx.select({ no: column }).from(table).where(and(eq(table.organizationId, orgId), like(column, `${start}%`)));
  let last = Math.max(0, ...rows.map((r) => Number(r.no.slice(start.length)) || 0));
  return () => `${start}${String(++last).padStart(4, '0')}`;
}

admissionsStudentsRouter.post(
  '/admissions',
  requirePermission('admissions.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const b = req.body;
      if (!b.firstName || !b.lastName || !b.targetClassId || !b.fatherName || !b.guardianPhone) {
        res.status(400).json({ error: 'Missing required applicant or guardian fields.' });
        return;
      }
      const dateOfBirth = birthDate(b.dateOfBirth);
      const gender = genderOf(b.gender);
      const fee = Number(b.admissionFeeAmount ?? 15000);
      if (!(fee >= 0 && fee < 1e9)) throw new Refused(400, 'Admission fee must be 0 or more.');
      const created = await db.transaction(async (tx) => {
        const appNo = (await numbering(tx, ctx.organizationId, 'application'))();
        const [row] = await tx
          .insert(admissionApplications)
          .values({
            organizationId: ctx.organizationId,
            campusId: ctx.activeCampusId,
            academicYearId: ctx.activeAcademicYearId,
            stage: b.stage === 'inquiry' ? 'inquiry' : 'application',
            applicationNo: appNo,
            firstName: nameOf(b.firstName),
            lastName: nameOf(b.lastName),
            gender,
            dateOfBirth,
            bFormNumber: bFormOf(b.bFormNumber),
            previousSchool: b.previousSchool ? String(b.previousSchool) : null,
            targetClassId: String(b.targetClassId),
            fatherName: nameOf(b.fatherName),
            motherName: b.motherName ? String(b.motherName) : null,
            guardianName: nameOf(b.guardianName || b.fatherName),
            guardianPhone: phoneOf(b.guardianPhone),
            guardianEmail: b.guardianEmail ? String(b.guardianEmail) : null,
            guardianCnic: b.guardianCnic ? String(b.guardianCnic) : null,
            address: String(b.address || 'Lahore'),
            city: String(b.city || 'Lahore'),
            status: 'new',
            admissionFeePaid: Boolean(b.admissionFeePaid),
            admissionFeeAmount: fee.toFixed(2),
            statusLogs: [
              {
                from: null,
                to: 'new',
                by: ctx.fullName,
                at: new Date().toISOString(),
                remarks: 'Application created',
              },
            ],
          })
          .returning();
        return row;
      });

      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'CREATE_ADMISSION',
        module: 'admissions',
        tableName: 'admission_applications',
        recordId: created.id,
        newValues: { applicationNo: created.applicationNo, name: `${created.firstName} ${created.lastName}` },
      });

      res.status(201).json({ application: created });
    } catch (err) {
      sendError(res, err, 'Create admission error', 'Unable to create admission inquiry/application.');
    }
  },
);

admissionsStudentsRouter.patch(
  '/admissions/:id',
  requirePermission('admissions.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const [existing] = await db
        .select()
        .from(admissionApplications)
        .where(
          and(
            eq(admissionApplications.id, req.params.id),
            eq(admissionApplications.organizationId, ctx.organizationId),
            eq(admissionApplications.campusId, ctx.activeCampusId),
          ),
        )
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Admission record not found.' });
        return;
      }

      const nextStatus = String(req.body.status || existing.status);
      if (existing.status === 'enrolled') throw new Refused(409, 'This applicant is already enrolled. Make changes on the student record.');
      if (!['new', 'under_review', 'documents_required', 'approved', 'rejected'].includes(nextStatus)) throw new Refused(400, 'Unknown application status.');
      const logs = [
        ...existing.statusLogs,
        {
          from: existing.status,
          to: nextStatus,
          by: ctx.fullName,
          at: new Date().toISOString(),
          remarks: req.body.reviewRemarks || undefined,
        },
      ];

      const [updated] = await db
        .update(admissionApplications)
        .set({
          stage: req.body.stage || existing.stage,
          status: nextStatus,
          admissionFeePaid:
            typeof req.body.admissionFeePaid === 'boolean' ? req.body.admissionFeePaid : existing.admissionFeePaid,
          reviewRemarks: req.body.reviewRemarks ?? existing.reviewRemarks,
          statusLogs: logs,
          updatedAt: new Date(),
        })
        // Checked again here, so an enrolment finishing at this moment is not undone.
        .where(and(eq(admissionApplications.id, existing.id), eq(admissionApplications.status, existing.status)))
        .returning();
      if (!updated) throw new Refused(409, 'This application was just changed by someone else. Reload and try again.');

      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'UPDATE_ADMISSION_STATUS',
        module: 'admissions',
        tableName: 'admission_applications',
        recordId: existing.id,
        previousValues: { status: existing.status },
        newValues: { status: updated.status },
      });

      res.json({ application: updated });
    } catch (err) {
      sendError(res, err, 'Update admission error', 'Unable to update admission application.');
    }
  },
);

admissionsStudentsRouter.post(
  '/admissions/:id/convert',
  requirePermission('admissions.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const result = await db.transaction(async (tx) => {
        const [app] = await tx
          .select()
          .from(admissionApplications)
          .where(
            and(
              eq(admissionApplications.id, String(req.params.id)),
              eq(admissionApplications.organizationId, ctx.organizationId),
              eq(admissionApplications.campusId, ctx.activeCampusId),
            ),
          )
          .for('update');
        if (!app) throw new Refused(404, 'Application not found.');
        if (app.status === 'enrolled') throw new Refused(409, 'Applicant has already been enrolled.');
        if (app.status !== 'approved') throw new Refused(409, 'Approve the application before enrolling the applicant.');
        const section = await campusSection(tx, ctx.organizationId, ctx.activeCampusId, req.body?.sectionId);

        const enrolled = await enrol(tx, ctx, section, [
          {
            student: {
              admissionApplicationId: app.id,
              firstName: app.firstName,
              lastName: app.lastName,
              gender: app.gender,
              dateOfBirth: app.dateOfBirth,
              bFormNumber: app.bFormNumber,
              previousSchool: app.previousSchool,
              address: app.address,
              city: app.city,
              emergencyContact: app.guardianPhone,
            },
            guardian: {
              fullName: app.guardianName,
              fatherName: app.fatherName,
              motherName: app.motherName,
              cnic: app.guardianCnic,
              primaryPhone: app.guardianPhone,
              email: app.guardianEmail,
              address: app.address,
            },
          },
        ]);

        await tx
          .update(admissionApplications)
          .set({
            status: 'enrolled',
            statusLogs: [
              ...app.statusLogs,
              { from: app.status, to: 'enrolled', by: ctx.fullName, at: new Date().toISOString(), remarks: `Enrolled as ${enrolled.student.admissionNumber}` },
            ],
            updatedAt: new Date(),
          })
          .where(eq(admissionApplications.id, app.id));
        return enrolled;
      });

      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'ENROLL_ADMISSION',
        module: 'admissions',
        tableName: 'students',
        recordId: result.student.id,
        newValues: { admissionNumber: result.student.admissionNumber },
      });

      const { family, ...enrolled } = result;
      res.status(201).json({ ...enrolled, ...(await provisionFamilyLogins(ctx, family)) });
    } catch (err) {
      sendError(res, err, 'Convert admission error', 'Unable to convert admission to enrolled student.');
    }
  },
);

// ============================================================================
// STUDENTS DIRECTORY, 10-TAB PROFILE, LIFECYCLE, IMPORT/EXPORT
// ============================================================================

admissionsStudentsRouter.get(
  '/students',
  requirePermission('students.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const stuRows = await db
        .select()
        .from(students)
        .where(
          and(
            eq(students.organizationId, ctx.organizationId),
            eq(students.campusId, ctx.activeCampusId),
          ),
        )
        .orderBy(asc(students.admissionNumber));

      const enrRows = await db
        .select()
        .from(studentEnrollments)
        .where(
          and(
            eq(studentEnrollments.organizationId, ctx.organizationId),
            eq(studentEnrollments.campusId, ctx.activeCampusId),
            eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId),
          ),
        );

      const sgRows = await db
        .select({
          studentId: studentGuardians.studentId,
          guardianName: guardians.fullName,
          guardianPhone: guardians.primaryPhone,
          guardianCnic: guardians.cnic,
        })
        .from(studentGuardians)
        .innerJoin(guardians, eq(studentGuardians.guardianId, guardians.id))
        .where(eq(studentGuardians.organizationId, ctx.organizationId));

      const enrByStudent = Object.fromEntries(enrRows.map((e) => [e.studentId, e]));
      const guardianByStudent = Object.fromEntries(sgRows.map((g) => [g.studentId, g]));

      const enriched = stuRows.map((s) => ({
        ...s,
        enrollment: enrByStudent[s.id] || null,
        primaryGuardian: guardianByStudent[s.id] || null,
      }));

      res.json({ students: enriched });
    } catch (err) {
      console.error('List students error:', err);
      res.status(500).json({ error: 'Unable to load students directory.' });
    }
  },
);

admissionsStudentsRouter.get(
  '/students/export/csv',
  requirePermission('students.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const stuRows = await db
        .select()
        .from(students)
        .where(
          and(
            eq(students.organizationId, ctx.organizationId),
            eq(students.campusId, ctx.activeCampusId),
          ),
        )
        .orderBy(asc(students.admissionNumber));

      const header = ['Admission No', 'First Name', 'Last Name', 'Gender', 'DOB', 'B-Form', 'Status', 'City', 'Emergency Contact'];
      const lines = [
        header.map(sanitizeCsvCell).join(','),
        ...stuRows.map((s) =>
          [
            s.admissionNumber,
            s.firstName,
            s.lastName,
            s.gender,
            s.dateOfBirth,
            s.bFormNumber || '',
            s.status,
            s.city,
            s.emergencyContact,
          ]
            .map(sanitizeCsvCell)
            .join(','),
        ),
      ];

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="students-export.csv"');
      res.send(lines.join('\n'));
    } catch (err) {
      console.error('CSV export error:', err);
      res.status(500).json({ error: 'Unable to export student CSV.' });
    }
  },
);

admissionsStudentsRouter.get(
  '/students/:id',
  requirePermission('students.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const [student] = await db
        .select()
        .from(students)
        .where(
          and(
            eq(students.id, req.params.id),
            eq(students.organizationId, ctx.organizationId),
            eq(students.campusId, ctx.activeCampusId),
          ),
        )
        .limit(1);

      if (!student) {
        res.status(404).json({ error: 'Student not found in active campus.' });
        return;
      }

      const enrollments = await db
        .select()
        .from(studentEnrollments)
        .where(eq(studentEnrollments.studentId, student.id))
        .orderBy(desc(studentEnrollments.createdAt));

      const guardianLinks = await db
        .select({
          link: studentGuardians,
          guardian: guardians,
        })
        .from(studentGuardians)
        .innerJoin(guardians, eq(studentGuardians.guardianId, guardians.id))
        .where(eq(studentGuardians.studentId, student.id));

      const attRows = await db
        .select()
        .from(studentAttendance)
        .where(and(eq(studentAttendance.studentId, student.id), lte(studentAttendance.attendanceDate, todayPK())))
        .orderBy(desc(studentAttendance.attendanceDate))
        .limit(30);

      const seesFees = hasPermission(ctx.permissions, 'fees.view');
      const invRows = seesFees
        ? await db.select().from(invoices).where(eq(invoices.studentId, student.id)).orderBy(desc(invoices.billingMonth))
        : [];
      const payRows = seesFees
        ? await db.select().from(payments).where(eq(payments.studentId, student.id)).orderBy(desc(payments.paymentDate))
        : [];

      const reportRows = await db
        .select()
        .from(reportCards)
        .where(eq(reportCards.studentId, student.id))
        .orderBy(desc(reportCards.publishedAt));

      const transportRows = await db
        .select({
          assignment: studentTransportAssignments,
          route: transportRoutes,
        })
        .from(studentTransportAssignments)
        .innerJoin(transportRoutes, eq(studentTransportAssignments.routeId, transportRoutes.id))
        .where(eq(studentTransportAssignments.studentId, student.id));

      const libraryRows = await db
        .select({
          issue: bookIssues,
          book: libraryBooks,
        })
        .from(bookIssues)
        .innerJoin(libraryBooks, eq(bookIssues.bookId, libraryBooks.id))
        .where(eq(bookIssues.studentId, student.id))
        .orderBy(desc(bookIssues.issuedAt));

      const lifecycleRows = await db
        .select()
        .from(studentLifecycleEvents)
        .where(eq(studentLifecycleEvents.studentId, student.id))
        .orderBy(desc(studentLifecycleEvents.createdAt));

      res.json({
        student,
        enrollments,
        guardians: guardianLinks.map((g) => ({ ...g.guardian, relationship: g.link.relationship, isPrimary: g.link.isPrimary })),
        attendance: attRows,
        invoices: invRows,
        payments: payRows,
        reportCards: reportRows,
        transport: transportRows[0] || null,
        libraryIssues: libraryRows,
        lifecycleEvents: lifecycleRows,
      });
    } catch (err) {
      console.error('Student profile fetch error:', err);
      res.status(500).json({ error: 'Unable to fetch student profile.' });
    }
  },
);

admissionsStudentsRouter.post(
  '/students',
  requirePermission('students.create'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const b = req.body ?? {};
      if (!b.firstName || !b.lastName || !b.sectionId || !b.guardianName || !b.guardianPhone) {
        res.status(400).json({ error: 'Student name, section, and guardian contact are required.' });
        return;
      }
      const address = String(b.address || 'Lahore');
      const student = {
        admissionNumber: b.admissionNumber ? String(b.admissionNumber).trim() : undefined,
        firstName: nameOf(b.firstName),
        lastName: nameOf(b.lastName),
        gender: genderOf(b.gender),
        dateOfBirth: birthDate(b.dateOfBirth),
        bFormNumber: bFormOf(b.bFormNumber),
        bloodGroup: b.bloodGroup || null,
        address,
        city: String(b.city || 'Lahore'),
        emergencyContact: phoneOf(b.guardianPhone),
        concessionIds: Array.isArray(b.concessionIds) ? b.concessionIds.map(String) : [],
      };
      const guardian = {
        fullName: nameOf(b.guardianName),
        fatherName: nameOf(b.guardianName),
        cnic: b.guardianCnic || null,
        primaryPhone: phoneOf(b.guardianPhone),
        email: b.guardianEmail || null,
        occupation: b.guardianOccupation || null,
        address,
      };
      const created = await db.transaction(async (tx) =>
        enrol(tx, ctx, await campusSection(tx, ctx.organizationId, ctx.activeCampusId, b.sectionId), [{ student, guardian }]),
      );

      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'CREATE_STUDENT',
        module: 'students',
        tableName: 'students',
        recordId: created.student.id,
        newValues: { admissionNumber: created.student.admissionNumber },
      });

      const { family, ...enrolled } = created;
      res.status(201).json({ ...enrolled, ...(await provisionFamilyLogins(ctx, family)) });
    } catch (err) {
      sendError(res, err, 'Create student error', 'Unable to create student record.', 'This admission number is already in use.');
    }
  },
);

// Retry for a section: makes the sign-ins any of its students or parents are missing (also covers students enrolled before this existed).
admissionsStudentsRouter.post(
  '/students/provision-logins',
  requirePermission('settings.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const section = await campusSection(db, ctx.organizationId, ctx.activeCampusId, req.body?.sectionId);
      const rows = await db
        .select({ s: students, rollNumber: studentEnrollments.rollNumber, g: guardians })
        .from(studentEnrollments)
        .innerJoin(students, eq(students.id, studentEnrollments.studentId))
        .innerJoin(studentGuardians, and(eq(studentGuardians.studentId, students.id), eq(studentGuardians.isPrimary, true)))
        .innerJoin(guardians, eq(guardians.id, studentGuardians.guardianId))
        .where(and(eq(studentEnrollments.sectionId, section.id), eq(studentEnrollments.isCurrent, true), eq(students.status, 'active')));
      const family: FamilyRow[] = rows
        .filter((r) => !r.s.profileId || !r.g.profileId)
        .map((r) => ({
          studentId: r.s.id,
          firstName: r.s.firstName,
          lastName: r.s.lastName,
          rollNumber: r.rollNumber,
          guardianId: r.g.id,
          guardianName: r.g.fullName,
          guardianPhone: r.g.primaryPhone,
          hasStudentLogin: !!r.s.profileId,
          hasParentLogin: !!r.g.profileId,
        }));
      res.json({ checked: family.length, ...(await provisionFamilyLogins(ctx, family)) });
    } catch (err) {
      sendError(res, err, 'Provision logins error', 'Unable to create the missing logins.');
    }
  },
);

admissionsStudentsRouter.patch(
  '/students/:id',
  requirePermission('students.edit'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const [existing] = await db
        .select()
        .from(students)
        .where(and(eq(students.id, req.params.id), eq(students.organizationId, ctx.organizationId), eq(students.campusId, ctx.activeCampusId)))
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Student not found.' });
        return;
      }

      const b = req.body ?? {};
      for (const field of ['firstName', 'lastName', 'emergencyContact']) {
        if (b[field] !== undefined && !String(b[field] ?? '').trim()) throw new Refused(400, 'Name and emergency contact cannot be empty.');
      }
      // Only changed values are checked, so a record saved before these rules can still be edited.
      const changed = <T>(value: unknown, old: T, check: (v: unknown) => T): T => (value === undefined || value === old ? old : check(value));
      const [updated] = await db
        .update(students)
        .set({
          firstName: changed(b.firstName, existing.firstName, nameOf),
          lastName: changed(b.lastName, existing.lastName, nameOf),
          gender: b.gender === undefined ? existing.gender : genderOf(b.gender),
          dateOfBirth: b.dateOfBirth === undefined ? existing.dateOfBirth : birthDate(b.dateOfBirth),
          bFormNumber: changed(b.bFormNumber || (b.bFormNumber === '' ? '' : undefined), existing.bFormNumber, bFormOf),
          bloodGroup: b.bloodGroup ?? existing.bloodGroup,
          address: b.address ?? existing.address,
          city: b.city ?? existing.city,
          emergencyContact: changed(b.emergencyContact, existing.emergencyContact, phoneOf),
          concessionIds: Array.isArray(b.concessionIds) ? b.concessionIds : existing.concessionIds,
          updatedAt: new Date(),
        })
        .where(eq(students.id, existing.id))
        .returning();

      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'UPDATE_STUDENT',
        module: 'students',
        tableName: 'students',
        recordId: existing.id,
        previousValues: { firstName: existing.firstName, emergencyContact: existing.emergencyContact },
        newValues: { firstName: updated.firstName, emergencyContact: updated.emergencyContact },
      });

      res.json({ student: updated });
    } catch (err) {
      sendError(res, err, 'Update student error', 'Unable to update student details.');
    }
  },
);

admissionsStudentsRouter.post(
  '/students/:id/disciplinary',
  requirePermission('students.edit'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const [existing] = await db
        .select()
        .from(students)
        .where(and(eq(students.id, req.params.id), eq(students.organizationId, ctx.organizationId), eq(students.campusId, ctx.activeCampusId)))
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Student not found.' });
        return;
      }

      const record = {
        id: `disc-${Date.now()}`,
        date: String(req.body.date || todayPK()),
        severity: String(req.body.severity || 'minor'),
        title: String(req.body.title || 'Behavioral Note'),
        action: String(req.body.action || 'Counseling & Parent Intimation'),
      };

      const [updated] = await db
        .update(students)
        .set({
          disciplinaryRecords: [...existing.disciplinaryRecords, record],
          updatedAt: new Date(),
        })
        .where(eq(students.id, existing.id))
        .returning();

      res.json({ student: updated });
    } catch (err) {
      console.error('Disciplinary note error:', err);
      res.status(500).json({ error: 'Unable to record disciplinary note.' });
    }
  },
);

admissionsStudentsRouter.post(
  '/students/:id/transfer',
  requirePermission('students.edit'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const { eventType, toCampusId, toSectionId, remarks } = req.body ?? {};
      if (!['inter_campus_transfer', 'external_transfer', 'withdrawal'].includes(eventType)) throw new Refused(400, 'Choose a transfer or withdrawal.');
      const internal = eventType === 'inter_campus_transfer';
      if (internal && (!toCampusId || !toSectionId)) throw new Refused(400, 'Choose the new campus and section.');

      await db.transaction(async (tx) => {
        const [stu] = await tx
          .select()
          .from(students)
          .where(and(eq(students.id, String(req.params.id)), eq(students.organizationId, ctx.organizationId), eq(students.campusId, ctx.activeCampusId)))
          .for('update');
        if (!stu) throw new Refused(404, 'Student not found.');
        if (stu.status !== 'active') throw new Refused(409, `This student is already ${stu.status}.`);

        await tx.insert(studentLifecycleEvents).values({
          organizationId: ctx.organizationId,
          studentId: stu.id,
          eventType,
          fromCampusId: stu.campusId,
          toCampusId: internal ? toCampusId : null,
          fromAcademicYearId: ctx.activeAcademicYearId,
          tcNumber: internal ? null : `TC-${todayPK().slice(0, 4)}-${stu.admissionNumber}`,
          remarks: remarks || null,
          approvedBy: ctx.profileId,
          eventDate: todayPK(),
        });

        if (internal) {
          const sec = await campusSection(tx, ctx.organizationId, String(toCampusId), toSectionId);
          await tx.update(students).set({ campusId: sec.campusId, updatedAt: new Date() }).where(eq(students.id, stu.id));
          await tx
            .update(studentEnrollments)
            .set({
              campusId: sec.campusId,
              classId: sec.classId,
              sectionId: sec.id,
              rollNumber: await nextRollNumber(tx, ctx.activeAcademicYearId, sec.id),
            })
            .where(and(eq(studentEnrollments.studentId, stu.id), eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId)));
        } else {
          const status = eventType === 'withdrawal' ? 'withdrawn' : 'transferred';
          await tx.update(students).set({ status, updatedAt: new Date() }).where(eq(students.id, stu.id));
          // This year, and next year too when already promoted.
          await tx
            .update(studentEnrollments)
            .set({ status, isCurrent: false })
            .where(
              and(
                eq(studentEnrollments.studentId, stu.id),
                or(eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId), eq(studentEnrollments.status, 'active')),
              ),
            );
        }
      });

      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'STUDENT_LIFECYCLE_EVENT',
        module: 'students',
        tableName: 'student_lifecycle_events',
        recordId: String(req.params.id),
        newValues: { eventType, toCampusId, remarks },
      });

      res.json({ ok: true });
    } catch (err) {
      sendError(res, err, 'Transfer student error', 'Unable to process student transfer/withdrawal.');
    }
  },
);

admissionsStudentsRouter.post(
  '/students/promote',
  requirePermission('students.edit'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const { studentIds, targetSectionId, targetAcademicYearId } = req.body ?? {};
      if (!Array.isArray(studentIds) || studentIds.length === 0 || !targetSectionId || !targetAcademicYearId) {
        res.status(400).json({ error: 'Students, target section, and target academic year are required.' });
        return;
      }

      const promotedCount = await db.transaction(async (tx) => {
        const years = await tx.select().from(academicYears).where(eq(academicYears.organizationId, ctx.organizationId));
        const from = years.find((y) => y.id === ctx.activeAcademicYearId);
        const to = years.find((y) => y.id === targetAcademicYearId);
        if (!from || !to || to.startDate <= from.startDate) throw new Refused(400, 'Choose an academic year after the current one.');
        const sec = await campusSection(tx, ctx.organizationId, ctx.activeCampusId, targetSectionId);

        const ids = [...new Set(studentIds.map(String))];
        const chosen = await tx
          .select({ student: students, enrollmentId: studentEnrollments.id })
          .from(students)
          .innerJoin(studentEnrollments, and(eq(studentEnrollments.studentId, students.id), eq(studentEnrollments.academicYearId, from.id), eq(studentEnrollments.isCurrent, true)))
          .where(and(inArray(students.id, ids), eq(students.campusId, ctx.activeCampusId), eq(students.status, 'active')))
          .orderBy(asc(studentEnrollments.rollNumber))
          .for('update');
        if (chosen.length !== ids.length) throw new Refused(400, 'Only active students enrolled this year on this campus can be promoted.');
        const already = await tx
          .select({ studentId: studentEnrollments.studentId })
          .from(studentEnrollments)
          .where(and(inArray(studentEnrollments.studentId, ids), eq(studentEnrollments.academicYearId, to.id)));
        if (already.length) {
          const names = chosen.filter((c) => already.some((a) => a.studentId === c.student.id)).map((c) => `${c.student.firstName} ${c.student.lastName}`);
          throw new Refused(409, `Already enrolled in ${to.name}: ${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''}.`);
        }

        // The old enrolment keeps isCurrent, so the student stays on this year's registers until the new year is activated.
        await tx.update(studentEnrollments).set({ status: 'promoted' }).where(inArray(studentEnrollments.id, chosen.map((c) => c.enrollmentId)));
        let roll = Number(await nextRollNumber(tx, to.id, sec.id));
        await tx.insert(studentEnrollments).values(
          chosen.map((c) => ({
            organizationId: ctx.organizationId,
            campusId: sec.campusId,
            studentId: c.student.id,
            academicYearId: to.id,
            classId: sec.classId,
            sectionId: sec.id,
            rollNumber: String(roll++).padStart(2, '0'),
            enrollmentDate: todayPK(),
            status: 'active',
            isCurrent: true,
          })),
        );
        await tx.insert(studentLifecycleEvents).values(
          chosen.map((c) => ({
            organizationId: ctx.organizationId,
            studentId: c.student.id,
            eventType: 'promoted',
            fromCampusId: sec.campusId,
            toCampusId: sec.campusId,
            fromAcademicYearId: from.id,
            toAcademicYearId: to.id,
            approvedBy: ctx.profileId,
            eventDate: todayPK(),
            remarks: `Promoted to section ${sec.name}`,
          })),
        );
        return chosen.length;
      });

      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'PROMOTE_STUDENTS',
        module: 'students',
        tableName: 'student_enrollments',
        newValues: { promotedCount, targetSectionId, targetAcademicYearId },
      });
      res.json({ ok: true, promotedCount });
    } catch (err) {
      sendError(res, err, 'Promote students error', 'Unable to promote selected students.');
    }
  },
);

admissionsStudentsRouter.post(
  '/students/import',
  requirePermission('students.create'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const rows: any[] = Array.isArray(req.body?.rows) ? req.body.rows : [];
      if (!rows.length) throw new Refused(400, 'CSV rows and target section are required.');
      if (rows.length > 500) throw new Refused(400, 'Import at most 500 students at a time.');

      // Everything is checked first: a wrong row stops the import instead of being skipped or filled with made-up data.
      const people = rows.map((r, i) => {
        const who = `Row ${i + 1}: `;
        const field = (name: string, label: string) => {
          const value = String(r?.[name] ?? '').trim();
          if (!value) throw new Refused(400, `${who}${label} is missing.`);
          return value;
        };
        const phone = phoneOf(field('guardianPhone', 'guardian phone'), who);
        return {
          student: {
            firstName: nameOf(field('firstName', 'first name')),
            lastName: nameOf(field('lastName', 'last name')),
            gender: genderOf(r.gender, who),
            dateOfBirth: birthDate(r.dateOfBirth, who),
            bFormNumber: bFormOf(r.bFormNumber, who),
            address: String(r.address || 'Lahore'),
            city: String(r.city || 'Lahore'),
            emergencyContact: phone,
          },
          guardian: { fullName: nameOf(field('guardianName', 'guardian name')), primaryPhone: phone },
        };
      });
      // A row may name its own class and section; the rest go to the section chosen in the form.
      const place = await db
        .select({ id: sections.id, name: sections.name, className: classes.name })
        .from(sections)
        .innerJoin(classes, eq(classes.id, sections.classId))
        .where(and(eq(sections.organizationId, ctx.organizationId), eq(sections.campusId, ctx.activeCampusId)));
      const norm = (t: unknown) => String(t ?? '').trim().toLowerCase();
      const sectionOf = rows.map((r, i) => {
        if (!norm(r?.class) && !norm(r?.section)) return String(req.body?.sectionId);
        const hit = place.find((s) => norm(s.className) === norm(r.class) && norm(s.name) === norm(r.section));
        if (!hit) throw new Refused(400, `Row ${i + 1}: there is no section "${r.class} ${r.section}" on this campus.`);
        return hit.id;
      });
      const family = await db.transaction(async (tx) => {
        const all: FamilyRow[] = [];
        for (const sectionId of new Set(sectionOf)) {
          const section = await campusSection(tx, ctx.organizationId, ctx.activeCampusId, sectionId);
          all.push(...(await enrol(tx, ctx, section, people.filter((_, i) => sectionOf[i] === sectionId))).family);
        }
        return all;
      });

      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'IMPORT_STUDENTS',
        module: 'students',
        tableName: 'students',
        newValues: { count: people.length },
      });
      res.status(201).json({ ok: true, imported: people.length, ...(await provisionFamilyLogins(ctx, family)) });
    } catch (err) {
      sendError(res, err, 'Bulk import error', 'Unable to import student records.');
    }
  },
);
