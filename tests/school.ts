// A brand-new school with one signed-in user per role, driven through the real app: auth, roles, campus rules and all routes.
import crypto from 'node:crypto';
import { adminAuth } from '../src/lib/firebase-admin.ts';
import { createApp } from '../src/server/app.ts';
import { setIdentityFetch } from '../src/server/tempPassword.ts';

// Stand in for Firebase: the bearer token is the decoded token itself.
(adminAuth as any).verifyIdToken = async (token: string) => JSON.parse(token);
// `lookup` answers as for someone who has already replaced their temporary password.
const identityReply = (localId: string) => async () =>
  new Response(JSON.stringify({ localId, users: [{ providerUserInfo: [{ providerId: 'password' }], createdAt: '0', passwordUpdatedAt: '99999' }] }));
setIdentityFetch(identityReply(`uid-${crypto.randomUUID()}`));

export type Reply = { status: number; body: any };
export type Caller = (method: string, path: string, body?: unknown, headers?: Record<string, string>) => Promise<Reply>;

export async function startApp() {
  const server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const as = (email: string): Caller => async (method, path, body, headers = {}) => {
    const token = JSON.stringify({ uid: `u:${email}`, email, email_verified: true });
    const res = await fetch(base + path, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return { as, base, close: () => server.close() };
}

export const ROLES = ['campus_admin', 'principal', 'accountant', 'teacher', 'hr_manager', 'librarian', 'transport_manager', 'parent', 'student'] as const;
type Role = (typeof ROLES)[number] | 'school_admin';

const ok = (r: Reply, what: string) => {
  if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};

export async function newSchool(app: { as: (email: string) => Caller }, name = 'Test School', tag = crypto.randomUUID().slice(0, 8)) {
  const email = (role: string) => `${role}-${tag}@test.invalid`;
  const admin = app.as(email('school_admin'));
  ok(await admin('POST', '/session/onboard', { schoolName: name, campusName: 'Main', city: 'Lahore' }), 'onboard');
  const boot = ok(await admin('GET', '/session/bootstrap'), 'bootstrap');
  const campusId = boot.user.activeCampusId;

  const users = { school_admin: admin } as Record<Role, Caller>;
  const userIds = {} as Record<Role, string>;
  for (const role of ROLES) {
    // The invite creates the sign-in under a uid of Firebase's choosing; use that same uid here.
    setIdentityFetch(identityReply(`u:${email(role)}`));
    userIds[role] = ok(await admin('POST', '/settings/users', { email: email(role), fullName: `T ${role}`, roleCode: role, campusIds: [campusId] }), `invite ${role}`).id;
    users[role] = app.as(email(role));
    ok(await users[role]('GET', '/session/bootstrap'), `first sign-in ${role}`);
  }

  const cls = ok(await admin('POST', '/academics/classes', { name: 'Class 1', numericOrder: 1 }), 'class').class;
  const secA = ok(await admin('POST', '/academics/sections', { classId: cls.id, name: 'A' }), 'section').section;
  const secB = ok(await admin('POST', '/academics/sections', { classId: cls.id, name: 'B' }), 'section').section;
  const subject = ok(await admin('POST', '/academics/subjects', { name: 'Mathematics', code: 'MTH' }), 'subject').subject;
  const addStaff = async (firstName: string, extra = {}) =>
    ok(await admin('POST', '/staff', { firstName, lastName: 'Staff', phone: '03001234567', isTeacher: true, basicSalary: 60000, ...extra }), 'staff').employee;
  const teacher = await addStaff('Tina');
  const other = await addStaff('Omar');
  ok(await admin('POST', '/academics/teacher-assignments', { teacherId: teacher.id, sectionId: secA.id, subjectId: subject.id }), 'assign teacher');
  const addStudent = async (firstName: string, sectionId: string) =>
    ok(await admin('POST', '/students', { firstName, lastName: 'Khan', sectionId, dateOfBirth: '2015-05-01', guardianName: `${firstName} Father`, guardianPhone: '03007654321' }), 'student').student;
  const kid = await addStudent('Ali', secA.id);
  const stranger = await addStudent('Sara', secB.id);
  const link = async (role: Role, recordId: string) => ok(await admin('PUT', `/settings/users/${userIds[role]}/record`, { recordId }), `link ${role}`);
  await link('teacher', teacher.id);
  await link('parent', kid.id);
  await link('student', kid.id);

  return { users, userIds, email, campusId, yearId: boot.user.activeAcademicYearId as string, orgId: boot.organization.id as string, cls, secA, secB, subject, teacher, other, kid, stranger, addStaff, addStudent, boot };
}
