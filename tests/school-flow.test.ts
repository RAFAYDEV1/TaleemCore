// Every role doing its own job in a new school, and the result showing up for the others on web and mobile.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, newSchool, type Reply } from './school.ts';
import { todayPK } from '../src/lib/today.ts';

const app = await startApp();
after(app.close);
const s = await newSchool(app);
const u = s.users;
const today = todayPK();
const status = (r: Reply, code: number, what = '') => assert.equal(r.status, code, `${what} ${JSON.stringify(r.body)?.slice(0, 300)}`);
const get = async (who: any, path: string) => {
  const r = await who('GET', path);
  status(r, 200, path);
  return r.body;
};
const family = async () => ({
  webParent: await get(u.parent, '/portal/parent'),
  mobileParent: await get(u.parent, '/mobile/parent'),
  webStudent: await get(u.student, '/portal/student'),
  mobileStudent: await get(u.student, '/mobile/student'),
});

// What each role may open. A 403 for its own screen, or a 200 for someone else's, is a bug.
const SCREENS: Record<string, string> = {
  '/dashboard/overview': 'dashboard.view', '/admissions': 'admissions.view', '/students': 'students.view', '/academics/overview': 'academics.view',
  '/attendance/students': 'attendance.view', '/attendance/staff': 'attendance.view', '/attendance/workflows': 'attendance.view', '/attendance/config': 'attendance.view',
  '/exams': 'exams.view', '/timetable': 'timetable.view', '/lms/overview': 'lms.view', '/fees/overview': 'fees.view', '/staff': 'staff.view',
  '/payroll': 'payroll.view', '/accounting/overview': 'accounting.view', '/accounting/petty-cash/overview': 'accounting.view', '/accounting/daily-ledger': 'accounting.view',
  '/library': 'library.view', '/transport': 'transport.view', '/inventory': 'inventory.view', '/settings': 'settings.view', '/settings/users': 'settings.manage',
  '/portal/parent': 'parent_portal.view', '/portal/student': 'student_portal.view',
};

test('every role opens its own screens, empty school included, and nothing else', async () => {
  for (const [role, call] of Object.entries(u)) {
    const { user } = await get(call, '/session/bootstrap');
    assert.equal(user.effectiveRole, role);
    for (const [path, permission] of Object.entries(SCREENS)) {
      const r = await call('GET', path);
      status(r, user.permissions.includes(permission) ? 200 : 403, `${role} ${path}`);
    }
  }
});

test('mobile home loads for each mobile role', async () => {
  await get(u.parent, '/mobile/parent');
  await get(u.student, '/mobile/student');
  await get(u.teacher, '/mobile/teacher');
  for (const role of ['school_admin', 'campus_admin', 'principal'] as const) await get(u[role], '/mobile/admin');
  for (const call of Object.values(u)) await get(call, '/mobile/notifications');
});

test('attendance marked by the teacher reaches the family and the office', async () => {
  const roster = (await get(u.teacher, `/attendance/students?sectionId=${s.secA.id}`)).roster;
  assert.deepEqual(roster.map((r: any) => r.fullName), ['Ali Khan']);
  status(await u.teacher('POST', '/attendance/students/bulk', { date: today, entries: [{ ...roster[0], status: 'late' }] }), 200);
  assert.equal((await get(u.principal, '/attendance/students')).roster.find((r: any) => r.studentId === s.kid.id).status, 'late');
  const f = await family();
  for (const [name, view] of Object.entries(f)) assert.match(JSON.stringify(view), new RegExp(`"attendanceDate":"${today}"[^}]*"status":"late"`), name);
});

test('a teacher cannot mark a section or staff that is not theirs', async () => {
  const row = (await get(u.principal, `/attendance/students?sectionId=${s.secB.id}`)).roster[0];
  status(await u.teacher('POST', '/attendance/students/bulk', { date: today, entries: [{ ...row, status: 'absent' }] }), 403);
  status(await u.teacher('POST', '/attendance/staff/bulk', { date: today, entries: [{ employeeId: s.teacher.id, status: 'present' }] }), 403);
  status(await u.teacher('POST', '/academics/classes', { name: 'Rogue' }), 403);
});

