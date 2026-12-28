# TaleemCore: Step-by-Step Guide, Sign-Up to Daily Use, for Every Role

This guide follows the real flow in the app: from the first sign-up, through school setup and inviting staff, to what each role does every day. It covers the web app and the mobile app.

**Contents**

1. [How the system fits together](#1-how-the-system-fits-together)
2. [Phase A: Owner sign-up and school setup](#2-phase-a-owner-sign-up-and-school-setup)
3. [Phase B: Configure the school (School Admin)](#3-phase-b-configure-the-school-school-admin)
4. [Phase C: Create users and give them access](#4-phase-c-create-users-and-give-them-access)
5. [Phase D: First sign-in for invited users](#5-phase-d-first-sign-in-for-invited-users)
6. [Phase E: Enrol students (the data everything depends on)](#6-phase-e-enrol-students)
7. [Role guides](#7-role-guides)
8. [Mobile app, all roles](#8-mobile-app-all-roles)
9. [Month-end and year-end routine](#9-month-end-and-year-end-routine)
10. [Troubleshooting](#10-troubleshooting)

---

## 1. How the system fits together

**Roles** (11 built in). The `super_admin` role is platform-level and cannot be assigned from Settings.

| Role | What they are for | Web modules they see | Mobile |
|---|---|---|---|
| Super Admin | Platform owner, unrestricted | Everything | Admin tabs |
| School Admin | School owner, all campuses, full access | Everything | Admin tabs |
| Campus Admin | Runs one assigned campus; cannot change settings | Everything except Settings management and the Parent/Student portals | Admin tabs |
| Principal | Academic head; approves leave, marks, admissions | Dashboard, Admissions, Students, Academics, Attendance, Examinations, Timetable, LMS, Comms, Reports, Approvals; view-only Fees, Staff, Library, Transport, Inventory | Admin tabs |
| Accountant | Fees, payroll, expenses, accounting | Dashboard, Students (view), Admissions (view), Fees, Payroll, Accounting, Petty Cash, Inventory (view), Comms (view), Reports | Admin tabs |
| Teacher | Own classes: attendance, marks, homework | Dashboard, Students (view), Academics, Attendance, Examinations (marks), Timetable, LMS, Library (view), Comms (view), Teacher Portal | Teacher tabs |
| HR Manager | Staff, staff attendance, leave, payroll | Dashboard, Staff, Attendance, Payroll, Comms, Reports | none (web only) |
| Librarian | Library catalogue and circulation | Dashboard, Students (view), Staff (view), Library, Comms (view) | none (web only) |
| Transport Manager | Buses, routes, allocations | Dashboard, Students (view), Transport, Comms (view) | none (web only) |
| Parent | Linked children only | Parent Portal, Comms (view) | Parent tabs |
| Student | Own records only | Student Portal, LMS submit, Comms (view) | Student tabs |

**Rules to remember**

- A user only sees a module if their role has its permission. A Settings admin can see the full matrix under Settings, then Roles & Permissions Matrix.
- School Admin and Super Admin see every campus. Everyone else sees only the campuses they are assigned to. Use the campus switcher at the top (or "All Campuses" on the dashboard where allowed).
- Every school is its own tenant. Nobody sees another school's data.
- Money is in PKR. The academic year runs April to March. Weekly timetable is Monday to Saturday.
- Every important action is written to an append-only audit log.

---

## 2. Phase A: Owner sign-up and school setup

Do this once, as the person who will be School Admin.

### A1. Sign up

1. Open the web app. You land on the **Auth screen** with two tabs: **Sign In** and **Create Account (Sign Up)**.
2. Click **Create Account (Sign Up)**.
3. Enter **Full name** (at least 2 characters), **Email**, **Password** (at least 6 characters) and **Confirm password**. The two passwords must match.
4. Click **Create Account**.
   - Prefer Google? Click **Continue with Google** instead and skip to A3 (Google emails are already verified).
5. If the email is already in use you will be told to switch to Sign In.

### A2. Verify your email

1. A **Check your inbox** dialog appears. A verification link was sent to your address.
2. Open the email (check spam), click the link, then return to the app tab. It continues on its own, or press the check button.
3. If nothing arrived, press the resend button (it has a short cooldown). **Sign out** is there if you used the wrong address.

> The server refuses any account with an unverified email, so you cannot skip this step.

### A3. Create your school

1. A new verified account that belongs to no school sees the **Create your school** dialog.
2. Fill in:
   - **School name** (required, at least 3 characters)
   - **Main campus name** (default "Main Campus")
   - **City** (default "Lahore")
   - **Phone** (optional)
3. Click **Create school**. The page reloads.

**What the system creates for you automatically**

- Your school, set to the Standard plan, with PKR currency and an admission-number prefix taken from your school's initials (for example "Times Academy" gives `TA`).
- Your Main Campus, coded like `TA-01`.
- The current academic year (April to March).
- All 11 roles with their permissions.
- Two accounts: a **Cash Counter** and an **Operating Bank A/C**.
- A starter timetable: Periods 1 to 7 from 08:00 with a Recess Break, and Rooms R1 to R6 (capacity 40).
- Fee categories: Monthly Tuition, Computer & Science Lab, School Bus Transport, Examination Fund, Admission Fee.
- Discounts: Sibling Concession (15%) and Merit Scholarship (25%).
- The Pakistan BISE grading scale (A+ down to F).
- Default settings: Monday to Saturday school days, 08:00 to 14:00, 75% low-attendance threshold, 15-minute late grace, fee due on the 10th, PKR 500 late fee after 5 grace days, QR check-in on.
- You become **School Admin**. The school starts empty and only people you add can see it.

You are now inside the app on the **Dashboard**.

### A4. Optional: try the demo first

- On the Auth screen, **View Demo School** opens a read-only guest tour of a sample school (no Portals group).
- A signed-in account sitting in the demo school sees a **Demo Role** switcher at the top. Use it to preview the app as any role (Principal, Teacher, Parent and so on). It is a preview only; nothing you do there changes your real school.
- **Create your school** (top bar) or **Exit demo** leaves the demo.

---

## 3. Phase B: Configure the school (School Admin)

Do these in order. Later steps depend on earlier ones.

### B1. Review school and campuses
1. Go to **Settings & RBAC**, then the **School & Campuses** tab.
2. Check the Organization Profile and the registered campuses. Edit anything wrong.
3. Several branches? Add each campus here.

### B2. Set up academics
Go to **Academics**, then **Classes & Sections** (work top to bottom):

1. **Add Academic Year** if the auto-created year is not the one you want.
2. **Create New Class** (for example Nursery, Class 1 to Class 10).
3. **Add Section** under each class (A, B and so on).
4. **Add Subject** (Maths, English, Urdu, Science and so on).
5. Open **Teacher Allocations** and use **Assign Teacher to Section & Subject** (do this after the teachers exist; see Phase C).
6. Open **Academic Calendar** and **Add Academic Calendar Event** for holidays, exams and terms.
7. **Syllabus Tracker** lets teachers record syllabus coverage per subject.

### B3. Set up the timetable skeleton
1. **Timetable**, then **Periods & Rooms**. Edit the starter periods and rooms to match your real bell schedule and classrooms.
2. Slots are assigned later, once teachers and allocations exist (Section 7.6).

### B4. Set up fees
Go to **Fees & Challans**, then **Fee Structures & Concessions**:

1. Confirm the fee categories and discounts, and edit them if needed.
2. **Create Campus Fee Structure**: pick the class, the fee categories and amounts, then **Save Fee Structure**.
3. Check **Late Fee Automation**: fixed PKR fine or % of balance, grace days, due day.
4. Check **Online Gateways (JazzCash / Easypaisa / 1-Bill)**. These are configuration flags and manual-settlement entries; live online payment needs a gateway callback that is not built yet. Live schools show the 1Bill consumer number.

### B5. Set up attendance rules
1. **Attendance**, then **Configure Portal** (opens the config tab).
2. Set school hours, late grace, half-day cut-off, auto-absent time, low-attendance threshold, QR check-in, and whether to auto-notify parents of absence.

### B6. Set up grading
1. **Examinations**, then **Configured Grading Scales**.
2. Keep the default Pakistan BISE scale, or add or edit a scale. **Quick Starter Presets** helps.

### B7. Operations masters (as needed)
- **Library**: **Catalog New Book**.
- **Transport**: **Add Transport Route**, stops and buses.
- **Inventory**: **Register Inventory Item**.
- **Accounting**: **Add Account** and **Add Vendor**.

### B8. Review the role matrix
**Settings, then Roles & Permissions Matrix.** Confirm each role has the access you expect.

---

## 4. Phase C: Create users and give them access

Only roles with **Manage Settings** (School Admin, Super Admin) can do this.

### C1. Add a user
1. **Settings & RBAC**, then **Users & Access**, then the **Add a user** form.
2. Enter **Full name**, **Email** (this is their sign-in) and pick the **Role**.
3. Tick the **campuses** they may use (a single campus is pre-ticked). Every role except School Admin needs at least one campus.
4. Click **Add user**.
5. The system reports one of three outcomes:
   - **"Copy their temporary password from the list"**: a sign-in was created for them.
   - **"They sign in with their own password, Google, or Create Account"**: no temporary password.
   - **A warning that no temporary password could be made**: ask them to use **Create Account** with that same email.

### C2. Hand over credentials
1. In the users table, find the row. Under the email click **Copy temporary password**.
2. Send the email and temporary password to the user privately.
3. Status shows **Invited** until their first login, then **Active**.

### C3. Link the sign-in to a school record (important for 3 roles)
In the **School record** column pick from the dropdown:

| Role | Link to | Why it matters |
|---|---|---|
| Parent | A child ("Add a child..."). Repeat for each child; siblings are fine. | Parent sees only linked children. |
| Student | The student record ("Link student...") | Student sees only their own records. |
| Teacher / HR / Librarian / Accountant and other staff | The staff member ("Link staff...") | Teachers need this to see their own classes and timetable. |

A record can be linked to only one user. Choose **Unlink** to undo it. Create the student or staff record first (Phase E and Section 7.7).

### C4. Maintain users later
- Change **Role** from the dropdown.
- Tick or untick **Campuses**.
- **Deactivate** blocks sign-in without deleting. **Reactivate** reverses it.
- **Delete** removes access permanently (a confirmation dialog appears).

---

## 5. Phase D: First sign-in for invited users

1. Open the web app (or mobile app, Section 8) and use **Sign In**:
   - Email and password (the temporary password from the admin), or
   - **Continue with Google** with the same email.
2. If you had a temporary password, the **Choose your password** dialog appears. Enter and confirm a new password. You cannot use the app until this is done.
3. You land on the **Dashboard** (or your portal, for parents and students).
4. Forgot your password? On Sign In, enter your email and click the reset link. A reset email is sent.
5. If the account has no school link you will see the **Create your school** dialog. Do not create one by mistake; tell your admin to add you instead.

---

## 6. Phase E: Enrol students

This is the data the rest of the system runs on. Choose a route.

### Route 1: Admissions pipeline (recommended for new intake)
**Admissions**, then **Admissions & Inquiry Pipeline**:

1. **New Inquiry / Application** to open the register form, then **Save Application**.
2. Stages move through: **New**, **Application**, **Documents Required**, **Under Review**, **Approved**, or **Rejected**.
3. Collect the admission fee: **Mark paid**.
4. **Approve** (or **Reject**). Admission approvals appear in the Approvals queue (Section 7.4).
5. On an approved applicant click **Enroll Student**. Choose class and section, then confirm. They become a student with an admission number from your prefix.

### Route 2: Direct admission
**Students**, then **Direct Student Admission**: fill in student and guardian details, class and section, then **Enroll Student**.

### Route 3: Bulk CSV import
**Students**, then **Bulk CSV Student Import**: upload the file, then **Import Students**.

### After enrolment
- Open a student to see tabs: **Overview, Enrollments, Guardians, Attendance, Fees & Ledger, Exam Results, Transport, Library, Documents, Discipline & Lifecycle**.
- **Printable Student ID Card (QR Enabled)** gives a PDF ID card with a QR for kiosk check-in.
- **Edit Student Details** corrects any record.
- Make sure each student has a **guardian** with contact details, so parent linking in C3 works.
- Now create parent and student logins (Phase C) and link them.

---

## 7. Role guides

Each guide gives the first-day setup, the daily routine and periodic tasks.

### 7.1 School Admin (and Super Admin)

Full access to every module and every campus.

**First week**
1. Complete Phases A to E.
2. **Settings, then Users & Access**: add the Principal, Accountant, Teachers, HR, Librarian, Transport Manager. Link each to their record.
3. **Communications**: send a first **Broadcast Announcement**.

**Daily**
1. **Dashboard**: KPIs, attendance and fee summaries. Switch campus or All Campuses.
2. **Audit & Approvals**: clear pending items (Section 7.4).
3. **Reports & Exports** for management numbers.

**Periodic**
- **Settings, then Immutable Audit Logs**: who did what, with before and after snapshots.
- Add campuses, change roles, deactivate leavers.
- Year-end tasks (Section 9).

### 7.2 Campus Admin

Same as School Admin for their assigned campus(es), except no Settings management and no Parent/Student portal.

1. Sign in and pick your campus.
2. Run admissions, students, attendance, fees, staff, transport and inventory for that campus.
3. Raise anything that needs school-wide change (new roles, new campuses) with the School Admin.

### 7.3 Accountant

**Setup**
1. **Fees, then Fee Structures & Concessions** (if the admin has not).
2. **Accounting**: confirm accounts and add vendors.

**Monthly fee cycle**
1. **Fees, then Challan Generator**: open **Configure Fee Challan Batch**.
   - Choose the type (**Monthly Tuition**, Examination Fund, Admission / Registration, Custom Supplementary).
   - Choose the target (**Whole Campus**, **Specific Class**, **Specific Section** or **Single Student**) and the month.
   - Review the **Live Generation Preview** ("Will Generate" and "Already Billed" counts), add **Additional / Custom Line Items** if needed, then generate.
2. Print challans (**Print**), or let parents see them in the portal and app.
3. **Collect payment**: open the challan, then **Collect Fee Payment**. Choose the method (**Cash Counter**, Bank Challan Deposit, Cheque, **JazzCash / Easypaisa (Counter Entry)**, **1-Bill / 1Link (Manual Settlement)**) and enter the amount. A numbered **Official Fee Payment Receipt** is produced.
4. **Payments** shows what was received; **Online Gateway Transactions** shows gateway activity.
5. **Defaulters** lists overdue challans. After the grace days, run **Apply Late Fee Surcharges** (see the **Overdue Challans Surcharge Preview** first).
6. Wrong challan? **Void unpaid challan**.

**Payroll** (Section 7.7, accountants hold payroll manage rights too)

**Expenses and ledger**
1. **Accounting, then Record Expense Voucher**; **Pay Expense** from an account (**Pay From Account**).
2. **Petty Cash & Expenses**: **New Expense Voucher**, then (Approver) **Approve** or **Reject**, then **Disburse**. **Replenish Fund** when petty cash runs low.
3. **Daily Ledger & Export**: **Export Daily Ledger PDF** or **Export Daily CSV** for the day, week or month.
4. Large or flagged expenses may need approval first (Section 7.4).

### 7.4 Principal

The approval authority.

**Daily**
1. **Dashboard**, then **Open Attendance Queue**.
2. **Audit & Approvals**: filter **Pending Action**, **Leaves**, **Attendance / Marks Corrections**, **Expenses**, **Admissions**. Click **Approve** or **Reject** on each. On mobile this is the **Approvals** tab.
3. **Admissions**: review applicants, **Approve** or **Reject**, **Enroll Student**.

**Exams**
1. After teachers enter marks (Section 7.5), open **Examinations**, then **Report Cards**.
2. Add **principal remarks** per student, or use bulk remarks.
3. Click **Publish Report Cards** (rebuild if marks changed). Parents and students can now see them.
4. **Download Official PDF** for printing.

**Periodic**
- Create the term exam (Section 7.5 step 1 if no teacher does it).
- **Timetable** conflict checks; **Reports & Exports**; **Communications** announcements.

### 7.5 Teacher

**Setup (once)**
1. Your admin adds you and links your staff record. Sign in and set your own password.
2. Check **Teacher Portal** (weekly teaching schedule) and **Timetable** to confirm your classes. If empty, tell the admin your **Teacher Allocations** are missing.

**Daily**
1. **Attendance, then Student Roll-Call**: choose class and section and date, then **Mark All Present**, adjust absentees and lates, and **Save Attendance**.
   - On mobile: **Classes** tab, **Take attendance**, **Mark all present**, **Save attendance**.
   - Kiosk route: **Check-In Kiosk (QR / ID)** for scanning student ID card QR codes.
2. **Request correction** if you saved a wrong mark (this goes to the Principal; you cannot silently edit history).
3. **Submit Leave Request** for your own leave (**Attendance, then Staff Attendance**; mobile: **Classes, Apply for leave**).

**Homework and LMS**
1. **LMS & Homework, then Homework, Publish Homework Assignment**: class, subject, due date, instructions, publish.
2. Students submit; open the submission and **Grade Submission**, then **Save Grade**. On mobile: **Classes, Grade homework**.
3. **Study Materials, Upload Study Material** (**Save Resource**).
4. **Quizzes, Create Online Quiz**, then **Publish Quiz**. Results show per attempt.

**Exams**
1. If you hold exam rights, **Examinations, then Create Examination** (name, class, dates) and **Schedule Exam Paper** per subject.
2. **Marks Entry Sheet**: choose exam, subject and section; enter marks; save.
3. The Principal publishes report cards.

### 7.6 Timetable (Principal / Campus Admin / School Admin; teachers view)

1. **Timetable, then Periods & Rooms**: check periods and rooms.
2. **Assign Timetable Slot (Conflict-Checked)**: pick section, subject, teacher, room, day and period. The engine rejects a teacher or room double-booked at the same time.
3. Switch between **Class / Section View** and **Teacher Schedule View**.

### 7.7 HR Manager

**Staff onboarding**
1. **Teachers & Staff, then Onboard Teacher / Staff**: personal details, role, campus, salary. Save, which creates an employee code.
2. Ask the School Admin to create their login and link their record (Phase C).

**Daily**
1. **Attendance, then Staff Attendance**: mark staff present, late, absent or leave. Or staff check in via the QR kiosk.
2. **Leave governance**: approve or reject staff leave requests (also visible in **Audit & Approvals, Leaves**).

**Monthly payroll**
1. **HR & Payroll**: choose the month and click **Run Payroll**. Payroll for all active staff is generated ("Monthly payroll generated!").
2. Review the run; each staff member has a salary line and an **Official Staff Salary Payslip**.
3. Pick the paying account and **Disburse**. The run becomes **disbursed** and is locked.
4. Print or share payslips.

### 7.8 Librarian

1. **Library, then Catalog New Book**: title, author, copies. Repeat or import your catalogue.
2. **Issue Book**: pick a member (student or staff) and book, set the due date.
3. **Return**: find the issue and click **Return**. Overdue fines are calculated.
4. Students see their books under **My Library Books** in their portal.

### 7.9 Transport Manager

1. **Transport, then Add Transport Route** with stops and fee.
2. Add buses and drivers.
3. **Assign Student to Route**: the student's transport fee is billed through the monthly Transport fee category.
4. Review route and driver logs regularly. Students see their route under **Transport**.

### 7.10 Parent / Guardian

**Set-up**
1. Ask the school to add you with the **Parent** role and link your child (or each child). Use the same email.
2. Sign in (web or mobile), set your own password if you got a temporary one.

**Web: Parent Portal**
- Pick the child (if more than one).
- **Fee Challans & Online Payment**: see unpaid, paid and overdue challans; **Pay Online** when available, or pay at the counter and quote the challan number.
- **Published Exam Report Cards & Homework**: results and what is due.
- Attendance, timetable and notices.

**Mobile**: see Section 8.

### 7.11 Student

1. The school adds you as a **Student** and links your record. Sign in and set your password.
2. **Student Portal**:
   - **My Homework & Online Quizzes**: open an assignment and **Submit**; attempt quizzes with **Submit Quiz**.
   - **Class Study Materials**: download material.
   - **Weekly Class Timetable (Mon-Sat)**.
   - **My Library Books**.
   - Fees, attendance and report cards.
3. Check **Notices** for school announcements.

---

## 8. Mobile app, all roles

Available for student, parent, teacher and admin-type roles (Super Admin, School Admin, Campus Admin, Principal, Accountant). HR, Librarian and Transport Manager use the web app.

### 8.1 Install and sign in
1. Install the TaleemCore app (Android build, or Expo Go for testing).
2. Open it, read the intro ("Every school day, in one place") and tap **Continue**.
3. **Sign in** with email and password. There is no Google sign-in on mobile yet.
4. Signed up with Google on the web, or forgot your password? Tap **Forgot or set password**, and follow the reset email.
5. If the app says your email is not verified, verify it first (Phase A2).
6. Allow notifications when asked, so you receive fee, attendance and notice alerts.

### 8.2 Tabs by role

| Tab | Student / Parent | Teacher | Admin roles |
|---|---|---|---|
| Home | Child card, attendance, schedule | Today's classes, **Take attendance** | KPIs, attendance rate, **Needs you today** |
| Attendance | Calendar and rate | | |
| Fees | Challans, **Pay** | | |
| Academics | Results, homework | | |
| Classes | | **Take attendance**, **Grade homework**, **Apply for leave** | |
| Approvals | | | **Approve** or **Reject** leave, corrections, expenses, admissions |
| Logs | | | Activity log |
| Notices | Announcements, unread badge | Same | Same |

### 8.3 Common mobile tasks
- **Pay a fee (parent or student)**: **Fees**, open the invoice, **Pay**, choose the provider (wallet needs a mobile number), **Continue**. Live schools without a gateway callback show the 1Bill consumer number to pay through your bank app instead.
- **View a result**: **Academics**, tap the result.
- **Read a notice**: **Notices**, tap it.
- **Take attendance (teacher)**: **Classes**, choose the section, **Mark all present**, adjust, **Save attendance**, confirm.
- **Approve something (admin)**: **Approvals**, **Approve** or **Reject**, confirm.
- **Profile**: tap your avatar. **Change password** and **Sign out** are there.
- Offline? Writes you make (for example attendance) are queued and sent when you reconnect.

**Not in the mobile app yet**: Google sign-in, teacher exam-mark entry, study-material downloads, live online payments.

---

## 9. Month-end and year-end routine

**Monthly**
1. Accountant: generate next month's challans, then collect and chase defaulters, then run late fees.
2. HR: **Run Payroll**, then **Disburse**.
3. Accountant: export the **Daily Ledger** for the month; reconcile accounts.
4. Principal: clear all pending approvals.
5. Admin: **Reports & Exports** for management.

**Per term**
1. Principal or teacher: **Create Examination**, then **Schedule Exam Paper**.
2. Teachers: enter marks.
3. Principal: remarks, then **Publish Report Cards**, then **Download Official PDF**.

**Year-end**
1. **Academics, Add Academic Year** for the new session (April start).
2. **Students, select students, Promote Selected, Confirm Promotion** into the next class and year.
3. Use **Discipline & Lifecycle** for **Student Transfer / Withdrawal** with **Confirm Lifecycle Action**.
4. Update **Teacher Allocations**, **Fee Structures** and the **Timetable** for the new year.

---

## 10. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| "Verify your email address to continue." | Email not verified | Click the link in the verification email; resend from the dialog. |
| "No school is linked to this account yet." | Signed up directly, never added | Owner: create a school (A3). Staff, parents, students: ask the admin to add you with the same email. |
| "This account already belongs to a school." | Tried to create a second school | One own school per account. Use another email. |
| Forced to "Choose your password" | Temporary password | Set a new password; it is required once. |
| Module missing from the menu | Role lacks that permission | Admin checks Settings, then Roles & Permissions Matrix. |
| Parent or student sees nothing | Sign-in not linked | Admin links the record (Phase C3). |
| Teacher sees no classes | No Teacher Allocation or staff link | Admin: Academics, then Teacher Allocations, and link the staff record. |
| "Account is deactivated" | Admin deactivated the user | Admin: Users & Access, then **Reactivate**. |
| Cannot edit saved attendance | By design, history is protected | Use **Request correction**; the Principal approves. |
| Challan shows "Already Billed" | Already generated for that month and student | Nothing to do, or **Void unpaid challan** then regenerate. |
| Temporary password not shown | The user has already logged in, or none was created | Ask them to use **Forgot or set password**, or **Create Account** with the same email. |
| Mobile build says update required | App version below the server minimum | Install the latest build. |

---

*Notes on this guide.* It was written from the app's source code (role definitions, onboarding, user management, module tabs and mobile screens). Button wording follows the labels in the code. Exact on-screen layout and a few secondary options (for example every filter in Reports) were not walked through in a running app.
