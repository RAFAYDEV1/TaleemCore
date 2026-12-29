import crypto from 'node:crypto';
import { Router } from 'express';
import { eq, ne, isNull, or, and, desc, asc, sql, inArray, notInArray, gte, lte } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  organizations,
  campuses,
  profiles,
  auditLogs,
  feeStructures,
  invoices,
  payments,
  students,
  guardians,
  studentGuardians,
  studentEnrollments,
  studentTransportAssignments,
  transportRoutes,
  accounts,
  vendors,
  expenses,
  employees,
  payrollRuns,
  payrollItems,
  financialTransactions,
  notifications,
} from '../../db/schema.ts';
import { type ErpRequest, type ErpUserContext, hasPermission, requirePermission } from '../rbac.ts';
import { writeAuditLog } from '../audit.ts';
import { provisionTeacherLogins } from '../familyLogins.ts';
import { familyNotices, refuseOwnVoucher } from '../approvals.ts';
import { checkIds, isoDate, Refused, sendError } from '../guard.ts';
import { invoiceStatus, invoiceView, onlinePaymentsLive } from '../invoices.ts';
import { dispatchSmsInBatches } from '../sms.ts';
import {
  computeEasypaisaHash,
  computeJazzCashSecureHash,
  deriveOneBillConsumerId,
  getProviderDisplayName,
  normalizePakistaniMobile,
  resolveGatewayFlags,
  signCheckoutSession,
  verifyCheckoutSession,
  type PakistaniGatewayProvider,
} from '../paymentGateways.ts';
import { todayPK } from '../../lib/today.ts';

export const feesAccountingPayrollRouter = Router();
checkIds(feesAccountingPayrollRouter, 'id');

const ACCOUNT_ORDER = ['cash', 'bank', 'mobile_wallet', 'petty_cash'];
/** Accounts the active campus may use: its own and the school-wide ones, everyday accounts first. */
async function usableAccounts(ctx: Pick<ErpUserContext, 'organizationId' | 'activeCampusId'>) {
  const rows = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.organizationId, ctx.organizationId), eq(accounts.isActive, true), or(eq(accounts.campusId, ctx.activeCampusId), isNull(accounts.campusId))));
  return rows.sort((a, b) => ACCOUNT_ORDER.indexOf(a.accountType) - ACCOUNT_ORDER.indexOf(b.accountType) || a.accountName.localeCompare(b.accountName));
}

const uniqueCode = () => crypto.randomUUID().slice(0, 8).toUpperCase();
const receiptCode = () => `RCPT-${todayPK().slice(0, 7).replace('-', '')}-${uniqueCode()}`;
const CARRIED = 'carried-forward';

function addDaysToIso(dateStr: string, days: number): string {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function diffDaysIso(laterStr: string, earlierStr: string): number {
  const a = new Date(`${laterStr}T00:00:00Z`).getTime();
  const b = new Date(`${earlierStr}T00:00:00Z`).getTime();
  return Math.max(0, Math.round((a - b) / 86400000));
}

export async function applyDueLateFeesForCampus(params: {
  organizationId: string;
  campusId: string;
  actorUserId: string;
  actorName: string;
  asOfDate: string;
}) {
  const { organizationId, campusId, actorUserId, actorName, asOfDate } = params;
  return db.transaction(async (tx) => {
    const [org] = await tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1);
    if (!org) return { appliedCount: 0, totalSurcharge: 0, updatedInvoices: [] };

    const graceDays = Number(org.settings?.lateFeeGraceDays ?? 5);
    const feeType = org.settings?.lateFeeType === 'percentage' ? 'percentage' : 'fixed';
    const feeValue = Math.max(0, Number(org.settings?.lateFeeValue ?? 500));
    if (feeValue <= 0) return { appliedCount: 0, totalSurcharge: 0, updatedInvoices: [] };

    const openRows = await tx
      .select({ invoice: invoices, student: students })
      .from(invoices)
      .innerJoin(students, eq(invoices.studentId, students.id))
      .where(and(eq(invoices.organizationId, organizationId), eq(invoices.campusId, campusId), notInArray(invoices.status, ['paid', 'void'])))
      .for('update', { of: invoices });

    const updatedInvoices: any[] = [];
    let totalSurcharge = 0;

    for (const row of openRows) {
      const inv = row.invoice;
      if (inv.status === 'paid' || Number(inv.lateFineAmount) > 0) continue;
      const cutoffDate = addDaysToIso(inv.dueDate, graceDays);
      if (asOfDate <= cutoffDate) continue;

      const outstanding = Math.max(0, Number(inv.totalAmount) - Number(inv.paidAmount));
      if (outstanding <= 0) continue;

      const fine =
        feeType === 'percentage' ? Math.round((outstanding * feeValue) / 100) : feeValue;
      if (fine <= 0) continue;

      const daysOverdue = diffDaysIso(asOfDate, inv.dueDate);
      const nextItems = [
        ...(inv.items || []),
        {
          categoryId: 'late-fine',
          description: `Late Fee Surcharge (${daysOverdue}d overdue)`,
          amount: fine,
        },
      ];
      const nextTotal = Number(inv.totalAmount) + fine;

      const [updated] = await tx
        .update(invoices)
        .set({
          items: nextItems,
          lateFineAmount: fine.toFixed(2),
          totalAmount: nextTotal.toFixed(2),
          status: 'overdue',
        })
        .where(eq(invoices.id, inv.id))
        .returning();

      await tx.insert(notifications).values({
        organizationId,
        campusId,
        recipientLabel: `${row.student.firstName} ${row.student.lastName} (${row.student.admissionNumber}) · student · parent`,
        channel: 'in_app',
        deliveryStatus: 'delivered',
        eventCode: 'LATE_FEE_SURCHARGE',
        title: `Late Fee Surcharge Applied (${inv.invoiceNumber})`,
        message: `PKR ${fine.toLocaleString()} late surcharge added to ${row.student.firstName} ${row.student.lastName}'s overdue challan ${inv.invoiceNumber}. New balance: PKR ${(nextTotal - Number(inv.paidAmount)).toLocaleString()}.`,
      });

      totalSurcharge += fine;
      updatedInvoices.push({
        ...updated,
        studentId: row.student.id,
        emergencyContact: row.student.emergencyContact,
        studentName: `${row.student.firstName} ${row.student.lastName}`,
        admissionNumber: row.student.admissionNumber,
        daysOverdue,
        appliedFine: fine,
      });
    }


    return {
      appliedCount: updatedInvoices.length,
      totalSurcharge,
      updatedInvoices,
      smsEnabled: Boolean(org.settings?.notificationChannels?.sms),
      orgName: org.name,
      actorUserId,
      actorName,
    };
  });
}

// ============================================================================
// FEES, CHALLAN GENERATION, IDEMPOTENT PAYMENTS & GATEWAY ADAPTER
// ============================================================================

feesAccountingPayrollRouter.get(
  '/fees/overview',
  requirePermission('fees.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);
      if (org?.settings?.autoApplyLateFee) {
        const autoRes = await applyDueLateFeesForCampus({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          actorUserId: ctx.profileId,
          actorName: ctx.fullName,
          asOfDate: todayPK(),
        });
        if (autoRes.appliedCount > 0) {
          await writeAuditLog({
            organizationId: ctx.organizationId,
            campusId: ctx.activeCampusId,
            actorUserId: ctx.profileId,
            actorName: `${ctx.fullName} (Auto-Surcharge)`,
            action: 'AUTO_APPLY_LATE_FEE_SURCHARGES',
            module: 'fees',
            tableName: 'invoices',
            newValues: { appliedCount: autoRes.appliedCount, totalSurcharge: autoRes.totalSurcharge },
          });
        }
      }
      const structures = await db
        .select()
        .from(feeStructures)
        .where(and(eq(feeStructures.organizationId, ctx.organizationId), eq(feeStructures.campusId, ctx.activeCampusId)));

      const invRows = await db
        .select({
          invoice: invoices,
          student: students,
        })
        .from(invoices)
        .innerJoin(students, eq(invoices.studentId, students.id))
        .where(and(eq(invoices.organizationId, ctx.organizationId), eq(invoices.campusId, ctx.activeCampusId)))
        .orderBy(desc(invoices.billingMonth), desc(invoices.createdAt));

      const payRows = await db
        .select({
          payment: payments,
          student: students,
        })
        .from(payments)
        .innerJoin(students, eq(payments.studentId, students.id))
        .where(and(eq(payments.organizationId, ctx.organizationId), eq(payments.campusId, ctx.activeCampusId)))
        .orderBy(desc(payments.paymentDate))
        .limit(100);

      const campusAccounts = await usableAccounts(ctx);
      const view = invoiceView(org);

      const enrRows = await db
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
            eq(studentEnrollments.isCurrent, true),
          ),
        )
        .orderBy(asc(students.firstName));

      const transportRows = await db
        .select({
          assignment: studentTransportAssignments,
          route: transportRoutes,
        })
        .from(studentTransportAssignments)
        .innerJoin(transportRoutes, eq(studentTransportAssignments.routeId, transportRoutes.id))
        .where(
          and(
            eq(studentTransportAssignments.organizationId, ctx.organizationId),
            eq(studentTransportAssignments.academicYearId, ctx.activeAcademicYearId),
            eq(studentTransportAssignments.isActive, true),
          ),
        );

      const transportByStudent: Record<string, { fee: number; routeName: string; stopName: string }> = {};
      for (const tr of transportRows) {
        transportByStudent[tr.assignment.studentId] = {
          fee: Number(tr.route.monthlyFee || 0),
          routeName: tr.route.name,
          stopName: tr.assignment.stopName,
        };
      }

      const arrearsByStudent: Record<string, number> = {};
      for (const inv of invRows) {
        if (inv.invoice.status === 'paid') continue;
        const bal = Math.max(0, Number(inv.invoice.totalAmount) - Number(inv.invoice.paidAmount));
        arrearsByStudent[inv.student.id] = (arrearsByStudent[inv.student.id] || 0) + bal;
      }

      const eligibleStudents = enrRows
        .filter((r) => r.student.status === 'active')
        .map((r) => ({
          studentId: r.student.id,
          enrollmentId: r.enrollment.id,
          classId: r.enrollment.classId,
          sectionId: r.enrollment.sectionId,
          rollNumber: r.enrollment.rollNumber,
          admissionNumber: r.student.admissionNumber,
          fullName: `${r.student.firstName} ${r.student.lastName}`,
          concessionIds: r.student.concessionIds || [],
          transportFee: transportByStudent[r.student.id]?.fee || 0,
          transportRouteName: transportByStudent[r.student.id]?.routeName || null,
          outstandingArrears: arrearsByStudent[r.student.id] || 0,
        }));

      res.json({
        feeCategories: org?.feeCategories || [],
        discounts: org?.discounts || [],
        structures,
        invoices: invRows.map((r) => ({
          ...view(r.invoice),
          studentName: `${r.student.firstName} ${r.student.lastName}`,
          admissionNumber: r.student.admissionNumber,
        })),
        payments: payRows.map((r) => ({ ...r.payment, studentName: `${r.student.firstName} ${r.student.lastName}`, admissionNumber: r.student.admissionNumber })),
        accounts: campusAccounts,
        eligibleStudents,
        paymentGateways: resolveGatewayFlags(org?.settings?.paymentGateways),
        onlinePaymentsLive: onlinePaymentsLive(org),
        defaultChallanInstructions: org?.settings?.challanInstructions || 'Payable before due date.',
      });
    } catch (err) {
      console.error('Fees overview error:', err);
      res.status(500).json({ error: 'Unable to load fee management workspace.' });
    }
  },
);

feesAccountingPayrollRouter.post(
  '/fees/structures',
  requirePermission('fees.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const b = req.body;
      if (!b?.name || !Array.isArray(b.items) || b.items.length === 0) {
        res.status(400).json({ error: 'Structure name and at least one fee item are required.' });
        return;
      }
      const [created] = await db
        .insert(feeStructures)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          academicYearId: ctx.activeAcademicYearId,
          classId: b.classId || null,
          name: String(b.name).trim(),
          billingFrequency: String(b.billingFrequency || 'monthly'),
          items: b.items.map((it: any) => ({
            categoryId: String(it.categoryId || 'custom'),
            categoryName: String(it.categoryName || 'Fee Item').trim(),
            amount: Math.max(0, Number(it.amount || 0)),
          })),
        })
        .returning();
      res.status(201).json({ structure: created });
    } catch (err) {
      console.error('Create fee structure error:', err);
      res.status(500).json({ error: 'Unable to save fee structure.' });
    }
  },
);

