// The office side of a new school: money, stock, transport, imports and notices, through the real app.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, newSchool, type Reply } from './school.ts';
import { todayPK } from '../src/lib/today.ts';

const app = await startApp();
after(app.close);
const s = await newSchool(app, 'Office School');
const u = s.users;
const today = todayPK();
const month = `${today.slice(0, 7)}-01`;
const status = (r: Reply, code: number, what = '') => {
  assert.equal(r.status, code, `${what} ${JSON.stringify(r.body)?.slice(0, 300)}`);
  return r.body;
};
const get = async (who: any, path: string) => status(await who('GET', path), 200, path);
const account = async (type: string) => (await get(u.accountant, '/accounting/overview')).accounts.find((a: any) => a.accountType === type);
const bill = async (o: any) =>
  status(await u.accountant('POST', '/fees/challans/generate', { billingMonth: month, dueDate: today, targetMode: 'student', studentId: s.kid.id, extraItems: [{ description: 'Fee', amount: 1000 }], ...o }), 201);
const invoice = async (id: string) => (await get(u.accountant, '/fees/overview')).invoices.find((i: any) => i.id === id);

test('an empty school shows "nothing yet", not invented figures', async () => {
  const { kpis } = await get(u.school_admin, '/dashboard/overview');
  assert.deepEqual([kpis.studentAttendanceRate, kpis.staffAttendanceRate, kpis.totalCollected], [null, null, 0]);
  assert.equal((await get(u.school_admin, '/mobile/admin')).kpis.attendanceRate, null);
  assert.equal((await get(u.parent, '/mobile/parent')).selected.attendanceSummary.attendanceRate, null);
});

test('money stays hidden on the dashboard of roles without fee access', async () => {
  const { kpis, charts, pendingApprovals } = await get(u.teacher, '/dashboard/overview');
  assert.deepEqual([kpis.totalCollected, kpis.pendingFees, kpis.totalExpensePaid, kpis.pendingApprovals, charts.monthlyFeeChart, pendingApprovals.leaves], [null, null, null, null, null, null]);
});

test('carrying arrears moves the debt once, and undoing it brings the old challan back', async () => {
  const old = (await bill({ challanType: 'custom' })).invoices[0];
  const next = (await bill({ billingMonth: '2027-05-01', dueDate: '2027-05-10', carryForwardArrears: true })).invoices[0];
  assert.equal(next.totalAmount, '2000.00');
  assert.deepEqual([(await invoice(old.id)).status, (await get(u.parent, '/mobile/parent')).selected.fees.pendingBalance], ['void', 2000]);
  status(await u.accountant('DELETE', `/fees/challans/${old.id}`), 409, 'its balance is on another challan');
  status(await u.accountant('DELETE', `/fees/challans/${next.id}`), 200);
  const back = await invoice(old.id);
  assert.deepEqual([back.status, back.totalAmount, back.items.length], ['unpaid', '1000.00', 1]);
  status(await u.accountant('DELETE', `/fees/challans/${old.id}`), 200);
});

test('a challan past its due date reads "overdue" for the office and the family', async () => {
  const inv = (await bill({ challanType: 'custom', dueDate: todayPK(-1) })).invoices[0];
  assert.equal((await invoice(inv.id)).status, 'overdue');
  const { fees } = (await get(u.parent, '/mobile/parent')).selected;
  assert.equal(fees.overdueCount, 1);
  assert.equal((await get(u.parent, '/portal/parent')).children[0].invoices.find((i: any) => i.id === inv.id).status, 'overdue');
  assert.equal((await get(u.principal, '/mobile/admin')).kpis.overdueChallansCount, 1);
  const notice = (await get(u.parent, '/mobile/notifications')).notifications.find((n: any) => n.title.includes(inv.invoiceNumber));
  assert.ok(notice, 'the billed family is told');
  status(await u.accountant('POST', '/fees/late-fee/apply', { asOfDate: todayPK(30) }), 400, 'a fine for a day that has not come');
  status(await u.accountant('POST', '/fees/late-fee/apply', { asOfDate: 'soon' }), 400);
  status(await u.accountant('DELETE', `/fees/challans/${inv.id}`), 200);
});

