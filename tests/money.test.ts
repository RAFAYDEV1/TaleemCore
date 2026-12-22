// Needs the local Postgres with the demo school seeded.
import 'dotenv/config';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import { and, eq } from 'drizzle-orm';
import { db, pool } from '../src/db/index.ts';
import { organizations, campuses, accounts, expenses, financialTransactions, payrollRuns, profiles } from '../src/db/schema.ts';
import { feesAccountingPayrollRouter } from '../src/server/routes/fees-accounting-payroll.ts';

const [org] = await db.select().from(organizations).where(eq(organizations.isDemo, true)).limit(1);
after(() => pool.end());

test('salaries and expenses are paid only once', { skip: !org && 'demo school not seeded yet' }, async (t) => {
  const [campus] = await db.select().from(campuses).where(eq(campuses.organizationId, org.id)).limit(1);
  const [me] = await db.select().from(profiles).where(eq(profiles.organizationId, org.id)).limit(1);
  const [account] = await db.insert(accounts).values({ organizationId: org.id, campusId: campus.id, accountName: `test ${crypto.randomUUID()}`, accountType: 'bank', openingBalance: '1000.00', currentBalance: '1000.00' }).returning();
  const base = { organizationId: org.id, campusId: campus.id };
  const [run] = await db.insert(payrollRuns).values({ ...base, payrollMonth: '1990-01-01', totalGross: '100.00', totalDeductions: '0.00', totalNet: '100.00', status: 'draft' }).returning();
  const [exp] = await db.insert(expenses).values({ ...base, category: 'Utilities', title: 'money test', amount: '50.00', expenseDate: '1990-01-01', status: 'approved' }).returning();

  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.ctx = { organizationId: org.id, activeCampusId: campus.id, profileId: me.id, fullName: 'Test', permissions: ['payroll.manage', 'accounting.manage'] };
    next();
  });
  app.use(feesAccountingPayrollRouter);
  const server = app.listen(0);
  const url = `http://127.0.0.1:${(server.address() as any).port}`;
  t.after(async () => {
    server.close();
    await db.delete(financialTransactions).where(and(eq(financialTransactions.organizationId, org.id), eq(financialTransactions.accountId, account.id)));
    await db.delete(expenses).where(eq(expenses.id, exp.id));
    await db.delete(payrollRuns).where(eq(payrollRuns.id, run.id));
    await db.delete(accounts).where(eq(accounts.id, account.id));
  });

  const call = async (method: string, path: string, body: object) =>
    (await fetch(url + path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).status;
  const balance = async () => Number((await db.select().from(accounts).where(eq(accounts.id, account.id)))[0].currentBalance);

  const disburse = () => call('POST', `/payroll/runs/${run.id}/disburse`, { accountId: account.id });
  assert.deepEqual((await Promise.all([disburse(), disburse()])).sort(), [200, 409]);
  assert.equal(await balance(), 900);

  const pay = () => call('PATCH', `/accounting/expenses/${exp.id}`, { status: 'paid', accountId: account.id });
  assert.deepEqual((await Promise.all([pay(), pay()])).sort(), [200, 409]);
  assert.equal(await call('PATCH', `/accounting/expenses/${exp.id}`, { status: 'approved' }), 409);
  assert.equal(await balance(), 850);
});
