# TaleemCore test report

22 December 2026 · web portal, mobile app and server · branch `2026-12-22-mobile-logs-tab`

## Result

Web and mobile now work from the same data, and each of the ten school roles can do its own job. All automated checks pass. The app is not ready to take **real online payments**, because no JazzCash, Easypaisa or 1Bill account is connected. Push notices, SMS and the installed Android and iPhone apps still need a test on real services and devices.

| Check | Before | Now |
| --- | --- | --- |
| Server tests | 44: on your database 42 passed and 2 failed; on a new one 24 passed, 1 failed, 19 skipped | 80 of 80 pass, none skipped |
| Mobile tests | 13 pass | 14 of 14 pass |
| Type checks, web and mobile | Pass | Pass |
| Web build and mobile web build | – | Pass |
| Whole-school role tests, first run | 3 of 21 passed (some failures were mistakes in the tests) | 22 of 22 pass |

## How it was tested

- A new school with one test user per role was made in a separate database. Sign-ins were made in a local Firebase emulator, so your real Firebase project was not touched.
- Every role signed in to the web portal and opened every screen and tab it is allowed to see. No request failed and no page showed an error.
- 30 create forms and the main daily actions were submitted through the real web screens.
- Seven roles used the mobile app (run in a browser at phone size). The other three correctly get a "Use the web portal" message.
- The public demo school was opened screen by screen, with no errors.

## Roles

| Role | Web | Mobile | Tested job |
| --- | --- | --- | --- |
| School admin | Yes | Yes | Setup, users, approvals, enrolment, payroll |
| Campus admin | Yes | Yes | Approvals, vouchers |
| Principal | Yes | Yes | Admissions, exams, publishing results, notices |
| Accountant | Yes | Yes | Challans, collecting fees, ledger, petty cash |
| Teacher | Yes | Yes | Register, homework, grading, marks, own leave |
| Parent | Yes | Yes | Attendance, fees, results, homework, notices |
| Student | Yes | Yes | Homework, quiz, results, library, fees |
| HR manager | Yes | No, by design | Staff, attendance, payroll |
| Librarian | Yes | No, by design | Books, issue and return |
| Transport manager | Yes | No, by design | Routes, assigning students |

## Web and mobile in sync

Each of these was done on one side and seen on the other:

- The admin approves a leave on the phone. The web queue drops from 4 to 1 and the web register shows "leave".
- A student sends homework from the phone. The teacher grades it on the phone. The parent and student web portals show 9 out of 10 and the comment.
- A teacher marks a student late on the phone. The parent app shows late the same day. An automated test checks that the office sees it too.
- The accountant collects PKR 6,500 on the web. The parent's balance falls from 16,500 to 10,000, and the accountant, principal and campus admin phones show 6,500 collected.
- The principal publishes results on the web. The parent app shows the result and a notice.
- A user is deactivated on the web. The phone refuses them with a clear message.
- The unread count is the same on the web bell and the mobile badge.

## Main problems fixed

**Money**
- Carrying forward arrears counted the same debt twice. The old challan is now closed, and comes back if the new one is deleted.
- Any challan in a month could block the tuition challan. Now only the same type and month counts as already billed.
- Payroll could run twice for one month. A missing salary was guessed. Paid or rejected vouchers could be reopened.
- Opening two screens at once could make two petty cash accounts.
- A real school could reach the pretend online payment. It is now demo-only.
- "Overdue" is now worked out from the due date, so it is right everywhere.

**Access and privacy**
- A teacher could change registers and marks of other sections.
- Librarians, transport staff and teachers could see a student's fees.
- Parent-only notices could reach students and the other way round.
- A removed user kept access for a short time.

**School work**
- Double clicks could enrol the same applicant twice.
- Promotion could lose a student's place, and results could be published with marks missing.
- Approvals on web and mobile followed different rules. They now use the same code.

**Found only by using the real screens**
- The web marks sheet listed every section, so with the section rule on, a teacher could not save marks at all.
- Mobile approvals said "student leave" without the name.
- Approved leave for future days lowered today's attendance rate.
- "Mark all present" on mobile replaced approved leave.
- A wrong password on mobile said "Check your connection".

## Changes staff will notice

- Teachers can only enter attendance, marks, homework and quizzes for sections assigned to them, or where they are class teacher. **Assign teachers to sections before the update goes live.**
- Date of birth is required when a student is added or enrolled.
- Results cannot be published until every student has marks or is marked absent.
- Empty figures show "—" instead of 0% or 100%.

## Not ready or not tested

**Needed before going live**
1. Online payments need a provider account and its payment confirmation link. Until then families pay at the office or bank.
2. Push notices were not tested on a real phone, and SMS was not tested with a real provider.
3. The mobile app was not tested as an installed Android or iPhone app.
4. Load with many users at once was not tested.
5. After the fix to the web marks sheet, saving marks as a teacher was checked by an automated test but not repeated on screen. The same goes for the shorter section list on the homework form.

**Known limits**
- On Vercel, study materials can only be added as a link, not as a file.
- "Auto-absent cutoff" is a setting that does nothing yet.
- Section size and vehicle capacity are not enforced.
- There is no screen to add a second campus, and each child can have only one parent login.
- Quizzes and study materials are on the web only.
- Staff have no allowance or deduction field, so payslips show basic salary less any advance.
- Salaries and bills can be paid from a bank account that shows zero, because opening balances are not recorded.

**One thing in your own database**
- The demo school in `taleemcore` has duplicate petty cash accounts on two campuses (PKR 25,000 each, no transactions). They were left as they are.

## Try it yourself

Automated tests: run `npm test` in the main folder and in `mobile`. They use their own database, `taleemcore_test`.

To use the test users, open three PowerShell windows in the main folder.

1. Start the test sign-in service:

```powershell
cd tests/emulator; npx firebase-tools@16 emulators:start --only auth --project tenacious-casing-clhpf
```

2. Start the web portal on the test database. For a new database, first run `docker exec taleemcore-pg createdb -U postgres taleemcore_qa`, then `npm run db:migrate` with the same `SQL_DB_NAME`.

```powershell
$env:SQL_DB_NAME='taleemcore_qa'; $env:PORT='3001'; $env:FIREBASE_AUTH_EMULATOR_HOST='127.0.0.1:9099'; $env:VITE_AUTH_EMULATOR='http://127.0.0.1:9099'; npm run dev
```

3. Make a school and one user per role. Use a new last word each time.

```powershell
$env:SQL_DB_NAME='taleemcore_qa'; $env:FIREBASE_AUTH_EMULATOR_HOST='127.0.0.1:9099'; npx tsx scripts/test-school.ts school1
```

Then open http://localhost:3001. The script prints the emails; the shared password is at the top of `scripts/test-school.ts`. The users disappear when the sign-in service stops.

For the mobile app, set `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_AUTH_EMULATOR` to addresses the phone can reach, then run `npx expo start` in `mobile`.