test('a teacher leave request reaches the approver and, once approved, attendance', async () => {
  status(await u.teacher('POST', '/attendance/leaves', { applicantType: 'employee', leaveType: 'casual', startDate: today, endDate: today, reason: 'x' }), 201);
  const leave = (await get(u.school_admin, '/mobile/admin')).pendingApprovals.leaves[0];
  assert.equal(leave.employeeId, s.teacher.id);
  status(await u.school_admin('POST', '/governance/approvals/action', { queueType: 'leave', id: leave.id, decision: 'approved' }), 200);
  assert.equal((await get(u.hr_manager, '/attendance/staff')).roster.find((r: any) => r.employeeId === s.teacher.id).status, 'leave');
  assert.match(JSON.stringify(await get(u.teacher, '/mobile/teacher')), /"status":"approved"/);
});

test('admission: apply, approve, enrol once', async () => {
  const { application } = (await u.principal('POST', '/admissions', { firstName: 'New', lastName: 'Kid', targetClassId: s.cls.id, dateOfBirth: '2016-02-03', gender: 'female', fatherName: 'F', guardianName: 'F', guardianPhone: '03001112222' })).body;
  status(await u.principal('POST', `/admissions/${application.id}/convert`, { sectionId: s.secA.id }), 409, 'not approved yet');
  status(await u.principal('PATCH', `/admissions/${application.id}`, { status: 'approved' }), 200);
  const enrol = () => u.principal('POST', `/admissions/${application.id}/convert`, { sectionId: s.secA.id });
  assert.deepEqual((await Promise.all([enrol(), enrol()])).map((r) => r.status).sort(), [201, 409]);
  status(await u.principal('PATCH', `/admissions/${application.id}`, { status: 'approved' }), 409, 'reopen enrolled');
  status(await u.principal('POST', '/governance/approvals/action', { queueType: 'admission', id: application.id, decision: 'approved' }), 409, 'reopen enrolled from mobile');
  assert.equal((await get(u.accountant, '/students')).students.filter((x: any) => x.firstName === 'New').length, 1);
});

test('leave approved ahead of time does not lower attendance before it starts', async () => {
  const rates = async () => [
    (await get(u.principal, '/mobile/admin')).kpis.attendanceRate,
    (await get(u.principal, '/dashboard/overview')).kpis.studentAttendanceRate,
    (await get(u.parent, '/mobile/parent')).selected.attendanceSummary.attendanceRate,
    (await get(u.parent, '/portal/parent')).children[0].attendance.length,
  ];
  const before = await rates();
  const sent = await u.principal('POST', '/attendance/leaves', { applicantType: 'student', studentId: s.kid.id, leaveType: 'medical', startDate: todayPK(1), endDate: todayPK(3), reason: 'x' });
  status(sent, 201);
  status(await u.principal('POST', '/governance/approvals/action', { queueType: 'leave', id: sent.body.leave.id, decision: 'approved' }), 200);
  assert.deepEqual(await rates(), before);
  assert.ok((await get(u.parent, '/mobile/notifications')).notifications.some((n: any) => n.eventCode === 'LEAVE_DECISION'), 'the family is told');
});

