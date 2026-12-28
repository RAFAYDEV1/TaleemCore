import assert from 'node:assert/strict';
import test from 'node:test';
import { and, eq, isNull } from 'drizzle-orm';
import { db, pool } from '../src/db/index.ts';
import { deviceTokens, invoices, notifications } from '../src/db/schema.ts';
import { dispatchPendingPushes, setPushSender } from '../src/server/push.ts';
import { todayPK } from '../src/lib/today.ts';
import { newSchool, type Reply, startApp } from './school.ts';

const status = (r: Reply, code: number, why = '') => {
  assert.equal(r.status, code, `${why} ${JSON.stringify(r.body)}`);
  return r.body;
};
let app: Awaited<ReturnType<typeof startApp>>;
let s: Awaited<ReturnType<typeof newSchool>>;
test.before(async () => {
  app = await startApp();
  s = await newSchool(app);
});
test.after(async () => {
  app.close();
  await pool.end();
});

const overview = async () => status(await s.users.accountant('GET', '/fees/overview'), 200);
const bank = async () => (await s.users.accountant('GET', '/accounting/overview')).body.accounts.find((a: any) => a.accountType === 'bank');

test('staff who leave can be edited and drop off the payroll', async () => {
  const { school_admin: admin, teacher, accountant } = s.users;
  const leaver = await s.addStaff('Laila');
  status(await teacher('PATCH', `/staff/${leaver.id}`, { employmentStatus: 'left' }), 403);
  status(await admin('PATCH', `/staff/${leaver.id}`, { basicSalary: -1 }), 400);
  status(await admin('PATCH', `/staff/${leaver.id}`, { employmentStatus: 'gone' }), 400);
  const { employee } = status(await admin('PATCH', `/staff/${leaver.id}`, { basicSalary: '75000', employmentStatus: 'left' }), 200);
  assert.equal(employee.basicSalary, '75000.00');
  const { run } = status(await accountant('POST', '/payroll/runs', { payrollMonth: todayPK().slice(0, 7) }), 201);
  const { items } = status(await accountant('GET', '/payroll'), 200);
  assert.ok(!items.some((i: any) => i.employeeId === leaver.id && i.payrollRunId === run.id), 'left staff are not paid');
});

test('a wrong fee payment can be reversed once, and the books go back', async () => {
  const { accountant, teacher } = s.users;
  status(await accountant('POST', '/fees/challans/generate', { billingMonth: todayPK().slice(0, 7), dueDate: todayPK(), targetMode: 'student', studentId: s.kid.id, extraItems: [{ description: 'Fee', amount: 1000 }] }), 201);
  const invoice = (await overview()).invoices.find((i: any) => i.studentId === s.kid.id);
  const account = await bank();
  const before = Number(account.currentBalance);
  const { payment } = status(await accountant('POST', `/fees/challans/${invoice.id}/pay`, { amount: 400, accountId: account.id }), 201);

  status(await teacher('POST', `/fees/payments/${payment.id}/reverse`, { reason: 'x' }), 403);
  status(await accountant('POST', `/fees/payments/${payment.id}/reverse`, {}), 400, 'needs a reason');
  status(await accountant('POST', `/fees/payments/${payment.id}/reverse`, { reason: 'Wrong child' }), 200);
  status(await accountant('POST', `/fees/payments/${payment.id}/reverse`, { reason: 'Again' }), 409);

  const after = (await overview()).invoices.find((i: any) => i.id === invoice.id);
  assert.equal(Number(after.paidAmount), 0);
  assert.equal(after.status, 'unpaid');
  assert.equal(Number((await bank()).currentBalance), before);
});

test('pushes are claimed a batch at a time, so a timeout cannot lose the rest', async () => {
  const profileId = s.userIds.teacher;
  await db.insert(deviceTokens).values({ token: `t-${profileId}`, profileId, platform: 'android' });
  await db.insert(notifications).values(Array.from({ length: 150 }, () => ({
    organizationId: s.orgId, campusId: s.campusId, recipientProfileId: profileId, recipientLabel: 'x', channel: 'in_app',
    deliveryStatus: 'delivered', eventCode: 'TEST', title: 'batch', message: 'm',
  })));
  const waiting = () => db.$count(notifications, and(eq(notifications.organizationId, s.orgId), eq(notifications.title, 'batch'), isNull(notifications.pushedAt)));
  let sent = 0;
  let waitingAtFirstSend = -1;
  setPushSender(async (_tokens, payload) => {
    if (payload.title !== 'batch') return [];
    if (waitingAtFirstSend < 0) waitingAtFirstSend = await waiting();
    sent++;
    return [];
  });
  await dispatchPendingPushes();
  assert.equal(sent, 150);
  assert.ok(waitingAtFirstSend >= 50, `only one batch is claimed up front, ${waitingAtFirstSend} left`);
});

