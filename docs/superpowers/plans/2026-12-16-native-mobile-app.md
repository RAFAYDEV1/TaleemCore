# TaleemCore Native Mobile App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship an iOS + Android app for students, parents, teachers and admins on top of the existing Express API.

**Architecture:** One Expo (React Native, TypeScript) app in `mobile/`, signing in with Firebase Auth and sending the ID token as `Authorization: Bearer` to the existing `/api`. The UI is chosen at runtime from `user.effectiveRole` returned by `/api/session/bootstrap`. A few small backend changes come first (parent endpoint, per-user notification read state, push tokens, paging).

**Tech Stack:** Expo SDK + expo-router, TypeScript, firebase JS SDK (already used by web), @tanstack/react-query (already used by web), zod (already used), expo-notifications, expo-secure-store, expo-camera (QR). Backend: Express 4, Drizzle, firebase-admin (FCM).

**Spec:** the "System analysis" section below (no separate spec exists).

## System analysis (what exists)

- **Auth:** Firebase ID token → `requireAuth` ([src/middleware/auth.ts](../../../src/middleware/auth.ts)) → `resolveUserContext` ([src/server/rbac.ts](../../../src/server/rbac.ts)) builds `req.ctx` (role, permissions, campus, academic year, linked employee/guardian/student ids). Unknown emails get 403 unless demo signup is on; unverified email can't create a profile. Context is read from headers `x-campus-id`, `x-academic-year-id`. All of this works unchanged for a native client.
- **Mobile endpoints** ([src/server/routes/mobile-portal.ts](../../../src/server/routes/mobile-portal.ts)): `GET /mobile/student`, `/mobile/teacher`, `/mobile/admin`, `/mobile/notifications`, `POST /mobile/notifications/mark-all-read`. Each returns one large aggregate JSON per role.
- **Reusable write endpoints (RBAC-guarded):** `POST /attendance/students/bulk`, `/attendance/leaves`, `/attendance/corrections`, `PATCH /attendance/leaves/:id`, `/attendance/corrections/:id`, `POST /governance/approvals/action`, `POST /lms/assignments/:id/submit`, `/lms/quizzes/:id/attempt`, `PATCH /lms/submissions/:id/grade`, `GET /lms/materials/:id/download`, fee gateway `POST /fees/gateway/{1bill-inquiry,initiate,confirm,fail}`, `GET /portal/parent`.
- **Roles:** 11 system roles; mobile cares about `student`, `parent`, `teacher`, and admin-type roles (`school_admin`, `campus_admin`, `principal`, `accountant`).

### Gaps found (these drive the backend tasks)

1. **Parents have no mobile endpoint.** `/mobile/student` requires `student_portal.view` or `students.view`; parents only have `parent_portal.view` → 403. `GET /portal/parent` exists but is web-shaped.
2. **`POST /mobile/notifications/mark-all-read` updates every notification in the org** (`notifications.isRead` is one shared flag). Any user marking read hides it for everyone. Also `/mobile/notifications` for admin roles returns the whole org feed.
3. **No push notifications:** no device-token storage or sender anywhere in the repo.
4. **Unbounded aggregates:** `/mobile/student` loads all attendance/invoices/timetable/etc.; `/mobile/admin` loads every student, employee, invoice and attendance row of the campus just to count them. Fine for demo data, slow on cellular for a real school.
5. **No offline/caching contract:** no `ETag`/`updatedAt` conventions; the app must cache client-side.
6. Rate limit is 600 req/min per IP (`trust proxy` is on); mobile carrier NAT shares IPs, so watch for 429s.
7. Payment checkout (`/fees/gateway/initiate` → provider) is built around a web modal ([src/components/GatewayCheckoutModal.tsx](../../../src/components/GatewayCheckoutModal.tsx)); its mobile redirect/return flow is unverified.

## Global Constraints

- The mobile app never talks to the database or Firebase Admin; it only uses `/api`.
- Every request carries `Authorization: Bearer <fresh Firebase ID token>`; campus switching uses `x-campus-id`.
- No new permission strings; reuse existing ones from `ALL_PERMISSIONS`.
- Backend tests run with `npm test` (`tsx --test tests/*.test.ts`); typecheck with `npm run lint`.
- Currency is PKR; dates are ISO strings from the API; Urdu/RTL is out of scope for v1.
- Out of scope v1: fee collection by staff, payroll, accounting, inventory, transport, library management, admissions editing, settings.

## Review Focus