feesAccountingPayrollRouter.post(
  '/fees/challans/generate',
  requirePermission('fees.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const {
        feeStructureId,
        targetMode,
        classId,
        sectionId,
        studentId,
        challanType = 'monthly',
        includeTransportFee = false,
        carryForwardArrears = false,
        skipAlreadyBilled,
        extraItems = [],
        paymentInstructions,
      } = req.body;

      const parsedExtraItems = Array.isArray(extraItems)
        ? extraItems
            .filter((it: any) => it && String(it.description || '').trim() && Number(it.amount) > 0)
            .map((it: any) => ({
              categoryId: String(it.categoryId || 'custom'),
              description: String(it.description).trim(),
              amount: Number(it.amount),
            }))
        : [];

      const month = String(req.body.billingMonth ?? '').slice(0, 7);
      const billingMonth = isoDate(`${month}-01`);
      const dueDate = isoDate(req.body.dueDate);
      const issueDate = req.body.issueDate ? isoDate(req.body.issueDate) : todayPK();
      if (!billingMonth || !dueDate || !issueDate) {
        res.status(400).json({ error: 'A valid billing month and due date are required.' });
        return;
      }
      if (!feeStructureId && parsedExtraItems.length === 0) {
        res.status(400).json({ error: 'Select a fee structure or add at least one custom fee item.' });
        return;
      }

      const shouldSkipBilled =
        typeof skipAlreadyBilled === 'boolean' ? skipAlreadyBilled : challanType === 'monthly';

      const result = await db.transaction(async (tx) => {
        // One run at a time per school, so a double click cannot bill twice and numbers stay unique.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`challans:${ctx.organizationId}`}))`);
        const [org] = await tx.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);

        let structure: any = null;
        if (feeStructureId) {
          const [found] = await tx
            .select()
            .from(feeStructures)
            .where(and(eq(feeStructures.id, feeStructureId), eq(feeStructures.organizationId, ctx.organizationId), eq(feeStructures.campusId, ctx.activeCampusId)))
            .limit(1);
          if (!found) throw new Error('STRUCTURE_NOT_FOUND');
          structure = found;
        }

        const effectiveTargetMode = targetMode || (studentId ? 'student' : sectionId ? 'section' : classId || structure?.classId ? 'class' : 'campus');
        const targetClassId = effectiveTargetMode === 'class' ? classId || structure?.classId || null : null;
        const targetSectionId = effectiveTargetMode === 'section' ? sectionId || null : null;
        const targetStudentId = effectiveTargetMode === 'student' ? studentId || null : null;

        if (effectiveTargetMode === 'student' && !targetStudentId) {
          throw new Error('STUDENT_REQUIRED');
        }
        if (effectiveTargetMode === 'section' && !targetSectionId) {
          throw new Error('SECTION_REQUIRED');
        }

        const enrs = await tx
          .select({ enrollment: studentEnrollments, student: students })
          .from(studentEnrollments)
          .innerJoin(students, eq(studentEnrollments.studentId, students.id))
          .where(
            and(
              eq(studentEnrollments.organizationId, ctx.organizationId),
              eq(studentEnrollments.campusId, ctx.activeCampusId),
              eq(studentEnrollments.academicYearId, ctx.activeAcademicYearId),
              eq(studentEnrollments.isCurrent, true),
              ...(targetClassId ? [eq(studentEnrollments.classId, targetClassId)] : []),
              ...(targetSectionId ? [eq(studentEnrollments.sectionId, targetSectionId)] : []),
              ...(targetStudentId ? [eq(studentEnrollments.studentId, targetStudentId)] : []),
            ),
          )
          .orderBy(asc(students.firstName));

        const typePrefix =
          challanType === 'exam' ? 'EX' : challanType === 'admission' ? 'AD' : challanType === 'custom' ? 'CU' : 'CH';

        // Locked, so a payment arriving now is either counted in the arrears or waits until the balance has moved.
        const existingInvoices = await tx
          .select()
          .from(invoices)
          .where(and(eq(invoices.organizationId, ctx.organizationId), eq(invoices.campusId, ctx.activeCampusId)))
          .for('update');

        // An exam challan does not stand in for the month's tuition challan.
        const alreadyBilledInMonth = new Set(
          existingInvoices
            .filter((i) => i.billingMonth.slice(0, 7) === month && i.invoiceNumber.startsWith(`${typePrefix}-`))
            .map((i) => i.studentId),
        );

        const balanceOf = (inv: (typeof existingInvoices)[number]) =>
          inv.status === 'void' ? 0 : Math.max(0, Number(inv.totalAmount) - Number(inv.paidAmount));

        const transportByStudent: Record<string, { fee: number; routeName: string }> = {};
        if (includeTransportFee) {
          const tRows = await tx
            .select({ assignment: studentTransportAssignments, route: transportRoutes })
            .from(studentTransportAssignments)
            .innerJoin(transportRoutes, eq(studentTransportAssignments.routeId, transportRoutes.id))
            .where(
              and(
                eq(studentTransportAssignments.organizationId, ctx.organizationId),
                eq(studentTransportAssignments.academicYearId, ctx.activeAcademicYearId),
                eq(studentTransportAssignments.isActive, true),
              ),
            );
          for (const tr of tRows) {
            transportByStudent[tr.assignment.studentId] = {
              fee: Number(tr.route.monthlyFee || 0),
              routeName: tr.route.name,
            };
          }
        }

        // Highest number so far, not a count: a deleted challan would make a count repeat a number.
        const [last] = await tx
          .select({ n: sql<number>`coalesce(max(substring(${invoices.invoiceNumber} from '^[A-Z]{2}-[0-9]{6}-([0-9]{1,8})$')::int), 1001)` })
          .from(invoices)
          .where(eq(invoices.organizationId, ctx.organizationId));
        let seq = Math.max(1001, last.n);

        const baseItems = structure
          ? structure.items.map((it: any) => ({
              categoryId: it.categoryId,
              description: it.categoryName,
              amount: Number(it.amount),
            }))
          : [];

        const ymCode = month.replace('-', '');

        const createdInvoices: any[] = [];
        let skipped = 0;

        for (const row of enrs) {
          if (row.student.status !== 'active') continue;
          if (shouldSkipBilled && alreadyBilledInMonth.has(row.student.id)) {
            skipped++;
            continue;
          }

          const lineItems = [...baseItems, ...parsedExtraItems];
          if (includeTransportFee && transportByStudent[row.student.id]?.fee > 0) {
            lineItems.push({
              categoryId: 'cat-transport',
              description: `Transport (${transportByStudent[row.student.id].routeName})`,
              amount: transportByStudent[row.student.id].fee,
            });
          }

          const discountableSubtotal = lineItems.reduce((s, item) => s + Number(item.amount), 0);

          let discountAmt = 0;
          if (challanType === 'monthly' || structure) {
            for (const cid of row.student.concessionIds || []) {
              const disc = org?.discounts.find((d) => d.id === cid && d.isActive);
              if (!disc) continue;
              discountAmt +=
                disc.calcType === 'percentage' ? Math.round((discountableSubtotal * disc.value) / 100) : disc.value;
            }
          }
          discountAmt = Math.min(discountableSubtotal, discountAmt);

          const unpaid = carryForwardArrears ? existingInvoices.filter((i) => i.studentId === row.student.id && balanceOf(i) > 0) : [];
          const priorArrears = unpaid.reduce((s, i) => s + balanceOf(i), 0);
          if (priorArrears > 0) {
            lineItems.push({
              categoryId: 'arrears',
              description: 'Previous Unpaid Arrears',
              amount: priorArrears,
            });
          }

          const subtotal = lineItems.reduce((s, item) => s + Number(item.amount), 0);
          const total = Math.max(0, subtotal - discountAmt);

          seq += 1;
          const invoiceNumber = `${typePrefix}-${ymCode}-${seq}`;
          // The old challans hand their balance over, so the same money is never owed twice.
          for (const old of unpaid) {
            const paid = Number(old.paidAmount);
            await tx
              .update(invoices)
              .set({
                items: [...old.items, { categoryId: CARRIED, description: `Carried forward to ${invoiceNumber}`, amount: -balanceOf(old) }],
                totalAmount: paid.toFixed(2),
                status: paid > 0 ? 'paid' : 'void',
                updatedAt: new Date(),
              })
              .where(eq(invoices.id, old.id));
          }
          const [inserted] = await tx
            .insert(invoices)
            .values({
              organizationId: ctx.organizationId,
              campusId: ctx.activeCampusId,
              academicYearId: ctx.activeAcademicYearId,
              studentId: row.student.id,
              enrollmentId: row.enrollment.id,
              invoiceNumber,
              billingMonth,
              issueDate,
              dueDate,
              items: lineItems,
              subtotalAmount: subtotal.toFixed(2),
              discountAmount: discountAmt.toFixed(2),
              lateFineAmount: '0.00',
              totalAmount: total.toFixed(2),
              paidAmount: '0.00',
              status: total > 0 ? 'unpaid' : 'paid',
              paymentInstructions:
                String(paymentInstructions || '').trim() ||
                org?.settings.challanInstructions ||
                'Payable before due date.',
              createdBy: ctx.profileId,
            })
            .returning();

          createdInvoices.push({
            ...inserted,
            studentName: `${row.student.firstName} ${row.student.lastName}`,
            admissionNumber: row.student.admissionNumber,
          });
        }

        if (createdInvoices.length) {
          // Each billed family hears about its own challan.
          const byStudent = new Map(createdInvoices.map((i) => [i.studentId, i]));
          await familyNotices(tx, [...byStudent.keys()], (s) => {
            const inv = byStudent.get(s.id);
            return {
              eventCode: 'FEE_CHALLAN_ISSUED',
              title: `Fee Challan ${inv.invoiceNumber} Issued`,
              message: `PKR ${Number(inv.totalAmount).toLocaleString()} for ${s.firstName} ${s.lastName}, due ${dueDate}.`,
            };
          });
        }

        return {
          generated: createdInvoices.length,
          skipped,
          invoices: createdInvoices,
          smsEnabled: Boolean(org?.settings?.notificationChannels?.sms),
          orgName: org?.name || 'TaleemCore',
        };
      });

      let sms = { sent: 0, failed: 0, skipped: 0 };
      if (result.generated > 0) {
        if (result.smsEnabled) {
          const stuIds = result.invoices.map((i: any) => i.studentId);
          const gLinks =
            stuIds.length > 0
              ? await db
                  .select({
                    studentId: studentGuardians.studentId,
                    phone: guardians.primaryPhone,
                    name: guardians.fullName,
                  })
                  .from(studentGuardians)
                  .innerJoin(guardians, eq(studentGuardians.guardianId, guardians.id))
                  .where(inArray(studentGuardians.studentId, stuIds))
              : [];
          const gMap = new Map(gLinks.map((g) => [g.studentId, g]));
          const stuContacts = await db
            .select({ id: students.id, emergencyContact: students.emergencyContact })
            .from(students)
            .where(inArray(students.id, stuIds));
          const cMap = new Map(stuContacts.map((s) => [s.id, s.emergencyContact]));

          sms = await dispatchSmsInBatches(result.invoices.flatMap((inv: any) => {
            const g = gMap.get(inv.studentId);
            const phone = g?.phone || cMap.get(inv.studentId);
            if (!phone) return [];
            return [{
              organizationId: ctx.organizationId,
              campusId: ctx.activeCampusId,
              recipientPhone: phone,
              recipientName: g?.name || `${inv.studentName} Guardian`,
              eventCode: 'FEE_CHALLAN_SMS',
              title: `Fee Challan ${inv.invoiceNumber}`,
              message: `${result.orgName}: Fee Challan ${inv.invoiceNumber} for ${inv.studentName} (PKR ${Number(inv.totalAmount).toLocaleString()}) is due on ${inv.dueDate}.`,
            }];
          }));
        }
      }

      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'GENERATE_CHALLANS',
        module: 'fees',
        tableName: 'invoices',
        newValues: { billingMonth, challanType, generated: result.generated, skipped: result.skipped },
      });

      res.status(201).json({ ok: true, ...result, smsSkipped: sms.skipped });
    } catch (err: any) {
      if (err?.message === 'STRUCTURE_NOT_FOUND') {
        res.status(404).json({ error: 'Fee structure not found.' });
        return;
      }
      if (err?.message === 'STUDENT_REQUIRED') {
        res.status(400).json({ error: 'Please select a student for single-student challan generation.' });
        return;
      }
      if (err?.message === 'SECTION_REQUIRED') {
        res.status(400).json({ error: 'Please select a section for section-level challan generation.' });
        return;
      }
      console.error('Generate challans error:', err);
      res.status(500).json({ error: 'Unable to generate fee challans.' });
    }
  },
);

feesAccountingPayrollRouter.delete(
  '/fees/challans/:id',
  requirePermission('fees.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const inv = await db.transaction(async (tx) => {
        const [found] = await tx
          .select()
          .from(invoices)
          .where(and(eq(invoices.id, String(req.params.id)), eq(invoices.organizationId, ctx.organizationId), eq(invoices.campusId, ctx.activeCampusId)))
          .for('update');
        if (!found) throw new Refused(404, 'Challan not found.');
        const moved = found.items.find((i) => i.categoryId === CARRIED);
        if (moved) throw new Refused(409, `The balance of this challan moved to ${moved.description.split(' ').pop()}. Remove that challan first.`);
        const [settled] = await tx
          .select({ id: payments.id })
          .from(payments)
          .where(and(eq(payments.invoiceId, found.id), inArray(payments.status, ['verified', 'reversed'])))
          .limit(1);
        if (settled || Number(found.paidAmount) > 0) throw new Refused(400, 'Cannot delete a challan that already has recorded payments.');

        // Only checkouts that never went through are left.
        await tx.delete(payments).where(eq(payments.invoiceId, found.id));
        await tx.delete(invoices).where(eq(invoices.id, found.id));

        // Older challans carried into this one are owed again.
        const description = `Carried forward to ${found.invoiceNumber}`;
        const carried = (
          await tx.select().from(invoices).where(and(eq(invoices.studentId, found.studentId), eq(invoices.organizationId, ctx.organizationId))).for('update')
        ).filter((i) => i.items.some((it) => it.categoryId === CARRIED && it.description === description));
        for (const old of carried) {
          const line = old.items.find((it) => it.categoryId === CARRIED && it.description === description)!;
          const totalAmount = (Number(old.totalAmount) - line.amount).toFixed(2);
          await tx
            .update(invoices)
            .set({
              items: old.items.filter((it) => it !== line),
              totalAmount,
              status: invoiceStatus({ ...old, status: 'unpaid', totalAmount }),
              updatedAt: new Date(),
            })
            .where(eq(invoices.id, old.id));
        }
        return found;
      });

      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'VOID_CHALLAN',
        module: 'fees',
        tableName: 'invoices',
        recordId: inv.id,
        previousValues: { invoiceNumber: inv.invoiceNumber, totalAmount: inv.totalAmount },
      });

      res.json({ ok: true });
    } catch (err) {
      sendError(res, err, 'Delete challan error', 'Unable to remove unpaid challan.');
    }
  },
);

