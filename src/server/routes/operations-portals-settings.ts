import { Router } from 'express';
import { eq, and, desc, asc, inArray, sql } from 'drizzle-orm';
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
  studentMarks,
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
import { type ErpRequest, hasPermission, requirePermission } from '../rbac.ts';
import { writeAuditLog } from '../audit.ts';
import { dispatchSmsNotification, getSmsGatewayStatus, normalizePhoneE164 } from '../sms.ts';
import { deriveOneBillConsumerId, resolveGatewayFlags } from '../paymentGateways.ts';
import { todayPK } from '../../lib/today.ts';
import { visibleToUser } from '../notifications.ts';

export const operationsPortalsSettingsRouter = Router();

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

    res.json({ books, issues });
  } catch (err) {
    console.error('Library fetch error:', err);
    res.status(500).json({ error: 'Unable to load library catalog.' });
  }
});

operationsPortalsSettingsRouter.post('/library/books', requirePermission('library.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const b = req.body;
    const copies = Math.max(1, Number(b.totalCopies || 1));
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
    console.error('Add book error:', err);
    res.status(500).json({ error: 'Unable to add library book.' });
  }
});

operationsPortalsSettingsRouter.post('/library/issue', requirePermission('library.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const { bookId, borrowerName, studentId, employeeId, dueDate } = req.body;
    const issue = await db.transaction(async (tx) => {
      const locked = await tx.execute(
        sql`SELECT id, available_copies FROM library_books WHERE id = ${bookId} AND organization_id = ${ctx.organizationId} FOR UPDATE`,
      );
      const bookRow: any = locked.rows[0];
      if (!bookRow) throw new Error('BOOK_NOT_FOUND');
      if (Number(bookRow.available_copies) <= 0) throw new Error('NO_COPIES');

      await tx
        .update(libraryBooks)
        .set({ availableCopies: Number(bookRow.available_copies) - 1 })
        .where(eq(libraryBooks.id, bookId));

      const [created] = await tx
        .insert(bookIssues)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          bookId,
          borrowerName: String(borrowerName),
          studentId: studentId || null,
          employeeId: employeeId || null,
          issuedAt: todayPK(),
          dueDate: String(dueDate || todayPK(14)),
          status: 'issued',
        })
        .returning();
      return created;
    });
    res.status(201).json({ issue });
  } catch (err: any) {
    if (err?.message === 'NO_COPIES') {
      res.status(409).json({ error: 'No available copies left to issue.' });
      return;
    }
    console.error('Issue book error:', err);
    res.status(500).json({ error: 'Unable to issue library book.' });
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
          .where(and(eq(bookIssues.id, req.params.issueId), eq(bookIssues.organizationId, ctx.organizationId)))
          .limit(1);
        if (!issue) throw new Error('NOT_FOUND');
        if (issue.status === 'returned') throw new Error('ALREADY_RETURNED');

        const fine = Number(req.body.fineAmount ?? issue.fineAmount ?? 0);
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
      console.error('Return book error:', err);
      res.status(500).json({ error: 'Unable to process book return.' });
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
      .where(eq(studentTransportAssignments.organizationId, ctx.organizationId));

    res.json({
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
      const [created] = await db
        .insert(transportRoutes)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          name: String(b.name).trim(),
          vehicleRegNo: String(b.vehicleRegNo).trim(),
          vehicleType: String(b.vehicleType || 'Coaster Bus'),
          vehicleCapacity: Number(b.vehicleCapacity || 28),
          driverName: String(b.driverName).trim(),
          driverPhone: String(b.driverPhone).trim(),
          licenseNumber: String(b.licenseNumber || 'LHR-LTV-0001'),
          gpsDeviceId: b.gpsDeviceId || null,
          monthlyFee: Number(b.monthlyFee || 5500).toFixed(2),
          stops: Array.isArray(b.stops) ? b.stops : [],
        })
        .returning();
      res.status(201).json({ route: created });
    } catch (err) {
      console.error('Create route error:', err);
      res.status(500).json({ error: 'Unable to add transport route.' });
    }
  },
);