- Parent with 2 children: must see both, and never a non-linked student.
- User marks notifications read: other users' unread counts must not change.
- Expired/revoked token mid-session (401): app signs out cleanly, no retry loop.
- Role/campus changed on web while app is open: next bootstrap must reflect it (server context cache is 60 s).
- Payment confirm called twice or app killed mid-payment: invoice must not be double-paid.

---

## Phase 0: Backend preparation

### Task 1: Per-user notification read state

**Files:**
- Modify: `src/db/schema.ts` (new table `notificationReads`: `notificationId`, `profileId`, `readAt`, unique on the pair), new drizzle migration via `npm run db:generate`
- Modify: `src/server/routes/mobile-portal.ts`, `src/server/routes/operations-portals-settings.ts` (`PATCH /communications/notifications/:id/read` currently flips the shared flag)
- Test: `tests/mobile-notifications.test.ts`

**Interfaces:**
- Produces: `/mobile/notifications` items have `isRead` computed for the caller; `POST /mobile/notifications/mark-all-read` only inserts read rows for the caller's visible notifications; new `POST /mobile/notifications/:id/read`. Extract the role-based visibility filter used in the three mobile handlers into `visibleNotificationsFor(ctx, rows)` in `mobile-portal.ts`.

- [ ] **Step 1:** Write failing test `mark-all-read by user A leaves unreadCount unchanged for user B` (two profiles, same org).
- [ ] **Step 2:** Run `npx tsx --test tests/mobile-notifications.test.ts`; expect FAIL.
- [ ] **Step 3:** Add table + migration; implement reads join and `visibleNotificationsFor`; keep the legacy `isRead` column only as a fallback for broadcast display until migrated.
- [ ] **Step 4:** Run the test and `npm test`; expect PASS.
- [ ] **Step 5:** Commit `fix per-user notification read state`.

### Task 2: Parent mobile endpoint

**Files:**
- Modify: `src/server/routes/mobile-portal.ts`
- Test: `tests/mobile-parent.test.ts`

**Interfaces:**
- Produces: `GET /mobile/parent?studentId=` guarded by `parent_portal.view`. Returns `{ portal:'parent', children:[{id, fullName, className, sectionName}], selected: <same shape as /mobile/student payload>, notifications }`. `studentId` must be in `ctx.linkedStudentIds`, else 403; default is the first child.
- Refactor: move the body of `/mobile/student` into `buildStudentPortal(ctx, studentId)` and call it from both routes (do not copy).

- [ ] **Step 1:** Tests: `parent sees all linked children`, `parent requesting a non-linked studentId gets 403`, `student role gets 403 on /mobile/parent`.
- [ ] **Step 2:** Run; expect FAIL (404).
- [ ] **Step 3:** Extract `buildStudentPortal`; add the route.
- [ ] **Step 4:** Run `npm test`; expect PASS, and existing `/mobile/student` behavior unchanged.
- [ ] **Step 5:** Commit `add mobile parent portal endpoint`.

### Task 3: Device tokens and push delivery

**Files:**
- Modify: `src/db/schema.ts` (`deviceTokens`: `profileId`, `token` unique, `platform`, `lastSeenAt`), migration
- Create: `src/server/push.ts` — `sendPushToProfiles(profileIds: string[], payload: {title: string; body: string; data?: Record<string,string>}): Promise<void>` using `firebase-admin/messaging`; deletes tokens FCM reports as unregistered
- Modify: `src/lib/firebase-admin.ts` (export `adminMessaging`), `src/server/routes/mobile-portal.ts` (`POST /mobile/devices`, `DELETE /mobile/devices/:token`), the place notifications are inserted (grep `insert(notifications)`) to call `sendPushToProfiles` after insert
- Test: `tests/push.test.ts` (inject a fake messaging sender)

**Interfaces:**
- Produces: `POST /mobile/devices {token, platform:'ios'|'android'}` upserts for the caller; push failures never fail the originating request.

- [ ] **Step 1:** Tests: `registering the same token twice keeps one row`, `token reassigned to a new profile on re-register`, `unregistered-token error deletes the row`.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Implement `push.ts` with sender injectable for tests; wire registration routes; wire notification insert sites (recipient resolution: `recipientProfileId` if set, else skip push for broadcasts in v1 and note it with a `shortcut:` comment).
- [ ] **Step 4:** Run `npm test`; expect PASS.
- [ ] **Step 5:** Commit `add device tokens and FCM push`.

### Task 4: Bound the aggregates

**Files:**
- Modify: `src/server/routes/mobile-portal.ts`
- Test: `tests/mobile-limits.test.ts`

