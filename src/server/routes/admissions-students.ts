import { Router } from 'express';
import { eq, and, desc, asc, inArray, like, sql } from 'drizzle-orm';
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
  classes,
  sections,
} from '../../db/schema.ts';
import { type ErpRequest, requirePermission } from '../rbac.ts';
import { writeAuditLog, sanitizeCsvCell } from '../audit.ts';
import { todayPK } from '../../lib/today.ts';

export const admissionsStudentsRouter = Router();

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
async function numbering(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], orgId: string, kind: 'admission' | 'application') {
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
            firstName: String(b.firstName).trim(),
            lastName: String(b.lastName).trim(),
            gender: String(b.gender || 'male'),
            dateOfBirth: String(b.dateOfBirth || '2015-01-01'),
            bFormNumber: b.bFormNumber ? String(b.bFormNumber) : null,
            previousSchool: b.previousSchool ? String(b.previousSchool) : null,
            targetClassId: String(b.targetClassId),
            fatherName: String(b.fatherName).trim(),
            motherName: b.motherName ? String(b.motherName) : null,
            guardianName: String(b.guardianName || b.fatherName).trim(),
            guardianPhone: String(b.guardianPhone).trim(),
            guardianEmail: b.guardianEmail ? String(b.guardianEmail) : null,
            guardianCnic: b.guardianCnic ? String(b.guardianCnic) : null,
            address: String(b.address || 'Lahore'),
            city: String(b.city || 'Lahore'),
            status: b.stage === 'inquiry' ? 'new' : String(b.status || 'new'),
            admissionFeePaid: Boolean(b.admissionFeePaid),
            admissionFeeAmount: String(Number(b.admissionFeeAmount || 15000).toFixed(2)),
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
      console.error('Create admission error:', err);
      res.status(500).json({ error: 'Unable to create admission inquiry/application.' });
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

      const nextStatus = req.body.status || existing.status;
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
        .where(eq(admissionApplications.id, existing.id))
        .returning();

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
      console.error('Update admission error:', err);
      res.status(500).json({ error: 'Unable to update admission application.' });
    }
  },
);