let challan: any;
test('fees: bill, pay in parts, same balance everywhere, ledger moves', async () => {
  const { structure } = (await u.accountant('POST', '/fees/structures', { name: 'Tuition', items: [{ categoryId: 'cat-tuition', categoryName: 'Tuition', amount: 5000 }] })).body;
  const bill = (extra = {}) => u.accountant('POST', '/fees/challans/generate', { feeStructureId: structure.id, billingMonth: `${today.slice(0, 7)}-01`, dueDate: today, targetMode: 'campus', ...extra });
  const first = await bill();
  status(first, 201);
  assert.equal(first.body.generated, 3);
  const notice = (await get(u.parent, '/mobile/notifications')).notifications.find((n: any) => n.eventCode === 'FEE_CHALLAN_ISSUED');
  assert.equal(notice?.title, 'New Fee Challan Issued', 'a family is not shown the campus-wide count');
  assert.equal((await bill({ billingMonth: `${today.slice(0, 7)}-05` })).body.generated, 0, 'the same month is not billed twice');
  challan = first.body.invoices.find((i: any) => i.studentId === s.kid.id);
  const [voidable] = first.body.invoices;
  status(await u.accountant('DELETE', `/fees/challans/${voidable.id}`), 200);
  status(await bill(), 201, 'billing after a void');
  challan = (await get(u.accountant, '/fees/overview')).invoices.find((i: any) => i.studentId === s.kid.id);

  const cash = (await get(u.accountant, '/fees/overview')).accounts.find((a: any) => a.accountType === 'cash');
  status(await u.accountant('POST', `/fees/challans/${challan.id}/pay`, { amount: 2000, accountId: cash.id, idempotencyKey: `k-${challan.id}` }), 201);
  assert.equal(Number((await get(u.accountant, '/accounting/overview')).accounts.find((a: any) => a.id === cash.id).currentBalance), 2000);
  for (const [name, view] of Object.entries(await family())) assert.match(JSON.stringify(view), /"paidAmount":"2000.00","status":"partial"/, name);
  assert.equal((await get(u.principal, '/mobile/admin')).kpis.totalCollected, 2000);
  status(await u.parent('POST', `/fees/challans/${challan.id}/pay`, { amount: 10 }), 403, 'a parent cannot record cash');
});

test('an exam challan does not block tuition, and arrears are not counted twice', async () => {
  const base = { dueDate: '2027-02-10', targetMode: 'student', studentId: s.stranger.id, challanType: 'monthly' };
  const item = (amount: number) => [{ description: 'Fee', amount }];
  const make = (o: any) => u.accountant('POST', '/fees/challans/generate', { ...base, ...o });
  assert.equal((await make({ billingMonth: '2027-02-01', challanType: 'exam', extraItems: item(100) })).body.generated, 1);
  assert.equal((await make({ billingMonth: '2027-02-01', extraItems: item(200) })).body.generated, 1);
  const owed = async () => (await get(u.accountant, '/fees/overview')).eligibleStudents.find((x: any) => x.studentId === s.stranger.id).outstandingArrears;
  const before = await owed();
  assert.equal((await make({ billingMonth: '2027-03-01', extraItems: item(1000), carryForwardArrears: true })).body.generated, 1);
  assert.equal(await owed(), before + 1000);
});

test('expense: rejected stays rejected, paid cannot be reopened', async () => {
  const add = async () => (await u.accountant('POST', '/accounting/expenses', { title: 'Chalk', amount: 500 })).body.expense;
  const act = (id: string, decision: string) => u.school_admin('POST', '/governance/approvals/action', { queueType: 'expense', id, decision });
  const acc = (await get(u.accountant, '/accounting/overview')).accounts.find((a: any) => a.accountType === 'cash');
  const a = await add();
  status(await act(a.id, 'rejected'), 200);
  status(await act(a.id, 'approved'), 409);
  status(await u.accountant('PATCH', `/accounting/expenses/${a.id}`, { status: 'paid', accountId: acc.id }), 409);
  const b = await add();
  status(await act(b.id, 'approved'), 200);
  status(await u.accountant('PATCH', `/accounting/expenses/${b.id}`, { status: 'paid' }), 400, 'an account is needed to pay');
  status(await u.accountant('PATCH', `/accounting/expenses/${b.id}`, { status: 'paid', accountId: acc.id }), 200);
  status(await act(b.id, 'approved'), 409);
});

