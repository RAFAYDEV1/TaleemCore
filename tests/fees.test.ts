// Integration tests for late fees and challan generation. Each test builds its own throwaway school,
// so demo data is never touched. Needs the local Postgres (docker) with tables created.
import 'dotenv/config';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { eq, inArray } from 'drizzle-orm';
import { db, pool } from '../src/db/index.ts';
import {
  organizations, campuses, academicYears, classes, sections, students, studentEnrollments, invoices, notifications, auditLogs,
} from '../src/db/schema.ts';
import { applyDueLateFeesForCampus, feesAccountingPayrollRouter } from '../src/server/routes/fees-accounting-payroll.ts';

after(() => pool.end());

async function makeSchool(settings: Record<string, unknown>, discounts: any[] = [], studentCount = 3) {
  const slug = `t-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const [org] = await db.insert(organizations).values({ name: 'Test School', slug, settings: settings as any, discounts }).returning();
  const [campus] = await db.insert(campuses).values({ organizationId: org.id, code: 'T1', name: 'T Campus' }).returning();
  const [year] = await db.insert(academicYears).values({ organizationId: org.id, name: 'T', startDate: '2026-01-01', endDate: '2026-12-31', isActive: true }).returning();
  const [cls] = await db.insert(classes).values({ organizationId: org.id, campusId: campus.id, name: 'C1' }).returning();
  const [sec] = await db.insert(sections).values({ organizationId: org.id, campusId: campus.id, classId: cls.id, name: 'A' }).returning();
  const studs = [];
  for (let i = 0; i < studentCount; i++) {
    const [s] = await db.insert(students).values({
      organizationId: org.id, campusId: campus.id, admissionNumber: `A${i}`, firstName: `S${i}`, lastName: 'T', gender: 'male',
      dateOfBirth: '2015-01-01', admissionDate: '2026-01-01', address: 'x', city: 'x', emergencyContact: '03001234567',
    }).returning();
    const [enr] = await db.insert(studentEnrollments).values({
      organizationId: org.id, campusId: campus.id, studentId: s.id, academicYearId: year.id, classId: cls.id, sectionId: sec.id,
      rollNumber: String(i + 1), enrollmentDate: '2026-01-01',
    }).returning();
    studs.push({ student: s, enrollment: enr });
  }
  const cleanup = async () => {
    await db.delete(notifications).where(eq(notifications.organizationId, org.id));
    await db.delete(auditLogs).where(eq(auditLogs.organizationId, org.id));
    await db.delete(invoices).where(eq(invoices.organizationId, org.id));
    await db.delete(studentEnrollments).where(eq(studentEnrollments.organizationId, org.id));
    await db.delete(students).where(eq(students.organizationId, org.id));
    await db.delete(sections).where(eq(sections.organizationId, org.id));
    await db.delete(classes).where(eq(classes.organizationId, org.id));
    await db.delete(academicYears).where(eq(academicYears.organizationId, org.id));
    await db.delete(campuses).where(eq(campuses.organizationId, org.id));
    await db.delete(organizations).where(eq(organizations.id, org.id));
  };
  return { org, campus, year, studs, cleanup };
}

const invoiceFor = (sc: Awaited<ReturnType<typeof makeSchool>>, i: number, o: Partial<typeof invoices.$inferInsert> = {}) => ({
  organizationId: sc.org.id, campusId: sc.campus.id, academicYearId: sc.year.id, studentId: sc.studs[i].student.id,
  enrollmentId: sc.studs[i].enrollment.id, invoiceNumber: `INV-${sc.org.slug}-${i}-${Math.random()}`, billingMonth: '2026-03-01',
  issueDate: '2026-03-01', dueDate: '2026-03-10', items: [{ description: 'Tuition', amount: 1000 }],
  subtotalAmount: '1000.00', totalAmount: '1000.00', paidAmount: '0.00', status: 'unpaid', ...o,
});
const lateFee = (sc: Awaited<ReturnType<typeof makeSchool>>, asOfDate: string) =>
  applyDueLateFeesForCampus({ organizationId: sc.org.id, campusId: sc.campus.id, actorUserId: '', actorName: 'test', asOfDate });
const get = async (id: string) => (await db.select().from(invoices).where(eq(invoices.id, id)))[0];

test('late fee: fixed amount, grace boundary, paid/zero-balance skipped, never applied twice', async () => {
  const sc = await makeSchool({ lateFeeGraceDays: 5, lateFeeType: 'fixed', lateFeeValue: 500 });
  try {
    const [a, b, c] = await db.insert(invoices).values([
      invoiceFor(sc, 0),                                                  // unpaid, due 03-10 -> cutoff 03-15
      invoiceFor(sc, 1, { status: 'paid', paidAmount: '1000.00' }),       // paid
      invoiceFor(sc, 2, { status: 'partial', paidAmount: '1000.00' }),    // nothing outstanding
    ]).returning();

    assert.equal((await lateFee(sc, '2026-03-15')).appliedCount, 0, 'on the last grace day no fine');
    const r = await lateFee(sc, '2026-03-16');
    assert.equal(r.appliedCount, 1);
    assert.equal(r.totalSurcharge, 500);
    const fined = await get(a.id);
    assert.equal(fined.totalAmount, '1500.00');
    assert.equal(fined.lateFineAmount, '500.00');
    assert.equal(fined.status, 'overdue');
    assert.equal((await get(b.id)).totalAmount, '1000.00');
    assert.equal((await get(c.id)).lateFineAmount, '0.00');

    assert.equal((await lateFee(sc, '2026-04-30')).appliedCount, 0, 'second run must not fine again');
    assert.equal((await get(a.id)).totalAmount, '1500.00');
  } finally { await sc.cleanup(); }
});

test('late fee: percentage is taken from the outstanding balance, not the total', async () => {
  const sc = await makeSchool({ lateFeeGraceDays: 0, lateFeeType: 'percentage', lateFeeValue: 10 });
  try {
    const [inv] = await db.insert(invoices).values(invoiceFor(sc, 0, { status: 'partial', paidAmount: '600.00' })).returning();
    await lateFee(sc, '2026-03-20');
    assert.equal((await get(inv.id)).lateFineAmount, '40.00'); // 10% of 400 outstanding
  } finally { await sc.cleanup(); }
});

test('late fee: two runs at the same moment fine an invoice once', async () => {
  const sc = await makeSchool({ lateFeeGraceDays: 0, lateFeeType: 'fixed', lateFeeValue: 500 });
  try {
    const [inv] = await db.insert(invoices).values(invoiceFor(sc, 0)).returning();
    await Promise.all([lateFee(sc, '2026-03-20'), lateFee(sc, '2026-03-20')]);
    assert.equal((await get(inv.id)).totalAmount, '1500.00');
  } finally { await sc.cleanup(); }
});

async function generate(sc: Awaited<ReturnType<typeof makeSchool>>, body: object) {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.ctx = {
      organizationId: sc.org.id, profileId: null, fullName: 'Test', permissions: ['*'], orgWideAccess: true,
      campusAccessIds: [sc.campus.id], activeCampusId: sc.campus.id, activeAcademicYearId: sc.year.id, linkedStudentIds: [],
    };
    next();
  });
  app.use(feesAccountingPayrollRouter);
  const srv = app.listen(0);
  try {
    const r = await fetch(`http://127.0.0.1:${(srv.address() as any).port}/fees/challans/generate`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  } finally { srv.close(); }
}