test('a school with no payment provider offers no online payment', async () => {
  const inv = (await bill({ challanType: 'custom' })).invoices[0];
  const child = (await get(u.parent, '/portal/parent'));
  assert.equal(child.onlinePaymentsLive, false);
  assert.equal(child.children[0].invoices[0].oneBillNumber, null);
  status(await u.parent('POST', '/fees/gateway/initiate', { provider: 'jazzcash', invoiceId: inv.id, mobileNumber: '03001234567' }), 409);
  for (const flag of ['jazzcashEnabled', 'easypaisaEnabled', 'oneBillEnabled']) status(await u.accountant('PATCH', '/fees/gateways/config', { [flag]: false }), 200);
  const { flags } = await get(u.accountant, '/fees/gateways/status');
  assert.deepEqual([flags.jazzcashEnabled, flags.easypaisaEnabled, flags.oneBillEnabled], [false, false, false], 'all off stays off');
  status(await u.accountant('DELETE', `/fees/challans/${inv.id}`), 200);
});

test('petty cash: top up, spend, and never below zero; the requester is told', async () => {
  const voucher = async (amount: number) => status(await u.campus_admin('POST', '/accounting/petty-cash/vouchers', { voucherType: 'petty_cash', title: 'Tea', amount }), 201).voucher;
  const pay = (id: string) => u.accountant('POST', `/accounting/petty-cash/vouchers/${id}/decision`, { decision: 'paid' });
  const small = await voucher(300);
  status(await pay(small.id), 409, 'the fund is empty');
  status(await u.accountant('POST', '/accounting/petty-cash/replenish', { amount: 1000, sourceAccountId: 'external_cash_deposit' }), 201);
  status(await pay(small.id), 200);
  status(await pay(small.id), 409, 'paid once');
  assert.equal(Number((await account('petty_cash')).currentBalance), 700);
  const ledger = await get(u.accountant, '/accounting/daily-ledger');
  assert.deepEqual([ledger.summary.totalCredits, ledger.summary.totalDebits], [1000, 300]);
  assert.equal(ledger.summary.closingBalance - ledger.summary.openingBalance, 700);
  assert.ok((await get(u.campus_admin, '/mobile/notifications')).notifications.some((n: any) => n.eventCode === 'VOUCHER_DECISION' && n.recipientProfileId));
  assert.ok(!(await get(u.teacher, '/mobile/notifications')).notifications.some((n: any) => n.eventCode === 'VOUCHER_DECISION'));
  status(await u.accountant('POST', '/accounting/accounts', { accountName: 'Second fund', accountType: 'petty_cash' }), 400);
});

test('payroll is paid from a cash or bank account and lands in the ledger', async () => {
  status(await u.hr_manager('POST', '/staff', { firstName: 'No', lastName: 'Salary', phone: '0300' }), 400, 'salary is never guessed');
  status(await u.hr_manager('POST', '/payroll/runs', { payrollMonth: 'December' }), 400);
  const { run } = status(await u.accountant('POST', '/payroll/runs', { payrollMonth: today.slice(0, 7) }), 201);
  assert.equal(Number(run.totalNet), 120000, 'two teachers at 60,000 with nothing added or taken off');
  status(await u.accountant('POST', `/payroll/runs/${run.id}/disburse`, { accountId: (await account('petty_cash')).id }), 400);
  const bank = await account('bank');
  status(await u.accountant('POST', `/payroll/runs/${run.id}/disburse`, { accountId: bank.id }), 200);
  status(await u.accountant('POST', `/payroll/runs/${run.id}/disburse`, { accountId: bank.id }), 409);
  assert.equal(Number((await account('bank')).currentBalance), Number(bank.currentBalance) - 120000);
});

test('import: one wrong row saves nothing and is named', async () => {
  const row = (o = {}) => ({ firstName: 'Im', lastName: 'Port', gender: 'female', dateOfBirth: '2016-01-02', guardianName: 'G', guardianPhone: '03000000000', ...o });
  const send = (rows: any[]) => u.principal('POST', '/students/import', { sectionId: s.secB.id, rows });
  assert.match(status(await send([row(), row({ dateOfBirth: '2016-02-30' })]), 400).error, /Row 2/);
  const count = async () => (await get(u.principal, '/students')).students.filter((x: any) => x.lastName === 'Port').length;
  assert.equal(await count(), 0);
  assert.equal(status(await send([row(), row()]), 201).imported, 2);
  assert.equal(await count(), 2);
});

test('stock and library refuse impossible values', async () => {
  const item = { sku: 'PEN', name: 'Pen', currentStock: 10 };
  status(await u.school_admin('POST', '/inventory/items', { ...item, currentStock: -1 }), 400);
  const made = status(await u.school_admin('POST', '/inventory/items', item), 201).item;
  status(await u.school_admin('POST', '/inventory/items', item), 409, 'same SKU');
  status(await u.school_admin('POST', '/inventory/transactions', { itemId: made.id, txnType: 'stock_out', quantity: 11 }), 409);
  status(await u.librarian('POST', '/library/books', { title: ' ', author: 'A' }), 400);
  const { book } = status(await u.librarian('POST', '/library/books', { title: 'T', author: 'A' }), 201);
  status(await u.librarian('POST', '/library/issue', { bookId: book.id }), 400, 'no borrower');
  assert.ok((await get(u.librarian, '/library')).borrowers.some((b: any) => b.id === s.kid.id && b.kind === 'student'));
  assert.deepEqual((await get(u.student, '/portal/student')).libraryIssues, []);
});