admissionsStudentsRouter.post(
  '/admissions/:id/convert',
  requirePermission('admissions.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const sectionId = String(req.body?.sectionId || '');
      if (!sectionId) {
        res.status(400).json({ error: 'Target section is required to enroll applicant.' });
        return;
      }

      const result = await db.transaction(async (tx) => {
        const [app] = await tx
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

        if (!app) {
          throw new Error('NOT_FOUND');
        }
        if (app.status === 'enrolled') {
          throw new Error('ALREADY_ENROLLED');
        }

        const [sec] = await tx
          .select()
          .from(sections)
          .where(and(eq(sections.id, sectionId), eq(sections.organizationId, ctx.organizationId)))
          .limit(1);
        if (!sec) {
          throw new Error('INVALID_SECTION');
        }

        const admNo = (await numbering(tx, ctx.organizationId, 'admission'))();

        const [student] = await tx
          .insert(students)
          .values({
            organizationId: ctx.organizationId,
            campusId: ctx.activeCampusId,
            admissionApplicationId: app.id,
            admissionNumber: admNo,
            firstName: app.firstName,
            lastName: app.lastName,
            gender: app.gender,
            dateOfBirth: app.dateOfBirth,
            bFormNumber: app.bFormNumber,
            previousSchool: app.previousSchool,
            admissionDate: todayPK(),
            address: app.address,
            city: app.city,
            emergencyContact: app.guardianPhone,
            status: 'active',
          })
          .returning();

        const [guardian] = await tx
          .insert(guardians)
          .values({
            organizationId: ctx.organizationId,
            fullName: app.guardianName,
            fatherName: app.fatherName,
            motherName: app.motherName,
            cnic: app.guardianCnic,
            primaryPhone: app.guardianPhone,
            email: app.guardianEmail,
            address: app.address,
          })
          .returning();

        await tx.insert(studentGuardians).values({
          organizationId: ctx.organizationId,
          studentId: student.id,
          guardianId: guardian.id,
          relationship: 'father',
          isPrimary: true,
        });

        const secEnrs = await tx
          .select({ id: studentEnrollments.id })
          .from(studentEnrollments)
          .where(
            and(
              eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId),
              eq(studentEnrollments.sectionId, sec.id),
            ),
          );
        const rollNo = String(secEnrs.length + 1).padStart(2, '0');

        const [enrollment] = await tx
          .insert(studentEnrollments)
          .values({
            organizationId: ctx.organizationId,
            campusId: ctx.activeCampusId,
            studentId: student.id,
            academicYearId: ctx.activeAcademicYearId,
            classId: sec.classId,
            sectionId: sec.id,
            rollNumber: rollNo,
            enrollmentDate: todayPK(),
            status: 'active',
            isCurrent: true,
          })
          .returning();

        await tx
          .update(admissionApplications)
          .set({
            status: 'enrolled',
            statusLogs: [
              ...app.statusLogs,
              {
                from: app.status,
                to: 'enrolled',
                by: ctx.fullName,
                at: new Date().toISOString(),
                remarks: `Enrolled as ${admNo}`,
              },
            ],
            updatedAt: new Date(),
          })
          .where(eq(admissionApplications.id, app.id));

        return { student, enrollment };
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

      res.status(201).json(result);
    } catch (err: any) {
      if (err?.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Application not found.' });
        return;
      }
      if (err?.message === 'ALREADY_ENROLLED') {
        res.status(409).json({ error: 'Applicant has already been enrolled.' });
        return;
      }
      if (err?.message === 'INVALID_SECTION') {
        res.status(400).json({ error: 'Selected section does not exist.' });
        return;
      }
      console.error('Convert admission error:', err);
      res.status(500).json({ error: 'Unable to convert admission to enrolled student.' });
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
        .where(eq(studentAttendance.studentId, student.id))
        .orderBy(desc(studentAttendance.attendanceDate))
        .limit(30);

      const invRows = await db
        .select()
        .from(invoices)
        .where(eq(invoices.studentId, student.id))
        .orderBy(desc(invoices.billingMonth));

      const payRows = await db
        .select()
        .from(payments)
        .where(eq(payments.studentId, student.id))
        .orderBy(desc(payments.paymentDate));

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
      const b = req.body;
      if (!b.firstName || !b.lastName || !b.sectionId || !b.guardianName || !b.guardianPhone) {
        res.status(400).json({ error: 'Student name, section, and guardian contact are required.' });
        return;
      }

      const created = await db.transaction(async (tx) => {
        const [sec] = await tx
          .select()
          .from(sections)
          .where(and(eq(sections.id, b.sectionId), eq(sections.organizationId, ctx.organizationId)))
          .limit(1);
        if (!sec) throw new Error('INVALID_SECTION');

        const admNo = b.admissionNumber || (await numbering(tx, ctx.organizationId, 'admission'))();

        const [stu] = await tx
          .insert(students)
          .values({
            organizationId: ctx.organizationId,
            campusId: ctx.activeCampusId,
            admissionNumber: admNo,
            firstName: String(b.firstName).trim(),
            lastName: String(b.lastName).trim(),
            gender: String(b.gender || 'male'),
            dateOfBirth: String(b.dateOfBirth || '2014-01-01'),
            bFormNumber: b.bFormNumber || null,
            bloodGroup: b.bloodGroup || null,
            admissionDate: todayPK(),
            address: String(b.address || 'Lahore'),
            city: String(b.city || 'Lahore'),
            emergencyContact: String(b.guardianPhone).trim(),
            concessionIds: Array.isArray(b.concessionIds) ? b.concessionIds : [],
          })
          .returning();

        const [g] = await tx
          .insert(guardians)
          .values({
            organizationId: ctx.organizationId,
            fullName: String(b.guardianName).trim(),
            fatherName: String(b.guardianName).trim(),
            cnic: b.guardianCnic || null,
            primaryPhone: String(b.guardianPhone).trim(),
            email: b.guardianEmail || null,
            occupation: b.guardianOccupation || null,
            address: String(b.address || 'Lahore'),
          })
          .returning();

        await tx.insert(studentGuardians).values({
          organizationId: ctx.organizationId,
          studentId: stu.id,
          guardianId: g.id,
          relationship: 'father',
          isPrimary: true,
        });

        const secEnrs = await tx
          .select({ id: studentEnrollments.id })
          .from(studentEnrollments)
          .where(
            and(
              eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId),
              eq(studentEnrollments.sectionId, sec.id),
            ),
          );
        const rollNo = String(secEnrs.length + 1).padStart(2, '0');

        const [enr] = await tx
          .insert(studentEnrollments)
          .values({
            organizationId: ctx.organizationId,
            campusId: ctx.activeCampusId,
            studentId: stu.id,
            academicYearId: ctx.activeAcademicYearId,
            classId: sec.classId,
            sectionId: sec.id,
            rollNumber: rollNo,
            enrollmentDate: todayPK(),
            isCurrent: true,
          })
          .returning();

        return { student: stu, enrollment: enr };
      });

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

      res.status(201).json(created);
    } catch (err: any) {
      if (err?.message === 'INVALID_SECTION') {
        res.status(400).json({ error: 'Invalid class section selected.' });
        return;
      }
      console.error('Create student error:', err);
      res.status(500).json({ error: 'Unable to create student record.' });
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
        .where(and(eq(students.id, req.params.id), eq(students.organizationId, ctx.organizationId)))
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Student not found.' });
        return;
      }

      const b = req.body;
      const [updated] = await db
        .update(students)
        .set({
          firstName: b.firstName ?? existing.firstName,
          lastName: b.lastName ?? existing.lastName,
          bFormNumber: b.bFormNumber ?? existing.bFormNumber,
          bloodGroup: b.bloodGroup ?? existing.bloodGroup,
          address: b.address ?? existing.address,
          city: b.city ?? existing.city,
          emergencyContact: b.emergencyContact ?? existing.emergencyContact,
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
      console.error('Update student error:', err);
      res.status(500).json({ error: 'Unable to update student details.' });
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
        .where(and(eq(students.id, req.params.id), eq(students.organizationId, ctx.organizationId)))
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
      const { eventType, toCampusId, toSectionId, remarks } = req.body;

      await db.transaction(async (tx) => {
        const [stu] = await tx
          .select()
          .from(students)
          .where(and(eq(students.id, req.params.id), eq(students.organizationId, ctx.organizationId)))
          .limit(1);
        if (!stu) throw new Error('NOT_FOUND');

        const tcNo =
          eventType === 'external_transfer' || eventType === 'withdrawal'
            ? `TC-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`
            : null;

        await tx.insert(studentLifecycleEvents).values({
          organizationId: ctx.organizationId,
          studentId: stu.id,
          eventType: String(eventType),
          fromCampusId: stu.campusId,
          toCampusId: toCampusId || null,
          fromAcademicYearId: ctx.activeAcademicYearId,
          tcNumber: tcNo,
          remarks: remarks || null,
          approvedBy: ctx.profileId,
          eventDate: todayPK(),
        });

        if (eventType === 'inter_campus_transfer' && toCampusId && toSectionId) {
          const [sec] = await tx.select().from(sections).where(eq(sections.id, toSectionId)).limit(1);
          if (!sec) throw new Error('INVALID_SECTION');

          await tx
            .update(students)
            .set({ campusId: toCampusId, updatedAt: new Date() })
            .where(eq(students.id, stu.id));

          await tx
            .update(studentEnrollments)
            .set({
              campusId: toCampusId,
              classId: sec.classId,
              sectionId: sec.id,
            })
            .where(
              and(
                eq(studentEnrollments.studentId, stu.id),
                eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId),
              ),
            );
        } else {
          const newStatus = eventType === 'withdrawal' ? 'withdrawn' : 'transferred';
          await tx
            .update(students)
            .set({ status: newStatus, updatedAt: new Date() })
            .where(eq(students.id, stu.id));
          await tx
            .update(studentEnrollments)
            .set({ status: newStatus, isCurrent: false })
            .where(
              and(
                eq(studentEnrollments.studentId, stu.id),
                eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId),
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
        recordId: req.params.id,
        newValues: { eventType, toCampusId, remarks },
      });

      res.json({ ok: true });
    } catch (err: any) {
      if (err?.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Student not found.' });
        return;
      }
      console.error('Transfer student error:', err);
      res.status(500).json({ error: 'Unable to process student transfer/withdrawal.' });
    }
  },
);

admissionsStudentsRouter.post(
  '/students/promote',
  requirePermission('students.edit'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const { studentIds, targetSectionId, targetAcademicYearId } = req.body;
      if (!Array.isArray(studentIds) || studentIds.length === 0 || !targetSectionId || !targetAcademicYearId) {
        res.status(400).json({ error: 'Students, target section, and target academic year are required.' });
        return;
      }

      const promotedCount = await db.transaction(async (tx) => {
        const [sec] = await tx
          .select()
          .from(sections)
          .where(and(eq(sections.id, targetSectionId), eq(sections.organizationId, ctx.organizationId)))
          .limit(1);
        if (!sec) throw new Error('INVALID_SECTION');

        const existingInSec = await tx
          .select({ id: studentEnrollments.id })
          .from(studentEnrollments)
          .where(
            and(
              eq(studentEnrollments.academicYearId, targetAcademicYearId),
              eq(studentEnrollments.sectionId, sec.id),
            ),
          );
        let rollIdx = existingInSec.length;

        let count = 0;
        for (const sid of studentIds) {
          rollIdx += 1;
          await tx
            .update(studentEnrollments)
            .set({ status: 'promoted', isCurrent: false })
            .where(
              and(
                eq(studentEnrollments.studentId, sid),
                eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId),
              ),
            );

          await tx
            .insert(studentEnrollments)
            .values({
              organizationId: ctx.organizationId,
              campusId: sec.campusId,
              studentId: sid,
              academicYearId: targetAcademicYearId,
              classId: sec.classId,
              sectionId: sec.id,
              rollNumber: String(rollIdx).padStart(2, '0'),
              enrollmentDate: todayPK(),
              status: 'active',
              isCurrent: true,
            })
            .onConflictDoNothing();

          await tx.insert(studentLifecycleEvents).values({
            organizationId: ctx.organizationId,
            studentId: sid,
            eventType: 'promoted',
            fromCampusId: sec.campusId,
            toCampusId: sec.campusId,
            fromAcademicYearId: ctx.activeAcademicYearId,
            toAcademicYearId: targetAcademicYearId,
            approvedBy: ctx.profileId,
            eventDate: todayPK(),
            remarks: `Promoted to section ${sec.name}`,
          });
          count++;
        }
        return count;
      });

      res.json({ ok: true, promotedCount });
    } catch (err) {
      console.error('Promote students error:', err);
      res.status(500).json({ error: 'Unable to promote selected students.' });
    }
  },
);