test('petty cash: one account even when two screens open at once', async () => {
  await Promise.all(Array.from({ length: 6 }, (_, i) => u.accountant('GET', i % 2 ? '/accounting/daily-ledger' : '/accounting/petty-cash/overview')));
  assert.equal((await get(u.accountant, '/accounting/overview')).accounts.filter((a: any) => a.accountType === 'petty_cash').length, 1);
});

test('payroll runs once per month', async () => {
  status(await u.hr_manager('POST', '/payroll/runs', { payrollMonth: '2026-12-01' }), 201);
  status(await u.hr_manager('POST', '/payroll/runs', { payrollMonth: '2026-12-15' }), 409);
});

test('homework: teacher sets, student submits once, teacher grades within the maximum', async () => {
  const hw = { sectionId: s.secA.id, subjectId: s.subject.id, title: 'Sums', maxMarks: 10, dueAt: '2027-01-10' };
  const made = await u.teacher('POST', '/lms/assignments', hw);
  status(made, 201);
  status(await u.principal('POST', '/lms/assignments', hw), 201, 'an account with no staff record uses the section teacher');
  status(await u.teacher('POST', '/lms/assignments', { ...hw, sectionId: s.secB.id }), 403, 'not their section');
  assert.deepEqual((await get(u.teacher, '/lms/overview')).ownSectionIds, [s.secA.id]);
  assert.equal((await get(u.principal, '/lms/overview')).ownSectionIds, null);
  const id = made.body.assignment.id;
  status(await u.student('POST', `/lms/assignments/${id}/submit`, { submissionText: 'my answer' }), 201);
  status(await u.student('POST', `/lms/assignments/${id}/submit`, { submissionText: 'changed' }), 409);
  const sub = (await get(u.teacher, '/mobile/teacher')).submissions.find((x: any) => x.assignmentId === id);
  status(await u.teacher('PATCH', `/lms/submissions/${sub.id}/grade`, { marksAwarded: 11 }), 400);
  status(await u.teacher('PATCH', `/lms/submissions/${sub.id}/grade`, { marksAwarded: 8, teacherFeedback: 'Good' }), 200);
  const f = await family();
  for (const view of [f.webStudent, f.mobileStudent, f.mobileParent]) assert.match(JSON.stringify(view), /"marksAwarded":"8.00"/);
});