test('transport: an assigned student is billed for the route', async () => {
  const { route } = status(await u.transport_manager('POST', '/transport/routes', { name: 'R1', vehicleRegNo: 'LEA-1', driverName: 'D', driverPhone: '0300', monthlyFee: 2500 }), 201);
  assert.ok((await get(u.transport_manager, '/transport')).students.some((x: any) => x.id === s.kid.id));
  status(await u.transport_manager('POST', '/transport/assign', { studentId: s.kid.id, routeId: route.id, stopName: 'Gate' }), 201);
  assert.equal((await get(u.transport_manager, '/transport')).allocations.length, 1);
  const inv = (await bill({ includeTransportFee: true })).invoices[0];
  assert.equal(inv.totalAmount, '3500.00');
});

test('announcements: audience, campus and one unread count on web and mobile', async () => {
  const publish = (who: any, o: any) => who('POST', '/communications/announcements', { title: 'T', body: 'B', ...o });
  status(await publish(u.principal, { body: '' }), 400);
  status(await publish(u.principal, { targetRoles: ['everyone'] }), 400);
  status(await publish(u.campus_admin, { campusId: null }), 403, 'only school-wide access may post to every campus');
  status(await publish(u.principal, { title: 'Staff only', targetRoles: ['staff'] }), 201);
  status(await publish(u.principal, { title: 'Parents only', targetRoles: ['parent'] }), 201);
  const titles = async (who: any, path: string, pick: (b: any) => any[]) => pick(await get(who, path)).map((a: any) => a.title);
  assert.deepEqual(await titles(u.parent, '/portal/parent', (b) => b.announcements), ['Parents only']);
  assert.deepEqual(await titles(u.parent, '/mobile/parent', (b) => b.selected.announcements), ['Parents only']);
  assert.deepEqual(await titles(u.student, '/portal/student', (b) => b.announcements), []);
  assert.deepEqual(await titles(u.teacher, '/mobile/teacher', (b) => b.announcements), ['Staff only']);
  for (const who of [u.parent, u.student, u.teacher, u.school_admin]) {
    assert.equal((await get(who, '/session/bootstrap')).unreadCount, (await get(who, '/mobile/notifications?category=fee_alert')).unreadCount);
  }
});

test('settings cannot be wiped by an incomplete request, and bad filters are a clear error', async () => {
  status(await u.school_admin('PATCH', '/settings/organization', { name: ' ' }), 400);
  const { roles } = await get(u.school_admin, '/settings');
  status(await u.school_admin('PATCH', `/settings/roles/${roles[0].id}`, {}), 400);
  assert.ok((await get(u.school_admin, '/settings')).roles.find((r: any) => r.id === roles[0].id).permissions.length);
  status(await u.principal('GET', '/attendance/students?sectionId=nope'), 400);
  status(await u.school_admin('POST', '/session/switch-campus', { campusId: s.kid.id }), 400);
});

test('mobile approvals show each approver only what they can decide', async () => {
  status(await u.teacher('POST', '/attendance/leaves', { applicantType: 'employee', leaveType: 'casual', startDate: today, endDate: today, reason: 'x' }), 201);
  status(await u.accountant('POST', '/accounting/expenses', { title: 'Paper', amount: 100 }), 201);
  const counts = async (who: any) => {
    const p = (await get(who, '/mobile/admin')).pendingApprovals;
    return [p.leaves.length, p.expenses.length];
  };
  for (const path of ['/mobile/admin', '/dashboard/overview']) assert.equal((await get(u.principal, path)).pendingApprovals.leaves[0].applicantName, 'Tina Staff');
  assert.deepEqual(await counts(u.principal), [1, 0]);
  assert.deepEqual(await counts(u.accountant), [0, 1]);
  assert.deepEqual(await counts(u.school_admin), [1, 1]);
  for (const who of [u.principal, u.accountant, u.school_admin]) {
    assert.equal((await get(who, '/dashboard/overview')).kpis.pendingApprovals, (await get(who, '/mobile/admin')).kpis.pendingApprovalsCount, 'web and mobile agree');
  }
});