admissionsStudentsRouter.post(
  '/students/import',
  requirePermission('students.create'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const { rows, sectionId } = req.body;
      if (!Array.isArray(rows) || rows.length === 0 || !sectionId) {
        res.status(400).json({ error: 'CSV rows and target section are required.' });
        return;
      }

      const imported = await db.transaction(async (tx) => {
        const [sec] = await tx.select().from(sections).where(eq(sections.id, sectionId)).limit(1);
        if (!sec) throw new Error('INVALID_SECTION');

        const nextNumber = await numbering(tx, ctx.organizationId, 'admission');

        const existingSecEnrs = await tx
          .select({ id: studentEnrollments.id })
          .from(studentEnrollments)
          .where(
            and(
              eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId),
              eq(studentEnrollments.sectionId, sec.id),
            ),
          );
        let rollSeq = existingSecEnrs.length;

        let inserted = 0;
        for (const r of rows.slice(0, 100)) {
          if (!r.firstName || !r.lastName) continue;
          rollSeq += 1;
          const admNo = nextNumber();
          const [stu] = await tx
            .insert(students)
            .values({
              organizationId: ctx.organizationId,
              campusId: ctx.activeCampusId,
              admissionNumber: admNo,
              firstName: String(r.firstName).trim(),
              lastName: String(r.lastName).trim(),
              gender: String(r.gender || 'male').toLowerCase(),
              dateOfBirth: String(r.dateOfBirth || '2014-01-01'),
              bFormNumber: r.bFormNumber ? String(r.bFormNumber) : null,
              admissionDate: todayPK(),
              address: String(r.address || 'Lahore'),
              city: String(r.city || 'Lahore'),
              emergencyContact: String(r.guardianPhone || '0300-0000000'),
            })
            .returning();

          const [g] = await tx
            .insert(guardians)
            .values({
              organizationId: ctx.organizationId,
              fullName: String(r.guardianName || `${r.firstName} Guardian`),
              primaryPhone: String(r.guardianPhone || '0300-0000000'),
            })
            .returning();

          await tx.insert(studentGuardians).values({
            organizationId: ctx.organizationId,
            studentId: stu.id,
            guardianId: g.id,
            relationship: 'father',
            isPrimary: true,
          });

          await tx.insert(studentEnrollments).values({
            organizationId: ctx.organizationId,
            campusId: ctx.activeCampusId,
            studentId: stu.id,
            academicYearId: ctx.activeAcademicYearId,
            classId: sec.classId,
            sectionId: sec.id,
            rollNumber: String(rollSeq).padStart(2, '0'),
            enrollmentDate: todayPK(),
            isCurrent: true,
          });
          inserted++;
        }
        return inserted;
      });

      res.status(201).json({ ok: true, imported });
    } catch (err) {
      console.error('Bulk import error:', err);
      res.status(500).json({ error: 'Unable to import student records.' });
    }
  },
);