feesAccountingPayrollRouter.get(
  '/fees/late-fee/preview',
  requirePermission('fees.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const asOfDate =
        typeof req.query.asOfDate === 'string' && req.query.asOfDate
          ? isoDate(req.query.asOfDate)
          : todayPK();
      if (!asOfDate) throw new Refused(400, 'Choose a valid date.');

      const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);
      const graceDays = Number(org?.settings?.lateFeeGraceDays ?? 5);
      const feeType = org?.settings?.lateFeeType === 'percentage' ? 'percentage' : 'fixed';
      const feeValue = Math.max(0, Number(org?.settings?.lateFeeValue ?? 500));
      const autoApplyLateFee = Boolean(org?.settings?.autoApplyLateFee ?? false);

      const rows = await db
        .select({ invoice: invoices, student: students })
        .from(invoices)
        .innerJoin(students, eq(invoices.studentId, students.id))
        .where(and(eq(invoices.organizationId, ctx.organizationId), eq(invoices.campusId, ctx.activeCampusId)))
        .orderBy(asc(invoices.dueDate));

      const eligible = rows
        .map((r) => {
          const inv = r.invoice;
          if (inv.status === 'paid' || inv.status === 'void' || Number(inv.lateFineAmount) > 0) return null;
          const cutoff = addDaysToIso(inv.dueDate, graceDays);
          if (asOfDate <= cutoff) return null;
          const outstanding = Math.max(0, Number(inv.totalAmount) - Number(inv.paidAmount));
          if (outstanding <= 0) return null;
          const calculatedFine = feeType === 'percentage' ? Math.round((outstanding * feeValue) / 100) : feeValue;
          return {
            invoiceId: inv.id,
            invoiceNumber: inv.invoiceNumber,
            studentName: `${r.student.firstName} ${r.student.lastName}`,
            admissionNumber: r.student.admissionNumber,
            billingMonth: inv.billingMonth,
            dueDate: inv.dueDate,
            daysOverdue: diffDaysIso(asOfDate, inv.dueDate),
            currentBalance: outstanding,
            calculatedFine,
            newTotal: Number(inv.totalAmount) + calculatedFine,
          };
        })
        .filter(Boolean);

      res.json({
        asOfDate,
        policy: {
          lateFeeGraceDays: graceDays,
          lateFeeType: feeType,
          lateFeeValue: feeValue,
          autoApplyLateFee,
        },
        eligible,
      });
    } catch (err) {
      sendError(res, err, 'Late fee preview error', 'Unable to calculate overdue late-fee preview.');
    }
  },
);

// The school's own fee heads and concessions: the admin sends the full list, so adding and removing are the same call.
feesAccountingPayrollRouter.put('/fees/catalog', requirePermission('settings.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const b = req.body ?? {};
    const clean = <T extends { name: string }>(list: unknown, what: string, one: (x: any, id: string) => T): T[] | undefined => {
      if (list === undefined) return undefined;
      if (!Array.isArray(list) || list.length > 100) throw new Refused(400, `Send the full list of ${what}.`);
      const rows = list.map((x: any) => one(x, String(x?.id || `${what.slice(0, 4)}-${crypto.randomUUID().slice(0, 8)}`)));
      if (rows.some((r) => !r.name)) throw new Refused(400, `Every ${what} entry needs a name.`);
      return rows;
    };
    const feeCategories = clean(b.feeCategories, 'category', (x, id) => ({
      id,
      name: String(x?.name || '').trim().slice(0, 80),
      code: String(x?.code || x?.name || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6),
      isRecurring: Boolean(x?.isRecurring),
      isActive: x?.isActive !== false,
    }));
    const discounts = clean(b.discounts, 'discount', (x, id) => {
      const value = Number(x?.value);
      const calcType = x?.calcType === 'fixed' ? ('fixed' as const) : ('percentage' as const);
      if (!(value >= 0) || (calcType === 'percentage' && value > 100)) throw new Refused(400, 'A discount must be 0 or more, and at most 100%.');
      const discountScope = (['sibling', 'scholarship', 'staff_ward', 'merit'] as const).find((s) => s === x?.discountScope) ?? ('custom' as const);
      return { id, name: String(x?.name || '').trim().slice(0, 80), discountScope, calcType, value, isActive: x?.isActive !== false };
    });
    const [org] = await db
      .update(organizations)
      .set({ ...(feeCategories && { feeCategories }), ...(discounts && { discounts }), updatedAt: new Date() })
      .where(eq(organizations.id, ctx.organizationId))
      .returning({ feeCategories: organizations.feeCategories, discounts: organizations.discounts });
    await writeAuditLog({
      organizationId: ctx.organizationId,
      campusId: ctx.activeCampusId,
      actorUserId: ctx.profileId,
      actorName: ctx.fullName,
      action: 'UPDATE_FEE_CATALOG',
      module: 'fees',
      tableName: 'organizations',
      recordId: ctx.organizationId,
      newValues: { categories: org.feeCategories.length, discounts: org.discounts.length },
    });
    res.json(org);
  } catch (err) {
    sendError(res, err, 'Update fee catalog error', 'Unable to save fee categories and discounts.');
  }
});

feesAccountingPayrollRouter.patch(
  '/fees/late-fee/policy',
  requirePermission('fees.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);
      if (!org) {
        res.status(404).json({ error: 'Organization not found.' });
        return;
      }

      const lateFeeGraceDays = Math.min(60, Math.max(0, Number(req.body?.lateFeeGraceDays ?? org.settings.lateFeeGraceDays ?? 5)));
      const lateFeeType = req.body?.lateFeeType === 'percentage' ? 'percentage' : 'fixed';
      const lateFeeValue = Math.max(0, Number(req.body?.lateFeeValue ?? org.settings.lateFeeValue ?? 500));
      const autoApplyLateFee = Boolean(req.body?.autoApplyLateFee ?? org.settings.autoApplyLateFee ?? false);

      const nextSettings = {
        ...org.settings,
        lateFeeGraceDays,
        lateFeeType: lateFeeType as 'fixed' | 'percentage',
        lateFeeValue,
        autoApplyLateFee,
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
        action: 'UPDATE_LATE_FEE_POLICY',
        module: 'fees',
        tableName: 'organizations',
        recordId: org.id,
        previousValues: {
          lateFeeGraceDays: org.settings.lateFeeGraceDays,
          lateFeeType: org.settings.lateFeeType,
          lateFeeValue: org.settings.lateFeeValue,
          autoApplyLateFee: org.settings.autoApplyLateFee ?? false,
        },
        newValues: { lateFeeGraceDays, lateFeeType, lateFeeValue, autoApplyLateFee },
      });

      res.json({ ok: true, policy: { lateFeeGraceDays, lateFeeType, lateFeeValue, autoApplyLateFee } });
    } catch (err) {
      console.error('Update late fee policy error:', err);
      res.status(500).json({ error: 'Unable to save late fee policy.' });
    }
  },
);

feesAccountingPayrollRouter.post(
  '/fees/late-fee/apply',
  requirePermission('fees.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const asOfDate =
        typeof req.body?.asOfDate === 'string' && req.body.asOfDate
          ? isoDate(req.body.asOfDate)
          : todayPK();
      if (!asOfDate || asOfDate > todayPK()) throw new Refused(400, 'Late fees can only be applied up to today.');

      const resBatch = await applyDueLateFeesForCampus({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        asOfDate,
      });

      let smsSkipped = 0;
      if (resBatch.appliedCount > 0) {
        if (resBatch.smsEnabled) {
          ({ skipped: smsSkipped } = await dispatchSmsInBatches(resBatch.updatedInvoices.filter((inv) => inv.emergencyContact).map((inv) => ({
              organizationId: ctx.organizationId,
              campusId: ctx.activeCampusId,
              recipientPhone: inv.emergencyContact,
              recipientName: `${inv.studentName} Guardian`,
              eventCode: 'LATE_FEE_SURCHARGE_SMS',
              title: `Overdue Fee Alert (${inv.invoiceNumber})`,
              message: `${resBatch.orgName}: PKR ${Number(inv.appliedFine).toLocaleString()} late surcharge applied to ${inv.studentName}'s challan ${inv.invoiceNumber}.`,
          }))));
        }

        await writeAuditLog({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          actorUserId: ctx.profileId,
          actorName: ctx.fullName,
          action: 'APPLY_LATE_FEE_SURCHARGES',
          module: 'fees',
          tableName: 'invoices',
          newValues: {
            asOfDate,
            appliedCount: resBatch.appliedCount,
            totalSurcharge: resBatch.totalSurcharge,
          },
        });
      }

      res.json({
        ok: true,
        appliedCount: resBatch.appliedCount,
        totalSurcharge: resBatch.totalSurcharge,
        updatedInvoices: resBatch.updatedInvoices,
        smsSkipped,
      });
    } catch (err) {
      sendError(res, err, 'Apply late fee surcharges error', 'Unable to apply late fee surcharges.');
    }
  },
);

feesAccountingPayrollRouter.post(
  '/fees/challans/:id/pay',
  requirePermission('fees.collect'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const amountNum = Math.round(Number(req.body.amount) * 100) / 100;
      const paymentMethod = String(req.body.paymentMethod || 'cash');
      const accountId = req.body.accountId ? String(req.body.accountId) : null;
      const idempotencyKey = req.body.idempotencyKey ? String(req.body.idempotencyKey) : `pay-${req.params.id}-${Date.now()}`;

      if (Number.isNaN(amountNum) || amountNum <= 0) {
        res.status(400).json({ error: 'Payment amount must be greater than zero.' });
        return;
      }

      const result = await db.transaction(async (tx) => {
        // Row lock on invoice to prevent concurrent overpayment
        const lockedRows = await tx.execute(
          sql`SELECT id, total_amount, paid_amount, status, student_id, campus_id, invoice_number FROM invoices WHERE id = ${req.params.id} AND organization_id = ${ctx.organizationId} FOR UPDATE`,
        );
        const invRow: any = lockedRows.rows[0];
        if (!invRow || !canUserPayInvoice(ctx, invRow.student_id, invRow.campus_id)) throw new Error('INVOICE_NOT_FOUND');

        // Checked after the lock, so a repeat of the same request waits and then sees the first one.
        const [existingPay] = await tx
          .select()
          .from(payments)
          .where(and(eq(payments.idempotencyKey, idempotencyKey), eq(payments.organizationId, ctx.organizationId)))
          .limit(1);
        if (existingPay) {
          return { payment: existingPay, deduplicated: true };
        }

        // The money can only go into an account of the challan's campus (or a school-wide one).
        const usable = (
          await tx.select().from(accounts).where(and(eq(accounts.organizationId, ctx.organizationId), eq(accounts.isActive, true)))
        ).filter((a) => !a.campusId || a.campusId === invRow.campus_id);
        const account = accountId
          ? usable.find((a) => a.id === accountId)
          : usable.find((a) => a.accountType !== 'petty_cash');
        if (!account) throw new Refused(400, accountId ? "That account does not belong to the challan's campus." : 'Add a cash or bank account before collecting fees.');

        const remaining = Number(invRow.total_amount) - Number(invRow.paid_amount);
        if (amountNum > remaining + 0.01) {
          throw new Error(`OVERPAYMENT:${remaining.toFixed(2)}`);
        }

        const newPaid = Number(invRow.paid_amount) + amountNum;
        const nextStatus = newPaid >= Number(invRow.total_amount) - 0.01 ? 'paid' : 'partial';

        await tx
          .update(invoices)
          .set({
            paidAmount: newPaid.toFixed(2),
            status: nextStatus,
            updatedAt: new Date(),
          })
          .where(eq(invoices.id, req.params.id));

        const receiptNo = receiptCode();
        const payRef = `PAY-${Date.now()}-${uniqueCode()}`;

        const [pmt] = await tx
          .insert(payments)
          .values({
            organizationId: ctx.organizationId,
            campusId: invRow.campus_id,
            studentId: invRow.student_id,
            invoiceId: invRow.id,
            paymentReference: payRef,
            receiptNumber: receiptNo,
            idempotencyKey,
            paymentMethod,
            amount: amountNum.toFixed(2),
            status: 'verified',
            receivedBy: ctx.profileId,
            notes: req.body.notes || null,
          })
          .returning();

        // Update destination account + immutable financial transaction
        await tx.execute(
          sql`UPDATE accounts SET current_balance = current_balance + ${amountNum.toFixed(2)}::numeric WHERE id = ${account.id} AND organization_id = ${ctx.organizationId}`,
        );
        await tx.insert(financialTransactions).values({
          organizationId: ctx.organizationId,
          campusId: invRow.campus_id,
          accountId: account.id,
          txnType: 'income',
          category: 'Student Fee Collection',
          amount: amountNum.toFixed(2),
          referenceNo: receiptNo,
          description: `Fee collection for ${invRow.invoice_number} via ${paymentMethod}`,
          paymentId: pmt.id,
          createdBy: ctx.profileId,
        });

        return { payment: pmt, deduplicated: false };
      });

      if (!result.deduplicated) await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'COLLECT_FEE_PAYMENT',
        module: 'fees',
        tableName: 'payments',
        recordId: result.payment.id,
        newValues: { amount: amountNum, paymentMethod, receiptNumber: result.payment.receiptNumber },
      });

      res.status(201).json(result);
    } catch (err: any) {
      if (err?.message === 'INVOICE_NOT_FOUND') {
        res.status(404).json({ error: 'Fee challan not found.' });
        return;
      }
      if (String(err?.message || '').startsWith('OVERPAYMENT:')) {
        res.status(400).json({ error: `Payment exceeds remaining balance (PKR ${err.message.split(':')[1]}).` });
        return;
      }
      sendError(res, err, 'Collect fee payment error', 'Unable to record fee payment.');
    }
  },
);