operationsPortalsSettingsRouter.post(
  '/transport/assign',
  requirePermission('transport.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const { studentId, routeId, stopName } = req.body;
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
      console.error('Assign transport error:', err);
      res.status(500).json({ error: 'Unable to assign student transport.' });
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

    res.json({ items, transactions: txns, purchaseOrders: pos });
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
      const [created] = await db
        .insert(inventoryItems)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          category: String(b.category || 'Stationery'),
          sku: String(b.sku).trim().toUpperCase(),
          name: String(b.name).trim(),
          unit: String(b.unit || 'pcs'),
          currentStock: Number(b.currentStock || 0).toFixed(2),
          minStockLevel: Number(b.minStockLevel || 5).toFixed(2),
          isAsset: Boolean(b.isAsset),
        })
        .returning();
      res.status(201).json({ item: created });
    } catch (err) {
      console.error('Create inventory item error:', err);
      res.status(500).json({ error: 'Unable to add inventory item (SKU may already exist).' });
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
      if (Number.isNaN(qty) || qty <= 0) {
        res.status(400).json({ error: 'Quantity must be positive.' });
        return;
      }

      const txn = await db.transaction(async (tx) => {
        const locked = await tx.execute(
          sql`SELECT id, current_stock FROM inventory_items WHERE id = ${itemId} AND organization_id = ${ctx.organizationId} FOR UPDATE`,
        );
        const itemRow: any = locked.rows[0];
        if (!itemRow) throw new Error('ITEM_NOT_FOUND');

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
      console.error('Inventory transaction error:', err);
      res.status(500).json({ error: 'Unable to record stock movement.' });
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
      const items = Array.isArray(b.items) ? b.items : [];
      const total = items.reduce((s: number, it: any) => s + Number(it.quantity || 0) * Number(it.unitPrice || 0), 0);
      const [created] = await db
        .insert(purchaseOrders)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          vendorId: b.vendorId || null,
          poNumber: `PO-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 899)}`,
          title: String(b.title).trim(),
          items,
          totalAmount: total.toFixed(2),
          status: 'pending',
        })
        .returning();
      res.status(201).json({ purchaseOrder: created });
    } catch (err) {
      console.error('Create PO error:', err);
      res.status(500).json({ error: 'Unable to create purchase order.' });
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
        .where(inArray(studentAttendance.studentId, ctx.linkedStudentIds))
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
          ? await db.select().from(timetableEntries).where(inArray(timetableEntries.sectionId, sectionIds))
          : [];
      const childHomework =
        sectionIds.length > 0
          ? await db.select().from(assignments).where(inArray(assignments.sectionId, sectionIds))
          : [];

      const orgAnnouncements = await db
        .select()
        .from(announcements)
        .where(eq(announcements.organizationId, ctx.organizationId))
        .orderBy(desc(announcements.publishedAt))
        .limit(10);

      const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);

      res.json({
        paymentGateways: resolveGatewayFlags(org?.settings?.paymentGateways),
        gradingScales: org?.gradingScales || [],
        children: childStudents.map((st) => {
          const enr = enrs.find((e) => e.studentId === st.id) || null;
          return {
            student: st,
            enrollment: enr,
            attendance: childAtt.filter((a) => a.studentId === st.id),
            invoices: childInvoices
              .filter((i) => i.studentId === st.id)
              .map((inv) => ({
                ...inv,
                oneBillNumber: deriveOneBillConsumerId(inv.invoiceNumber, inv.id),
              })),
            payments: childPayments.filter((p) => p.studentId === st.id),
            reportCards: childReports.filter((r) => r.report.studentId === st.id),
            timetable: enr ? childTimetable.filter((t) => t.sectionId === enr.sectionId) : [],
            assignments: enr ? childHomework.filter((h) => h.sectionId === enr.sectionId) : [],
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
        .where(eq(studentAttendance.studentId, student.id))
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

      const tt = enr ? await db.select().from(timetableEntries).where(eq(timetableEntries.sectionId, enr.sectionId)) : [];
      const hw = enr ? await db.select().from(assignments).where(eq(assignments.sectionId, enr.sectionId)) : [];
      const hwSubs = await db.select().from(assignmentSubmissions).where(eq(assignmentSubmissions.studentId, student.id));
      const materials = enr ? await db.select().from(studyMaterials).where(eq(studyMaterials.classId, enr.classId)) : [];
      const quizList = enr ? await db.select().from(quizzes).where(eq(quizzes.sectionId, enr.sectionId)) : [];
      const attempts = await db.select().from(quizAttempts).where(eq(quizAttempts.studentId, student.id));
      const books = await db
        .select({ issue: bookIssues, book: libraryBooks })
        .from(bookIssues)
        .innerJoin(libraryBooks, eq(bookIssues.bookId, libraryBooks.id))
        .where(eq(bookIssues.studentId, student.id));

      const orgAnnouncements = await db
        .select()
        .from(announcements)
        .where(eq(announcements.organizationId, ctx.organizationId))
        .orderBy(desc(announcements.publishedAt))
        .limit(10);

      const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);

      res.json({
        paymentGateways: resolveGatewayFlags(org?.settings?.paymentGateways),
        gradingScales: org?.gradingScales || [],
        student,
        enrollment: enr || null,
        attendance: att,
        invoices: invs.map((inv) => ({
          ...inv,
          oneBillNumber: deriveOneBillConsumerId(inv.invoiceNumber, inv.id),
        })),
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
      const ann = await db
        .select()
        .from(announcements)
        .where(eq(announcements.organizationId, ctx.organizationId))
        .orderBy(desc(announcements.publishedAt));

      const notifs = await db
        .select()
        .from(notifications)
        .where(eq(notifications.organizationId, ctx.organizationId))
        .orderBy(desc(notifications.createdAt))
        .limit(50);

      res.json({ announcements: ann, notifications: await visibleToUser(ctx, notifs) });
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
      const b = req.body;
      const [created] = await db
        .insert(announcements)
        .values({
          organizationId: ctx.organizationId,
          campusId: b.allCampuses ? null : ctx.activeCampusId,
          title: String(b.title).trim(),
          body: String(b.body).trim(),
          targetRoles: Array.isArray(b.targetRoles) ? b.targetRoles : ['all'],
          createdBy: ctx.profileId,
        })
        .returning();

      await db.insert(notifications).values({
        organizationId: ctx.organizationId,
        campusId: b.allCampuses ? null : ctx.activeCampusId,
        recipientLabel: (Array.isArray(b.targetRoles) ? b.targetRoles : ['all']).join(', '),
        channel: b.channel || 'in_app',
        deliveryStatus: b.channel === 'sms' || b.channel === 'whatsapp' ? 'pending_configuration' : 'delivered',
        eventCode: 'ANNOUNCEMENT',
        title: created.title,
        message: created.body,
      });

      res.status(201).json({ announcement: created });
    } catch (err) {
      console.error('Publish announcement error:', err);
      res.status(500).json({ error: 'Unable to publish announcement.' });
    }
  },
);

operationsPortalsSettingsRouter.patch('/communications/notifications/:id/read', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(and(eq(notifications.id, req.params.id), eq(notifications.organizationId, ctx.organizationId)));
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Unable to mark notification read.' });
  }
});

operationsPortalsSettingsRouter.get(
  '/communications/sms/overview',
  requirePermission('communications.view'),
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
      .where(and(eq(studentAttendance.organizationId, ctx.organizationId), eq(studentAttendance.campusId, ctx.activeCampusId)));

    const empRows = await db
      .select()
      .from(employees)
      .where(and(eq(employees.organizationId, ctx.organizationId), eq(employees.campusId, ctx.activeCampusId)));

    res.json({
      studentCount: stuRows.length,
      activeStudents: stuRows.filter((s) => s.status === 'active').length,
      totalFeeBilled: invRows.reduce((s, i) => s + Number(i.totalAmount), 0),
      totalFeeCollected: invRows.reduce((s, i) => s + Number(i.paidAmount), 0),
      overdueChallans: invRows.filter((i) => i.status === 'overdue' || i.status === 'unpaid' || i.status === 'partial'),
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
      .where(eq(auditLogs.organizationId, ctx.organizationId))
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
      console.error('Update org settings error:', err);
      res.status(500).json({ error: 'Unable to save organization settings.' });
    }
  },
);

operationsPortalsSettingsRouter.patch(
  '/settings/roles/:id',
  requirePermission('settings.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const [updated] = await db
        .update(roles)
        .set({ permissions: Array.isArray(req.body.permissions) ? req.body.permissions : [] })
        .where(and(eq(roles.id, req.params.id), eq(roles.organizationId, ctx.organizationId)))
        .returning();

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
      console.error('Update role permissions error:', err);
      res.status(500).json({ error: 'Unable to update role permissions.' });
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
    const ctx = req.ctx!;
    const { queueType, id, decision, notes } = req.body || {};
    if (!id || (decision !== 'approved' && decision !== 'rejected')) {
      res.status(400).json({ error: 'Valid item id and decision (approved | rejected) are required.' });
      return;
    }

    const permMap: Record<string, string> = {
      leave: 'attendance.approve',
      correction: 'attendance.approve',
      expense: 'accounting.manage',
      admission: 'admissions.manage',
    };
    const requiredPerm = permMap[String(queueType)];
    if (!requiredPerm) {
      res.status(400).json({ error: 'Unsupported approval queue type.' });
      return;
    }
    if (!hasPermission(ctx.permissions, requiredPerm)) {
      res.status(403).json({ error: `Forbidden: Missing permission (${requiredPerm})` });
      return;
    }

    const reviewNote = typeof notes === 'string' && notes.trim() ? notes.trim() : null;
    let tableName = '';
    let prevSnap: Record<string, unknown> = {};
    let nextSnap: Record<string, unknown> = {};
    let notifTitle = '';
    let notifMessage = '';

    await db.transaction(async (tx) => {
      if (queueType === 'leave') {
        tableName = 'leave_applications';
        const [existing] = await tx
          .select()
          .from(leaveApplications)
          .where(and(eq(leaveApplications.id, id), eq(leaveApplications.organizationId, ctx.organizationId)))
          .limit(1);
        if (!existing) throw new Error('NOT_FOUND');
        prevSnap = { status: existing.status, leaveType: existing.leaveType, startDate: existing.startDate, endDate: existing.endDate };
        await tx
          .update(leaveApplications)
          .set({ status: decision, reviewedBy: ctx.profileId, reviewNotes: reviewNote ?? existing.reviewNotes })
          .where(eq(leaveApplications.id, existing.id));
        nextSnap = { status: decision, reviewNotes: reviewNote };
        notifTitle = `Leave Request ${decision === 'approved' ? 'Approved' : 'Rejected'}`;
        notifMessage = `${existing.leaveType} leave (${existing.startDate} to ${existing.endDate}) was ${decision} by ${ctx.fullName}.${reviewNote ? ` Note: ${reviewNote}` : ''}`;
      } else if (queueType === 'correction') {
        tableName = 'correction_requests';
        const [existing] = await tx
          .select()
          .from(correctionRequests)
          .where(and(eq(correctionRequests.id, id), eq(correctionRequests.organizationId, ctx.organizationId)))
          .limit(1);
        if (!existing) throw new Error('NOT_FOUND');
        prevSnap = {
          status: existing.status,
          correctionType: existing.correctionType,
          targetLabel: existing.targetLabel,
          previousValue: existing.previousValue,
          requestedValue: existing.requestedValue,
        };
        await tx
          .update(correctionRequests)
          .set({ status: decision, approvedBy: ctx.profileId })
          .where(eq(correctionRequests.id, existing.id));

        if (decision === 'approved') {
          if (existing.correctionType === 'student_attendance') {
            await tx
              .update(studentAttendance)
              .set({ status: existing.requestedValue, remarks: reviewNote ?? `Corrected via Approval Center by ${ctx.fullName}` })
              .where(and(eq(studentAttendance.id, existing.targetId), eq(studentAttendance.organizationId, ctx.organizationId)));
          } else if (existing.correctionType === 'student_marks') {
            const parsedMarks = Number(existing.requestedValue);
            if (!Number.isNaN(parsedMarks)) {
              await tx
                .update(studentMarks)
                .set({ obtainedMarks: parsedMarks.toFixed(2), remarks: reviewNote ?? `Corrected via Approval Center by ${ctx.fullName}` })
                .where(and(eq(studentMarks.id, existing.targetId), eq(studentMarks.organizationId, ctx.organizationId)));
            }
          }
        }
        nextSnap = { status: decision, appliedValue: decision === 'approved' ? existing.requestedValue : existing.previousValue, reviewNotes: reviewNote };
        notifTitle = `Correction Request ${decision === 'approved' ? 'Approved' : 'Rejected'}`;
        notifMessage = `${existing.targetLabel} (${existing.previousValue} -> ${existing.requestedValue}) was ${decision} by ${ctx.fullName}.`;
      } else if (queueType === 'expense') {
        tableName = 'expenses';
        const [existing] = await tx
          .select()
          .from(expenses)
          .where(
            and(
              eq(expenses.id, id),
              eq(expenses.organizationId, ctx.organizationId),
              eq(expenses.campusId, ctx.activeCampusId),
            ),
          )
          .limit(1);
        if (!existing) throw new Error('NOT_FOUND');
        if (existing.status === 'paid') throw new Error('ALREADY_PAID');
        prevSnap = { status: existing.status, title: existing.title, amount: existing.amount, category: existing.category };
        await tx
          .update(expenses)
          .set({ status: decision, approvedBy: ctx.profileId })
          .where(eq(expenses.id, existing.id));
        nextSnap = { status: decision, approvedBy: ctx.profileId, reviewNotes: reviewNote };
        notifTitle = `Expense Voucher ${decision === 'approved' ? 'Approved' : 'Rejected'}`;
        notifMessage = `${existing.title} (PKR ${Number(existing.amount).toLocaleString()}) was ${decision} by ${ctx.fullName}.`;
      } else if (queueType === 'admission') {
        tableName = 'admission_applications';
        const [existing] = await tx
          .select()
          .from(admissionApplications)
          .where(and(eq(admissionApplications.id, id), eq(admissionApplications.organizationId, ctx.organizationId)))
          .limit(1);
        if (!existing) throw new Error('NOT_FOUND');
        prevSnap = { status: existing.status, applicationNo: existing.applicationNo };
        const logs = [
          ...(existing.statusLogs || []),
          { from: existing.status, to: decision, by: ctx.fullName, at: new Date().toISOString(), remarks: reviewNote || undefined },
        ];
        await tx
          .update(admissionApplications)
          .set({
            status: decision,
            reviewRemarks: reviewNote ?? existing.reviewRemarks,
            statusLogs: logs,
            updatedAt: new Date(),
          })
          .where(eq(admissionApplications.id, existing.id));
        nextSnap = { status: decision, reviewRemarks: reviewNote };
        notifTitle = `Admission Application ${decision === 'approved' ? 'Approved' : 'Rejected'}`;
        notifMessage = `Application ${existing.applicationNo} (${existing.firstName} ${existing.lastName}) was ${decision} by ${ctx.fullName}.`;
      }

      await tx.insert(notifications).values({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        recipientLabel: 'all',
        channel: 'in_app',
        deliveryStatus: 'delivered',
        eventCode: 'APPROVAL_DECISION',
        title: notifTitle,
        message: notifMessage,
      });
    });

    await writeAuditLog({
      organizationId: ctx.organizationId,
      campusId: ctx.activeCampusId,
      actorUserId: ctx.profileId,
      actorName: ctx.fullName,
      action: `APPROVAL_${String(queueType).toUpperCase()}_${String(decision).toUpperCase()}`,
      module: queueType === 'expense' ? 'accounting' : queueType === 'admission' ? 'admissions' : 'governance',
      tableName,
      recordId: id,
      previousValues: prevSnap,
      newValues: nextSnap,
    });

    res.json({ ok: true, id, queueType, decision });
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') {
      res.status(404).json({ error: 'Approval item not found.' });
      return;
    }
    if (err?.message === 'ALREADY_PAID') {
      res.status(409).json({ error: 'This voucher has already been paid and posted to the ledger.' });
      return;
    }
    console.error('Governance approval action error:', err);
    res.status(500).json({ error: 'Unable to process approval decision.' });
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
    const limitNum = Math.min(250, Math.max(10, Number(req.query.limit || 120)));

    const rows = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.organizationId, ctx.organizationId))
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