**Interfaces:**
- `/mobile/admin` KPIs computed with SQL `count`/`sum` instead of loading rows. `/mobile/student` limits `attendanceSummary` rows to the current academic year and `recentRecords` to 20, invoices to current year plus any unpaid, timetable/assignments unchanged. Response shape stays identical (the app is not built yet, but the web does not use these, so no compatibility risk beyond tests).

- [ ] **Step 1:** Test: seed 5k attendance rows; assert `/mobile/admin` KPI values equal the old row-based computation (compute expected in the test).
- [ ] **Step 2:** Run; PASS on values (baseline), then assert query count/ response time under a loose bound.
- [ ] **Step 3:** Replace row loads with aggregate queries.
- [ ] **Step 4:** Run `npm test`; expect PASS.
- [ ] **Step 5:** Commit `aggregate mobile admin kpis in sql`.

---

## Phase 1: App foundation

### Task 5: Expo project, auth, API client

**Files:**
- Create: `mobile/` (Expo app, expo-router), `mobile/src/api/client.ts`, `mobile/src/api/types.ts`, `mobile/src/auth/AuthProvider.tsx`, `mobile/app/(auth)/sign-in.tsx`, `mobile/app/_layout.tsx`
- Config: `mobile/.env` with `EXPO_PUBLIC_API_URL` and Firebase web config (same values as `firebase-applet-config.json`)
- Test: `mobile/src/api/client.test.ts`

**Interfaces:**
- Produces: `api<T>(path: string, init?: {method?, body?, campusId?}): Promise<T>` — attaches fresh `getIdToken()`, `x-campus-id`, throws `ApiError{status, message, requestId}`; on 401 signs out once (no retry loop). `useSession()` returns `{ user, bootstrap, role, signOut }` from `GET /session/bootstrap`. Sign-in: email/password and Google (expo-auth-session → `signInWithCredential`). Persist auth with the firebase RN persistence + `expo-secure-store`.

- [ ] **Step 1:** Tests: `attaches bearer token`, `401 triggers signOut exactly once`, `ApiError carries requestId from X-Request-Id`.
- [ ] **Step 2:** Run `npm test` inside `mobile/` (jest-expo); expect FAIL.
- [ ] **Step 3:** Implement client and provider; role router in `app/_layout.tsx` redirects to `(student)`, `(parent)`, `(teacher)`, `(admin)` groups; unsupported roles see a "use the web portal" screen.
- [ ] **Step 4:** Run tests; run on emulator against local `npm run dev`, sign in with a demo account; expect bootstrap success.
- [ ] **Step 5:** Commit `scaffold expo app with firebase auth`.

### Task 6: Shared shell: query cache, offline, notifications inbox, push registration

**Files:**
- Create: `mobile/src/query/persist.ts`, `mobile/src/features/notifications/*`, `mobile/src/push/register.ts`, `mobile/src/ui/{Screen,Card,KpiCard,EmptyState,ErrorState}.tsx`
- Test: `mobile/src/features/notifications/notifications.test.tsx`

**Interfaces:**
- Consumes: Task 1 and 3 endpoints. Produces: `useNotifications(category)`, `registerForPush()` (asks permission after sign-in, posts native token to `/mobile/devices`, deletes it on sign-out), React Query cache persisted to AsyncStorage so last data shows offline with a "last updated" banner.

- [ ] **Step 1:** Tests: `unread badge decrements after mark read`, `offline shows cached data and banner`.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Implement; tapping a push opens the matching screen using `data.category`.
- [ ] **Step 4:** Run tests; expect PASS. Manually: send a push from backend to a physical device.
- [ ] **Step 5:** Commit `add shared mobile shell and push registration`.

---

## Phase 2: Role apps (each task is independently shippable)

### Task 7: Student and Parent app

**Files:** `mobile/app/(student)/*`, `mobile/app/(parent)/*`, `mobile/src/features/{dashboard,attendance,fees,timetable,homework,results,library}/*`

**Interfaces:** Consumes `GET /mobile/student`, `GET /mobile/parent`, `POST /lms/assignments/:id/submit`, `POST /lms/quizzes/:id/attempt`, `GET /lms/materials/:id/download`. Parent tab bar has a child switcher; all screens take a `studentId`. Student ID card screen renders `student.qrPayload` as QR. Fees screen is read-only in this task (pay button arrives in Task 10).

- [ ] **Step 1:** Component tests: `AttendanceRing shows isLowAttendance warning`, `Fees screen shows overdue badge and late surcharge`, `Parent child switcher refetches with studentId`.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Build tabs: Home, Attendance, Fees, Academics (timetable, homework, results), Inbox.
- [ ] **Step 4:** Run tests; walk through with demo roles `student` and `parent`.
- [ ] **Step 5:** Commit `add student and parent screens`.