// A payment entered by mistake stays on record as reversed, with an opposite ledger entry.
feesAccountingPayrollRouter.post('/fees/payments/:id/reverse', requirePermission('fees.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const reason = String(req.body?.reason ?? '').trim().slice(0, 300);
    if (!reason) throw new Refused(400, 'Give a reason for reversing this payment.');
    const mine = and(eq(payments.id, String(req.params.id)), eq(payments.organizationId, ctx.organizationId), eq(payments.campusId, ctx.activeCampusId));
    const reversed = await db.transaction(async (tx) => {
      const [found] = await tx.select().from(payments).where(mine);
      if (!found) throw new Refused(404, 'Payment not found.');
      // Invoice first, then payment: the same lock order as collecting a fee.
      const [invoice] = await tx.select().from(invoices).where(eq(invoices.id, found.invoiceId)).for('update');
      const [payment] = await tx.select().from(payments).where(mine).for('update');
      if (payment.status !== 'verified') throw new Refused(409, 'Only a received payment can be reversed, and only once.');

      const paid = Math.max(0, Number(invoice.paidAmount) - Number(payment.amount));
      await tx.update(invoices)
        .set({ paidAmount: paid.toFixed(2), status: paid > 0 ? 'partial' : 'unpaid', updatedAt: new Date() })
        .where(eq(invoices.id, invoice.id));
      await tx.update(payments)
        .set({ status: 'reversed', notes: [payment.notes, `Reversed by ${ctx.fullName}: ${reason}`].filter(Boolean).join(' · ') })
        .where(eq(payments.id, payment.id));

      const [received] = await tx.select().from(financialTransactions)
        .where(and(eq(financialTransactions.paymentId, payment.id), eq(financialTransactions.txnType, 'income')));
      if (received) {
        await tx.execute(sql`UPDATE accounts SET current_balance = current_balance - ${received.amount}::numeric WHERE id = ${received.accountId} AND organization_id = ${ctx.organizationId}`);
        await tx.insert(financialTransactions).values({
          organizationId: ctx.organizationId,
          campusId: payment.campusId,
          accountId: received.accountId,
          txnType: 'fee_reversal',
          category: 'Fee Reversal',
          amount: received.amount,
          referenceNo: payment.receiptNumber,
          description: `Reversal of ${payment.receiptNumber} (${invoice.invoiceNumber}): ${reason}`,
          paymentId: payment.id,
          createdBy: ctx.profileId,
        });
      }
      return payment;
    });
    await writeAuditLog({
      organizationId: ctx.organizationId,
      campusId: ctx.activeCampusId,
      actorUserId: ctx.profileId,
      actorName: ctx.fullName,
      action: 'REVERSE_FEE_PAYMENT',
      module: 'fees',
      tableName: 'payments',
      recordId: reversed.id,
      newValues: { reason, amount: reversed.amount, receiptNumber: reversed.receiptNumber },
    });
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err, 'Reverse fee payment error', 'Unable to reverse the payment.');
  }
});

function canUserPayInvoice(
  ctx: NonNullable<ErpRequest['ctx']>,
  studentId: string,
  campusId: string,
): boolean {
  if (
    hasPermission(ctx.permissions, 'fees.collect') ||
    hasPermission(ctx.permissions, 'fees.manage') ||
    hasPermission(ctx.permissions, 'fees.view')
  ) {
    return ctx.orgWideAccess || ctx.campusAccessIds.includes(campusId);
  }
  if (hasPermission(ctx.permissions, 'parent_portal.view') && ctx.linkedStudentIds.includes(studentId)) {
    return true;
  }
  if (hasPermission(ctx.permissions, 'student_portal.view') && ctx.linkedStudentId === studentId) {
    return true;
  }
  return false;
}

function parseGatewayProvider(input: unknown): PakistaniGatewayProvider | null {
  const val = String(input || '').trim().toLowerCase();
  if (val === 'jazzcash' || val === 'easypaisa' || val === '1bill') return val;
  if (val === 'bank_gateway' || val === '1link') return '1bill';
  return null;
}

feesAccountingPayrollRouter.get('/fees/gateways/status', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const isStaff =
      hasPermission(ctx.permissions, 'fees.view') ||
      hasPermission(ctx.permissions, 'fees.collect') ||
      hasPermission(ctx.permissions, 'fees.manage');
    const isParent = hasPermission(ctx.permissions, 'parent_portal.view');
    const isStudent = hasPermission(ctx.permissions, 'student_portal.view');

    if (!isStaff && !isParent && !isStudent) {
      res.status(403).json({ error: 'Forbidden: Fee gateway access required.' });
      return;
    }

    const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);
    const flags = resolveGatewayFlags(org?.settings?.paymentGateways);

    let payQuery: any[] = [];
    if (isStaff) {
      payQuery = await db
        .select({ payment: payments, student: students, invoice: invoices })
        .from(payments)
        .innerJoin(students, eq(payments.studentId, students.id))
        .innerJoin(invoices, eq(payments.invoiceId, invoices.id))
        .where(
          and(
            eq(payments.organizationId, ctx.organizationId),
            eq(payments.campusId, ctx.activeCampusId),
            inArray(payments.paymentMethod, ['jazzcash', 'easypaisa', 'bank_gateway']),
          ),
        )
        .orderBy(desc(payments.createdAt))
        .limit(60);
    } else {
      const targetIds = isParent ? ctx.linkedStudentIds : ctx.linkedStudentId ? [ctx.linkedStudentId] : [];
      if (targetIds.length > 0) {
        payQuery = await db
          .select({ payment: payments, student: students, invoice: invoices })
          .from(payments)
          .innerJoin(students, eq(payments.studentId, students.id))
          .innerJoin(invoices, eq(payments.invoiceId, invoices.id))
          .where(
            and(
              eq(payments.organizationId, ctx.organizationId),
              inArray(payments.studentId, targetIds),
              inArray(payments.paymentMethod, ['jazzcash', 'easypaisa', 'bank_gateway']),
            ),
          )
          .orderBy(desc(payments.createdAt))
          .limit(30);
      }
    }

    const mappedPayments = payQuery.map((r) => ({
      ...r.payment,
      studentName: `${r.student.firstName} ${r.student.lastName}`,
      admissionNumber: r.student.admissionNumber,
      invoiceNumber: r.invoice.invoiceNumber,
      oneBillNumber: deriveOneBillConsumerId(r.invoice.invoiceNumber, r.invoice.id),
    }));

    const verifiedRows = mappedPayments.filter((p) => p.status === 'verified');
    const summary = {
      totalOnlineCollected: verifiedRows.reduce((s, p) => s + Number(p.amount), 0),
      jazzcashTotal: verifiedRows
        .filter((p) => p.gatewayProvider === 'jazzcash' || p.paymentMethod === 'jazzcash')
        .reduce((s, p) => s + Number(p.amount), 0),
      easypaisaTotal: verifiedRows
        .filter((p) => p.gatewayProvider === 'easypaisa' || p.paymentMethod === 'easypaisa')
        .reduce((s, p) => s + Number(p.amount), 0),
      oneBillTotal: verifiedRows
        .filter((p) => p.gatewayProvider === '1bill' || p.paymentMethod === 'bank_gateway')
        .reduce((s, p) => s + Number(p.amount), 0),
      pendingCount: mappedPayments.filter((p) => p.status === 'pending_gateway_confirmation').length,
      verifiedCount: verifiedRows.length,
    };

    res.json({
      flags,
      providers: [
        {
          id: 'jazzcash',
          name: 'JazzCash',
          subtitle: 'Mobile Account (MWallet) & Debit/Credit Card',
          enabled: flags.jazzcashEnabled,
          liveLinked: flags.liveSecretsLinked.jazzcash,
          settlementTarget: 'JazzCash Merchant Wallet',
        },
        {
          id: 'easypaisa',
          name: 'Easypaisa',
          subtitle: 'Easypaisa Mobile Account (MA) & OTC Token',
          enabled: flags.easypaisaEnabled,
          liveLinked: flags.liveSecretsLinked.easypaisa,
          settlementTarget: 'Easypaisa Merchant Wallet',
        },
        {
          id: '1bill',
          name: '1-Bill / 1Link',
          subtitle: '20-Digit Consumer ID via Any Pakistani Bank App or Raast',
          enabled: flags.oneBillEnabled,
          liveLinked: flags.liveSecretsLinked.oneBill,
          settlementTarget: '1-Bill / 1Link Collection Account',
        },
      ],
      summary,
      transactions: mappedPayments,
    });
  } catch (err) {
    console.error('Gateway status error:', err);
    res.status(500).json({ error: 'Unable to load payment gateway status.' });
  }
});

feesAccountingPayrollRouter.patch('/fees/gateways/config', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    if (!hasPermission(ctx.permissions, 'fees.manage') && !hasPermission(ctx.permissions, 'settings.manage')) {
      res.status(403).json({ error: 'Forbidden: Missing permission to update payment gateway configuration.' });
      return;
    }

    const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);
    if (!org) {
      res.status(404).json({ error: 'Organization not found.' });
      return;
    }

    const currentFlags = resolveGatewayFlags(org.settings?.paymentGateways);
    const nextConfig = {
      jazzcashConfigured:
        typeof req.body?.jazzcashEnabled === 'boolean' ? req.body.jazzcashEnabled : currentFlags.jazzcashEnabled,
      easypaisaConfigured:
        typeof req.body?.easypaisaEnabled === 'boolean' ? req.body.easypaisaEnabled : currentFlags.easypaisaEnabled,
      bank1LinkConfigured:
        typeof req.body?.oneBillEnabled === 'boolean' ? req.body.oneBillEnabled : currentFlags.oneBillEnabled,
      saved: true,
    };

    const nextSettings = {
      ...org.settings,
      paymentGateways: nextConfig,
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
      action: 'UPDATE_PAYMENT_GATEWAYS',
      module: 'fees',
      tableName: 'organizations',
      recordId: org.id,
      newValues: nextConfig,
    });

    res.json({ ok: true, flags: resolveGatewayFlags(nextConfig) });
  } catch (err) {
    console.error('Update gateway config error:', err);
    res.status(500).json({ error: 'Unable to update payment gateway configuration.' });
  }
});

feesAccountingPayrollRouter.post('/fees/gateway/1bill-inquiry', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const rawQuery = String(req.body?.consumerId || req.body?.query || '').trim();
    const digitsOnly = rawQuery.replace(/\D+/g, '');
    if (!rawQuery) {
      res.status(400).json({ error: 'Enter a 20-digit 1-Bill Consumer ID or Challan Number.' });
      return;
    }

    // shortcut: a consumer ID is a hash, so every challan's number is compared here; store the ID in a column if a school passes ~50k challans.
    const keys = await db
      .select({ id: invoices.id, invoiceNumber: invoices.invoiceNumber, studentId: invoices.studentId, campusId: invoices.campusId })
      .from(invoices)
      .where(eq(invoices.organizationId, ctx.organizationId));
    const key = keys.find(
      (k) =>
        canUserPayInvoice(ctx, k.studentId, k.campusId) &&
        (k.invoiceNumber.toLowerCase() === rawQuery.toLowerCase() ||
          (digitsOnly !== '' && deriveOneBillConsumerId(k.invoiceNumber, k.id) === digitsOnly)),
    );
    const [matched] = key
      ? await db
          .select({ invoice: invoices, student: students })
          .from(invoices)
          .innerJoin(students, eq(invoices.studentId, students.id))
          .where(eq(invoices.id, key.id))
      : [];

    if (!matched) {
      res.status(404).json({ error: 'No matching fee challan found for this 1-Bill Consumer ID or Challan Number.' });
      return;
    }

    const consumerId = deriveOneBillConsumerId(matched.invoice.invoiceNumber, matched.invoice.id);
    const remaining = Math.max(0, Number(matched.invoice.totalAmount) - Number(matched.invoice.paidAmount));

    res.json({
      inquiry: {
        consumerId,
        invoiceId: matched.invoice.id,
        invoiceNumber: matched.invoice.invoiceNumber,
        studentId: matched.student.id,
        studentName: `${matched.student.firstName} ${matched.student.lastName}`,
        admissionNumber: matched.student.admissionNumber,
        billingMonth: matched.invoice.billingMonth,
        dueDate: matched.invoice.dueDate,
        totalAmount: Number(matched.invoice.totalAmount),
        paidAmount: Number(matched.invoice.paidAmount),
        payableAmount: remaining,
        lateFineAmount: Number(matched.invoice.lateFineAmount || 0),
        status: matched.invoice.status,
        billStatusCode: remaining <= 0.01 ? 'P' : 'U', // 1Link standard: P = Paid, U = Unpaid
      },
    });
  } catch (err) {
    console.error('1-Bill inquiry error:', err);
    res.status(500).json({ error: 'Unable to perform 1-Bill inquiry.' });
  }
});