test('challans: totals, discount, unique numbers, and no double billing for the month', async () => {
  const discount = { id: 'd1', name: 'Sibling', discountScope: 'sibling', calcType: 'percentage', value: 10, isActive: true };
  const sc = await makeSchool({ challanInstructions: 'Pay at bank' }, [discount]);
  try {
    await db.update(students).set({ concessionIds: ['d1'] }).where(eq(students.id, sc.studs[0].student.id));
    const req = { billingMonth: '2026-05-01', dueDate: '2026-05-10', extraItems: [{ description: 'Tuition', amount: 2000 }, { description: 'Lab', amount: 500 }] };

    const first = await generate(sc, req);
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(first.body.generated, 3);
    const rows = await db.select().from(invoices).where(eq(invoices.organizationId, sc.org.id));
    const byStudent = new Map(rows.map((r) => [r.studentId, r]));
    const discounted = byStudent.get(sc.studs[0].student.id)!;
    assert.equal(discounted.subtotalAmount, '2500.00');
    assert.equal(discounted.discountAmount, '250.00');
    assert.equal(discounted.totalAmount, '2250.00');
    assert.equal(byStudent.get(sc.studs[1].student.id)!.totalAmount, '2500.00');
    assert.equal(new Set(rows.map((r) => r.invoiceNumber)).size, 3, 'challan numbers are unique');
    assert.equal(discounted.paymentInstructions, 'Pay at bank');

    const again = await generate(sc, req);
    assert.equal(again.body.generated, 0);
    assert.equal(again.body.skipped, 3);
    assert.equal((await db.select().from(invoices).where(eq(invoices.organizationId, sc.org.id))).length, 3);
  } finally { await sc.cleanup(); }
});

test('challans: rejects a request with no month/due date or nothing to bill', async () => {
  const sc = await makeSchool({}, [], 1);
  try {
    assert.equal((await generate(sc, { extraItems: [{ description: 'x', amount: 1 }] })).status, 400);
    assert.equal((await generate(sc, { billingMonth: '2026-05-01', dueDate: '2026-05-10' })).status, 400);
  } finally { await sc.cleanup(); }
});
