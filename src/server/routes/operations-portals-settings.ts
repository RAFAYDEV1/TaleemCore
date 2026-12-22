import { Router } from 'express';
import { eq, and, desc, asc, inArray, lte, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  organizations,
  campuses,
  roles,
  auditLogs,
  libraryBooks,
  bookIssues,
  transportRoutes,
  studentTransportAssignments,
  inventoryItems,
  inventoryTransactions,
  purchaseOrders,
  announcements,
  notifications,
  students,
  studentEnrollments,
  studentAttendance,
  vendors,
  invoices,
  payments,
  reportCards,
  timetableEntries,
  assignments,
  assignmentSubmissions,
  studyMaterials,
  quizzes,
  quizAttempts,
  examinations,
  employees,
  leaveApplications,
  correctionRequests,
  expenses,
  admissionApplications,
  classes,
  guardians,
  studentGuardians,
} from '../../db/schema.ts';
import crypto from 'node:crypto';
import { decide, type QueueType } from '../approvals.ts';
import { announcementsFor, loadNotifications, markNotificationsRead } from '../notifications.ts';
import { type ErpRequest, type ErpUserContext, clearContextCache, hasPermission, requirePermission } from '../rbac.ts';
import { auditScope, writeAuditLog } from '../audit.ts';
import { checkIds, isoDate, Refused, sendError, UUID } from '../guard.ts';
import { invoiceView, onlinePaymentsLive } from '../invoices.ts';
import { dispatchSmsNotification, getSmsGatewayStatus, normalizePhoneE164 } from '../sms.ts';
import { resolveGatewayFlags } from '../paymentGateways.ts';
import { todayPK } from '../../lib/today.ts';

export const operationsPortalsSettingsRouter = Router();
checkIds(operationsPortalsSettingsRouter, 'id', 'issueId');

const required = (body: any, fields: Record<string, string>) => {
  for (const [field, label] of Object.entries(fields)) {
    if (!String(body?.[field] ?? '').trim()) throw new Refused(400, `${label} is required.`);
  }
};
const amount = (value: unknown, fallback: number, label: string) => {
  const n = value === '' || value == null ? fallback : Number(value);
  if (!(n >= 0 && n < 1e9)) throw new Refused(400, `${label} must be 0 or more.`);
  return n;
};

/** Students enrolled on the campus this year. */
const campusStudents = (ctx: ErpUserContext) =>
  db
    .select({ id: students.id, firstName: students.firstName, lastName: students.lastName, admissionNumber: students.admissionNumber })
    .from(students)
    .innerJoin(studentEnrollments, and(eq(studentEnrollments.studentId, students.id), eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId), eq(studentEnrollments.isCurrent, true)))
    .where(and(eq(students.organizationId, ctx.organizationId), eq(students.campusId, ctx.activeCampusId), eq(students.status, 'active')))
    .orderBy(asc(students.firstName), asc(students.lastName));
const campusStaff = (ctx: ErpUserContext) =>
  db
    .select({ id: employees.id, firstName: employees.firstName, lastName: employees.lastName, employeeCode: employees.employeeCode })
    .from(employees)
    .where(and(eq(employees.organizationId, ctx.organizationId), eq(employees.campusId, ctx.activeCampusId), eq(employees.employmentStatus, 'active')))
    .orderBy(asc(employees.firstName), asc(employees.lastName));

// ============================================================================
// LIBRARY
// ============================================================================

operationsPortalsSettingsRouter.get('/library', requirePermission('library.view'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const books = await db
      .select()
      .from(libraryBooks)
      .where(and(eq(libraryBooks.organizationId, ctx.organizationId), eq(libraryBooks.campusId, ctx.activeCampusId)))
      .orderBy(asc(libraryBooks.title));

    const issues = await db
      .select()
      .from(bookIssues)
      .where(and(eq(bookIssues.organizationId, ctx.organizationId), eq(bookIssues.campusId, ctx.activeCampusId)))
      .orderBy(desc(bookIssues.issuedAt));

    // The borrower list is only for the desk that lends the books.
    const canLend = hasPermission(ctx.permissions, 'library.manage');
    const [kids, staff] = canLend ? await Promise.all([campusStudents(ctx), campusStaff(ctx)]) : [[], []];
    res.json({
      books,
      issues,
      borrowers: [
        ...kids.map((s) => ({ id: s.id, kind: 'student', name: `${s.firstName} ${s.lastName} (${s.admissionNumber})` })),
        ...staff.map((e) => ({ id: e.id, kind: 'employee', name: `${e.firstName} ${e.lastName} (${e.employeeCode})` })),
      ],
    });
  } catch (err) {
    console.error('Library fetch error:', err);
    res.status(500).json({ error: 'Unable to load library catalog.' });
  }
});

operationsPortalsSettingsRouter.post('/library/books', requirePermission('library.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const b = req.body;
    required(b, { title: 'Title', author: 'Author' });
    const copies = Number(b.totalCopies || 1);
    if (!Number.isInteger(copies) || copies < 1 || copies > 10000) throw new Refused(400, 'Copies must be a whole number of 1 or more.');
    const [created] = await db
      .insert(libraryBooks)
      .values({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        category: String(b.category || 'General'),
        isbn: b.isbn || null,
        title: String(b.title).trim(),
        author: String(b.author).trim(),
        publisher: b.publisher || null,
        shelfLocation: b.shelfLocation || null,
        totalCopies: copies,
        availableCopies: copies,
      })
      .returning();
    res.status(201).json({ book: created });
  } catch (err) {
    sendError(res, err, 'Add book error', 'Unable to add library book.');
  }
});