feesAccountingPayrollRouter.post('/fees/gateway/initiate', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const provider = parseGatewayProvider(req.body?.provider);
    const invoiceId = String(req.body?.invoiceId || '').trim();
    const channelMode = String(req.body?.channelMode || (provider === '1bill' ? '1link_app' : 'wallet'));
    const rawMobile = String(req.body?.mobileNumber || '').trim();

    if (!provider || !invoiceId) {
      res.status(400).json({ error: 'Valid payment provider (jazzcash, easypaisa, 1bill) and invoiceId are required.' });
      return;
    }

    const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);
    // A real school's checkout could never be confirmed, and would leave a payment pending for ever.
    if (!onlinePaymentsLive(org)) {
      res.status(409).json({ error: 'Online payment is not set up for this school yet. Please pay at the school office or bank.' });
      return;
    }
    const flags = resolveGatewayFlags(org?.settings?.paymentGateways);
    if (
      (provider === 'jazzcash' && !flags.jazzcashEnabled) ||
      (provider === 'easypaisa' && !flags.easypaisaEnabled) ||
      (provider === '1bill' && !flags.oneBillEnabled)
    ) {
      res.status(400).json({ error: `${getProviderDisplayName(provider)} is currently disabled by school administration.` });
      return;
    }

    let normalizedMobile: string | null = null;
    if ((provider === 'jazzcash' || provider === 'easypaisa') && channelMode === 'wallet') {
      normalizedMobile = normalizePakistaniMobile(rawMobile);
      if (!normalizedMobile) {
        res.status(400).json({ error: 'Enter a valid Pakistani mobile account number (e.g. 03001234567).' });
        return;
      }
    }

    const [invRow] = await db
      .select({ invoice: invoices, student: students })
      .from(invoices)
      .innerJoin(students, eq(invoices.studentId, students.id))
      .where(and(eq(invoices.id, invoiceId), eq(invoices.organizationId, ctx.organizationId)))
      .limit(1);

    if (!invRow) {
      res.status(404).json({ error: 'Fee challan not found.' });
      return;
    }
    if (!canUserPayInvoice(ctx, invRow.student.id, invRow.invoice.campusId)) {
      res.status(403).json({ error: 'Forbidden: You do not have permission to pay this fee challan.' });
      return;
    }

    const remaining = Math.max(0, Number(invRow.invoice.totalAmount) - Number(invRow.invoice.paidAmount));
    if (remaining <= 0.01) {
      res.status(409).json({ error: 'This fee challan is already fully paid.' });
      return;
    }

    const requestedAmount = req.body?.amount !== undefined && req.body?.amount !== '' ? Number(req.body.amount) : remaining;
    if (Number.isNaN(requestedAmount) || requestedAmount <= 0) {
      res.status(400).json({ error: 'Payment amount must be greater than zero.' });
      return;
    }
    if (requestedAmount > remaining + 0.01) {
      res.status(400).json({ error: `Payment amount cannot exceed remaining challan balance (PKR ${remaining.toLocaleString()}).` });
      return;
    }

    const oneBillConsumerId = deriveOneBillConsumerId(invRow.invoice.invoiceNumber, invRow.invoice.id);
    const prefix = provider === 'jazzcash' ? 'JC' : provider === 'easypaisa' ? 'EP' : '1B';
    const tsCode = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
    const randSuffix = Math.floor(1000 + Math.random() * 8999);
    const paymentReference = `${prefix}-${tsCode}-${randSuffix}`;
    const tempReceiptNo = `PEND-${tsCode.slice(-6)}-${randSuffix}`;
    const paymentMethod = provider === '1bill' ? 'bank_gateway' : provider;
    const idempotencyKey = req.body?.idempotencyKey
      ? String(req.body.idempotencyKey)
      : `gw-${provider}-${invRow.invoice.id}-${Date.now()}-${randSuffix}`;

    const [createdPayment] = await db
      .insert(payments)
      .values({
        organizationId: ctx.organizationId,
        campusId: invRow.invoice.campusId,
        studentId: invRow.student.id,
        invoiceId: invRow.invoice.id,
        paymentReference,
        receiptNumber: tempReceiptNo,
        idempotencyKey,
        paymentMethod,
        gatewayProvider: provider,
        amount: requestedAmount.toFixed(2),
        status: 'pending_gateway_confirmation',
        externalReference: provider === '1bill' ? oneBillConsumerId : paymentReference,
        receivedBy: ctx.profileId,
        notes: `${getProviderDisplayName(provider)} checkout initiated${normalizedMobile ? ` (${normalizedMobile})` : ''}`,
      })
      .returning();

    const amountPaisa = String(Math.round(requestedAmount * 100));
    const secureHash =
      provider === 'jazzcash'
        ? computeJazzCashSecureHash({
            pp_Amount: amountPaisa,
            pp_BillReference: invRow.invoice.invoiceNumber,
            pp_Language: 'EN',
            pp_TxnCurrency: 'PKR',
            pp_TxnDateTime: tsCode,
            pp_TxnRefNo: paymentReference,
            ...(normalizedMobile ? { pp_MobileNumber: normalizedMobile } : {}),
          })
        : provider === 'easypaisa'
          ? computeEasypaisaHash({
              amount: requestedAmount.toFixed(2),
              orderRefNum: paymentReference,
              paymentMethod: channelMode === 'card' ? 'CC' : 'MA',
              ...(normalizedMobile ? { mobileAccountNo: normalizedMobile } : {}),
            })
          : oneBillConsumerId;

    const checkoutToken = signCheckoutSession({
      paymentId: createdPayment.id,
      paymentReference,
      invoiceId: invRow.invoice.id,
      organizationId: ctx.organizationId,
      provider,
      amount: requestedAmount.toFixed(2),
    });

    res.status(201).json({
      status: 'pending_gateway_confirmation',
      payment: createdPayment,
      checkout: {
        paymentId: createdPayment.id,
        paymentReference,
        provider,
        providerLabel: getProviderDisplayName(provider),
        channelMode,
        mobileNumber: normalizedMobile,
        oneBillConsumerId,
        invoiceId: invRow.invoice.id,
        invoiceNumber: invRow.invoice.invoiceNumber,
        studentName: `${invRow.student.firstName} ${invRow.student.lastName}`,
        admissionNumber: invRow.student.admissionNumber,
        amount: requestedAmount,
        currency: 'PKR',
        secureHashPreview: `${secureHash.slice(0, 12)}...${secureHash.slice(-6)}`,
        checkoutToken,
        expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
        liveSecretsLinked: flags.liveSecretsLinked[provider === '1bill' ? 'oneBill' : provider],
      },
    });
  } catch (err) {
    console.error('Gateway initiate error:', err);
    res.status(500).json({ error: 'Unable to initiate online payment checkout.' });
  }
});

feesAccountingPayrollRouter.post('/fees/gateway/confirm', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const checkoutToken = String(req.body?.checkoutToken || '').trim();
    const payerChannelNote = String(req.body?.payerChannelNote || '').trim();
    const mpinOrOtp = String(req.body?.mpinOrOtp || '').trim();

    const session = verifyCheckoutSession(checkoutToken);
    if (!session || session.organizationId !== ctx.organizationId) {
      res.status(400).json({ error: 'Invalid or expired payment checkout session token.' });
      return;
    }

    if (
      (session.provider === 'jazzcash' || session.provider === 'easypaisa') &&
      mpinOrOtp &&
      !/^\d{4,6}$/.test(mpinOrOtp)
    ) {
      res.status(400).json({ error: 'Enter a valid 4 to 6 digit MPIN / OTP code to authorize wallet payment.' });
      return;
    }

    // No real gateway callback exists yet, so a payer-side confirm is only trustworthy in a demo org.
    const [confirmOrg] = await db.select({ isDemo: organizations.isDemo }).from(organizations).where(eq(organizations.id, ctx.organizationId)).limit(1);
    if (!confirmOrg?.isDemo) {
      res.status(403).json({ error: 'Online payments are confirmed by the payment provider; please wait for confirmation.' });
      return;
    }

    const result = await db.transaction(async (tx) => {
      const lockedPayRows = await tx.execute(
        sql`SELECT id, organization_id, campus_id, student_id, invoice_id, payment_reference, receipt_number, payment_method, gateway_provider, amount, status, external_reference FROM payments WHERE id = ${session.paymentId} AND organization_id = ${ctx.organizationId} FOR UPDATE`,
      );
      const payRow: any = lockedPayRows.rows[0];
      if (!payRow) throw new Error('PAYMENT_NOT_FOUND');

      if (!canUserPayInvoice(ctx, payRow.student_id, payRow.campus_id)) {
        throw new Error('FORBIDDEN');
      }

      if (payRow.status === 'verified') {
        const [existing] = await tx.select().from(payments).where(eq(payments.id, payRow.id)).limit(1);
        return { payment: existing, deduplicated: true };
      }
      if (payRow.status === 'failed' || payRow.status === 'reversed') {
        throw new Error('PAYMENT_CLOSED');
      }

      const lockedInvRows = await tx.execute(
        sql`SELECT id, total_amount, paid_amount, status, student_id, campus_id, invoice_number FROM invoices WHERE id = ${payRow.invoice_id} AND organization_id = ${ctx.organizationId} FOR UPDATE`,
      );
      const invRow: any = lockedInvRows.rows[0];
      if (!invRow) throw new Error('INVOICE_NOT_FOUND');

      const amountNum = Number(payRow.amount);
      const remaining = Number(invRow.total_amount) - Number(invRow.paid_amount);
      if (amountNum > remaining + 0.01) {
        throw new Error(`OVERPAYMENT:${remaining.toFixed(2)}`);
      }

      const newPaid = Number(invRow.paid_amount) + amountNum;
      const nextStatus = newPaid >= Number(invRow.total_amount) - 0.01 ? 'paid' : 'partial';

      await tx
        .update(invoices)
        .set({
          paidAmount: newPaid.toFixed(2),
          status: nextStatus,
          updatedAt: new Date(),
        })
        .where(eq(invoices.id, invRow.id));

      const receiptNo = receiptCode();
      const extPrefix = session.provider === 'jazzcash' ? 'JC-TID' : session.provider === 'easypaisa' ? 'EP-AUTH' : '1L-STAN';
      const externalTxnRef = `${extPrefix}-${Math.floor(10000000 + Math.random() * 89999999)}`;

      const [updatedPayment] = await tx
        .update(payments)
        .set({
          status: 'verified',
          receiptNumber: receiptNo,
          externalReference: externalTxnRef,
          paymentDate: new Date(),
          notes: `${getProviderDisplayName(session.provider)} settled (${externalTxnRef})${payerChannelNote ? ` · ${payerChannelNote}` : ''}`,
        })
        .where(eq(payments.id, payRow.id))
        .returning();

      // Resolve or lazily create provider settlement account inside ledger
      const preferredAccName =
        session.provider === 'jazzcash'
          ? 'JazzCash Merchant Wallet'
          : session.provider === 'easypaisa'
            ? 'Easypaisa Merchant Wallet'
            : '1-Bill / 1Link Collection Account';
      const preferredAccType = session.provider === '1bill' ? 'bank' : 'mobile_wallet';

      let [targetAccount] = await tx
        .select()
        .from(accounts)
        .where(and(eq(accounts.organizationId, ctx.organizationId), eq(accounts.accountName, preferredAccName)))
        .limit(1);

      if (!targetAccount) {
        [targetAccount] = await tx
          .insert(accounts)
          .values({
            organizationId: ctx.organizationId,
            campusId: invRow.campus_id,
            accountName: preferredAccName,
            accountType: preferredAccType,
            bankName: session.provider === '1bill' ? '1Link / Raast Settlement Bank' : getProviderDisplayName(session.provider),
            accountNumber: session.provider === '1bill' ? '1BILL-10042-PK' : `${session.provider.toUpperCase()}-MERCHANT`,
            openingBalance: '0.00',
            currentBalance: '0.00',
          })
          .returning();
      }

      if (targetAccount) {
        await tx.execute(
          sql`UPDATE accounts SET current_balance = current_balance + ${amountNum.toFixed(2)}::numeric WHERE id = ${targetAccount.id} AND organization_id = ${ctx.organizationId}`,
        );
        await tx.insert(financialTransactions).values({
          organizationId: ctx.organizationId,
          campusId: invRow.campus_id,
          accountId: targetAccount.id,
          txnType: 'income',
          category: 'Online Fee Collection',
          amount: amountNum.toFixed(2),
          referenceNo: receiptNo,
          description: `${getProviderDisplayName(session.provider)} fee payment for ${invRow.invoice_number} (${externalTxnRef})`,
          paymentId: updatedPayment.id,
          createdBy: ctx.profileId,
        });
      }

      const [stu] = await tx
        .select({ firstName: students.firstName, lastName: students.lastName, admissionNumber: students.admissionNumber })
        .from(students)
        .where(eq(students.id, invRow.student_id))
        .limit(1);

      await tx.insert(notifications).values({
        organizationId: ctx.organizationId,
        campusId: invRow.campus_id,
        recipientLabel: `${stu ? `${stu.firstName} ${stu.lastName} (${stu.admissionNumber}) · ` : ''}student · parent · accountant`,
        channel: 'in_app',
        deliveryStatus: 'delivered',
        eventCode: 'GATEWAY_FEE_PAYMENT',
        title: `Online Fee Paid via ${session.provider === '1bill' ? '1-Bill' : session.provider.toUpperCase()} (${invRow.invoice_number})`,
        message: `PKR ${amountNum.toLocaleString()} received via ${getProviderDisplayName(session.provider)}. Receipt #${receiptNo} · Ref ${externalTxnRef}.`,
      });

      return { payment: updatedPayment, deduplicated: false, invoiceStatus: nextStatus };
    });

    if (!result.deduplicated) {
      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'GATEWAY_FEE_PAYMENT_SETTLED',
        module: 'fees',
        tableName: 'payments',
        recordId: result.payment.id,
        newValues: {
          provider: session.provider,
          amount: Number(result.payment.amount),
          receiptNumber: result.payment.receiptNumber,
          externalReference: result.payment.externalReference,
        },
      });
    }

    res.json({ ok: true, ...result });
  } catch (err: any) {
    if (err?.message === 'FORBIDDEN') {
      res.status(403).json({ error: 'Forbidden: Cannot settle payment for this student challan.' });
      return;
    }
    if (err?.message === 'PAYMENT_NOT_FOUND' || err?.message === 'INVOICE_NOT_FOUND') {
      res.status(404).json({ error: 'Payment session or fee challan not found.' });
      return;
    }
    if (err?.message === 'PAYMENT_CLOSED') {
      res.status(409).json({ error: 'This payment session was cancelled or already closed.' });
      return;
    }
    if (String(err?.message || '').startsWith('OVERPAYMENT:')) {
      res.status(400).json({ error: `Payment exceeds remaining balance (PKR ${err.message.split(':')[1]}).` });
      return;
    }
    console.error('Gateway confirm error:', err);
    res.status(500).json({ error: 'Unable to verify and settle online fee payment.' });
  }
});

feesAccountingPayrollRouter.post('/fees/gateway/fail', async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const checkoutToken = String(req.body?.checkoutToken || '').trim();
    const reason = String(req.body?.reason || 'Cancelled by payer').trim();
    const session = verifyCheckoutSession(checkoutToken);
    if (!session || session.organizationId !== ctx.organizationId) {
      res.status(400).json({ error: 'Invalid payment checkout session token.' });
      return;
    }

    const [payRow] = await db
      .select()
      .from(payments)
      .where(and(eq(payments.id, session.paymentId), eq(payments.organizationId, ctx.organizationId)))
      .limit(1);

    if (!payRow) {
      res.status(404).json({ error: 'Payment record not found.' });
      return;
    }
    if (!canUserPayInvoice(ctx, payRow.studentId, payRow.campusId)) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    if (payRow.status === 'pending_gateway_confirmation') {
      await db
        .update(payments)
        .set({ status: 'failed', notes: `${payRow.notes || ''} · ${reason}` })
        // Checked again here: the payment may have been confirmed a moment ago.
        .where(and(eq(payments.id, payRow.id), eq(payments.status, 'pending_gateway_confirmation')));
    }

    res.json({ ok: true, status: 'failed' });
  } catch (err) {
    console.error('Gateway fail error:', err);
    res.status(500).json({ error: 'Unable to update failed gateway attempt.' });
  }
});

// ============================================================================
// STAFF, HR & PAYROLL
// ============================================================================

feesAccountingPayrollRouter.get('/staff', requirePermission('staff.view'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const rows = await db
      .select()
      .from(employees)
      .where(and(eq(employees.organizationId, ctx.organizationId), eq(employees.campusId, ctx.activeCampusId)))
      .orderBy(asc(employees.employeeCode));
    res.json({ staff: rows });
  } catch (err) {
    console.error('List staff error:', err);
    res.status(500).json({ error: 'Unable to load teachers & staff.' });
  }
});