test('a whole-campus challan run tells each family', async () => {
  status(await s.users.accountant('POST', '/fees/challans/generate', { billingMonth: '2027-01', dueDate: '2027-01-10', targetMode: 'campus', extraItems: [{ description: 'Fee', amount: 500 }] }), 201);
  const rows = await db.select().from(notifications).where(and(eq(notifications.organizationId, s.orgId), eq(notifications.eventCode, 'FEE_CHALLAN_ISSUED')));
  assert.ok(rows.some((n) => n.recipientProfileId === s.userIds.parent && n.message.includes('2027-01-10')));
});

test('bulk SMS reaches everyone, and defaulters are only the overdue', async () => {
  const { school_admin: admin } = s.users;
  const phones = Array.from({ length: 120 }, (_, i) => `0300${String(1000000 + i)}`).join(',');
  const bulk = status(await admin('POST', '/communications/sms/send', { audience: 'custom', customPhones: phones, message: 'Hi' }), 201);
  assert.equal(bulk.sentCount + bulk.failedCount, 120);
  assert.equal(bulk.skippedCount, 0);
  // Every challan raised in this file is due today or later, so nobody is a defaulter yet.
  status(await admin('POST', '/communications/sms/send', { audience: 'fee_defaulters', message: 'Pay' }), 400);
});

test('nobody approves a voucher they raised, except the school admin', async () => {
  const { school_admin: admin, campus_admin, accountant } = s.users;
  const voucher = async (who: typeof admin) => status(await who('POST', '/accounting/petty-cash/vouchers', { voucherType: 'petty_cash', title: 'Tea', amount: 10 }), 201).voucher;
  const decide = (who: typeof admin, id: string, decision: string) => who('POST', `/accounting/petty-cash/vouchers/${id}/decision`, { decision });
  const own = await voucher(campus_admin);
  status(await decide(campus_admin, own.id, 'approved'), 403);
  status(await campus_admin('POST', '/governance/approvals/action', { queueType: 'expense', id: own.id, decision: 'approved' }), 403);
  status(await decide(accountant, own.id, 'approved'), 200);
  const theirs = await voucher(admin);
  status(await decide(admin, theirs.id, 'approved'), 200);
});

test('the daily job adds late fees without anyone opening the fees screen', async () => {
  const { school_admin: admin, accountant } = s.users;
  status(await admin('PATCH', '/settings/organization', { settings: { autoApplyLateFee: true, lateFeeGraceDays: 0, lateFeeValue: 100 } }), 200);
  const due = new Date(Date.parse(todayPK()) - 3 * 86_400_000).toISOString().slice(0, 10);
  const { invoices: made } = status(await accountant('POST', '/fees/challans/generate', { challanType: 'custom', billingMonth: todayPK().slice(0, 7), dueDate: due, targetMode: 'student', studentId: s.stranger.id, extraItems: [{ description: 'Old', amount: 300 }] }), 201);
  const fine = async () => (await db.select().from(invoices).where(eq(invoices.id, made[0].id)))[0].lateFineAmount;
  const run = (headers: Record<string, string> = {}) => fetch(`${app.base}/cron/daily`, { headers });

  delete process.env.CRON_SECRET;
  assert.equal((await run({ authorization: 'Bearer undefined' })).status, 401, 'closed until a secret is set');
  process.env.CRON_SECRET = 'test-secret';
  assert.equal((await run({ authorization: 'Bearer wrong' })).status, 401);
  assert.equal(await fine(), '0.00');
  assert.equal((await run({ authorization: 'Bearer test-secret' })).status, 200);
  assert.equal(await fine(), '100.00');
});

test('signed-in requests are limited per person, not per school network', async () => {
  const remaining = async (who: string) => {
    const token = JSON.stringify({ uid: `u:${s.email(who)}`, email: s.email(who), email_verified: true });
    const res = await fetch(`${app.base}/session/bootstrap`, { headers: { authorization: `Bearer ${token}` } });
    return Number(res.headers.get('ratelimit-remaining'));
  };
  const first = await remaining('librarian');
  assert.equal(await remaining('librarian'), first - 1);
  assert.ok((await remaining('principal')) > first - 1, 'another person has their own allowance');
});