operationsPortalsSettingsRouter.post('/library/issue', requirePermission('library.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const { bookId, studentId, employeeId } = req.body ?? {};
    const dueDate = req.body?.dueDate ? isoDate(req.body.dueDate) : todayPK(14);
    if (!dueDate || dueDate < todayPK()) throw new Refused(400, 'The due date cannot be in the past.');
    if (Boolean(studentId) === Boolean(employeeId)) throw new Refused(400, 'Choose one borrower.');
    const borrower = studentId
      ? (await campusStudents(ctx)).find((s) => s.id === studentId)
      : (await campusStaff(ctx)).find((e) => e.id === employeeId);
    if (!borrower) throw new Refused(400, 'The borrower is not active on this campus.');
    const issue = await db.transaction(async (tx) => {
      const [bookRow] = await tx
        .select()
        .from(libraryBooks)
        .where(and(eq(libraryBooks.id, String(bookId)), eq(libraryBooks.organizationId, ctx.organizationId), eq(libraryBooks.campusId, ctx.activeCampusId)))
        .for('update');
      if (!bookRow) throw new Refused(404, 'Book not found on this campus.');
      if (bookRow.availableCopies <= 0) throw new Refused(409, 'No available copies left to issue.');

      await tx
        .update(libraryBooks)
        .set({ availableCopies: bookRow.availableCopies - 1 })
        .where(eq(libraryBooks.id, bookId));

      const [created] = await tx
        .insert(bookIssues)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          bookId,
          borrowerName: `${borrower.firstName} ${borrower.lastName}`,
          studentId: studentId || null,
          employeeId: employeeId || null,
          issuedAt: todayPK(),
          dueDate,
          status: 'issued',
        })
        .returning();
      return created;
    });
    res.status(201).json({ issue });
  } catch (err) {
    sendError(res, err, 'Issue book error', 'Unable to issue library book.');
  }
});

operationsPortalsSettingsRouter.post(
  '/library/return/:issueId',
  requirePermission('library.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const updated = await db.transaction(async (tx) => {
        const [issue] = await tx
          .select()
          .from(bookIssues)
          .where(and(eq(bookIssues.id, req.params.issueId), eq(bookIssues.organizationId, ctx.organizationId), eq(bookIssues.campusId, ctx.activeCampusId)))
          .for('update');
        if (!issue) throw new Refused(404, 'Issue record not found.');
        if (issue.status === 'returned') throw new Refused(409, 'This book has already been returned.');

        const fine = amount(req.body?.fineAmount, Number(issue.fineAmount), 'Fine');
        const [saved] = await tx
          .update(bookIssues)
          .set({
            returnedAt: todayPK(),
            fineAmount: fine.toFixed(2),
            status: 'returned',
          })
          .where(eq(bookIssues.id, issue.id))
          .returning();

        await tx.execute(
          sql`UPDATE library_books SET available_copies = LEAST(total_copies, available_copies + 1) WHERE id = ${issue.bookId}`,
        );
        return saved;
      });
      res.json({ issue: updated });
    } catch (err) {
      sendError(res, err, 'Return book error', 'Unable to process book return.');
    }
  },
);

// ============================================================================
// TRANSPORT
// ============================================================================

operationsPortalsSettingsRouter.get('/transport', requirePermission('transport.view'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const routes = await db
      .select()
      .from(transportRoutes)
      .where(and(eq(transportRoutes.organizationId, ctx.organizationId), eq(transportRoutes.campusId, ctx.activeCampusId)));

    const allocations = await db
      .select({
        assignment: studentTransportAssignments,
        student: students,
      })
      .from(studentTransportAssignments)
      .innerJoin(students, eq(studentTransportAssignments.studentId, students.id))
      .where(
        and(
          eq(studentTransportAssignments.organizationId, ctx.organizationId),
          eq(studentTransportAssignments.academicYearId, ctx.activeAcademicYearId),
          eq(studentTransportAssignments.isActive, true),
          eq(students.campusId, ctx.activeCampusId),
          eq(students.status, 'active'),
        ),
      );

    res.json({
      students: hasPermission(ctx.permissions, 'transport.manage')
        ? (await campusStudents(ctx)).map((s) => ({ id: s.id, name: `${s.firstName} ${s.lastName} (${s.admissionNumber})` }))
        : [],
      routes,
      allocations: allocations.map((a) => ({
        ...a.assignment,
        studentName: `${a.student.firstName} ${a.student.lastName}`,
        admissionNumber: a.student.admissionNumber,
      })),
    });
  } catch (err) {
    console.error('Transport fetch error:', err);
    res.status(500).json({ error: 'Unable to load transport workspace.' });
  }
});

operationsPortalsSettingsRouter.post(
  '/transport/routes',
  requirePermission('transport.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const b = req.body;
      required(b, { name: 'Route name', vehicleRegNo: 'Vehicle number', driverName: 'Driver name', driverPhone: 'Driver phone' });
      const [created] = await db
        .insert(transportRoutes)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          name: String(b.name).trim(),
          vehicleRegNo: String(b.vehicleRegNo).trim(),
          vehicleType: String(b.vehicleType || 'Coaster Bus'),
          vehicleCapacity: Math.round(amount(b.vehicleCapacity, 28, 'Vehicle capacity')),
          driverName: String(b.driverName).trim(),
          driverPhone: String(b.driverPhone).trim(),
          licenseNumber: String(b.licenseNumber || 'Not recorded'),
          gpsDeviceId: b.gpsDeviceId || null,
          monthlyFee: amount(b.monthlyFee, 0, 'Monthly fee').toFixed(2),
          stops: Array.isArray(b.stops) ? b.stops : [],
        })
        .returning();
      res.status(201).json({ route: created });
    } catch (err) {
      sendError(res, err, 'Create route error', 'Unable to add transport route.');
    }
  },
);

operationsPortalsSettingsRouter.post(
  '/transport/assign',
  requirePermission('transport.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const { studentId, routeId, stopName } = req.body ?? {};
      const [route] = routeId
        ? await db.select({ id: transportRoutes.id }).from(transportRoutes).where(and(eq(transportRoutes.id, routeId), eq(transportRoutes.campusId, ctx.activeCampusId)))
        : [];
      if (!route || !(await campusStudents(ctx)).some((s) => s.id === studentId)) throw new Refused(400, 'Choose a student and a route of this campus.');
      const [created] = await db
        .insert(studentTransportAssignments)
        .values({
          organizationId: ctx.organizationId,
          studentId,
          academicYearId: ctx.activeAcademicYearId,
          routeId,
          stopName: String(stopName || 'Main Gate Stop'),
        })
        .onConflictDoUpdate({
          target: [studentTransportAssignments.studentId, studentTransportAssignments.academicYearId],
          set: { routeId, stopName: String(stopName || 'Main Gate Stop'), isActive: true },
        })
        .returning();
      res.status(201).json({ assignment: created });
    } catch (err) {
      sendError(res, err, 'Assign transport error', 'Unable to assign student transport.');
    }
  },
);