feesAccountingPayrollRouter.post('/staff', requirePermission('staff.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const b = req.body;
    for (const [field, label] of [['firstName', 'First name'], ['lastName', 'Last name'], ['phone', 'Phone']]) {
      if (!String(b[field] ?? '').trim()) throw new Refused(400, `${label} is required.`);
    }
    // Payroll is worked out from this, so a missing salary is never guessed.
    const basicSalary = b.basicSalary === '' || b.basicSalary == null ? NaN : Number(b.basicSalary);
    if (!(basicSalary >= 0 && basicSalary < 1e9)) throw new Refused(400, 'Basic salary is required and must be 0 or more.');
    const [last] = await db
      .select({ n: sql<number>`coalesce(max(substring(${employees.employeeCode} from '^EMP-([0-9]{1,8})$')::int), 1000)` })
      .from(employees)
      .where(eq(employees.organizationId, ctx.organizationId));
    const empCode = b.employeeCode ? String(b.employeeCode).trim() : `EMP-${Math.max(1000, last.n) + 1}`;
    const [created] = await db
      .insert(employees)
      .values({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        employeeCode: empCode,
        firstName: String(b.firstName).trim(),
        lastName: String(b.lastName).trim(),
        gender: String(b.gender || 'male'),
        cnic: b.cnic || null,
        email: b.email || null,
        phone: String(b.phone).trim(),
        qualification: b.qualification || null,
        experienceYears: Number(b.experienceYears || 0).toFixed(1),
        department: String(b.department || 'Academics'),
        designation: String(b.designation || 'Lecturer'),
        isTeacher: Boolean(b.isTeacher),
        joiningDate: isoDate(b.joiningDate) ?? todayPK(),
        basicSalary: basicSalary.toFixed(2),
        allowances: Array.isArray(b.allowances) ? b.allowances : [],
        deductions: Array.isArray(b.deductions) ? b.deductions : [],
      })
      .returning();

    await writeAuditLog({
      organizationId: ctx.organizationId,
      campusId: ctx.activeCampusId,
      actorUserId: ctx.profileId,
      actorName: ctx.fullName,
      action: 'CREATE_EMPLOYEE',
      module: 'staff',
      tableName: 'employees',
      recordId: created.id,
      newValues: { employeeCode: created.employeeCode, designation: created.designation },
    });

    const logins = created.isTeacher ? await provisionTeacherLogins(ctx, [created]) : { failed: 0 };
    res.status(201).json({ employee: created, ...logins });
  } catch (err) {
    sendError(res, err, 'Create employee error', 'Unable to add staff member.', 'This staff code is already in use. Try again.');
  }
});

// Teachers added before sign-ins were automatic, or whose sign-in failed.
feesAccountingPayrollRouter.post('/staff/provision-logins', requirePermission('staff.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const missing = await db
      .select()
      .from(employees)
      .where(and(eq(employees.organizationId, ctx.organizationId), eq(employees.campusId, ctx.activeCampusId), eq(employees.isTeacher, true), eq(employees.employmentStatus, 'active'), isNull(employees.profileId)));
    res.json({ checked: missing.length, ...(await provisionTeacherLogins(ctx, missing)) });
  } catch (err) {
    sendError(res, err, 'Provision teacher logins error', 'Unable to create the missing logins.');
  }
});

// Salary changes, and marking someone as left so payroll stops paying them.
feesAccountingPayrollRouter.patch('/staff/:id', requirePermission('staff.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const b = req.body ?? {};
    const set: { basicSalary?: string; employmentStatus?: string } = {};
    if (b.basicSalary !== undefined) {
      const basicSalary = b.basicSalary === '' || b.basicSalary === null ? NaN : Number(b.basicSalary);
      if (!(basicSalary >= 0 && basicSalary < 1e9)) throw new Refused(400, 'Basic salary must be 0 or more.');
      set.basicSalary = basicSalary.toFixed(2);
    }
    if (b.employmentStatus !== undefined) {
      if (b.employmentStatus !== 'active' && b.employmentStatus !== 'left') throw new Refused(400, 'Status must be active or left.');
      set.employmentStatus = b.employmentStatus;
    }
    if (!Object.keys(set).length) throw new Refused(400, 'Nothing to change.');
    const where = and(eq(employees.id, String(req.params.id)), eq(employees.organizationId, ctx.organizationId), eq(employees.campusId, ctx.activeCampusId));
    const [before] = await db.select().from(employees).where(where);
    if (!before) throw new Refused(404, 'Staff member not found on this campus.');
    const [employee] = await db.update(employees).set({ ...set, updatedAt: new Date() }).where(where).returning();
    await writeAuditLog({
      organizationId: ctx.organizationId,
      campusId: ctx.activeCampusId,
      actorUserId: ctx.profileId,
      actorName: ctx.fullName,
      action: 'UPDATE_EMPLOYEE',
      module: 'staff',
      tableName: 'employees',
      recordId: employee.id,
      previousValues: { basicSalary: before.basicSalary, employmentStatus: before.employmentStatus },
      newValues: set,
    });
    res.json({ employee });
  } catch (err) {
    sendError(res, err, 'Update employee error', 'Unable to save the staff member.');
  }
});

feesAccountingPayrollRouter.get('/payroll', requirePermission('payroll.view'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    const runs = await db
      .select()
      .from(payrollRuns)
      .where(and(eq(payrollRuns.organizationId, ctx.organizationId), eq(payrollRuns.campusId, ctx.activeCampusId)))
      .orderBy(desc(payrollRuns.payrollMonth));

    const items = await db
      .select({
        item: payrollItems,
        employee: employees,
      })
      .from(payrollItems)
      .innerJoin(employees, eq(payrollItems.employeeId, employees.id))
      .where(and(eq(payrollItems.organizationId, ctx.organizationId), eq(employees.campusId, ctx.activeCampusId)));

    const campusAccounts = await usableAccounts(ctx);

    res.json({
      runs,
      items: items.map((r) => ({
        ...r.item,
        employeeName: `${r.employee.firstName} ${r.employee.lastName}`,
        employeeCode: r.employee.employeeCode,
        designation: r.employee.designation,
        department: r.employee.department,
      })),
      accounts: campusAccounts,
    });
  } catch (err) {
    console.error('Load payroll error:', err);
    res.status(500).json({ error: 'Unable to load payroll runs.' });
  }
});

feesAccountingPayrollRouter.post('/payroll/runs', requirePermission('payroll.manage'), async (req: ErpRequest, res) => {
  try {
    const ctx = req.ctx!;
    // Always the first of the month: the unique index is what stops a month from being paid twice.
    const payrollMonth = isoDate(`${String(req.body.payrollMonth || todayPK()).slice(0, 7)}-01`);
    if (!payrollMonth) throw new Refused(400, 'Choose a valid payroll month.');

    const created = await db.transaction(async (tx) => {
      const staffList = await tx
        .select()
        .from(employees)
        .where(
          and(
            eq(employees.organizationId, ctx.organizationId),
            eq(employees.campusId, ctx.activeCampusId),
            eq(employees.employmentStatus, 'active'),
          ),
        );

      if (!staffList.length) throw new Refused(400, 'There are no active staff on this campus to pay.');

      let totalGross = 0;
      let totalDeductions = 0;
      let totalNet = 0;

      const computed = staffList.map((emp) => {
        const basic = Number(emp.basicSalary);
        const allow = emp.allowances.reduce((s, a) => s + Number(a.amount), 0);
        const ded = emp.deductions.reduce((s, d) => s + Number(d.amount), 0);
        const net = Math.max(0, basic + allow - ded);
        totalGross += basic + allow;
        totalDeductions += ded;
        totalNet += net;
        return { emp, basic, allow, ded, net };
      });

      const [run] = await tx
        .insert(payrollRuns)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          payrollMonth,
          status: 'draft',
          totalGross: totalGross.toFixed(2),
          totalDeductions: totalDeductions.toFixed(2),
          totalNet: totalNet.toFixed(2),
        })
        .returning();

      const ymCode = payrollMonth.replace(/-/g, '').slice(0, 6);
      await tx.insert(payrollItems).values(
        computed.map((c, idx) => ({
          organizationId: ctx.organizationId,
          payrollRunId: run.id,
          employeeId: c.emp.id,
          basicSalary: c.basic.toFixed(2),
          totalAllowances: c.allow.toFixed(2),
          bonuses: '0.00',
          deductions: c.ded.toFixed(2),
          netSalary: c.net.toFixed(2),
          payslipNo: `PS-${ymCode}-${String(idx + 1).padStart(3, '0')}`,
        })),
      );

      return run;
    });

    res.status(201).json({ run: created });
  } catch (err) {
    sendError(res, err, 'Create payroll run error', 'Unable to generate payroll run.', 'Payroll run for this campus and month already exists.');
  }
});

feesAccountingPayrollRouter.post(
  '/payroll/runs/:id/disburse',
  requirePermission('payroll.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const accountId = String(req.body.accountId || '');
      if (!accountId) {
        res.status(400).json({ error: 'Disbursement bank/cash account is required.' });
        return;
      }

      const updated = await db.transaction(async (tx) => {
        const [run] = await tx
          .select()
          .from(payrollRuns)
          .where(and(eq(payrollRuns.id, req.params.id), eq(payrollRuns.organizationId, ctx.organizationId), eq(payrollRuns.campusId, ctx.activeCampusId)))
          .limit(1);
        if (!run) throw new Error('NOT_FOUND');
        const account = (await usableAccounts(ctx)).find((a) => a.id === accountId);
        if (!account || account.accountType === 'petty_cash') throw new Refused(400, 'Pay salaries from a cash or bank account of this campus.');
        // Check and change in one statement, so two clicks cannot both pay.
        const [saved] = await tx
          .update(payrollRuns)
          .set({ status: 'disbursed', accountId, approvedBy: ctx.profileId })
          .where(and(eq(payrollRuns.id, run.id), ne(payrollRuns.status, 'disbursed')))
          .returning();
        if (!saved) throw new Error('ALREADY_DISBURSED');

        await tx.execute(
          sql`UPDATE accounts SET current_balance = current_balance - ${run.totalNet}::numeric WHERE id = ${accountId} AND organization_id = ${ctx.organizationId}`,
        );

        await tx.insert(financialTransactions).values({
          organizationId: ctx.organizationId,
          campusId: run.campusId,
          accountId,
          txnType: 'payroll',
          category: 'Staff Salaries & Payroll',
          amount: run.totalNet,
          referenceNo: `PAYROLL-${run.payrollMonth.slice(0, 7)}`,
          description: `Monthly payroll disbursement for ${run.payrollMonth.slice(0, 7)}`,
          payrollRunId: run.id,
          createdBy: ctx.profileId,
        });

        return saved;
      });

      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'DISBURSE_PAYROLL',
        module: 'payroll',
        tableName: 'payroll_runs',
        recordId: updated.id,
        newValues: { totalNet: updated.totalNet },
      });

      res.json({ run: updated });
    } catch (err: any) {
      if (err?.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Payroll run not found.' });
        return;
      }
      if (err?.message === 'ALREADY_DISBURSED') {
        res.status(409).json({ error: 'Payroll run has already been disbursed.' });
        return;
      }
      sendError(res, err, 'Disburse payroll error', 'Unable to disburse payroll.');
    }
  },
);

// ============================================================================
// ACCOUNTING, ACCOUNTS, VENDORS, EXPENSES & IMMUTABLE LEDGER
// ============================================================================

feesAccountingPayrollRouter.get(
  '/accounting/overview',
  requirePermission('accounting.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const orgAccounts = await usableAccounts(ctx);
      const orgVendors = await db.select().from(vendors).where(eq(vendors.organizationId, ctx.organizationId));
      const campusExpenses = await db
        .select()
        .from(expenses)
        .where(and(eq(expenses.organizationId, ctx.organizationId), eq(expenses.campusId, ctx.activeCampusId)))
        .orderBy(desc(expenses.expenseDate));

      const txns = await db
        .select()
        .from(financialTransactions)
        .where(and(eq(financialTransactions.organizationId, ctx.organizationId), eq(financialTransactions.campusId, ctx.activeCampusId)))
        .orderBy(desc(financialTransactions.txnDate))
        .limit(150);

      res.json({ accounts: orgAccounts, vendors: orgVendors, expenses: campusExpenses, transactions: txns });
    } catch (err) {
      console.error('Accounting overview error:', err);
      res.status(500).json({ error: 'Unable to load accounting ledger.' });
    }
  },
);

feesAccountingPayrollRouter.post(
  '/accounting/accounts',
  requirePermission('accounting.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const b = req.body;
      const opening = Number(b.openingBalance || 0);
      const accountType = String(b.accountType || 'bank');
      if (!String(b.accountName ?? '').trim()) throw new Refused(400, 'Account name is required.');
      if (!['cash', 'bank', 'mobile_wallet'].includes(accountType)) throw new Refused(400, 'Choose cash, bank or mobile wallet. Each campus already has its own petty cash fund.');
      if (!(Math.abs(opening) < 1e10)) throw new Refused(400, 'Opening balance must be a number.');
      const openBal = opening.toFixed(2);
      const [created] = await db
        .insert(accounts)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          accountName: String(b.accountName).trim(),
          accountType,
          bankName: b.bankName || null,
          accountNumber: b.accountNumber || null,
          openingBalance: openBal,
          currentBalance: openBal,
        })
        .returning();
      res.status(201).json({ account: created });
    } catch (err) {
      sendError(res, err, 'Create account error', 'Unable to create financial account.');
    }
  },
);

feesAccountingPayrollRouter.post(
  '/accounting/vendors',
  requirePermission('accounting.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const b = req.body;
      if (!String(b.name ?? '').trim()) throw new Refused(400, 'Vendor name is required.');
      const [created] = await db
        .insert(vendors)
        .values({
          organizationId: ctx.organizationId,
          name: String(b.name).trim(),
          contactPerson: b.contactPerson || null,
          phone: String(b.phone || '').trim(),
          email: b.email || null,
          ntnNumber: b.ntnNumber || null,
          address: b.address || null,
        })
        .returning();
      res.status(201).json({ vendor: created });
    } catch (err) {
      sendError(res, err, 'Create vendor error', 'Unable to add vendor.');
    }
  },
);