test('exam: marks to published result, hidden until then', async () => {
  const { examination: exam } = (await u.principal('POST', '/exams', { name: 'Mid Term', examType: 'mid_term', startDate: today, endDate: today })).body;
  status(await u.principal('POST', `/exams/${exam.id}/publish`, {}), 409, 'no papers');
  status(await u.principal('POST', `/exams/${exam.id}/subjects`, { classId: s.cls.id, subjectId: s.subject.id, totalMarks: 25, passingMarks: 33 }), 400);
  const paper = (await u.principal('POST', `/exams/${exam.id}/subjects`, { classId: s.cls.id, subjectId: s.subject.id, totalMarks: 100, passingMarks: 33 })).body.examinationSubject;
  const sheet = (await get(u.teacher, `/exams/${exam.id}/marks?examinationSubjectId=${paper.id}`)).students;
  const mark = (who: any, rows: any[], marks: number) =>
    who('POST', `/exams/${exam.id}/marks/bulk`, { examinationSubjectId: paper.id, entries: rows.map((r) => ({ ...r, obtainedMarks: marks, isAbsent: false })) });
  const mine = sheet.filter((r: any) => r.sectionId === s.secA.id);
  assert.equal(mine.length, sheet.length, 'the sheet a teacher saves holds only their own sections');
  const theirs = (await get(u.principal, `/exams/${exam.id}/marks?examinationSubjectId=${paper.id}`)).students.filter((r: any) => r.sectionId === s.secB.id);
  status(await mark(u.teacher, mine, 90), 200);
  status(await mark(u.teacher, theirs, 90), 403);
  status(await u.principal('POST', `/exams/${exam.id}/publish`, {}), 409, 'section B has no marks');
  for (const [name, view] of Object.entries(await family())) assert.doesNotMatch(JSON.stringify(view), /"percentage":"90/, name);
  status(await mark(u.principal, theirs, 40), 200);
  status(await u.principal('POST', `/exams/${exam.id}/publish`, {}), 200);
  for (const [name, view] of Object.entries(await family())) assert.match(JSON.stringify(view), /"percentage":"90.00","grade":"A\+"/, name);
  const cards = (await get(u.principal, `/exams/${exam.id}/report-cards`)).reportCards;
  const forty = cards.find((c: any) => (c.reportCard ?? c).percentage === '40.00');
  assert.deepEqual([(forty.reportCard ?? forty).isPassed, (forty.reportCard ?? forty).grade], [true, 'E']);
});

test('library: a loan shows on the student and is returned once', async () => {
  const { book } = (await u.librarian('POST', '/library/books', { title: 'B', author: 'A', category: 'C', totalCopies: 3 })).body;
  const issue = await u.librarian('POST', '/library/issue', { bookId: book.id, borrowerName: 'Ali Khan', studentId: s.kid.id });
  status(issue, 201);
  assert.match(JSON.stringify(await get(u.student, '/mobile/student')), new RegExp(book.id));
  const id = issue.body.issue.id;
  assert.deepEqual((await Promise.all([1, 2].map(() => u.librarian('POST', `/library/return/${id}`, {})))).map((r) => r.status).sort(), [200, 409]);
  assert.equal((await get(u.librarian, '/library')).books.find((b: any) => b.id === book.id).availableCopies, 3);
});

test('timetable: a clash is explained, and the slot shows for teacher and student', async () => {
  const slot = { sectionId: s.secA.id, dayOfWeek: 6, periodCode: 'P1', subjectId: s.subject.id, teacherId: s.teacher.id, classroomCode: 'R1' };
  status(await u.principal('POST', '/timetable', slot), 201);
  status(await u.principal('POST', '/timetable', { ...slot, sectionId: s.secB.id, classroomCode: 'R2' }), 409);
  const tt = await get(u.principal, '/timetable');
  assert.ok(tt.periods.length > 0 && tt.classrooms.length > 0, 'a new school has periods and rooms to pick from');
  for (const [who, path] of [[u.teacher, '/mobile/teacher'], [u.student, '/mobile/student'], [u.student, '/portal/student']] as const) {
    assert.match(JSON.stringify(await get(who, path)), /"periodCode":"P1"/, path);
  }
});

test('an announcement reaches its audience only, and read state follows the user from web to mobile', async () => {
  status(await u.principal('POST', '/communications/announcements', { title: 'For parents', body: 'b', targetRoles: ['parent'] }), 201);
  const seen = async (who: any) => (await get(who, '/mobile/notifications')).notifications.find((n: any) => /For parents/.test(n.title));
  assert.ok(await seen(u.parent));
  assert.equal(await seen(u.teacher), undefined);
  const inBoot = (await get(u.parent, '/session/bootstrap')).notifications.find((n: any) => /For parents/.test(n.title));
  assert.equal(inBoot.isRead, false);
  status(await u.parent('POST', `/mobile/notifications/${inBoot.id}/read`), 200);
  assert.equal((await get(u.parent, '/session/bootstrap')).notifications.find((n: any) => n.id === inBoot.id).isRead, true);
});

test('families and staff cannot read what is not theirs', async () => {
  status(await u.parent('GET', `/mobile/parent?studentId=${s.stranger.id}`), 403);
  assert.equal((await get(u.student, `/mobile/student?studentId=${s.stranger.id}`)).student.id, s.kid.id, 'a student always gets their own record');
  for (const role of ['teacher', 'librarian', 'transport_manager'] as const) {
    const web = await get(u[role], `/students/${s.kid.id}`);
    assert.deepEqual([web.invoices, web.payments], [[], []], `${role} web`);
    const r = await u[role]('GET', `/mobile/student?studentId=${s.kid.id}`);
    assert.doesNotMatch(JSON.stringify(r.body), /invoiceNumber/, `${role} mobile`);
  }
});

test('bad ids are "not found", never a server error', async () => {
  const a = u.school_admin;
  for (const [m, p, b] of [
    ['GET', '/students/nope'], ['PATCH', '/students/nope', {}], ['PATCH', '/admissions/nope', {}], ['PATCH', '/attendance/leaves/nope', {}],
    ['POST', '/fees/challans/nope/pay', { amount: 1 }], ['DELETE', '/fees/challans/nope'], ['PATCH', '/accounting/expenses/nope', {}],
    ['POST', '/payroll/runs/nope/disburse', {}], ['GET', '/exams/nope/marks'], ['POST', '/library/return/nope', {}],
    ['PATCH', '/settings/users/nope', {}], ['DELETE', '/settings/users/nope'], ['PATCH', `/attendance/leaves/${s.campusId}`, { status: 'approved' }],
  ] as [string, string, any?][]) status(await a(m, p, b), 404, `${m} ${p}`);
});

test('promotion moves a student to the next year and never loses one', async () => {
  const promote = (targetAcademicYearId: string) => u.principal('POST', '/students/promote', { studentIds: [s.stranger.id], targetSectionId: s.secB.id, targetAcademicYearId });
  status(await promote(s.yearId), 400, 'into the same year');
  assert.ok((await get(u.principal, '/attendance/students')).roster.some((r: any) => r.studentId === s.stranger.id));
  const { academicYear } = (await u.principal('POST', '/academics/years', { name: 'Next', startDate: '2027-04-01', endDate: '2028-03-31' })).body;
  status(await promote(academicYear.id), 200);
  const next = await u.principal('GET', '/attendance/students', undefined, { 'x-academic-year-id': academicYear.id });
  assert.ok(next.body.roster.some((r: any) => r.studentId === s.stranger.id));
  status(await u.school_admin('POST', `/academics/years/${academicYear.id}/activate`), 200);
  assert.equal((await get(u.teacher, '/session/bootstrap')).user.activeAcademicYearId, academicYear.id);
  status(await u.school_admin('POST', `/academics/years/${s.yearId}/activate`), 200);
});

test('a withdrawal frees no roll number for a clash', async () => {
  const a = await s.addStudent('Roll1', s.secB.id);
  await s.addStudent('Roll2', s.secB.id);
  status(await u.principal('POST', `/students/${a.id}/transfer`, { eventType: 'inter_campus_transfer', toCampusId: s.campusId, toSectionId: s.secA.id }), 200);
  await s.addStudent('Roll3', s.secB.id);
  status(await u.principal('POST', `/students/${a.id}/transfer`, { eventType: 'nonsense' }), 400);
  status(await u.principal('POST', `/students/${a.id}/transfer`, { eventType: 'withdrawal' }), 200);
  assert.ok(!(await get(u.principal, '/attendance/students')).roster.some((r: any) => r.studentId === a.id));
});

test('deactivating a user locks them out at once, and a user without a role gets no access', async () => {
  const id = s.userIds.librarian;
  await get(u.librarian, '/library');
  status(await u.school_admin('PATCH', `/settings/users/${id}`, { isActive: false }), 200);
  status(await u.librarian('GET', '/library'), 403);
  status(await u.school_admin('PATCH', `/settings/users/${id}`, { isActive: true, roleCode: 'accountant' }), 200);
  assert.equal((await get(u.librarian, '/session/bootstrap')).user.effectiveRole, 'accountant');
  const { db } = await import('../src/db/index.ts');
  const { userRoles } = await import('../src/db/schema.ts');
  const { eq } = await import('drizzle-orm');
  const { clearContextCache } = await import('../src/server/rbac.ts');
  await db.delete(userRoles).where(eq(userRoles.userId, id));
  clearContextCache();
  status(await u.librarian('GET', '/settings/users'), 403);
});