// ============================================================================
// INVENTORY & PURCHASE ORDERS
// ============================================================================

operationsPortalsSettingsRouter.get('/inventory', requirePermission('inventory.view'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const items = await db
      .select()
      .from(inventoryItems)
      .where(and(eq(inventoryItems.organizationId, ctx.organizationId), eq(inventoryItems.campusId, ctx.activeCampusId)))
      .orderBy(asc(inventoryItems.name));

    const txns = await db
      .select()
      .from(inventoryTransactions)
      .where(and(eq(inventoryTransactions.organizationId, ctx.organizationId), eq(inventoryTransactions.campusId, ctx.activeCampusId)))
      .orderBy(desc(inventoryTransactions.createdAt))
      .limit(50);

    const pos = await db
      .select()
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.organizationId, ctx.organizationId), eq(purchaseOrders.campusId, ctx.activeCampusId)))
      .orderBy(desc(purchaseOrders.createdAt));

    const suppliers = await db
      .select({ id: vendors.id, name: vendors.name })
      .from(vendors)
      .where(and(eq(vendors.organizationId, ctx.organizationId), eq(vendors.isActive, true)))
      .orderBy(asc(vendors.name));

    res.json({ items, transactions: txns, purchaseOrders: pos, vendors: suppliers });
  } catch (err) {
    console.error('Inventory fetch error:', err);
    res.status(500).json({ error: 'Unable to load inventory & procurement.' });
  }
});

operationsPortalsSettingsRouter.post(
  '/inventory/items',
  requirePermission('inventory.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const b = req.body;
      required(b, { sku: 'SKU', name: 'Item name' });
      const [created] = await db
        .insert(inventoryItems)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          category: String(b.category || 'Stationery'),
          sku: String(b.sku).trim().toUpperCase(),
          name: String(b.name).trim(),
          unit: String(b.unit || 'pcs'),
          currentStock: amount(b.currentStock, 0, 'Opening stock').toFixed(2),
          minStockLevel: amount(b.minStockLevel, 5, 'Minimum stock').toFixed(2),
          isAsset: Boolean(b.isAsset),
        })
        .returning();
      res.status(201).json({ item: created });
    } catch (err) {
      sendError(res, err, 'Create inventory item error', 'Unable to add inventory item.', 'An item with this SKU already exists on this campus.');
    }
  },
);

operationsPortalsSettingsRouter.post(
  '/inventory/transactions',
  requirePermission('inventory.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const { itemId, txnType, quantity, allocatedTo, remarks } = req.body;
      const qty = Number(quantity);
      if (!(qty >= 0.01 && qty < 1e9)) {
        res.status(400).json({ error: 'Quantity must be positive.' });
        return;
      }
      if (!itemId || !['stock_in', 'stock_out', 'asset_allocation'].includes(txnType)) throw new Refused(400, 'Choose an item and a movement type.');

      const txn = await db.transaction(async (tx) => {
        const locked = await tx.execute(
          sql`SELECT id, current_stock FROM inventory_items WHERE id = ${itemId} AND organization_id = ${ctx.organizationId} AND campus_id = ${ctx.activeCampusId} FOR UPDATE`,
        );
        const itemRow: any = locked.rows[0];
        if (!itemRow) throw new Refused(404, 'Item not found on this campus.');

        const curr = Number(itemRow.current_stock);
        const nextBal = txnType === 'stock_in' ? curr + qty : curr - qty;
        if (nextBal < 0) throw new Error('INSUFFICIENT_STOCK');

        await tx
          .update(inventoryItems)
          .set({ currentStock: nextBal.toFixed(2), updatedAt: new Date() })
          .where(eq(inventoryItems.id, itemId));

        const [created] = await tx
          .insert(inventoryTransactions)
          .values({
            organizationId: ctx.organizationId,
            campusId: ctx.activeCampusId,
            itemId,
            txnType: String(txnType),
            quantity: qty.toFixed(2),
            balanceAfter: nextBal.toFixed(2),
            allocatedTo: allocatedTo || null,
            remarks: remarks || null,
          })
          .returning();
        return created;
      });
      res.status(201).json({ transaction: txn });
    } catch (err: any) {
      if (err?.message === 'INSUFFICIENT_STOCK') {
        res.status(409).json({ error: 'Insufficient stock balance for stock-out.' });
        return;
      }
      sendError(res, err, 'Inventory transaction error', 'Unable to record stock movement.');
    }
  },
);