feesAccountingPayrollRouter.post(
  '/accounting/expenses',
  requirePermission('accounting.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const b = req.body || {};
      const amountNum = Number(b.amount);
      if (!String(b.title || '').trim()) {
        res.status(400).json({ error: 'Expense title is required.' });
        return;
      }
      if (!Number.isFinite(amountNum) || amountNum <= 0) {
        res.status(400).json({ error: 'Expense amount must be a positive number.' });
        return;
      }
      const [created] = await db
        .insert(expenses)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          category: String(b.category || 'Campus Operations').trim(),
          vendorId: b.vendorId || null,
          accountId: b.accountId || null,
          title: String(b.title).trim(),
          description: b.description ? String(b.description).trim() : null,
          amount: amountNum.toFixed(2),
          expenseDate: isoDate(b.expenseDate) ?? todayPK(),
          status: 'pending',
          createdBy: ctx.profileId,
        })
        .returning();
      res.status(201).json({ expense: created });
    } catch (err) {
      console.error('Create expense error:', err);
      res.status(500).json({ error: 'Unable to record expense.' });
    }
  },
);

feesAccountingPayrollRouter.patch(
  '/accounting/expenses/:id',
  requirePermission('accounting.manage'),
  async (req: ErpRequest, res) => {
    try {
      const { saved } = await decideVoucher(req.ctx!, String(req.params.id), { ...req.body, decision: req.body?.status || 'paid' });
      res.json({ expense: saved });
    } catch (err) {
      sendError(res, err, 'Update expense status error', 'Unable to update expense.');
    }
  },
);

// ============================================================================
// CAMPUS-WISE PETTY CASH, VOUCHER APPROVALS & DAILY LEDGER EXPORT
// ============================================================================

/** The campus's one petty cash fund, created on first use. */
async function ensureCampusPettyCashAccount(organizationId: string, campusId: string) {
  return db.transaction(async (tx) => {
    // Two pages loading at once used to create two funds.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`petty:${campusId}`}))`);
    const [existing] = await tx
      .select()
      .from(accounts)
      .where(
        and(
          eq(accounts.organizationId, organizationId),
          eq(accounts.campusId, campusId),
          eq(accounts.accountType, 'petty_cash'),
          eq(accounts.isActive, true),
        ),
      )
      .orderBy(asc(accounts.id))
      .limit(1);
    if (existing) return existing;

    const [org] = await tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1);
    const [campus] = await tx.select().from(campuses).where(eq(campuses.id, campusId)).limit(1);
    const initialImprest = org?.isDemo ? '25000.00' : '0.00';

    const [created] = await tx
      .insert(accounts)
      .values({
        organizationId,
        campusId,
        accountName: `${campus?.name || 'Campus'} — Petty Cash Imprest`,
        accountType: 'petty_cash',
        openingBalance: initialImprest,
        currentBalance: initialImprest,
        isActive: true,
      })
      .returning();

    return created;
  });
}

function parseVoucherMeta(exp: any, accountTypeMap: Record<string, string>) {
  const descText = String(exp.description || '');
  const isPettyCash =
    (exp.accountId && accountTypeMap[exp.accountId] === 'petty_cash') ||
    descText.startsWith('[PETTY CASH]');

  const voucherType: 'petty_cash' | 'operational' = isPettyCash ? 'petty_cash' : 'operational';
  const year = String(exp.expenseDate || todayPK()).slice(0, 4);
  const voucherNumber = `${voucherType === 'petty_cash' ? 'PCV' : 'OPV'}-${year}-${String(exp.id).slice(0, 6).toUpperCase()}`;

  // Extract optional structured tokens if saved via petty-cash voucher endpoint
  let payeeName: string | null = null;
  let receiptRef: string | null = null;
  let cleanNotes = descText.replace(/^\[(PETTY CASH|OPERATIONAL)\]\s*/i, '');

  const payeeMatch = /Payee:\s*([^·|—\n]+)/i.exec(cleanNotes);
  if (payeeMatch) payeeName = payeeMatch[1].trim();
  const receiptMatch = /Receipt:\s*([^·|—\n]+)/i.exec(cleanNotes);
  if (receiptMatch) receiptRef = receiptMatch[1].trim();

  return { voucherType, voucherNumber, payeeName, receiptRef, cleanNotes };
}

feesAccountingPayrollRouter.get(
  '/accounting/petty-cash/overview',
  requirePermission('accounting.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const pettyCashAccount = await ensureCampusPettyCashAccount(ctx.organizationId, ctx.activeCampusId);

      const allOrgAccounts = await db
        .select()
        .from(accounts)
        .where(and(eq(accounts.organizationId, ctx.organizationId), eq(accounts.isActive, true)))
        .orderBy(asc(accounts.accountName));

      const campusAccounts = allOrgAccounts.filter(
        (a) => a.campusId === ctx.activeCampusId || a.campusId === null,
      );
      const fundingAccounts = campusAccounts.filter((a) => a.accountType !== 'petty_cash');

      const accountTypeMap = Object.fromEntries(allOrgAccounts.map((a) => [a.id, a.accountType]));
      const accountNameMap = Object.fromEntries(allOrgAccounts.map((a) => [a.id, a.accountName]));

      const orgVendors = await db
        .select()
        .from(vendors)
        .where(and(eq(vendors.organizationId, ctx.organizationId), eq(vendors.isActive, true)))
        .orderBy(asc(vendors.name));
      const vendorNameMap = Object.fromEntries(orgVendors.map((v) => [v.id, v.name]));

      const orgProfiles = await db
        .select({ id: profiles.id, fullName: profiles.fullName })
        .from(profiles)
        .where(eq(profiles.organizationId, ctx.organizationId));
      const profileNameMap = Object.fromEntries(orgProfiles.map((p) => [p.id, p.fullName]));

      const campusVouchers = await db
        .select()
        .from(expenses)
        .where(and(eq(expenses.organizationId, ctx.organizationId), eq(expenses.campusId, ctx.activeCampusId)))
        .orderBy(desc(expenses.expenseDate), desc(expenses.createdAt));

      const voucherAuditRows = await db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.organizationId, ctx.organizationId),
            eq(auditLogs.tableName, 'expenses'),
          ),
        )
        .orderBy(desc(auditLogs.createdAt))
        .limit(250);

      const reviewNotesByRecordId: Record<string, string> = {};
      for (const log of voucherAuditRows) {
        if (log.recordId && !reviewNotesByRecordId[log.recordId]) {
          const notesVal = (log.newValues as any)?.reviewNotes;
          if (typeof notesVal === 'string' && notesVal.trim()) {
            reviewNotesByRecordId[log.recordId] = notesVal.trim();
          }
        }
      }

      const enrichedVouchers = campusVouchers.map((exp) => {
        const meta = parseVoucherMeta(exp, accountTypeMap);
        return {
          ...exp,
          voucherType: meta.voucherType,
          voucherNumber: meta.voucherNumber,
          payeeName: meta.payeeName || (exp.vendorId ? vendorNameMap[exp.vendorId] || null : null),
          receiptRef: meta.receiptRef,
          cleanNotes: meta.cleanNotes,
          reviewNotes: reviewNotesByRecordId[exp.id] || null,
          accountName: exp.accountId ? accountNameMap[exp.accountId] || null : null,
          vendorName: exp.vendorId ? vendorNameMap[exp.vendorId] || null : null,
          createdByName: exp.createdBy ? profileNameMap[exp.createdBy] || 'Campus Staff' : 'Campus Staff',
          approvedByName: exp.approvedBy ? profileNameMap[exp.approvedBy] || null : null,
        };
      });

      const replenishments = await db
        .select()
        .from(financialTransactions)
        .where(
          and(
            eq(financialTransactions.organizationId, ctx.organizationId),
            eq(financialTransactions.campusId, ctx.activeCampusId),
            eq(financialTransactions.accountId, pettyCashAccount.id),
            eq(financialTransactions.txnType, 'petty_cash_replenishment'),
          ),
        )
        .orderBy(desc(financialTransactions.txnDate))
        .limit(40);

      const todayIso = todayPK();
      const monthPrefix = todayIso.slice(0, 7);

      const pendingVouchers = enrichedVouchers.filter((v) => v.status === 'pending');
      const approvedVouchers = enrichedVouchers.filter((v) => v.status === 'approved');
      const paidThisMonth = enrichedVouchers.filter(
        (v) => v.status === 'paid' && String(v.expenseDate).startsWith(monthPrefix),
      );
      const paidToday = enrichedVouchers.filter(
        (v) => v.status === 'paid' && String(v.expenseDate) === todayIso,
      );

      res.json({
        pettyCashAccount,
        campusAccounts,
        fundingAccounts,
        vendors: orgVendors,
        vouchers: enrichedVouchers,
        replenishments,
        summary: {
          pettyCashBalance: Number(pettyCashAccount.currentBalance),
          pendingCount: pendingVouchers.length,
          pendingAmount: pendingVouchers.reduce((s, v) => s + Number(v.amount), 0),
          approvedAwaitingDisbursementCount: approvedVouchers.length,
          approvedAwaitingDisbursementAmount: approvedVouchers.reduce((s, v) => s + Number(v.amount), 0),
          mtdPettyCashSpend: paidThisMonth
            .filter((v) => v.voucherType === 'petty_cash')
            .reduce((s, v) => s + Number(v.amount), 0),
          mtdOperationalSpend: paidThisMonth
            .filter((v) => v.voucherType === 'operational')
            .reduce((s, v) => s + Number(v.amount), 0),
          todayOutflow: paidToday.reduce((s, v) => s + Number(v.amount), 0),
        },
      });
    } catch (err) {
      console.error('Petty cash overview error:', err);
      res.status(500).json({ error: 'Unable to load campus petty cash & expense vouchers.' });
    }
  },
);

feesAccountingPayrollRouter.post(
  '/accounting/petty-cash/vouchers',
  requirePermission('accounting.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const b = req.body || {};
      const voucherType = b.voucherType === 'petty_cash' ? 'petty_cash' : 'operational';
      const title = String(b.title || '').trim();
      const category = String(b.category || 'Campus Operations').trim();
      const amountNum = Number(b.amount);
      const expenseDate = b.expenseDate ? isoDate(b.expenseDate) : todayPK();
      const payeeName = String(b.payeeName || '').trim();
      const receiptRef = String(b.receiptRef || '').trim();
      const notes = String(b.description || '').trim();

      if (!title) {
        res.status(400).json({ error: 'Voucher title is required.' });
        return;
      }
      if (!Number.isFinite(amountNum) || amountNum <= 0) {
        res.status(400).json({ error: 'Voucher amount must be greater than zero.' });
        return;
      }
      if (!expenseDate) {
        res.status(400).json({ error: 'Expense date must be YYYY-MM-DD.' });
        return;
      }

      const pettyCashAcc = await ensureCampusPettyCashAccount(ctx.organizationId, ctx.activeCampusId);
      let chosenAccountId: string | null = b.accountId ? String(b.accountId) : null;

      if (voucherType === 'petty_cash') {
        chosenAccountId = pettyCashAcc.id;
      } else if (chosenAccountId) {
        const [acc] = await db
          .select()
          .from(accounts)
          .where(and(eq(accounts.id, chosenAccountId), eq(accounts.organizationId, ctx.organizationId)))
          .limit(1);
        if (!acc || (acc.campusId && acc.campusId !== ctx.activeCampusId)) {
          res.status(400).json({ error: 'Selected account does not belong to the active campus.' });
          return;
        }
      }

      let chosenVendorId: string | null = b.vendorId ? String(b.vendorId) : null;
      if (chosenVendorId) {
        const [v] = await db
          .select({ id: vendors.id })
          .from(vendors)
          .where(and(eq(vendors.id, chosenVendorId), eq(vendors.organizationId, ctx.organizationId)))
          .limit(1);
        if (!v) chosenVendorId = null;
      }

      const metaParts = [voucherType === 'petty_cash' ? '[PETTY CASH]' : '[OPERATIONAL]'];
      if (payeeName) metaParts.push(`Payee: ${payeeName}`);
      if (receiptRef) metaParts.push(`Receipt: ${receiptRef}`);
      const headerLine = metaParts.join(' · ');
      const fullDescription = notes ? `${headerLine} — ${notes}` : headerLine;

      const [created] = await db
        .insert(expenses)
        .values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          category,
          vendorId: chosenVendorId,
          accountId: chosenAccountId,
          title,
          description: fullDescription,
          amount: amountNum.toFixed(2),
          expenseDate,
          status: 'pending',
          createdBy: ctx.profileId,
        })
        .returning();

      const voucherNumber = `${voucherType === 'petty_cash' ? 'PCV' : 'OPV'}-${expenseDate.slice(0, 4)}-${created.id.slice(0, 6).toUpperCase()}`;

      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'CREATE_EXPENSE_VOUCHER',
        module: 'accounting',
        tableName: 'expenses',
        recordId: created.id,
        newValues: {
          voucherNumber,
          voucherType,
          title,
          category,
          amount: amountNum.toFixed(2),
          payeeName: payeeName || null,
          receiptRef: receiptRef || null,
          status: 'pending',
        },
      });

      res.status(201).json({
        voucher: {
          ...created,
          voucherType,
          voucherNumber,
          payeeName: payeeName || null,
          receiptRef: receiptRef || null,
        },
      });
    } catch (err) {
      console.error('Create voucher error:', err);
      res.status(500).json({ error: 'Unable to submit expense voucher.' });
    }
  },
);

