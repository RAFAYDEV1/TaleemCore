// Integration tests against the local Postgres (docker) with the demo school seeded (log in once first).
import 'dotenv/config';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { eq, and, gt, sql } from 'drizzle-orm';
import { db, pool } from '../src/db/index.ts';
import {
  organizations, campuses, profiles, invoices, payments, accounts, financialTransactions, notifications,
} from '../src/db/schema.ts';
import { resolveUserContext, resolveDemoGuest, hasPermission, DEFAULT_ROLE_DEFINITIONS } from '../src/server/rbac.ts';
import { feesAccountingPayrollRouter } from '../src/server/routes/fees-accounting-payroll.ts';

const [demoOrg] = await db.select().from(organizations).where(eq(organizations.isDemo, true)).limit(1);
const skip = demoOrg ? false : 'demo school not seeded yet';
after(() => pool.end());

function run(user: any, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; body: any; nextCalled: boolean }>((resolve) => {
    const req: any = { user, headers, query: {}, method: 'GET' };
    const res: any = {
      statusCode: 200,
      on() {},
      status(c: number) { this.statusCode = c; return this; },
      json(b: any) { resolve({ status: this.statusCode, body: b, nextCalled: false }); },
    };
    resolveUserContext(req, res, () => resolve({ status: 200, body: null, nextCalled: true }));
  });
}

test('user with no invite gets 403 and no profile is created', { skip }, async () => {
  const email = `stranger-${Date.now()}@example.com`;
  const r = await run({ uid: `uid-${Date.now()}`, email, email_verified: true });
  assert.equal(r.status, 403);
  const rows = await db.select().from(profiles).where(eq(profiles.email, email));
  assert.equal(rows.length, 0);
});

test('unverified email gets 403', { skip }, async () => {
  const r = await run({ uid: `uid2-${Date.now()}`, email: `u-${Date.now()}@example.com`, email_verified: false });
  assert.equal(r.status, 403);
});

test('campus admin cannot read another campus', { skip }, async () => {
  const [a, b] = await db.select().from(campuses).where(eq(campuses.organizationId, demoOrg.id)).limit(2);
  assert.ok(b, 'demo school needs two campuses');
  const uid = `uid3-${Date.now()}`;
  const email = `campus-${Date.now()}@example.com`;
  await db.insert(profiles).values({
    firebaseUid: uid, organizationId: demoOrg.id, fullName: 'Campus Test', email,
    activeDemoRole: 'campus_admin', activeCampusId: a.id, campusAccessIds: [a.id], isActive: true,
  });
  try {
    const user = { uid, email, email_verified: true };
    assert.equal((await run(user, { 'x-campus-id': b.id })).status, 403);
    assert.equal((await run(user, { 'x-campus-id': a.id })).nextCalled, true);
  } finally {
    await db.delete(profiles).where(eq(profiles.email, email));
  }
});

test('demo guest can only read, and never sees people lists', { skip }, async () => {
  const guest = (method: string, path: string) =>
    new Promise<{ status: number; req: any }>((resolve) => {
      const req: any = { method, path, headers: {}, query: {} };
      const res: any = { status(c: number) { this.code = c; return this; }, json() { resolve({ status: this.code, req }); } };
      resolveDemoGuest(req, res, () => resolve({ status: 200, req }));
    });
  assert.equal((await guest('POST', '/students')).status, 403);
  for (const p of ['/settings', '/Settings/users', '/governance/audit-logs', '/mobile/admin']) {
    assert.equal((await guest('GET', p)).status, 403, p);
  }
  const ok = await guest('GET', '/session/bootstrap');
  assert.equal(ok.status, 200);
  assert.equal(ok.req.ctx.organizationId, demoOrg.id);
  assert.equal(hasPermission(ok.req.ctx.permissions, 'fees.manage'), false);
  assert.equal(hasPermission(ok.req.ctx.permissions, 'settings.view'), false);
});

test('role checks: teacher cannot touch payroll or settings, parent only sees portal', () => {
  const perms = (code: string) => DEFAULT_ROLE_DEFINITIONS.find((r) => r.code === code)!.permissions;
  assert.equal(hasPermission(perms('teacher'), 'payroll.view'), false);
  assert.equal(hasPermission(perms('teacher'), 'settings.manage'), false);
  assert.equal(hasPermission(perms('teacher'), 'attendance.mark'), true);
  assert.equal(hasPermission(perms('parent'), 'fees.manage'), false);
  assert.equal(hasPermission(perms('parent'), 'parent_portal.view'), true);
});

test('a payment cannot be confirmed twice (even concurrently)', { skip }, async () => {
  const [inv] = await db.select().from(invoices)
    .where(and(eq(invoices.organizationId, demoOrg.id), sql`${invoices.totalAmount} - ${invoices.paidAmount} > 1`)).limit(1);
  if (!inv) return;
  const [actor] = await db.select().from(profiles).where(eq(profiles.organizationId, demoOrg.id)).limit(1);
  const startedAt = new Date();
  const accountsBefore = await db.select().from(accounts).where(eq(accounts.organizationId, demoOrg.id));

  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.ctx = {
      organizationId: demoOrg.id, profileId: actor.id, fullName: 'Test', permissions: ['*'],
      orgWideAccess: true, campusAccessIds: [], linkedStudentIds: [], activeCampusId: inv.campusId,
    };
    next();
  });
  app.use(feesAccountingPayrollRouter);
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${(srv.address() as any).port}`;
  const post = (p: string, body: object) =>
    fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));

  let paymentId: string | undefined;
  try {
    const init = await post('/fees/gateway/initiate', { provider: '1bill', invoiceId: inv.id, amount: 1 });
    assert.equal(init.status, 201, JSON.stringify(init.body));
    paymentId = init.body.payment.id;
    const token = init.body.checkout.checkoutToken;
    const results = await Promise.all([post('/fees/gateway/confirm', { checkoutToken: token }), post('/fees/gateway/confirm', { checkoutToken: token })]);
    assert.deepEqual(results.map((r) => r.status), [200, 200]);
    assert.equal(results.filter((r) => r.body.deduplicated).length, 1);
    const [after] = await db.select().from(invoices).where(eq(invoices.id, inv.id));
    assert.equal(Number(after.paidAmount), Number(inv.paidAmount) + 1);
  } finally {
    srv.close();
    if (paymentId) {
      await db.delete(financialTransactions).where(eq(financialTransactions.paymentId, paymentId));
      await db.delete(payments).where(eq(payments.id, paymentId));
    }
    await db.update(invoices).set({ paidAmount: inv.paidAmount, status: inv.status }).where(eq(invoices.id, inv.id));
    for (const a of accountsBefore) await db.update(accounts).set({ currentBalance: a.currentBalance }).where(eq(accounts.id, a.id));
    await db.delete(notifications).where(and(eq(notifications.eventCode, 'GATEWAY_FEE_PAYMENT'), gt(notifications.createdAt, startedAt)));
  }
});