### Task 8: Teacher app

**Files:** `mobile/app/(teacher)/*`, `mobile/src/features/teacher/*`

**Interfaces:** Consumes `GET /mobile/teacher`, `GET /attendance/students` (roster), `POST /attendance/students/bulk`, `POST /attendance/leaves`, `PATCH /lms/submissions/:id/grade`, `POST /exams/:id/marks/bulk`. Attendance marking queues writes in an outbox (AsyncStorage) and replays when online; replay must be idempotent per `(sectionId, date)` — verify the bulk endpoint upserts, and if not, add that to Task 4's backend scope before building the outbox.

- [ ] **Step 1:** Tests: `outbox replays attendance in order after reconnect`, `duplicate replay does not double-mark`.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Screens: Today (timetable), Classes → mark attendance, Homework → grade, Leave apply, Inbox.
- [ ] **Step 4:** Run tests; manual run with demo `teacher`.
- [ ] **Step 5:** Commit `add teacher screens`.

### Task 9: Admin / principal approvals and KPIs

**Files:** `mobile/app/(admin)/*`, `mobile/src/features/admin/*`

**Interfaces:** Consumes `GET /mobile/admin`, `POST /governance/approvals/action` (read its body shape in `operations-portals-settings.ts:1254` first), `GET /governance/audit-logs`, campus switcher via `POST /session/switch-campus` + `x-campus-id`. Buttons shown only if `hasPermission` (copy `hasPermission` into `mobile/src/auth/permissions.ts`, same semantics: `*` and `module.*`). Approve/reject require a confirm dialog.

- [ ] **Step 1:** Tests: `accountant sees expenses but not leave approve buttons`, `approve removes the item optimistically and rolls back on 403`.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Screens: KPIs, Approvals (leaves, corrections, expenses, admissions), Overdue fees, Audit log, Campus switcher.
- [ ] **Step 4:** Run tests; manual run with demo `principal` and `accountant`.
- [ ] **Step 5:** Commit `add admin approvals and kpis`.

---

## Phase 3: Payments

### Task 10: Pay fees in app (spike first)

**Files:** `mobile/src/features/fees/Pay*.tsx`; backend only if the spike finds a gap

**Interfaces:** Consumes `POST /fees/gateway/initiate`, `/confirm`, `/fail`, `/1bill-inquiry`; `paymentGateways` flags from the student payload decide which methods show.

- [ ] **Step 1 (spike, timebox 1 day):** Read `fees-accounting-payroll.ts:1276-1700` and `PakistaniGatewayProvider`; decide: in-app browser (`expo-web-browser`) with a deep-link return, or show 1Bill consumer number + challan only. Record decision at the top of this task.
- [ ] **Step 2:** Test: `confirm called twice yields one payment` at the API level (`tests/gateway.test.ts` pattern); add if missing.
- [ ] **Step 3:** Implement chosen flow; always re-fetch invoices after returning to the app, never trust the client for paid state.
- [ ] **Step 4:** Run `npm test` and a sandbox payment end to end.
- [ ] **Step 5:** Commit `add in-app fee payment`.

---

## Phase 4: Release

### Task 11: Builds, store assets, rollout

**Files:** `mobile/app.config.ts`, `mobile/eas.json`, privacy policy and store listing assets

- [ ] **Step 1:** EAS profiles `development`, `preview`, `production`; env per profile points at staging/prod API.
- [ ] **Step 2:** Backend: CORS not needed for native; confirm rate limit (600/min/IP) is raised or keyed per profile for mobile carrier NAT.
- [ ] **Step 3:** Internal test (TestFlight + Play internal) with one real school's teachers, then parents.
- [ ] **Step 4:** Add a minimum-supported-app-version check to `/session/bootstrap` (`minAppVersion`) so old builds can be forced to update after API changes.
- [ ] **Step 5:** Submit to stores. Apple requires an in-app account-deletion path for apps with sign-in; accounts here are admin-created, so document the request flow (link to school admin) in the listing review notes.

## Self-review notes

- Coverage: every gap 1–7 maps to a task (1→T1, 2→T2, 3→T3, 4→T4, 5→T6 persistence, 6→T11, 7→T10).
- Names consistent: `buildStudentPortal`, `visibleNotificationsFor`, `sendPushToProfiles`, `api<T>` are defined once and referenced by later tasks.
- Proportion: plan gives signatures, endpoints and test names; bodies are left to the implementer.