/** Approves, rejects or pays a voucher. The accounting page and the petty cash page both come here. */
async function decideVoucher(ctx: ErpUserContext, id: string, body: any) {
  const decision = String(body.decision);
  if (!['approved', 'rejected', 'paid'].includes(decision)) throw new Refused(400, 'Decision must be approved, rejected, or paid.');
  const reviewNotes = typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim().slice(0, 400) : null;

  const result = await db.transaction(async (tx) => {
    const [exp] = await tx
      .select()
      .from(expenses)
      .where(and(eq(expenses.id, id), eq(expenses.organizationId, ctx.organizationId), eq(expenses.campusId, ctx.activeCampusId)))
      .for('update');
    if (!exp) throw new Refused(404, 'Voucher not found in active campus.');
    if (exp.status === 'paid') throw new Refused(409, 'This voucher has already been disbursed to the ledger.');
    if (exp.status === 'rejected') throw new Refused(409, 'Rejected vouchers cannot be approved or disbursed.');
    if (decision === exp.status) throw new Refused(409, 'Voucher is already approved and awaiting disbursement.');
    if (decision !== 'rejected' && exp.status === 'pending') refuseOwnVoucher(ctx, exp);

    const accountId: string | null = body.accountId ? String(body.accountId) : exp.accountId;
    const [account] = accountId
      ? await tx.select().from(accounts).where(and(eq(accounts.id, accountId), eq(accounts.organizationId, ctx.organizationId))).for('update')
      : [];
    if (accountId && (!account || (account.campusId && account.campusId !== ctx.activeCampusId))) {
      throw new Refused(400, 'Selected account does not belong to the active campus.');
    }
    const { voucherNumber } = parseVoucherMeta({ ...exp, accountId }, account ? { [account.id]: account.accountType } : {});

    if (decision === 'paid') {
      if (!account) throw new Refused(400, 'Please select a cash or bank account before disbursing.');
      if (account.accountType === 'petty_cash' && Number(account.currentBalance) < Number(exp.amount)) {
        throw new Refused(409, 'Insufficient Campus Petty Cash balance. Please replenish the imprest fund first.');
      }
      await tx.update(accounts).set({ currentBalance: sql`${accounts.currentBalance} - ${exp.amount}::numeric` }).where(eq(accounts.id, account.id));
      await tx.insert(financialTransactions).values({
        organizationId: ctx.organizationId,
        campusId: exp.campusId,
        accountId: account.id,
        txnType: 'expense',
        category: exp.category,
        amount: exp.amount,
        referenceNo: voucherNumber,
        description: `${exp.title}${reviewNotes ? ` (${reviewNotes})` : ''}`,
        expenseId: exp.id,
        createdBy: ctx.profileId,
      });
    }

    const [saved] = await tx.update(expenses).set({ status: decision, accountId, approvedBy: ctx.profileId }).where(eq(expenses.id, exp.id)).returning();

    const notice = {
      organizationId: ctx.organizationId,
      campusId: ctx.activeCampusId,
      channel: 'in_app',
      deliveryStatus: 'delivered',
      eventCode: 'VOUCHER_DECISION',
      title: `Voucher ${voucherNumber} ${decision === 'paid' ? 'Disbursed' : decision === 'approved' ? 'Approved' : 'Rejected'}`,
      message: `${exp.title} (PKR ${Number(exp.amount).toLocaleString()}) marked ${decision} by ${ctx.fullName}.${reviewNotes ? ` Note: ${reviewNotes}` : ''}`,
    };
    await tx.insert(notifications).values([
      { ...notice, recipientLabel: 'office' },
      ...(exp.createdBy && exp.createdBy !== ctx.profileId ? [{ ...notice, recipientProfileId: exp.createdBy }] : []),
    ]);
    return { saved, voucherNumber, before: exp.status };
  });

  await writeAuditLog({
    organizationId: ctx.organizationId,
    campusId: ctx.activeCampusId,
    actorUserId: ctx.profileId,
    actorName: ctx.fullName,
    action: decision === 'paid' ? 'DISBURSE_EXPENSE_VOUCHER' : decision === 'approved' ? 'APPROVE_EXPENSE_VOUCHER' : 'REJECT_EXPENSE_VOUCHER',
    module: 'accounting',
    tableName: 'expenses',
    recordId: id,
    previousValues: { status: result.before, voucherNumber: result.voucherNumber },
    newValues: { status: decision, voucherNumber: result.voucherNumber, accountId: result.saved.accountId, reviewNotes },
  });
  return result;
}

feesAccountingPayrollRouter.post(
  '/accounting/petty-cash/vouchers/:id/decision',
  requirePermission('accounting.manage'),
  async (req: ErpRequest, res) => {
    try {
      const { saved, voucherNumber } = await decideVoucher(req.ctx!, String(req.params.id), req.body ?? {});
      res.json({ ok: true, voucher: saved, voucherNumber });
    } catch (err) {
      sendError(res, err, 'Voucher decision error', 'Unable to process voucher decision.');
    }
  },
);

feesAccountingPayrollRouter.post(
  '/accounting/petty-cash/replenish',
  requirePermission('accounting.manage'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const { amount, sourceAccountId, remarks } = req.body || {};
      const amountNum = Number(amount);
      if (!Number.isFinite(amountNum) || amountNum <= 0) {
        res.status(400).json({ error: 'Replenishment amount must be greater than zero.' });
        return;
      }

      const pettyCashAcc = await ensureCampusPettyCashAccount(ctx.organizationId, ctx.activeCampusId);
      const replRef = `PCR-${todayPK().replace(/-/g, '')}-${uniqueCode()}`;
      const cleanRemarks = String(remarks || 'Campus petty cash imprest top-up').trim();

      const updatedBalance = await db.transaction(async (tx) => {
        const lockedPetty = await tx.execute(
          sql`SELECT id, current_balance, account_name FROM accounts WHERE id = ${pettyCashAcc.id} AND organization_id = ${ctx.organizationId} FOR UPDATE`,
        );
        const pettyRow: any = lockedPetty.rows[0];
        if (!pettyRow) throw new Error('PETTY_NOT_FOUND');

        if (sourceAccountId && sourceAccountId !== 'external_cash_deposit') {
          if (sourceAccountId === pettyCashAcc.id) throw new Error('SAME_ACCOUNT');
          const lockedSource = await tx.execute(
            sql`SELECT id, account_name, current_balance FROM accounts WHERE id = ${String(sourceAccountId)} AND organization_id = ${ctx.organizationId} AND is_active AND (campus_id = ${ctx.activeCampusId} OR campus_id IS NULL) FOR UPDATE`,
          );
          const srcRow: any = lockedSource.rows[0];
          if (!srcRow) throw new Error('SOURCE_NOT_FOUND');
          if (Number(srcRow.current_balance) < amountNum) {
            throw new Error('INSUFFICIENT_SOURCE_FUNDS');
          }

          await tx.execute(
            sql`UPDATE accounts SET current_balance = current_balance - ${amountNum.toFixed(2)}::numeric WHERE id = ${srcRow.id} AND organization_id = ${ctx.organizationId}`,
          );
          await tx.insert(financialTransactions).values({
            organizationId: ctx.organizationId,
            campusId: ctx.activeCampusId,
            accountId: srcRow.id,
            txnType: 'expense',
            category: 'Petty Cash Transfer',
            amount: amountNum.toFixed(2),
            referenceNo: replRef,
            description: `Transfer to ${pettyRow.account_name} — ${cleanRemarks}`,
            createdBy: ctx.profileId,
          });
        }

        await tx.execute(
          sql`UPDATE accounts SET current_balance = current_balance + ${amountNum.toFixed(2)}::numeric WHERE id = ${pettyRow.id} AND organization_id = ${ctx.organizationId}`,
        );

        await tx.insert(financialTransactions).values({
          organizationId: ctx.organizationId,
          campusId: ctx.activeCampusId,
          accountId: pettyRow.id,
          txnType: 'petty_cash_replenishment',
          category: 'Petty Cash Imprest',
          amount: amountNum.toFixed(2),
          referenceNo: replRef,
          description: cleanRemarks,
          createdBy: ctx.profileId,
        });

        return Number(pettyRow.current_balance) + amountNum;
      });

      await writeAuditLog({
        organizationId: ctx.organizationId,
        campusId: ctx.activeCampusId,
        actorUserId: ctx.profileId,
        actorName: ctx.fullName,
        action: 'REPLENISH_PETTY_CASH',
        module: 'accounting',
        tableName: 'accounts',
        recordId: pettyCashAcc.id,
        newValues: {
          referenceNo: replRef,
          amount: amountNum.toFixed(2),
          sourceAccountId: sourceAccountId || 'external_cash_deposit',
          newBalance: updatedBalance.toFixed(2),
          remarks: cleanRemarks,
        },
      });

      res.status(201).json({
        ok: true,
        referenceNo: replRef,
        newBalance: updatedBalance,
      });
    } catch (err: any) {
      if (err?.message === 'SAME_ACCOUNT') {
        res.status(400).json({ error: 'Source account must differ from the petty cash fund.' });
        return;
      }
      if (err?.message === 'SOURCE_NOT_FOUND') {
        res.status(404).json({ error: 'Selected funding account not found.' });
        return;
      }
      if (err?.message === 'INSUFFICIENT_SOURCE_FUNDS') {
        res.status(409).json({ error: 'Selected funding account has insufficient balance for this transfer.' });
        return;
      }
      console.error('Replenish petty cash error:', err);
      res.status(500).json({ error: 'Unable to replenish campus petty cash fund.' });
    }
  },
);

feesAccountingPayrollRouter.get(
  '/accounting/daily-ledger',
  requirePermission('accounting.view'),
  async (req: ErpRequest, res) => {
    try {
      const ctx = req.ctx!;
      const todayIso = todayPK();
      const startDate =
        isoDate(req.query.startDate) ?? isoDate(req.query.date) ?? todayIso;
      const endDate = isoDate(req.query.endDate) ?? startDate;
      const accountFilter = typeof req.query.accountId === 'string' ? req.query.accountId : 'all';

      const pettyCashAcc = await ensureCampusPettyCashAccount(ctx.organizationId, ctx.activeCampusId);

      const allOrgAccounts = await db
        .select()
        .from(accounts)
        .where(and(eq(accounts.organizationId, ctx.organizationId), eq(accounts.isActive, true)));

      const campusAccounts = allOrgAccounts.filter(
        (a) => a.campusId === ctx.activeCampusId || a.campusId === null,
      );
      const targetAccountIds =
        accountFilter && accountFilter !== 'all'
          ? campusAccounts.filter((a) => a.id === accountFilter).map((a) => a.id)
          : campusAccounts.map((a) => a.id);

      const accountMap = Object.fromEntries(allOrgAccounts.map((a) => [a.id, a]));

      // A school day is a day in Pakistan (UTC+5, no clock changes).
      const rangeStart = new Date(`${startDate}T00:00:00.000+05:00`);
      const rangeEnd = new Date(`${endDate}T23:59:59.999+05:00`);

      const scopedTxns = targetAccountIds.length
        ? await db
            .select()
            .from(financialTransactions)
            .where(and(eq(financialTransactions.organizationId, ctx.organizationId), inArray(financialTransactions.accountId, targetAccountIds)))
            .orderBy(asc(financialTransactions.txnDate))
        : [];

      const isCreditTxn = (txnType: string) =>
        txnType === 'income' || txnType === 'petty_cash_replenishment';

      // Work backward from live currentBalance so openingBalance -> credits - debits -> closingBalance is exact
      const currentSelectedBalance = campusAccounts
        .filter((a) => targetAccountIds.includes(a.id))
        .reduce((sum, a) => sum + Number(a.currentBalance), 0);

      let netFromStartToNow = 0;
      let netAfterEndToNow = 0;
      for (const txn of scopedTxns) {
        const dt = new Date(txn.txnDate).getTime();
        const signed = isCreditTxn(txn.txnType) ? Number(txn.amount) : -Number(txn.amount);
        if (dt >= rangeStart.getTime()) netFromStartToNow += signed;
        if (dt > rangeEnd.getTime()) netAfterEndToNow += signed;
      }

      const openingBalance = currentSelectedBalance - netFromStartToNow;
      const closingBalance = currentSelectedBalance - netAfterEndToNow;

      const periodTxns = scopedTxns.filter((t) => {
        const ms = new Date(t.txnDate).getTime();
        return ms >= rangeStart.getTime() && ms <= rangeEnd.getTime();
      });

      let runningBalance = openingBalance;
      let totalCredits = 0;
      let totalDebits = 0;
      const categoryMap: Record<string, number> = {};

      const entries = periodTxns.map((t) => {
        const amt = Number(t.amount);
        const credit = isCreditTxn(t.txnType) ? amt : 0;
        const debit = isCreditTxn(t.txnType) ? 0 : amt;
        totalCredits += credit;
        totalDebits += debit;
        runningBalance = runningBalance + credit - debit;
        if (debit > 0) {
          categoryMap[t.category] = (categoryMap[t.category] || 0) + debit;
        }
        const acc = accountMap[t.accountId];
        return {
          id: t.id,
          txnDate: t.txnDate,
          referenceNo: t.referenceNo || `TXN-${t.id.slice(0, 6).toUpperCase()}`,
          txnType: t.txnType,
          category: t.category,
          description: t.description,
          accountId: t.accountId,
          accountName: acc?.accountName || 'Campus Account',
          accountType: acc?.accountType || 'cash',
          credit,
          debit,
          runningBalance,
        };
      });

      const pendingInRange = await db
        .select()
        .from(expenses)
        .where(
          and(
            eq(expenses.organizationId, ctx.organizationId),
            eq(expenses.campusId, ctx.activeCampusId),
            gte(expenses.expenseDate, startDate),
            lte(expenses.expenseDate, endDate),
          ),
        )
        .orderBy(desc(expenses.expenseDate));

      const accountTypeMap = Object.fromEntries(allOrgAccounts.map((a) => [a.id, a.accountType]));
      const unpostedVouchers = pendingInRange
        .filter((e) => e.status === 'pending' || e.status === 'approved')
        .map((e) => ({
          ...e,
          ...parseVoucherMeta(e, accountTypeMap),
        }));

      res.json({
        startDate,
        endDate,
        accountId: accountFilter,
        pettyCashAccountId: pettyCashAcc.id,
        summary: {
          openingBalance,
          totalCredits,
          totalDebits,
          closingBalance,
          entryCount: entries.length,
        },
        entries,
        categoryBreakdown: Object.entries(categoryMap)
          .map(([category, amount]) => ({ category, amount }))
          .sort((a, b) => b.amount - a.amount),
        unpostedVouchers,
      });
    } catch (err) {
      console.error('Daily ledger error:', err);
      res.status(500).json({ error: 'Unable to load campus daily ledger.' });
    }
  },
);