operationsPortalsSettingsRouter.post(
  '/inventory/purchase-orders',
  requirePermission('inventory.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const b = req.body;
      required(b, { title: 'Title' });
      const items = (Array.isArray(b.items) ? b.items : []).map((it: any) => {
        required(it, { itemName: 'Item name', quantity: 'Quantity' });
        return { itemName: String(it.itemName).trim(), quantity: amount(it.quantity, 0, 'Quantity'), unitPrice: amount(it.unitPrice, 0, 'Unit price') };
      });
      if (!items.length) throw new Refused(400, 'Add at least one item.');
      const total = items.reduce((s: number, it: any) => s + it.quantity * it.unitPrice, 0);
      const [created] = await db
        .insert(purchaseOrders)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          vendorId: b.vendorId || null,
          poNumber: `PO-${todayPK().slice(0, 4)}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
          title: String(b.title).trim(),
          items,
          totalAmount: total.toFixed(2),
          status: 'pending',
        })
        .returning();
      res.status(201).json({ purchaseOrder: created });
    } catch (err) {
      sendError(res, err, 'Create PO error', 'Unable to create purchase order.');
    }
  },
);

// ============================================================================
// PARENT & STUDENT PORTALS (STRICTLY SCOPED TO LINKED RECORDS)
// ============================================================================

operationsPortalsSettingsRouter.get(
  '/portal/parent',
  requirePermission('parent_portal.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      if (!ctx.linkedStudentIds || ctx.linkedStudentIds.length === 0) {
        res.json({ children: [], announcements: [] });
        return;
      }

      const childStudents = await db
        .select()
        .from(students)
        .where(and(eq(students.organizationId, ctx.organizationId), inArray(students.id, ctx.linkedStudentIds)));

      const enrs = await db
        .select()
        .from(studentEnrollments)
        .where(
          and(
            eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId),
            inArray(studentEnrollments.studentId, ctx.linkedStudentIds),
          ),
        );

      const childAtt = await db
        .select()
        .from(studentAttendance)
        // Same days as the mobile app: this year, up to today (approved leave is recorded ahead of time).
        .where(and(inArray(studentAttendance.studentId, ctx.linkedStudentIds), eq(studentAttendance.academicYearId, ctx.activeAcademicYearId), lte(studentAttendance.attendanceDate, todayPK())))
        .orderBy(desc(studentAttendance.attendanceDate));

      const childInvoices = await db
        .select()
        .from(invoices)
        .where(inArray(invoices.studentId, ctx.linkedStudentIds))
        .orderBy(desc(invoices.billingMonth));

      const childPayments = await db
        .select()
        .from(payments)
        .where(inArray(payments.studentId, ctx.linkedStudentIds))
        .orderBy(desc(payments.paymentDate));

      const childReports = await db
        .select({
          report: reportCards,
          exam: examinations,
        })
        .from(reportCards)
        .innerJoin(examinations, eq(reportCards.examinationId, examinations.id))
        .where(inArray(reportCards.studentId, ctx.linkedStudentIds));

      const sectionIds = Array.from(new Set(enrs.map((e) => e.sectionId)));
      const childTimetable =
        sectionIds.length > 0
          ? await db.select().from(timetableEntries).where(and(inArray(timetableEntries.sectionId, sectionIds), eq(timetableEntries.academicYearId, ctx.activeAcademicYearId)))
          : [];
      const childHomework =
        sectionIds.length > 0
          ? await db.select().from(assignments).where(and(inArray(assignments.sectionId, sectionIds), eq(assignments.academicYearId, ctx.activeAcademicYearId)))
          : [];
      const childSubmissions = await db.select().from(assignmentSubmissions).where(inArray(assignmentSubmissions.studentId, ctx.linkedStudentIds));

      const orgAnnouncements = await announcementsFor(ctx, 10);

      const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);

      res.json({
        paymentGateways: resolveGatewayFlags(org?.settings?.paymentGateways),
        onlinePaymentsLive: onlinePaymentsLive(org),
        gradingScales: org?.gradingScales || [],
        children: childStudents.map((st) => {
          const enr = enrs.find((e) => e.studentId === st.id) || null;
          return {
            student: st,
            enrollment: enr,
            attendance: childAtt.filter((a) => a.studentId === st.id),
            invoices: childInvoices
              .filter((i) => i.studentId === st.id)
              .map(invoiceView(org)),
            payments: childPayments.filter((p) => p.studentId === st.id),
            reportCards: childReports.filter((r) => r.report.studentId === st.id),
            timetable: enr ? childTimetable.filter((t) => t.sectionId === enr.sectionId) : [],
            assignments: enr ? childHomework.filter((h) => h.sectionId === enr.sectionId) : [],
            submissions: childSubmissions.filter((s) => s.studentId === st.id),
          };
        }),
        announcements: orgAnnouncements,
      });
    } catch (err) {
      console.error('Parent portal error:', err);
      res.status(500).json({ error: 'Unable to load parent portal data.' });
    }
  },
);

operationsPortalsSettingsRouter.get(
  '/portal/student',
  requirePermission('student_portal.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      if (!ctx.linkedStudentId) {
        res.json({ student: null });
        return;
      }

      const [student] = await db
        .select()
        .from(students)
        .where(and(eq(students.id, ctx.linkedStudentId), eq(students.organizationId, ctx.organizationId)))
        .limit(1);

      if (!student) {
        res.status(404).json({ error: 'Student profile not found.' });
        return;
      }

      const [enr] = await db
        .select()
        .from(studentEnrollments)
        .where(
          and(
            eq(studentEnrollments.studentId, student.id),
            eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId),
          ),
        )
        .limit(1);

      const att = await db
        .select()
        .from(studentAttendance)
        .where(and(eq(studentAttendance.studentId, student.id), eq(studentAttendance.academicYearId, ctx.activeAcademicYearId), lte(studentAttendance.attendanceDate, todayPK())))
        .orderBy(desc(studentAttendance.attendanceDate));

      const invs = await db
        .select()
        .from(invoices)
        .where(eq(invoices.studentId, student.id))
        .orderBy(desc(invoices.billingMonth));

      const reps = await db
        .select({ report: reportCards, exam: examinations })
        .from(reportCards)
        .innerJoin(examinations, eq(reportCards.examinationId, examinations.id))
        .where(eq(reportCards.studentId, student.id));

      const tt = enr
        ? await db.select().from(timetableEntries).where(and(eq(timetableEntries.sectionId, enr.sectionId), eq(timetableEntries.academicYearId, ctx.activeAcademicYearId)))
        : [];
      const hw = enr
        ? await db.select().from(assignments).where(and(eq(assignments.sectionId, enr.sectionId), eq(assignments.academicYearId, ctx.activeAcademicYearId)))
        : [];
      const hwSubs = await db.select().from(assignmentSubmissions).where(eq(assignmentSubmissions.studentId, student.id));
      const materials = enr ? await db.select().from(studyMaterials).where(eq(studyMaterials.classId, enr.classId)) : [];
      const quizList = enr ? await db.select().from(quizzes).where(eq(quizzes.sectionId, enr.sectionId)) : [];
      const attempts = await db.select().from(quizAttempts).where(eq(quizAttempts.studentId, student.id));
      const books = await db
        .select({ issue: bookIssues, book: libraryBooks })
        .from(bookIssues)
        .innerJoin(libraryBooks, eq(bookIssues.bookId, libraryBooks.id))
        .where(eq(bookIssues.studentId, student.id));

      const orgAnnouncements = await announcementsFor(ctx, 10);

      const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);

      res.json({
        paymentGateways: resolveGatewayFlags(org?.settings?.paymentGateways),
        onlinePaymentsLive: onlinePaymentsLive(org),
        gradingScales: org?.gradingScales || [],
        student,
        enrollment: enr || null,
        attendance: att,
        invoices: invs.map(invoiceView(org)),
        reportCards: reps,
        timetable: tt,
        assignments: hw,
        submissions: hwSubs,
        materials,
        // The answer key stays on the server.
        quizzes: quizList.map((q) => ({ ...q, questions: q.questions.map(({ correctOptionIndex: _, ...rest }) => rest) })),
        quizAttempts: attempts,
        libraryIssues: books,
        announcements: orgAnnouncements,
      });
    } catch (err) {
      console.error('Student portal error:', err);
      res.status(500).json({ error: 'Unable to load student portal.' });
    }
  },
);

// ============================================================================
// COMMUNICATIONS, REPORTS & SETTINGS
// ============================================================================

operationsPortalsSettingsRouter.get(
  '/communications',
  requirePermission('communications.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const ann = await announcementsFor(ctx, 100, hasPermission(ctx.permissions, 'communications.manage'));

      res.json({ announcements: ann, notifications: await loadNotifications(ctx, 50) });
    } catch (err) {
      console.error('Communications fetch error:', err);
      res.status(500).json({ error: 'Unable to load announcements & notifications.' });
    }
  },
);

operationsPortalsSettingsRouter.post(
  '/communications/announcements',
  requirePermission('communications.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const b = req.body ?? {};
      required(b, { title: 'Title', body: 'Message' });
      const targetRoles: string[] = Array.isArray(b.targetRoles) && b.targetRoles.length ? b.targetRoles.map(String) : ['all'];
      if (targetRoles.some((r) => !['all', 'parent', 'student', 'teacher', 'staff'].includes(r))) throw new Refused(400, 'Choose who the announcement is for.');
      // null means every campus, which only someone with access to every campus may choose.
      if (b.campusId === null && !ctx.orgWideAccess) throw new Refused(403, 'You can only publish to your own campus.');
      const campusId = b.campusId === null ? null : ctx.activeCampusId;
      const [created] = await db
        .insert(announcements)
        .values({
          organizationId: ctx.organizationId,
          campusId,
          title: String(b.title).trim(),
          body: String(b.body).trim(),
          targetRoles,
          createdBy: ctx.profileId,
        })
        .returning();

      await db.insert(notifications).values({
        organizationId: ctx.organizationId,
        campusId,
        recipientLabel: targetRoles.join(', '),
        channel: 'in_app',
        deliveryStatus: 'delivered',
        eventCode: 'ANNOUNCEMENT',
        title: created.title,
        message: created.body,
      });

      res.status(201).json({ announcement: created });
    } catch (err) {
      sendError(res, err, 'Publish announcement error', 'Unable to publish announcement.');
    }
  },
);

operationsPortalsSettingsRouter.patch('/communications/notifications/:id/read', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    await markNotificationsRead(ctx, req.params.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Unable to mark notification read.' });
  }
});

operationsPortalsSettingsRouter.get(
  '/communications/sms/overview',
  requirePermission('communications.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);

      const smsLogs = await db
        .select()
        .from(notifications)
        .where(and(eq(notifications.organizationId, ctx.organizationId), eq(notifications.channel, 'sms')))
        .orderBy(desc(notifications.createdAt))
        .limit(100);

      const stuRows = await db
        .select()
        .from(students)
        .where(and(eq(students.organizationId, ctx.organizationId), eq(students.campusId, ctx.activeCampusId), eq(students.status, 'active')));

      const empRows = await db
        .select()
        .from(employees)
        .where(and(eq(employees.organizationId, ctx.organizationId), eq(employees.campusId, ctx.activeCampusId), eq(employees.employmentStatus, 'active')));

      const openInvoices = await db
        .select()
        .from(invoices)
        .where(and(eq(invoices.organizationId, ctx.organizationId), eq(invoices.campusId, ctx.activeCampusId)));

      const defaulterStudentIds = new Set(
        openInvoices
          .filter((i) => i.status === 'overdue' || i.status === 'unpaid' || i.status === 'partial')
          .map((i) => i.studentId),
      );

      res.json({
        gatewayStatus: getSmsGatewayStatus(),
        smsEnabled: Boolean(org?.settings?.notificationChannels?.sms),
        autoNotifyAbsentParents: Boolean(org?.settings?.autoNotifyAbsentParents),
        counts: {
          activeStudents: stuRows.length,
          activeStaff: empRows.length,
          feeDefaulters: defaulterStudentIds.size,
        },
        smsLogs,
      });
    } catch (err) {
      console.error('SMS overview error:', err);
      res.status(500).json({ error: 'Unable to load SMS notification center.' });
    }
  },
);

operationsPortalsSettingsRouter.patch('/communications/sms/settings', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    if (!hasPermission(ctx.permissions, 'settings.manage') && !hasPermission(ctx.permissions, 'communications.manage')) {
      res.status(403).json({ error: 'Forbidden: Missing permission to update SMS settings.' });
      return;
    }

    const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);
    if (!org) {
      res.status(404).json({ error: 'Organization not found.' });
      return;
    }

    const smsEnabled = Boolean(req.body?.smsEnabled);
    const autoNotifyAbsentParents =
      typeof req.body?.autoNotifyAbsentParents === 'boolean'
        ? req.body.autoNotifyAbsentParents
        : org.settings.autoNotifyAbsentParents;

    const nextSettings = {
      ...org.settings,
      autoNotifyAbsentParents,
      notificationChannels: {
        ...org.settings.notificationChannels,
        sms: smsEnabled,
      },
    };

    await db
      .update(organizations)
      .set({ settings: nextSettings, updatedAt: new Date() })
      .where(eq(organizations.id, org.id));

    await writeAuditLog({
      organizationId: ctx.organizationId,
      campusId: ctx.activeCampusId,
      actorUserId: ctx.profileId,
      actorName: ctx.fullName,
      action: 'UPDATE_SMS_NOTIFICATION_SETTINGS',
      module: 'communications',
      tableName: 'organizations',
      recordId: org.id,
      newValues: { smsEnabled, autoNotifyAbsentParents },
    });

    res.json({ ok: true, smsEnabled, autoNotifyAbsentParents });
  } catch (err) {
    console.error('SMS settings update error:', err);
    res.status(500).json({ error: 'Unable to update SMS notification settings.' });
  }
});

operationsPortalsSettingsRouter.post(
  '/communications/sms/send',
  requirePermission('communications.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const { audience = 'custom', classId, customPhones, title, message } = req.body || {};
      const cleanMessage = String(message || '').trim();
      const cleanTitle = String(title || 'School SMS Alert').trim();

      if (!cleanMessage) {
        res.status(400).json({ error: 'SMS message body is required.' });
        return;
      }
      if (cleanMessage.length > 640) {
        res.status(400).json({ error: 'SMS message cannot exceed 640 characters.' });
        return;
      }

      const recipientMap = new Map<string, { phone: string; name: string }>();

      if (audience === 'custom') {
        const rawList = String(customPhones || '')
          .split(/[\n,;]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        for (const p of rawList) {
          const norm = normalizePhoneE164(p);
          if (norm) {
            recipientMap.set(norm, { phone: norm, name: 'Custom Recipient' });
          } else if (!recipientMap.has(p)) {
            recipientMap.set(p, { phone: p, name: 'Custom Recipient' });
          }
        }
      } else if (audience === 'all_staff') {
        const staffRows = await db
          .select()
          .from(employees)
          .where(and(eq(employees.organizationId, ctx.organizationId), eq(employees.campusId, ctx.activeCampusId), eq(employees.employmentStatus, 'active')));
        for (const emp of staffRows) {
          if (!emp.phone) continue;
          const key = normalizePhoneE164(emp.phone) || emp.phone;
          recipientMap.set(key, { phone: emp.phone, name: `${emp.firstName} ${emp.lastName}` });
        }
      } else {
        // Guardian / Parent audiences: all_guardians | class_guardians | fee_defaulters
        const campusStudents = await db
          .select()
          .from(students)
          .where(and(eq(students.organizationId, ctx.organizationId), eq(students.campusId, ctx.activeCampusId), eq(students.status, 'active')));

        let targetStudents = campusStudents;

        if (audience === 'class_guardians' && classId) {
          const classEnrs = await db
            .select({ studentId: studentEnrollments.studentId })
            .from(studentEnrollments)
            .where(
              and(
                eq(studentEnrollments.organizationId, ctx.organizationId),
                eq(studentEnrollments.campusId, ctx.activeCampusId),
                eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId),
                eq(studentEnrollments.classId, String(classId)),
                eq(studentEnrollments.isCurrent, true),
              ),
            );
          const idSet = new Set(classEnrs.map((e) => e.studentId));
          targetStudents = campusStudents.filter((s) => idSet.has(s.id));
        } else if (audience === 'fee_defaulters') {
          const invs = await db
            .select()
            .from(invoices)
            .where(and(eq(invoices.organizationId, ctx.organizationId), eq(invoices.campusId, ctx.activeCampusId)));
          const idSet = new Set(
            invs
              .filter((i) => i.status === 'overdue' || i.status === 'unpaid' || i.status === 'partial')
              .map((i) => i.studentId),
          );
          targetStudents = campusStudents.filter((s) => idSet.has(s.id));
        }

        const studentIds = targetStudents.map((s) => s.id);
        const sgLinks =
          studentIds.length > 0
            ? await db
                .select({
                  studentId: studentGuardians.studentId,
                  primaryPhone: guardians.primaryPhone,
                  fullName: guardians.fullName,
                })
                .from(studentGuardians)
                .innerJoin(guardians, eq(studentGuardians.guardianId, guardians.id))
                .where(inArray(studentGuardians.studentId, studentIds))
            : [];

        const guardianByStudent = new Map<string, { phone: string; name: string }>();
        for (const g of sgLinks) {
          if (!guardianByStudent.has(g.studentId) && g.primaryPhone) {
            guardianByStudent.set(g.studentId, { phone: g.primaryPhone, name: g.fullName });
          }
        }

        for (const st of targetStudents) {
          const g = guardianByStudent.get(st.id);
          const phone = g?.phone || st.emergencyContact;
          if (!phone) continue;
          const key = normalizePhoneE164(phone) || phone;
          recipientMap.set(key, {
            phone,
            name: g?.name || `${st.firstName} ${st.lastName} Guardian`,
          });
        }
      }

      if (recipientMap.size === 0) {
        res.status(400).json({ error: 'No valid recipient phone numbers matched the selected audience.' });
        return;
      }

      const targets = Array.from(recipientMap.values()).slice(0, 100);
      const results = [];
      for (const target of targets) {
        const result = await dispatchSmsNotification({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          recipientPhone: target.phone,
          recipientName: target.name,
          eventCode: audience === 'fee_defaulters' ? 'FEE_REMINDER_SMS' : 'SMS_CAMPAIGN',
          title: cleanTitle,
          message: cleanMessage,
        });
        results.push(result);
      }

      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'SEND_SMS_NOTIFICATION',
        module: 'communications',
        tableName: 'notifications',
        newValues: {
          audience,
          recipientCount: targets.length,
          deliveredCount: results.filter((r) => r.sent).length,
          providerMode: getSmsGatewayStatus().providerMode,
        },
      });

      res.status(201).json({
        ok: true,
        sentCount: results.filter((r) => r.sent).length,
        failedCount: results.filter((r) => !r.sent).length,
        providerMode: getSmsGatewayStatus().providerMode,
      });
    } catch (err) {
      console.error('Send SMS error:', err);
      res.status(500).json({ error: 'Unable to dispatch SMS notifications.' });
    }
  },
);

operationsPortalsSettingsRouter.get('/reports/summary', requirePermission('reports.view'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const stuRows = await db
      .select()
      .from(students)
      .where(and(eq(students.organizationId, ctx.organizationId), eq(students.campusId, ctx.activeCampusId)));

    const invRows = await db
      .select()
      .from(invoices)
      .where(and(eq(invoices.organizationId, ctx.organizationId), eq(invoices.campusId, ctx.activeCampusId)));

    const attRows = await db
      .select()
      .from(studentAttendance)
      .where(and(eq(studentAttendance.organizationId, ctx.organizationId), eq(studentAttendance.campusId, ctx.activeCampusId), lte(studentAttendance.attendanceDate, todayPK())));

    const empRows = await db
      .select()
      .from(employees)
      .where(and(eq(employees.organizationId, ctx.organizationId), eq(employees.campusId, ctx.activeCampusId)));

    res.json({
      studentCount: stuRows.length,
      activeStudents: stuRows.filter((s) => s.status === 'active').length,
      totalFeeBilled: invRows.reduce((s, i) => s + Number(i.totalAmount), 0),
      totalFeeCollected: invRows.reduce((s, i) => s + Number(i.paidAmount), 0),
      overdueChallans: invRows.map(invoiceView(undefined)).filter((i) => i.status === 'overdue' || i.status === 'unpaid' || i.status === 'partial'),
      attendanceRecordsCount: attRows.length,
      staffCount: empRows.length,
      monthlyPayrollCommitment: empRows.reduce((s, e) => s + Number(e.basicSalary), 0),
    });
  } catch (err) {
    console.error('Reports summary error:', err);
    res.status(500).json({ error: 'Unable to compile analytics report.' });
  }
});

operationsPortalsSettingsRouter.get('/settings', requirePermission('settings.view'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);
    const campusList = await db.select().from(campuses).where(eq(campuses.organizationId, ctx.organizationId));
    const roleList = await db.select().from(roles).where(eq(roles.organizationId, ctx.organizationId));
    const logs = await db
      .select()
      .from(auditLogs)
      .where(auditScope(ctx))
      .orderBy(desc(auditLogs.createdAt))
      .limit(60);

    res.json({ organization: org, campuses: campusList, roles: roleList, auditLogs: logs });
  } catch (err) {
    console.error('Settings fetch error:', err);
    res.status(500).json({ error: 'Unable to load system settings.' });
  }
});

operationsPortalsSettingsRouter.patch(
  '/settings/organization',
  requirePermission('settings.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);
      if (!org) {
        res.status(404).json({ error: 'Organization not found.' });
        return;
      }
      if (req.body?.name !== undefined && !String(req.body.name ?? '').trim()) throw new Refused(400, 'School name cannot be empty.');

      const [updated] = await db
        .update(organizations)
        .set({
          name: req.body.name ?? org.name,
          phone: req.body.phone ?? org.phone,
          email: req.body.email ?? org.email,
          address: req.body.address ?? org.address,
          settings: req.body.settings ? { ...org.settings, ...req.body.settings } : org.settings,
          updatedAt: new Date(),
        })
        .where(eq(organizations.id, org.id))
        .returning();

      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'UPDATE_ORG_SETTINGS',
        module: 'settings',
        tableName: 'organizations',
        recordId: org.id,
      });

      res.json({ organization: updated });
    } catch (err) {
      sendError(res, err, 'Update org settings error', 'Unable to save organization settings.');
    }
  },
);

operationsPortalsSettingsRouter.patch(
  '/settings/roles/:id',
  requirePermission('settings.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      if (!Array.isArray(req.body?.permissions)) throw new Refused(400, 'Send the full list of permissions for the role.');
      const [updated] = await db
        .update(roles)
        .set({ permissions: req.body.permissions.map(String) })
        .where(and(eq(roles.id, req.params.id), eq(roles.organizationId, ctx.organizationId)))
        .returning();
      if (!updated) throw new Refused(404, 'Role not found.');
      clearContextCache();

      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'UPDATE_ROLE_PERMISSIONS',
        module: 'settings',
        tableName: 'roles',
        recordId: req.params.id,
        newValues: { permissionsCount: updated?.permissions?.length || 0 },
      });

      res.json({ role: updated });
    } catch (err) {
      sendError(res, err, 'Update role permissions error', 'Unable to update role permissions.');
    }
  },
);

// ============================================================================
// GOVERNANCE: UNIFIED APPROVAL CENTER & IMMUTABLE AUDIT TRAIL
// ============================================================================

operationsPortalsSettingsRouter.get('/governance/approvals', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const allowed =
      hasPermission(ctx.permissions, 'settings.view') ||
      hasPermission(ctx.permissions, 'attendance.approve') ||
      hasPermission(ctx.permissions, 'accounting.manage') ||
      hasPermission(ctx.permissions, 'admissions.manage');
    if (!allowed) {
      res.status(403).json({ error: 'Forbidden: Governance approval access required.' });
      return;
    }

    const stuRows = await db
      .select({ id: students.id, firstName: students.firstName, lastName: students.lastName, admissionNumber: students.admissionNumber })
      .from(students)
      .where(eq(students.organizationId, ctx.organizationId));
    const empRows = await db
      .select({ id: employees.id, firstName: employees.firstName, lastName: employees.lastName, employeeCode: employees.employeeCode })
      .from(employees)
      .where(eq(employees.organizationId, ctx.organizationId));
    const clsRows = await db
      .select({ id: classes.id, name: classes.name })
      .from(classes)
      .where(eq(classes.organizationId, ctx.organizationId));

    const stuMap = Object.fromEntries(stuRows.map((s) => [s.id, `${s.firstName} ${s.lastName} (${s.admissionNumber})`]));
    const empMap = Object.fromEntries(empRows.map((e) => [e.id, `${e.firstName} ${e.lastName} (${e.employeeCode})`]));
    const clsMap = Object.fromEntries(clsRows.map((c) => [c.id, c.name]));

    const leaveRows = await db
      .select()
      .from(leaveApplications)
      .where(and(eq(leaveApplications.organizationId, ctx.organizationId), eq(leaveApplications.campusId, ctx.activeCampusId)))
      .orderBy(desc(leaveApplications.createdAt))
      .limit(60);

    const corrRows = await db
      .select()
      .from(correctionRequests)
      .where(and(eq(correctionRequests.organizationId, ctx.organizationId), eq(correctionRequests.campusId, ctx.activeCampusId)))
      .orderBy(desc(correctionRequests.createdAt))
      .limit(60);

    const expRows = await db
      .select()
      .from(expenses)
      .where(and(eq(expenses.organizationId, ctx.organizationId), eq(expenses.campusId, ctx.activeCampusId)))
      .orderBy(desc(expenses.createdAt))
      .limit(60);

    const admRows = await db
      .select()
      .from(admissionApplications)
      .where(and(eq(admissionApplications.organizationId, ctx.organizationId), eq(admissionApplications.campusId, ctx.activeCampusId)))
      .orderBy(desc(admissionApplications.createdAt))
      .limit(60);

    const unified = [
      ...leaveRows.map((l) => ({
        id: l.id,
        queueType: 'leave' as const,
        title: `${l.applicantType === 'student' ? stuMap[l.studentId || ''] || 'Student' : empMap[l.employeeId || ''] || 'Staff'} — ${l.leaveType} Leave`,
        subtitle: `${l.startDate} to ${l.endDate}`,
        details: l.reason,
        amount: null,
        status: l.status,
        reviewNotes: l.reviewNotes,
        createdAt: l.createdAt,
        requiredPermission: 'attendance.approve',
      })),
      ...corrRows.map((c) => ({
        id: c.id,
        queueType: 'correction' as const,
        title: `${c.correctionType === 'student_marks' ? 'Marks' : 'Attendance'} Correction: ${c.targetLabel}`,
        subtitle: `${c.previousValue} -> ${c.requestedValue}`,
        details: c.reason,
        amount: null,
        status: c.status,
        reviewNotes: null,
        createdAt: c.createdAt,
        requiredPermission: 'attendance.approve',
      })),
      ...expRows.map((e) => ({
        id: e.id,
        queueType: 'expense' as const,
        title: `${String(e.description || '').startsWith('[PETTY CASH]') ? 'Petty Cash' : 'Expense'}: ${e.title}`,
        subtitle: `${e.category} · ${e.expenseDate}`,
        details: e.description || e.category,
        amount: Number(e.amount),
        status: e.status,
        reviewNotes: null,
        createdAt: e.createdAt,
        requiredPermission: 'accounting.manage',
      })),
      ...admRows.map((a) => ({
        id: a.id,
        queueType: 'admission' as const,
        title: `Admission ${a.applicationNo}: ${a.firstName} ${a.lastName}`,
        subtitle: `Target: ${clsMap[a.targetClassId] || 'Class'} · Guardian: ${a.guardianName}`,
        details: a.reviewRemarks || `${a.stage.toUpperCase()} · Phone ${a.guardianPhone}`,
        amount: Number(a.admissionFeeAmount || 0),
        status: a.status,
        reviewNotes: a.reviewRemarks,
        createdAt: a.createdAt,
        requiredPermission: 'admissions.manage',
      })),
    ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const isPending = (item: any) =>
      item.queueType === 'admission'
        ? item.status === 'new' || item.status === 'under_review' || item.status === 'documents_required'
        : item.status === 'pending';

    res.json({
      counts: {
        totalPending: unified.filter(isPending).length,
        leavesPending: leaveRows.filter((l) => l.status === 'pending').length,
        correctionsPending: corrRows.filter((c) => c.status === 'pending').length,
        expensesPending: expRows.filter((e) => e.status === 'pending').length,
        admissionsPending: admRows.filter((a) => a.status === 'new' || a.status === 'under_review' || a.status === 'documents_required').length,
      },
      items: unified,
    });
  } catch (err) {
    console.error('Governance approvals fetch error:', err);
    res.status(500).json({ error: 'Unable to load approval queues.' });
  }
});

operationsPortalsSettingsRouter.post('/governance/approvals/action', async (req: ErpRequest, res) => {
  try {
    const { queueType, id, decision, notes } = req.body || {};
    if (!id || (decision !== 'approved' && decision !== 'rejected')) throw new Refused(400, 'Valid item id and decision (approved | rejected) are required.');
    if (!['leave', 'correction', 'expense', 'admission'].includes(queueType)) throw new Refused(400, 'Unsupported approval queue type.');
    if (!UUID.test(String(id))) throw new Refused(404, 'Approval item not found.');
    await decide(req.ctx!, queueType as QueueType, id, decision, typeof notes === 'string' && notes.trim() ? notes.trim() : null);
    res.json({ ok: true, id, queueType, decision });
  } catch (err) {
    sendError(res, err, 'Governance approval action error', 'Unable to process approval decision.');
  }
});

operationsPortalsSettingsRouter.get('/governance/audit-logs', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const allowed =
      hasPermission(ctx.permissions, 'settings.view') ||
      hasPermission(ctx.permissions, 'attendance.approve') ||
      hasPermission(ctx.permissions, 'accounting.manage') ||
      hasPermission(ctx.permissions, 'reports.view');
    if (!allowed) {
      res.status(403).json({ error: 'Forbidden: Audit trail access required.' });
      return;
    }

    const moduleFilter = typeof req.query.module === 'string' ? req.query.module.trim().toLowerCase() : 'all';
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const limitNum = Math.min(250, Math.max(10, Math.trunc(Number(req.query.limit)) || 120));

    const rows = await db
      .select()
      .from(auditLogs)
      .where(auditScope(ctx))
      .orderBy(desc(auditLogs.createdAt))
      .limit(limitNum);

    const filtered = rows.filter((r) => {
      if (moduleFilter && moduleFilter !== 'all' && r.module.toLowerCase() !== moduleFilter) return false;
      if (search) {
        const hay = `${r.action} ${r.actorName || ''} ${r.tableName} ${r.recordId || ''} ${r.module}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const modules = Array.from(new Set(rows.map((r) => r.module))).sort();

    res.json({
      total: filtered.length,
      modules,
      logs: filtered,
    });
  } catch (err) {
    console.error('Governance audit logs error:', err);
    res.status(500).json({ error: 'Unable to query audit logs.' });
  }
});

