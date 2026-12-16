import { eq } from 'drizzle-orm';
import { db, pool } from '../db/index.ts';
import {
  organizations,
  campuses,
  academicYears,
  roles,
  employees,
  classes,
  sections,
  subjects,
  classSubjects,
  teacherAssignments,
  admissionApplications,
  students,
  guardians,
  studentGuardians,
  studentEnrollments,
  studentAttendance,
  staffAttendance,
  leaveApplications,
  correctionRequests,
  examinations,
  examinationSubjects,
  studentMarks,
  reportCards,
  feeStructures,
  invoices,
  payments,
  accounts,
  vendors,
  expenses,
  payrollRuns,
  payrollItems,
  financialTransactions,
  timetableEntries,
  assignments,
  assignmentSubmissions,
  studyMaterials,
  quizzes,
  quizAttempts,
  libraryBooks,
  bookIssues,
  transportRoutes,
  studentTransportAssignments,
  inventoryItems,
  inventoryTransactions,
  purchaseOrders,
  announcements,
  notifications,
  auditLogs,
} from '../db/schema.ts';
import { DEFAULT_ROLE_DEFINITIONS } from './rbac.ts';

let seedingPromise: Promise<string> | null = null;
let demoOrgIdCache: string | null = null;

export async function ensureDemoSchoolSeeded(): Promise<string> {
  if (demoOrgIdCache) return demoOrgIdCache;
  const [existingDemo] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.isDemo, true))
    .limit(1);

  if (existingDemo) {
    demoOrgIdCache = existingDemo.id;
    return existingDemo.id;
  }

  if (!seedingPromise) {
    seedingPromise = seedUnderLock().then((id) => (demoOrgIdCache = id)).finally(() => {
      seedingPromise = null;
    });
  }

  return seedingPromise;
}

// A Postgres advisory lock (not an in-process flag) so several server instances never seed twice.
async function seedUnderLock(): Promise<string> {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock(727001)');
    return await runDemoSeed(); // re-checks for an existing demo org first
  } finally {
    await client.query('SELECT pg_advisory_unlock(727001)').catch(() => {});
    client.release();
  }
}

async function runDemoSeed(): Promise<string> {
  // Double-check inside lock
  const [existing] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.isDemo, true))
    .limit(1);
  if (existing) return existing.id;

  const feeCategories = [
    { id: 'cat-tuition', name: 'Monthly Tuition Fee', code: 'TUI', isRecurring: true, isActive: true },
    { id: 'cat-comp', name: 'Computer & Science Lab', code: 'LAB', isRecurring: true, isActive: true },
    { id: 'cat-transport', name: 'School Bus Transport', code: 'TRN', isRecurring: true, isActive: true },
    { id: 'cat-exam', name: 'Examination & Paper Fund', code: 'EXM', isRecurring: false, isActive: true },
    { id: 'cat-adm', name: 'Admission & Registration', code: 'ADM', isRecurring: false, isActive: true },
    { id: 'cat-annual', name: 'Annual Resource Charges', code: 'ANN', isRecurring: false, isActive: true },
  ];

  const discounts = [
    { id: 'disc-sibling', name: 'Sibling Concession (15%)', discountScope: 'sibling' as const, calcType: 'percentage' as const, value: 15, isActive: true },
    { id: 'disc-merit', name: 'Merit Scholarship (25%)', discountScope: 'merit' as const, calcType: 'percentage' as const, value: 25, isActive: true },
    { id: 'disc-staff', name: 'Staff Ward Concession (50%)', discountScope: 'staff_ward' as const, calcType: 'percentage' as const, value: 50, isActive: true },
    { id: 'disc-orphan', name: 'Need-Based Fixed Relief', discountScope: 'scholarship' as const, calcType: 'fixed' as const, value: 3000, isActive: true },
  ];

  const gradingScales = [
    {
      id: 'scale-bise',
      name: 'Pakistan BISE / Federal Board Scale',
      isDefault: true,
      rules: [
        { grade: 'A+', minPercentage: 90, maxPercentage: 100, gpaPoint: 4.0, remarks: 'Outstanding' },
        { grade: 'A', minPercentage: 80, maxPercentage: 89.99, gpaPoint: 3.7, remarks: 'Excellent' },
        { grade: 'B', minPercentage: 70, maxPercentage: 79.99, gpaPoint: 3.2, remarks: 'Very Good' },
        { grade: 'C', minPercentage: 60, maxPercentage: 69.99, gpaPoint: 2.7, remarks: 'Good' },
        { grade: 'D', minPercentage: 50, maxPercentage: 59.99, gpaPoint: 2.2, remarks: 'Satisfactory' },
        { grade: 'E', minPercentage: 33, maxPercentage: 49.99, gpaPoint: 1.5, remarks: 'Pass' },
        { grade: 'F', minPercentage: 0, maxPercentage: 32.99, gpaPoint: 0.0, remarks: 'Needs Improvement' },
      ],
    },
  ];

  const [org] = await db
    .insert(organizations)
    .values({
      name: 'Crescent Grammar School',
      slug: 'crescent-grammar-school',
      registrationNo: 'BISE-LHR-48219',
      email: 'info@crescentgrammar.edu.pk',
      phone: '+92 42 35761290',
      address: '42-B Main Boulevard, Gulberg III',
      city: 'Lahore',
      country: 'Pakistan',
      currencyCode: 'PKR',
      admissionPrefix: 'CGS',
      planCode: 'enterprise',
      subscriptionStatus: 'active',
      isDemo: true,
      isActive: true,
      settings: {
        workingDays: [1, 2, 3, 4, 5, 6],
        schoolStartTime: '07:45',
        schoolEndTime: '13:45',
        attendanceLowThreshold: 75,
        feeDueDay: 10,
        lateFeeGraceDays: 5,
        lateFeeType: 'fixed',
        lateFeeValue: 500,
        challanInstructions:
          'Payable at Meezan Bank Ltd (A/C 0214-0104928111) or via 1Link / JazzCash / Easypaisa before the 10th of each month.',
        notificationChannels: { inApp: true, email: true, sms: false, whatsapp: false },
        paymentGateways: { jazzcashConfigured: false, easypaisaConfigured: false, bank1LinkConfigured: false },
      },
      feeCategories,
      discounts,
      gradingScales,
    })
    .returning();

  const defaultPeriods = [
    { id: 'P1', name: 'Period 1', periodOrder: 1, startTime: '08:00', endTime: '08:40', isBreak: false },
    { id: 'P2', name: 'Period 2', periodOrder: 2, startTime: '08:40', endTime: '09:20', isBreak: false },
    { id: 'P3', name: 'Period 3', periodOrder: 3, startTime: '09:20', endTime: '10:00', isBreak: false },
    { id: 'P4', name: 'Period 4', periodOrder: 4, startTime: '10:00', endTime: '10:40', isBreak: false },
    { id: 'BRK', name: 'Recess Break', periodOrder: 5, startTime: '10:40', endTime: '11:05', isBreak: true },
    { id: 'P5', name: 'Period 5', periodOrder: 6, startTime: '11:05', endTime: '11:45', isBreak: false },
    { id: 'P6', name: 'Period 6', periodOrder: 7, startTime: '11:45', endTime: '12:25', isBreak: false },
    { id: 'P7', name: 'Period 7', periodOrder: 8, startTime: '12:25', endTime: '13:05', isBreak: false },
  ];

  const [gulberg, dha] = await db
    .insert(campuses)
    .values([
      {
        organizationId: org.id,
        code: 'CGS-GLB',
        name: 'Gulberg Main Campus',
        address: '42-B Main Boulevard, Gulberg III',
        city: 'Lahore',
        phone: '+92 42 35761290',
        email: 'gulberg@crescentgrammar.edu.pk',
        principalName: 'Prof. Tariq Mahmood',
        isMain: true,
        periods: defaultPeriods,
        classrooms: [
          { id: 'r1', roomCode: 'G-101', name: 'Room G-101 (Nursery)', capacity: 30, isLab: false },
          { id: 'r2', roomCode: 'G-102', name: 'Room G-102 (Prep)', capacity: 30, isLab: false },
          { id: 'r3', roomCode: 'G-103', name: 'Room G-103 (Grade 1)', capacity: 35, isLab: false },
          { id: 'r4', roomCode: 'G-104', name: 'Room G-104 (Grade 3)', capacity: 35, isLab: false },
          { id: 'r5', roomCode: 'G-201', name: 'Room G-201 (Grade 5)', capacity: 35, isLab: false },
          { id: 'r6', roomCode: 'G-202', name: 'Room G-202 (Grade 7)', capacity: 38, isLab: false },
          { id: 'r7', roomCode: 'G-301', name: 'Room G-301 (Grade 9A)', capacity: 40, isLab: false },
          { id: 'r8', roomCode: 'G-302', name: 'Room G-302 (Grade 9B)', capacity: 40, isLab: false },
          { id: 'r9', roomCode: 'G-303', name: 'Room G-303 (Grade 10)', capacity: 40, isLab: false },
          { id: 'r10', roomCode: 'LAB-CS', name: 'Computer Lab I', capacity: 35, isLab: true },
          { id: 'r11', roomCode: 'LAB-SCI', name: 'Combined Science Lab', capacity: 35, isLab: true },
        ],
      },
      {
        organizationId: org.id,
        code: 'CGS-DHA',
        name: 'DHA Phase 6 Campus',
        address: 'Plot 18, Sector K, DHA Phase 6',
        city: 'Lahore',
        phone: '+92 42 37184520',
        email: 'dha@crescentgrammar.edu.pk',
        principalName: 'Mrs. Sadia Javed',
        isMain: false,
        periods: defaultPeriods,
        classrooms: [
          { id: 'd1', roomCode: 'D-101', name: 'Room D-101', capacity: 30, isLab: false },
          { id: 'd2', roomCode: 'D-102', name: 'Room D-102', capacity: 32, isLab: false },
          { id: 'd3', roomCode: 'D-201', name: 'Room D-201', capacity: 35, isLab: false },
          { id: 'd4', roomCode: 'D-202', name: 'Room D-202', capacity: 35, isLab: false },
          { id: 'd5', roomCode: 'D-LAB', name: 'DHA STEM Lab', capacity: 30, isLab: true },
        ],
      },
    ])
    .returning();

  // Academic years
  const [, activeYear] = await db
    .insert(academicYears)
    .values([
      {
        organizationId: org.id,
        name: '2025-2026',
        startDate: '2025-04-01',
        endDate: '2026-03-31',
        isActive: false,
        isArchived: true,
        calendarEvents: [
          { id: 'ev-old-1', title: 'Annual Examinations 2026', eventType: 'exam', startDate: '2026-02-15', endDate: '2026-03-05', isHoliday: false },
        ],
      },
      {
        organizationId: org.id,
        name: '2026-2027',
        startDate: '2026-04-01',
        endDate: '2027-03-31',
        isActive: true,
        isArchived: false,
        calendarEvents: [
          { id: 'ev-1', title: 'New Academic Session Commencement', eventType: 'term_start', startDate: '2026-04-01', endDate: '2026-04-01', isHoliday: false },
          { id: 'ev-2', title: 'Independence Day Ceremony & Holiday', eventType: 'holiday', startDate: '2026-08-14', endDate: '2026-08-14', isHoliday: true },
          { id: 'ev-3', title: 'First Term Examinations', eventType: 'exam', startDate: '2026-10-12', endDate: '2026-10-22', isHoliday: false },
          { id: 'ev-4', title: 'Parent-Teacher Meeting (PTM)', eventType: 'ptm', startDate: '2026-11-07', endDate: '2026-11-07', isHoliday: false },
          { id: 'ev-5', title: 'Quaid-e-Azam Day', eventType: 'holiday', startDate: '2026-12-25', endDate: '2026-12-25', isHoliday: true },
          { id: 'ev-6', title: 'Winter Vacations', eventType: 'holiday', startDate: '2026-12-24', endDate: '2027-01-03', isHoliday: true },
        ],
      },
    ])
    .returning();

  // 11 System Roles
  await db.insert(roles).values(
    DEFAULT_ROLE_DEFINITIONS.map((r) => ({
      organizationId: org.id,
      code: r.code,
      name: r.name,
      description: r.description,
      permissions: r.permissions,
      isSystem: true,
    })),
  );

  // Employees (12 Teachers + 4 Non-teaching Staff)
  const employeeSeed = [
    // Gulberg Teachers (10)
    { campusId: gulberg.id, code: 'EMP-1001', fn: 'Kamran', ln: 'Siddiqui', g: 'male', cnic: '35202-1122334-1', phone: '0300-4112201', qual: 'M.Sc Mathematics', exp: '11.0', dept: 'Mathematics', desig: 'Senior Math Teacher', isTeacher: true, salary: '88000.00' },
    { campusId: gulberg.id, code: 'EMP-1002', fn: 'Ayesha', ln: 'Farooq', g: 'female', cnic: '35202-2233445-2', phone: '0321-4112202', qual: 'M.A English Literature', exp: '8.5', dept: 'Languages', desig: 'English Coordinator', isTeacher: true, salary: '82000.00' },
    { campusId: gulberg.id, code: 'EMP-1003', fn: 'Usman', ln: 'Ghani', g: 'male', cnic: '35201-3344556-3', phone: '0333-4112203', qual: 'M.Phil Physics', exp: '9.0', dept: 'Sciences', desig: 'Physics Lecturer', isTeacher: true, salary: '90000.00' },
    { campusId: gulberg.id, code: 'EMP-1004', fn: 'Hina', ln: 'Batool', g: 'female', cnic: '35202-4455667-4', phone: '0301-4112204', qual: 'BS Computer Science', exp: '6.0', dept: 'Computer Science', desig: 'IT & CS Instructor', isTeacher: true, salary: '76000.00' },
    { campusId: gulberg.id, code: 'EMP-1005', fn: 'Nadia', ln: 'Kausar', g: 'female', cnic: '35202-5566778-5', phone: '0322-4112205', qual: 'M.A Urdu & Islamiat', exp: '10.0', dept: 'Humanities', desig: 'Urdu & Islamiat Teacher', isTeacher: true, salary: '74000.00' },
    { campusId: gulberg.id, code: 'EMP-1006', fn: 'Faisal', ln: 'Mehmood', g: 'male', cnic: '35202-6677889-6', phone: '0345-4112206', qual: 'M.Sc Chemistry', exp: '7.0', dept: 'Sciences', desig: 'Chemistry Teacher', isTeacher: true, salary: '80000.00' },
    { campusId: gulberg.id, code: 'EMP-1007', fn: 'Sana', ln: 'Waqar', g: 'female', cnic: '35202-7788990-7', phone: '0300-4112207', qual: 'B.Ed Montessori', exp: '5.5', dept: 'Early Years', desig: 'Montessori Lead', isTeacher: true, salary: '62000.00' },
    { campusId: gulberg.id, code: 'EMP-1008', fn: 'Zeeshan', ln: 'Haider', g: 'male', cnic: '35202-8899001-8', phone: '0312-4112208', qual: 'M.A Pakistan Studies', exp: '6.5', dept: 'Humanities', desig: 'Pak Studies Teacher', isTeacher: true, salary: '72000.00' },
    { campusId: gulberg.id, code: 'EMP-1009', fn: 'Mariam', ln: 'Jamil', g: 'female', cnic: '35202-9900112-9', phone: '0323-4112209', qual: 'M.Sc Biology', exp: '4.5', dept: 'Sciences', desig: 'General Science Teacher', isTeacher: true, salary: '68000.00' },
    { campusId: gulberg.id, code: 'EMP-1010', fn: 'Amna', ln: 'Raza', g: 'female', cnic: '35202-1011121-0', phone: '0302-4112210', qual: 'B.A B.Ed', exp: '5.0', dept: 'Primary', desig: 'Primary Class Teacher', isTeacher: true, salary: '60000.00' },
    // DHA Teachers (3)
    { campusId: dha.id, code: 'EMP-2001', fn: 'Bilal', ln: 'Qureshi', g: 'male', cnic: '35202-2021223-1', phone: '0300-5112201', qual: 'M.Sc Mathematics', exp: '7.5', dept: 'Mathematics', desig: 'Math Teacher (DHA)', isTeacher: true, salary: '84000.00' },
    { campusId: dha.id, code: 'EMP-2002', fn: 'Farah', ln: 'Naz', g: 'female', cnic: '35202-3031324-2', phone: '0321-5112202', qual: 'M.A English', exp: '6.0', dept: 'Languages', desig: 'English Teacher (DHA)', isTeacher: true, salary: '76000.00' },
    { campusId: dha.id, code: 'EMP-2003', fn: 'Saad', ln: 'Iftikhar', g: 'male', cnic: '35202-4041425-3', phone: '0334-5112203', qual: 'BS CS', exp: '4.0', dept: 'Computer Science', desig: 'Science & CS Teacher (DHA)', isTeacher: true, salary: '72000.00' },
    // Non-teaching Staff (4)
    { campusId: gulberg.id, code: 'EMP-1091', fn: 'Tariq', ln: 'Mahmood', g: 'male', cnic: '35202-9011223-1', phone: '0300-8400101', qual: 'PhD Education', exp: '19.0', dept: 'Administration', desig: 'Campus Principal', isTeacher: false, salary: '165000.00' },
    { campusId: gulberg.id, code: 'EMP-1092', fn: 'Imran', ln: 'Chaudhry', g: 'male', cnic: '35202-9022334-3', phone: '0300-8400102', qual: 'ACCA / MBA Finance', exp: '10.0', dept: 'Finance', desig: 'Senior Accountant', isTeacher: false, salary: '110000.00' },
    { campusId: gulberg.id, code: 'EMP-1093', fn: 'Rabia', ln: 'Aslam', g: 'female', cnic: '35202-9033445-4', phone: '0321-8400103', qual: 'MBA HR', exp: '7.0', dept: 'Human Resources', desig: 'HR Manager', isTeacher: false, salary: '95000.00' },
    { campusId: gulberg.id, code: 'EMP-1094', fn: 'Salman', ln: 'Akhtar', g: 'male', cnic: '35202-9044556-5', phone: '0333-8400104', qual: 'MLIS Library Science', exp: '6.0', dept: 'Library & Operations', desig: 'Chief Librarian', isTeacher: false, salary: '65000.00' },
  ];

  const insertedEmployees = await db
    .insert(employees)
    .values(
      employeeSeed.map((e, i) => ({
        organizationId: org.id,
        campusId: e.campusId,
        employeeCode: e.code,
        firstName: e.fn,
        lastName: e.ln,
        gender: e.g,
        cnic: e.cnic,
        email: `${e.fn.toLowerCase()}.${e.ln.toLowerCase()}@crescentgrammar.edu.pk`,
        phone: e.phone,
        address: 'Lahore, Punjab',
        qualification: e.qual,
        experienceYears: e.exp,
        department: e.dept,
        designation: e.desig,
        isTeacher: e.isTeacher,
        joiningDate: '2022-08-15',
        employmentStatus: 'active',
        basicSalary: e.salary,
        allowances: [
          { name: 'Medical Allowance', amount: 4500 },
          { name: 'Conveyance Allowance', amount: 3500 },
        ],
        deductions: [{ name: 'EOBI / Provident Fund', amount: 1500 }],
        salaryAdvances:
          i === 0
            ? [{ id: 'adv-1', amount: 30000, remaining: 15000, monthlyDeduction: 5000, reason: 'Family medical advance', status: 'active' }]
            : [],
      })),
    )
    .returning();

  const glbTeachers = insertedEmployees.filter((e) => e.campusId === gulberg.id && e.isTeacher);
  const dhaTeachers = insertedEmployees.filter((e) => e.campusId === dha.id && e.isTeacher);

  // Classes (Gulberg & DHA)
  const glbClassesData = [
    { name: 'Nursery', code: 'NUR', order: 1 },
    { name: 'Prep', code: 'PRP', order: 2 },
    { name: 'Grade 1', code: 'G1', order: 3 },
    { name: 'Grade 3', code: 'G3', order: 5 },
    { name: 'Grade 5', code: 'G5', order: 7 },
    { name: 'Grade 7', code: 'G7', order: 9 },
    { name: 'Grade 9', code: 'G9', order: 11 },
    { name: 'Grade 10', code: 'G10', order: 12 },
  ];
  const dhaClassesData = [
    { name: 'Nursery', code: 'NUR', order: 1 },
    { name: 'Grade 1', code: 'G1', order: 3 },
    { name: 'Grade 5', code: 'G5', order: 7 },
    { name: 'Grade 9', code: 'G9', order: 11 },
  ];

  const insertedGlbClasses = await db
    .insert(classes)
    .values(
      glbClassesData.map((c) => ({
        organizationId: org.id,
        campusId: gulberg.id,
        name: c.name,
        code: c.code,
        numericOrder: c.order,
        capacity: 40,
      })),
    )
    .returning();

  const insertedDhaClasses = await db
    .insert(classes)
    .values(
      dhaClassesData.map((c) => ({
        organizationId: org.id,
        campusId: dha.id,
        name: c.name,
        code: c.code,
        numericOrder: c.order,
        capacity: 35,
      })),
    )
    .returning();

  // Sections
  const glbSectionsInput: Array<{ classId: string; name: string; teacherId: string }> = [];
  insertedGlbClasses.forEach((cls, idx) => {
    glbSectionsInput.push({
      classId: cls.id,
      name: 'Section A',
      teacherId: glbTeachers[idx % glbTeachers.length].id,
    });
    if (cls.name === 'Grade 5' || cls.name === 'Grade 9' || cls.name === 'Grade 10') {
      glbSectionsInput.push({
        classId: cls.id,
        name: 'Section B',
        teacherId: glbTeachers[(idx + 3) % glbTeachers.length].id,
      });
    }
  });

  const dhaSectionsInput = insertedDhaClasses.map((cls, idx) => ({
    classId: cls.id,
    name: 'Section A',
    teacherId: dhaTeachers[idx % dhaTeachers.length].id,
  }));

  const insertedGlbSections = await db
    .insert(sections)
    .values(
      glbSectionsInput.map((s) => ({
        organizationId: org.id,
        campusId: gulberg.id,
        classId: s.classId,
        name: s.name,
        capacity: 35,
        classTeacherId: s.teacherId,
      })),
    )
    .returning();

  const insertedDhaSections = await db
    .insert(sections)
    .values(
      dhaSectionsInput.map((s) => ({
        organizationId: org.id,
        campusId: dha.id,
        classId: s.classId,
        name: s.name,
        capacity: 32,
        classTeacherId: s.teacherId,
      })),
    )
    .returning();

  // Subjects
  const insertedSubjects = await db
    .insert(subjects)
    .values([
      { organizationId: org.id, name: 'English', code: 'ENG', subjectType: 'compulsory', defaultMaxMarks: '100.00', defaultPassingMarks: '33.00' },
      { organizationId: org.id, name: 'Urdu', code: 'URD', subjectType: 'compulsory', defaultMaxMarks: '100.00', defaultPassingMarks: '33.00' },
      { organizationId: org.id, name: 'Mathematics', code: 'MTH', subjectType: 'compulsory', defaultMaxMarks: '100.00', defaultPassingMarks: '33.00' },
      { organizationId: org.id, name: 'General Science', code: 'SCI', subjectType: 'compulsory', defaultMaxMarks: '100.00', defaultPassingMarks: '33.00' },
      { organizationId: org.id, name: 'Islamiat', code: 'ISL', subjectType: 'compulsory', defaultMaxMarks: '50.00', defaultPassingMarks: '17.00' },
      { organizationId: org.id, name: 'Pakistan Studies', code: 'PST', subjectType: 'compulsory', defaultMaxMarks: '50.00', defaultPassingMarks: '17.00' },
      { organizationId: org.id, name: 'Computer Science', code: 'CSC', subjectType: 'elective', defaultMaxMarks: '75.00', defaultPassingMarks: '25.00' },
      { organizationId: org.id, name: 'Physics', code: 'PHY', subjectType: 'elective', defaultMaxMarks: '75.00', defaultPassingMarks: '25.00' },
    ])
    .returning();

  const subByCode = Object.fromEntries(insertedSubjects.map((s) => [s.code, s]));

  // Class subjects + syllabus topics
  const classSubjectRows: Array<typeof classSubjects.$inferInsert> = [];
  for (const cls of [...insertedGlbClasses, ...insertedDhaClasses]) {
    const codes =
      cls.numericOrder >= 11
        ? ['ENG', 'URD', 'MTH', 'ISL', 'PST', 'CSC', 'PHY']
        : cls.numericOrder >= 5
          ? ['ENG', 'URD', 'MTH', 'SCI', 'ISL', 'CSC']
          : ['ENG', 'URD', 'MTH', 'SCI'];
    for (const c of codes) {
      const sub = subByCode[c];
      classSubjectRows.push({
        organizationId: org.id,
        classId: cls.id,
        subjectId: sub.id,
        maxMarks: sub.defaultMaxMarks,
        passingMarks: sub.defaultPassingMarks,
        weeklyPeriods: c === 'MTH' || c === 'ENG' ? 6 : 4,
        syllabusTopics: [
          { id: `${cls.code}-${c}-1`, title: `${sub.name}: Unit 1 Foundations`, targetDate: '2026-05-15', status: 'completed' },
          { id: `${cls.code}-${c}-2`, title: `${sub.name}: Unit 2 Core Concepts`, targetDate: '2026-08-30', status: 'completed' },
          { id: `${cls.code}-${c}-3`, title: `${sub.name}: Unit 3 Applied Practice`, targetDate: '2026-11-20', status: 'in_progress' },
          { id: `${cls.code}-${c}-4`, title: `${sub.name}: Unit 4 Term Review`, targetDate: '2027-01-15', status: 'pending' },
        ],
      });
    }
  }
  await db.insert(classSubjects).values(classSubjectRows);

  // Teacher assignments for key sections
  const teacherAllocRows: Array<typeof teacherAssignments.$inferInsert> = [];
  for (const sec of insertedGlbSections) {
    const cls = insertedGlbClasses.find((c) => c.id === sec.classId)!;
    const subAssignments =
      cls.numericOrder >= 11
        ? [
            { sub: subByCode['MTH'].id, teacher: glbTeachers[0].id },
            { sub: subByCode['ENG'].id, teacher: glbTeachers[1].id },
            { sub: subByCode['PHY'].id, teacher: glbTeachers[2].id },
            { sub: subByCode['CSC'].id, teacher: glbTeachers[3].id },
            { sub: subByCode['URD'].id, teacher: glbTeachers[4].id },
            { sub: subByCode['PST'].id, teacher: glbTeachers[7].id },
          ]
        : [
            { sub: subByCode['MTH'].id, teacher: glbTeachers[0].id },
            { sub: subByCode['ENG'].id, teacher: glbTeachers[1].id },
            { sub: subByCode['SCI'].id, teacher: glbTeachers[8].id },
            { sub: subByCode['URD'].id, teacher: glbTeachers[4].id },
          ];
    for (const sa of subAssignments) {
      teacherAllocRows.push({
        organizationId: org.id,
        campusId: gulberg.id,
        academicYearId: activeYear.id,
        teacherId: sa.teacher,
        classId: cls.id,
        sectionId: sec.id,
        subjectId: sa.sub,
      });
    }
  }
  await db.insert(teacherAssignments).values(teacherAllocRows);

  // Guardians & 34 Students (24 Gulberg, 10 DHA)
  const studentProfilesSeed = [
    // First 2 are siblings linked to Guardian 0 (for Parent Portal demo!)
    { campus: gulberg.id, secIdx: 9, adm: 'CGS-26-0001', fn: 'Muhammad Ayaan', ln: 'Khan', g: 'male', dob: '2011-04-12', bform: '35202-4411223-1', gName: 'Tariq Javed Khan', gCnic: '35202-1199887-1', gPhone: '0300-9451101', gOcc: 'Chartered Accountant' },
    { campus: gulberg.id, secIdx: 5, adm: 'CGS-26-0002', fn: 'Zainab', ln: 'Khan', g: 'female', dob: '2015-08-22', bform: '35202-4411224-2', gName: 'Tariq Javed Khan', gCnic: '35202-1199887-1', gPhone: '0300-9451101', gOcc: 'Chartered Accountant', sharedGuardian: true },
    { campus: gulberg.id, secIdx: 9, adm: 'CGS-26-0003', fn: 'Hamza', ln: 'Farooqi', g: 'male', dob: '2011-02-19', bform: '35202-4411225-3', gName: 'Shahid Farooqi', gCnic: '35202-2299887-3', gPhone: '0321-9451102', gOcc: 'Civil Engineer' },
    { campus: gulberg.id, secIdx: 9, adm: 'CGS-26-0004', fn: 'Ayesha', ln: 'Nadeem', g: 'female', dob: '2011-06-05', bform: '35202-4411226-4', gName: 'Nadeem Akram', gCnic: '35202-3399887-5', gPhone: '0333-9451103', gOcc: 'Bank Manager' },
    { campus: gulberg.id, secIdx: 9, adm: 'CGS-26-0005', fn: 'Usman', ln: 'Zafar', g: 'male', dob: '2011-09-14', bform: '35202-4411227-5', gName: 'Zafar Iqbal', gCnic: '35202-4499887-7', gPhone: '0301-9451104', gOcc: 'Textile Exporter' },
    { campus: gulberg.id, secIdx: 9, adm: 'CGS-26-0006', fn: 'Hira', ln: 'Salman', g: 'female', dob: '2011-11-30', bform: '35202-4411228-6', gName: 'Salman Qadir', gCnic: '35202-5599887-9', gPhone: '0345-9451105', gOcc: 'Physician' },
    { campus: gulberg.id, secIdx: 9, adm: 'CGS-26-0007', fn: 'Saad', ln: 'Rizwan', g: 'male', dob: '2011-01-25', bform: '35202-4411229-7', gName: 'Rizwan Butt', gCnic: '35202-6699887-1', gPhone: '0300-9451106', gOcc: 'Business Owner' },
    { campus: gulberg.id, secIdx: 9, adm: 'CGS-26-0008', fn: 'Fatima', ln: 'Asif', g: 'female', dob: '2011-07-08', bform: '35202-4411230-8', gName: 'Asif Mehmood', gCnic: '35202-7799887-2', gPhone: '0322-9451107', gOcc: 'Architect' },
    { campus: gulberg.id, secIdx: 10, adm: 'CGS-26-0009', fn: 'Ibrahim', ln: 'Sohail', g: 'male', dob: '2010-03-11', bform: '35202-4411231-9', gName: 'Sohail Anwar', gCnic: '35202-8899887-3', gPhone: '0312-9451108', gOcc: 'Software Director' },
    { campus: gulberg.id, secIdx: 10, adm: 'CGS-26-0010', fn: 'Eman', ln: 'Waseem', g: 'female', dob: '2010-05-19', bform: '35202-4411232-0', gName: 'Waseem Abbas', gCnic: '35202-9999887-4', gPhone: '0334-9451109', gOcc: 'Advocate High Court' },
    { campus: gulberg.id, secIdx: 10, adm: 'CGS-26-0011', fn: 'Rayyan', ln: 'Sheikh', g: 'male', dob: '2010-08-03', bform: '35202-4411233-1', gName: 'Imran Sheikh', gCnic: '35202-1299887-5', gPhone: '0302-9451110', gOcc: 'Pharmaceutical Distributor' },
    { campus: gulberg.id, secIdx: 10, adm: 'CGS-26-0012', fn: 'Mahnoor', ln: 'Adnan', g: 'female', dob: '2010-12-21', bform: '35202-4411234-2', gName: 'Adnan Malik', gCnic: '35202-1399887-6', gPhone: '0321-9451111', gOcc: 'Professor' },
    { campus: gulberg.id, secIdx: 7, adm: 'CGS-26-0013', fn: 'Daniyal', ln: 'Azhar', g: 'male', dob: '2012-09-09', bform: '35202-4411235-3', gName: 'Azhar Hussain', gCnic: '35202-1499887-7', gPhone: '0300-9451112', gOcc: 'Government Officer' },
    { campus: gulberg.id, secIdx: 7, adm: 'CGS-26-0014', fn: 'Areeba', ln: 'Kamal', g: 'female', dob: '2012-04-17', bform: '35202-4411236-4', gName: 'Kamal Haider', gCnic: '35202-1599887-8', gPhone: '0333-9451113', gOcc: 'Accountant' },
    { campus: gulberg.id, secIdx: 6, adm: 'CGS-26-0015', fn: 'Mustafa', ln: 'Ali', g: 'male', dob: '2013-06-29', bform: '35202-4411237-5', gName: 'Ali Raza', gCnic: '35202-1699887-9', gPhone: '0345-9451114', gOcc: 'Electrical Engineer' },
    { campus: gulberg.id, secIdx: 5, adm: 'CGS-26-0016', fn: 'Alizeh', ln: 'Haq', g: 'female', dob: '2015-03-14', bform: '35202-4411238-6', gName: 'Zia ul Haq', gCnic: '35202-1799887-0', gPhone: '0300-9451115', gOcc: 'Surgeon' },
    { campus: gulberg.id, secIdx: 4, adm: 'CGS-26-0017', fn: 'Huzaifa', ln: 'Rashid', g: 'male', dob: '2016-01-12', bform: '35202-4411239-7', gName: 'Rashid Minhas', gCnic: '35202-1899887-1', gPhone: '0321-9451116', gOcc: 'Retail Entrepreneur' },
    { campus: gulberg.id, secIdx: 4, adm: 'CGS-26-0018', fn: 'Anaya', ln: 'Fawad', g: 'female', dob: '2016-10-05', bform: '35202-4411240-8', gName: 'Fawad Chaudhry', gCnic: '35202-1999887-2', gPhone: '0331-9451117', gOcc: 'Journalist' },
    { campus: gulberg.id, secIdx: 3, adm: 'CGS-26-0019', fn: 'Zayan', ln: 'Kashif', g: 'male', dob: '2017-07-19', bform: '35202-4411241-9', gName: 'Kashif Naeem', gCnic: '35202-2099887-3', gPhone: '0301-9451118', gOcc: 'IT Consultant' },
    { campus: gulberg.id, secIdx: 2, adm: 'CGS-26-0020', fn: 'Inaya', ln: 'Shoaib', g: 'female', dob: '2019-05-23', bform: '35202-4411242-0', gName: 'Shoaib Akhtar', gCnic: '35202-2199887-4', gPhone: '0323-9451119', gOcc: 'Airline Pilot' },
    { campus: gulberg.id, secIdx: 1, adm: 'CGS-26-0021', fn: 'Arham', ln: 'Noman', g: 'male', dob: '2020-02-11', bform: '35202-4411243-1', gName: 'Noman Ejaz', gCnic: '35202-2399887-5', gPhone: '0332-9451120', gOcc: 'Trader' },
    { campus: gulberg.id, secIdx: 0, adm: 'CGS-26-0022', fn: 'Aiza', ln: 'Yousaf', g: 'female', dob: '2021-08-30', bform: '35202-4411244-2', gName: 'Yousaf Raza', gCnic: '35202-2499887-6', gPhone: '0300-9451121', gOcc: 'Pharmacist' },
    { campus: gulberg.id, secIdx: 8, adm: 'CGS-26-0023', fn: 'Taha', ln: 'Junaid', g: 'male', dob: '2011-12-04', bform: '35202-4411245-3', gName: 'Junaid Jamshed', gCnic: '35202-2599887-7', gPhone: '0311-9451122', gOcc: 'Architect' },
    { campus: gulberg.id, secIdx: 8, adm: 'CGS-26-0024', fn: 'Laiba', ln: 'Shahzad', g: 'female', dob: '2011-05-15', bform: '35202-4411246-4', gName: 'Shahzad Roy', gCnic: '35202-2699887-8', gPhone: '0324-9451123', gOcc: 'Banker' },
    // DHA Students (10)
    { campus: dha.id, secIdx: 0, adm: 'CGS-26-0025', fn: 'Mikail', ln: 'Babar', g: 'male', dob: '2021-03-14', bform: '35202-5511247-1', gName: 'Babar Azam', gCnic: '35202-3199887-1', gPhone: '0300-7451101', gOcc: 'Business Executive' },
    { campus: dha.id, secIdx: 0, adm: 'CGS-26-0026', fn: 'Hoorain', ln: 'Saqib', g: 'female', dob: '2021-09-02', bform: '35202-5511248-2', gName: 'Saqib Nisar', gCnic: '35202-3299887-2', gPhone: '0321-7451102', gOcc: 'Corporate Lawyer' },
    { campus: dha.id, secIdx: 1, adm: 'CGS-26-0027', fn: 'Yahya', ln: 'Hassan', g: 'male', dob: '2019-11-18', bform: '35202-5511249-3', gName: 'Hassan Ali', gCnic: '35202-3399887-3', gPhone: '0333-7451103', gOcc: 'Telecom Manager' },
    { campus: dha.id, secIdx: 1, adm: 'CGS-26-0028', fn: 'Mirha', ln: 'Usama', g: 'female', dob: '2019-06-27', bform: '35202-5511250-4', gName: 'Usama Mir', gCnic: '35202-3499887-4', gPhone: '0345-7451104', gOcc: 'Dermatologist' },
    { campus: dha.id, secIdx: 2, adm: 'CGS-26-0029', fn: 'Aarish', ln: 'Talha', g: 'male', dob: '2015-04-06', bform: '35202-5511251-5', gName: 'Talha Anjum', gCnic: '35202-3599887-5', gPhone: '0300-7451105', gOcc: 'Real Estate Developer' },
    { campus: dha.id, secIdx: 2, adm: 'CGS-26-0030', fn: 'Dua', ln: 'Mohsin', g: 'female', dob: '2015-10-12', bform: '35202-5511252-6', gName: 'Mohsin Naqvi', gCnic: '35202-3699887-6', gPhone: '0322-7451106', gOcc: 'Media Producer' },
    { campus: dha.id, secIdx: 2, adm: 'CGS-26-0031', fn: 'Subhan', ln: 'Arslan', g: 'male', dob: '2015-01-30', bform: '35202-5511253-7', gName: 'Arslan Naseer', gCnic: '35202-3799887-7', gPhone: '0312-7451107', gOcc: 'Tech Founder' },
    { campus: dha.id, secIdx: 3, adm: 'CGS-26-0032', fn: 'Rameen', ln: 'Shah', g: 'female', dob: '2011-08-19', bform: '35202-5511254-8', gName: 'Syed Ali Shah', gCnic: '35202-3899887-8', gPhone: '0334-7451108', gOcc: 'Brigadier (Retd)' },
    { campus: dha.id, secIdx: 3, adm: 'CGS-26-0033', fn: 'Zoraiz', ln: 'Aftab', g: 'male', dob: '2011-03-22', bform: '35202-5511255-9', gName: 'Aftab Iqbal', gCnic: '35202-3999887-9', gPhone: '0301-7451109', gOcc: 'Orthopedic Surgeon' },
    { campus: dha.id, secIdx: 3, adm: 'CGS-26-0034', fn: 'Haniya', ln: 'Aamir', g: 'female', dob: '2011-12-09', bform: '35202-5511256-0', gName: 'Aamir Liaquat', gCnic: '35202-4099887-0', gPhone: '0321-7451110', gOcc: 'Investment Banker' },
  ];

  const insertedStudents: Array<typeof students.$inferSelect> = [];
  const insertedEnrollments: Array<typeof studentEnrollments.$inferSelect> = [];
  let primaryDemoGuardianId = '';
  const sectionRollCounter: Record<string, number> = {};

  for (let i = 0; i < studentProfilesSeed.length; i++) {
    const s = studentProfilesSeed[i];
    const sec = s.campus === gulberg.id ? insertedGlbSections[s.secIdx % insertedGlbSections.length] : insertedDhaSections[s.secIdx % insertedDhaSections.length];

    let guardianId = primaryDemoGuardianId;
    if (!s.sharedGuardian || !primaryDemoGuardianId) {
      const [g] = await db
        .insert(guardians)
        .values({
          organizationId: org.id,
          fullName: s.gName,
          fatherName: s.gName,
          cnic: s.gCnic,
          primaryPhone: s.gPhone,
          email: `${s.gName.toLowerCase().replace(/[^a-z]/g, '.')}@gmail.com`,
          occupation: s.gOcc,
          address: s.campus === gulberg.id ? 'Gulberg III, Lahore' : 'DHA Phase 6, Lahore',
        })
        .returning();
      guardianId = g.id;
      if (i === 0) primaryDemoGuardianId = g.id;
    }

    const [st] = await db
      .insert(students)
      .values({
        organizationId: org.id,
        campusId: s.campus,
        admissionNumber: s.adm,
        firstName: s.fn,
        lastName: s.ln,
        gender: s.g,
        dateOfBirth: s.dob,
        bFormNumber: s.bform,
        nationality: 'Pakistani',
        religion: 'Islam',
        bloodGroup: ['A+', 'B+', 'O+', 'AB+'][i % 4],
        admissionDate: '2026-04-01',
        address: s.campus === gulberg.id ? `House ${10 + i}, Block H, Gulberg II` : `House ${20 + i}, Sector K, DHA Phase 6`,
        city: 'Lahore',
        emergencyContact: s.gPhone,
        status: 'active',
        concessionIds: i === 1 ? ['disc-sibling'] : i === 3 ? ['disc-merit'] : [],
        documents: [
          { id: `doc-${i}-1`, type: 'b_form', title: 'NADRA B-Form Copy', uploadedAt: '2026-04-01' },
          { id: `doc-${i}-2`, type: 'birth_cert', title: 'Birth Certificate', uploadedAt: '2026-04-01' },
        ],
      })
      .returning();
    insertedStudents.push(st);

    await db.insert(studentGuardians).values({
      organizationId: org.id,
      studentId: st.id,
      guardianId,
      relationship: 'father',
      isPrimary: true,
      canPickup: true,
      receivesFeeChallan: true,
    });

    sectionRollCounter[sec.id] = (sectionRollCounter[sec.id] || 0) + 1;
    const roll = String(sectionRollCounter[sec.id]).padStart(2, '0');
    const [enr] = await db
      .insert(studentEnrollments)
      .values({
        organizationId: org.id,
        campusId: s.campus,
        studentId: st.id,
        academicYearId: activeYear.id,
        classId: sec.classId,
        sectionId: sec.id,
        rollNumber: roll,
        enrollmentDate: '2026-04-01',
        status: 'active',
        isCurrent: true,
      })
      .returning();
    insertedEnrollments.push(enr);
  }

  // Admissions pipeline (5 entries)
  await db.insert(admissionApplications).values([
    {
      organizationId: org.id,
      campusId: gulberg.id,
      academicYearId: activeYear.id,
      stage: 'inquiry',
      applicationNo: 'ADM-2026-101',
      firstName: 'Zohaib',
      lastName: 'Mansoor',
      gender: 'male',
      dateOfBirth: '2016-05-12',
      targetClassId: insertedGlbClasses[3].id,
      fatherName: 'Mansoor Alam',
      guardianName: 'Mansoor Alam',
      guardianPhone: '0300-4455123',
      guardianEmail: 'mansoor.alam@gmail.com',
      guardianCnic: '35202-6677112-1',
      address: 'Model Town Link Road',
      city: 'Lahore',
      status: 'new',
      admissionFeeAmount: '15000.00',
    },
    {
      organizationId: org.id,
      campusId: gulberg.id,
      academicYearId: activeYear.id,
      stage: 'application',
      applicationNo: 'ADM-2026-102',
      firstName: 'Mehreen',
      lastName: 'Kiani',
      gender: 'female',
      dateOfBirth: '2012-08-19',
      bFormNumber: '35202-8811223-2',
      previousSchool: 'Beaconhouse Garden Town',
      targetClassId: insertedGlbClasses[5].id,
      fatherName: 'Brig. Khalid Kiani',
      guardianName: 'Khalid Kiani',
      guardianPhone: '0321-4455124',
      guardianEmail: 'khalid.kiani@gmail.com',
      guardianCnic: '35202-7788223-3',
      address: 'Cavalry Ground',
      city: 'Lahore',
      status: 'under_review',
      admissionFeePaid: true,
      admissionFeeAmount: '18000.00',
      documents: [{ type: 'b_form', title: 'B-Form Verified', verified: true }],
    },
    {
      organizationId: org.id,
      campusId: gulberg.id,
      academicYearId: activeYear.id,
      stage: 'application',
      applicationNo: 'ADM-2026-103',
      firstName: 'Shaheer',
      lastName: 'Nawaz',
      gender: 'male',
      dateOfBirth: '2011-02-14',
      bFormNumber: '35202-9911224-5',
      previousSchool: 'Lahore Grammar School',
      targetClassId: insertedGlbClasses[6].id,
      fatherName: 'Nawaz Shareef',
      guardianName: 'Nawaz Shareef',
      guardianPhone: '0333-4455125',
      guardianCnic: '35202-8899334-5',
      address: 'Model Town Block B',
      city: 'Lahore',
      status: 'approved',
      admissionFeePaid: true,
      admissionFeeAmount: '20000.00',
      documents: [
        { type: 'b_form', title: 'NADRA B-Form', verified: true },
        { type: 'leaving_cert', title: 'School Leaving Certificate', verified: true },
      ],
    },
    {
      organizationId: org.id,
      campusId: dha.id,
      academicYearId: activeYear.id,
      stage: 'application',
      applicationNo: 'ADM-2026-104',
      firstName: 'Sajal',
      lastName: 'Raza',
      gender: 'female',
      dateOfBirth: '2018-04-04',
      targetClassId: insertedDhaClasses[1].id,
      fatherName: 'Raza Haider',
      guardianName: 'Raza Haider',
      guardianPhone: '0345-4455126',
      address: 'DHA Phase 5, Sector D',
      city: 'Lahore',
      status: 'documents_required',
      admissionFeeAmount: '15000.00',
      reviewRemarks: 'Awaiting previous school progress report & NADRA B-Form.',
    },
    {
      organizationId: org.id,
      campusId: dha.id,
      academicYearId: activeYear.id,
      stage: 'application',
      applicationNo: 'ADM-2026-105',
      firstName: 'Adeel',
      lastName: 'Waqas',
      gender: 'male',
      dateOfBirth: '2011-09-25',
      targetClassId: insertedDhaClasses[3].id,
      fatherName: 'Waqas Ahmad',
      guardianName: 'Waqas Ahmad',
      guardianPhone: '0301-4455127',
      address: 'DHA Phase 6, Sector M',
      city: 'Lahore',
      status: 'approved',
      admissionFeePaid: true,
      admissionFeeAmount: '20000.00',
    },
  ]);

  // Accounts & Vendors
  const [meezanAcc, hblAcc, cashAcc] = await db
    .insert(accounts)
    .values([
      {
        organizationId: org.id,
        campusId: gulberg.id,
        accountName: 'Meezan Bank - Gulberg Main',
        accountType: 'bank',
        bankName: 'Meezan Bank Ltd',
        accountNumber: '0214-0104928111',
        openingBalance: '1850000.00',
        currentBalance: '2485000.00',
      },
      {
        organizationId: org.id,
        campusId: dha.id,
        accountName: 'HBL Collection - DHA Phase 6',
        accountType: 'bank',
        bankName: 'Habib Bank Ltd',
        accountNumber: '1104-7901284401',
        openingBalance: '920000.00',
        currentBalance: '1195000.00',
      },
      {
        organizationId: org.id,
        campusId: gulberg.id,
        accountName: 'Campus Cash & Fee Counter',
        accountType: 'cash',
        openingBalance: '150000.00',
        currentBalance: '245000.00',
      },
    ])
    .returning();

  const [bookVendor, statVendor, utilityVendor] = await db
    .insert(vendors)
    .values([
      { organizationId: org.id, name: 'Allied Book & Curriculum Depot', contactPerson: 'M. Aslam', phone: '042-37221901', email: 'sales@alliedbooks.pk', ntnNumber: '4210192-1', address: 'Urdu Bazar, Lahore' },
      { organizationId: org.id, name: 'Lahore Stationery & IT Supplies', contactPerson: 'Tariq Aziz', phone: '042-35751120', email: 'orders@lahorestationery.pk', ntnNumber: '3118821-5', address: 'Hall Road, Lahore' },
      { organizationId: org.id, name: 'LESCO & SNGPL Utilities', contactPerson: 'Billing Desk', phone: '118', address: 'Lahore' },
    ])
    .returning();

  // Fee Structures
  await db.insert(feeStructures).values([
    {
      organizationId: org.id,
      campusId: gulberg.id,
      academicYearId: activeYear.id,
      name: 'Early Years & Primary Standard Fee (Gulberg)',
      billingFrequency: 'monthly',
      items: [
        { categoryId: 'cat-tuition', categoryName: 'Monthly Tuition Fee', amount: 14500 },
        { categoryId: 'cat-comp', categoryName: 'Computer & Science Lab', amount: 1500 },
      ],
    },
    {
      organizationId: org.id,
      campusId: gulberg.id,
      academicYearId: activeYear.id,
      classId: insertedGlbClasses[6].id,
      name: 'Matriculation (Grade 9-10) Fee (Gulberg)',
      billingFrequency: 'monthly',
      items: [
        { categoryId: 'cat-tuition', categoryName: 'Monthly Tuition Fee', amount: 18500 },
        { categoryId: 'cat-comp', categoryName: 'Computer & Science Lab', amount: 2500 },
      ],
    },
    {
      organizationId: org.id,
      campusId: dha.id,
      academicYearId: activeYear.id,
      name: 'DHA Phase 6 Standard Monthly Fee',
      billingFrequency: 'monthly',
      items: [
        { categoryId: 'cat-tuition', categoryName: 'Monthly Tuition Fee', amount: 19500 },
        { categoryId: 'cat-comp', categoryName: 'Computer & Science Lab', amount: 2000 },
      ],
    },
  ]);

  // Invoices & Payments across 3 billing months (Sep, Oct, Nov 2026)
  const billingMonths = [
    { month: '2026-09-01', issue: '2026-09-01', due: '2026-09-10', code: '202609' },
    { month: '2026-10-01', issue: '2026-10-01', due: '2026-10-10', code: '202610' },
    { month: '2026-11-01', issue: '2026-11-01', due: '2026-11-10', code: '202611' },
  ];

  let invoiceSeq = 1001;
  let receiptSeq = 5001;
  const financeRows: Array<typeof financialTransactions.$inferInsert> = [];

  for (let mIdx = 0; mIdx < billingMonths.length; mIdx++) {
    const bm = billingMonths[mIdx];
    for (let sIdx = 0; sIdx < insertedStudents.length; sIdx++) {
      const st = insertedStudents[sIdx];
      const enr = insertedEnrollments[sIdx];
      const isDha = st.campusId === dha.id;
      const tuition = isDha ? 19500 : 16500;
      const lab = isDha ? 2000 : 1800;
      const subtotal = tuition + lab;
      const discount = st.concessionIds.includes('disc-sibling')
        ? Math.round(tuition * 0.15)
        : st.concessionIds.includes('disc-merit')
          ? Math.round(tuition * 0.25)
          : 0;
      const total = subtotal - discount;

      let status: 'paid' | 'partial' | 'unpaid' | 'overdue' = 'paid';
      let paid = total;
      if (mIdx === 1 && sIdx % 7 === 0) {
        status = 'overdue';
        paid = 0;
      } else if (mIdx === 2) {
        if (sIdx % 4 === 0) {
          status = 'overdue';
          paid = 0;
        } else if (sIdx % 4 === 1) {
          status = 'partial';
          paid = 10000;
        } else if (sIdx % 4 === 2) {
          status = 'unpaid';
          paid = 0;
        }
      }

      const invNo = `CH-${bm.code}-${invoiceSeq++}`;
      const [inv] = await db
        .insert(invoices)
        .values({
          organizationId: org.id,
          campusId: st.campusId,
          academicYearId: activeYear.id,
          studentId: st.id,
          enrollmentId: enr.id,
          invoiceNumber: invNo,
          billingMonth: bm.month,
          issueDate: bm.issue,
          dueDate: bm.due,
          items: [
            { categoryId: 'cat-tuition', description: 'Monthly Tuition Fee', amount: tuition },
            { categoryId: 'cat-comp', description: 'Computer & Science Lab', amount: lab },
          ],
          subtotalAmount: subtotal.toFixed(2),
          discountAmount: discount.toFixed(2),
          lateFineAmount: '0.00',
          totalAmount: total.toFixed(2),
          paidAmount: paid.toFixed(2),
          status,
          paymentInstructions: 'Payable at Meezan Bank / 1Link / JazzCash before 10th.',
        })
        .returning();

      if (paid > 0) {
        const method = ['bank_transfer', 'cash', 'jazzcash', 'easypaisa'][sIdx % 4];
        const rcpt = `RCPT-${bm.code}-${receiptSeq++}`;
        const payRef = `PAY-${invNo}`;
        const [pmt] = await db
          .insert(payments)
          .values({
            organizationId: org.id,
            campusId: st.campusId,
            studentId: st.id,
            invoiceId: inv.id,
            paymentReference: payRef,
            receiptNumber: rcpt,
            idempotencyKey: `seed-${payRef}`,
            paymentMethod: method,
            amount: paid.toFixed(2),
            paymentDate: new Date(`${bm.month.slice(0, 8)}08T10:30:00Z`),
            status: 'verified',
            notes: `Monthly challan settlement (${bm.code})`,
          })
          .returning();

        financeRows.push({
          organizationId: org.id,
          campusId: st.campusId,
          accountId: method === 'cash' ? cashAcc.id : isDha ? hblAcc.id : meezanAcc.id,
          txnType: 'income',
          category: 'Student Fee Collection',
          amount: paid.toFixed(2),
          txnDate: new Date(`${bm.month.slice(0, 8)}08T10:30:00Z`),
          referenceNo: rcpt,
          description: `Fee payment ${invNo} - ${st.firstName} ${st.lastName}`,
          paymentId: pmt.id,
        });
      }
    }
  }

  // Expenses & Financial Transactions
  const seededExpenses = await db
    .insert(expenses)
    .values([
      {
        organizationId: org.id,
        campusId: gulberg.id,
        category: 'Utilities',
        vendorId: utilityVendor.id,
        accountId: meezanAcc.id,
        title: 'LESCO Electricity & Generator Fuel (Oct 2026)',
        amount: '148500.00',
        expenseDate: '2026-10-18',
        status: 'paid',
      },
      {
        organizationId: org.id,
        campusId: gulberg.id,
        category: 'Academic Supplies',
        vendorId: bookVendor.id,
        accountId: meezanAcc.id,
        title: 'Science Lab Apparatus & Examination Answer Sheets',
        amount: '64000.00',
        expenseDate: '2026-10-25',
        status: 'paid',
      },
      {
        organizationId: org.id,
        campusId: dha.id,
        category: 'Facility Maintenance',
        vendorId: statVendor.id,
        accountId: hblAcc.id,
        title: 'DHA Campus Smartboard Projector Servicing',
        amount: '38000.00',
        expenseDate: '2026-11-02',
        status: 'paid',
      },
      {
        organizationId: org.id,
        campusId: gulberg.id,
        category: 'Campus Operations',
        vendorId: statVendor.id,
        title: 'Winter Uniform & ID Card Lanyard Printing',
        amount: '52000.00',
        expenseDate: '2026-11-12',
        status: 'pending',
      },
    ])
    .returning();

  for (const exp of seededExpenses.filter((e) => e.status === 'paid')) {
    financeRows.push({
      organizationId: org.id,
      campusId: exp.campusId,
      accountId: exp.accountId || meezanAcc.id,
      txnType: 'expense',
      category: exp.category,
      amount: exp.amount,
      txnDate: new Date(`${exp.expenseDate}T12:00:00Z`),
      referenceNo: `EXP-${exp.id.slice(0, 6).toUpperCase()}`,
      description: exp.title,
      expenseId: exp.id,
    });
  }

  // Disbursed Payroll Run (Oct 2026 - Gulberg)
  const glbStaff = insertedEmployees.filter((e) => e.campusId === gulberg.id);
  let totalGross = 0;
  let totalDed = 0;
  let totalNet = 0;
  const pItemValues = glbStaff.map((emp) => {
    const basic = Number(emp.basicSalary);
    const allow = emp.allowances.reduce((sum, a) => sum + a.amount, 0);
    const ded = emp.deductions.reduce((sum, d) => sum + d.amount, 0);
    const net = basic + allow - ded;
    totalGross += basic + allow;
    totalDed += ded;
    totalNet += net;
    return { emp, basic, allow, ded, net };
  });

  const [octRun] = await db
    .insert(payrollRuns)
    .values({
      organizationId: org.id,
      campusId: gulberg.id,
      payrollMonth: '2026-10-01',
      status: 'disbursed',
      totalGross: totalGross.toFixed(2),
      totalDeductions: totalDed.toFixed(2),
      totalNet: totalNet.toFixed(2),
      accountId: meezanAcc.id,
    })
    .returning();

  await db.insert(payrollItems).values(
    pItemValues.map((p, idx) => ({
      organizationId: org.id,
      payrollRunId: octRun.id,
      employeeId: p.emp.id,
      basicSalary: p.basic.toFixed(2),
      totalAllowances: p.allow.toFixed(2),
      bonuses: '0.00',
      deductions: p.ded.toFixed(2),
      netSalary: p.net.toFixed(2),
      payslipNo: `PS-202610-${String(idx + 1).padStart(3, '0')}`,
    })),
  );

  financeRows.push({
    organizationId: org.id,
    campusId: gulberg.id,
    accountId: meezanAcc.id,
    txnType: 'payroll',
    category: 'Staff Salaries & Payroll',
    amount: totalNet.toFixed(2),
    txnDate: new Date('2026-10-31T15:00:00Z'),
    referenceNo: 'PAYROLL-2026-10',
    description: 'October 2026 Monthly Payroll Disbursement - Gulberg Campus',
    payrollRunId: octRun.id,
  });

  await db.insert(financialTransactions).values(financeRows);

  // Attendance (Last 5 school days)
  const attDates = ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13'];
  const stuAttRows: Array<typeof studentAttendance.$inferInsert> = [];
  for (let dIdx = 0; dIdx < attDates.length; dIdx++) {
    const dt = attDates[dIdx];
    for (let sIdx = 0; sIdx < insertedStudents.length; sIdx++) {
      const st = insertedStudents[sIdx];
      const enr = insertedEnrollments[sIdx];
      let status = 'present';
      if ((sIdx + dIdx) % 13 === 0) status = 'absent';
      else if ((sIdx + dIdx) % 17 === 0) status = 'late';
      else if ((sIdx + dIdx) % 23 === 0) status = 'leave';
      stuAttRows.push({
        organizationId: org.id,
        campusId: st.campusId,
        academicYearId: activeYear.id,
        enrollmentId: enr.id,
        studentId: st.id,
        classId: enr.classId,
        sectionId: enr.sectionId,
        attendanceDate: dt,
        status,
        source: 'manual',
      });
    }
  }
  await db.insert(studentAttendance).values(stuAttRows);

  const staffAttRows: Array<typeof staffAttendance.$inferInsert> = [];
  for (let dIdx = 0; dIdx < attDates.length; dIdx++) {
    const dt = attDates[dIdx];
    for (let eIdx = 0; eIdx < insertedEmployees.length; eIdx++) {
      const emp = insertedEmployees[eIdx];
      const isLate = (eIdx + dIdx) % 9 === 0;
      staffAttRows.push({
        organizationId: org.id,
        campusId: emp.campusId,
        employeeId: emp.id,
        attendanceDate: dt,
        status: isLate ? 'late' : 'present',
        checkInAt: new Date(`${dt}T${isLate ? '08:12' : '07:38'}:00Z`),
        checkOutAt: new Date(`${dt}T13:55:00Z`),
        lateMinutes: isLate ? 27 : 0,
        source: 'biometric_sync',
      });
    }
  }
  await db.insert(staffAttendance).values(staffAttRows);

  // Leave Applications & Correction Requests
  await db.insert(leaveApplications).values([
    {
      organizationId: org.id,
      campusId: gulberg.id,
      applicantType: 'student',
      studentId: insertedStudents[0].id,
      leaveType: 'medical',
      startDate: '2026-11-14',
      endDate: '2026-11-15',
      reason: 'Seasonal viral fever — medical prescription attached.',
      status: 'pending',
      submittedBy: insertedEmployees[0].id,
    },
    {
      organizationId: org.id,
      campusId: gulberg.id,
      applicantType: 'employee',
      employeeId: glbTeachers[1].id,
      leaveType: 'casual',
      startDate: '2026-11-18',
      endDate: '2026-11-18',
      reason: 'Family commitment in Islamabad.',
      status: 'pending',
      submittedBy: glbTeachers[1].id,
    },
  ]);

  await db.insert(correctionRequests).values([
    {
      organizationId: org.id,
      campusId: gulberg.id,
      correctionType: 'student_attendance',
      targetId: insertedStudents[2].id,
      targetLabel: 'Hamza Farooqi (2026-11-12)',
      previousValue: 'absent',
      requestedValue: 'present',
      reason: 'Student arrived right after morning assembly; biometric card missed scan.',
      status: 'pending',
      requestedBy: glbTeachers[0].id,
    },
  ]);

  // Examinations (1 Published + 1 Marks Entry)
  const [publishedExam, draftExam] = await db
    .insert(examinations)
    .values([
      {
        organizationId: org.id,
        campusId: gulberg.id,
        academicYearId: activeYear.id,
        gradingScaleId: 'scale-bise',
        name: 'First Term Examination 2026-27',
        examType: 'term',
        startDate: '2026-10-12',
        endDate: '2026-10-22',
        status: 'published',
        publishedAt: new Date('2026-10-30T10:00:00Z'),
      },
      {
        organizationId: org.id,
        campusId: gulberg.id,
        academicYearId: activeYear.id,
        gradingScaleId: 'scale-bise',
        name: 'December Mid-Term Assessment 2026',
        examType: 'monthly',
        startDate: '2026-12-08',
        endDate: '2026-12-16',
        status: 'marks_entry',
      },
    ])
    .returning();

  const grade9Class = insertedGlbClasses[6]; // Grade 9
  const grade9ExamSubs = await db
    .insert(examinationSubjects)
    .values([
      { organizationId: org.id, examinationId: publishedExam.id, classId: grade9Class.id, subjectId: subByCode['ENG'].id, totalMarks: '100.00', passingMarks: '33.00', examDate: '2026-10-12', startTime: '09:00', endTime: '12:00', roomName: 'Exam Hall A' },
      { organizationId: org.id, examinationId: publishedExam.id, classId: grade9Class.id, subjectId: subByCode['MTH'].id, totalMarks: '100.00', passingMarks: '33.00', examDate: '2026-10-14', startTime: '09:00', endTime: '12:00', roomName: 'Exam Hall A' },
      { organizationId: org.id, examinationId: publishedExam.id, classId: grade9Class.id, subjectId: subByCode['PHY'].id, totalMarks: '75.00', passingMarks: '25.00', examDate: '2026-10-16', startTime: '09:00', endTime: '11:30', roomName: 'Exam Hall A' },
      { organizationId: org.id, examinationId: publishedExam.id, classId: grade9Class.id, subjectId: subByCode['CSC'].id, totalMarks: '75.00', passingMarks: '25.00', examDate: '2026-10-19', startTime: '09:00', endTime: '11:30', roomName: 'Computer Lab' },
      { organizationId: org.id, examinationId: publishedExam.id, classId: grade9Class.id, subjectId: subByCode['URD'].id, totalMarks: '100.00', passingMarks: '33.00', examDate: '2026-10-21', startTime: '09:00', endTime: '12:00', roomName: 'Exam Hall A' },
    ])
    .returning();

  await db.insert(examinationSubjects).values([
    { organizationId: org.id, examinationId: draftExam.id, classId: grade9Class.id, subjectId: subByCode['MTH'].id, totalMarks: '50.00', passingMarks: '17.00', examDate: '2026-12-08', startTime: '09:00', endTime: '10:30', roomName: 'G-301' },
    { organizationId: org.id, examinationId: draftExam.id, classId: grade9Class.id, subjectId: subByCode['ENG'].id, totalMarks: '50.00', passingMarks: '17.00', examDate: '2026-12-10', startTime: '09:00', endTime: '10:30', roomName: 'G-301' },
  ]);

  const grade9Enrs = insertedEnrollments.filter((e) => e.classId === grade9Class.id);
  const markInserts: Array<typeof studentMarks.$inferInsert> = [];
  const rawReports: Array<{ enr: typeof studentEnrollments.$inferSelect; total: number; obtained: number; breakdown: any[] }> = [];

  for (let idx = 0; idx < grade9Enrs.length; idx++) {
    const enr = grade9Enrs[idx];
    let tot = 0;
    let obt = 0;
    const breakdown: any[] = [];
    for (let sIdx = 0; sIdx < grade9ExamSubs.length; sIdx++) {
      const es = grade9ExamSubs[sIdx];
      const subObj = insertedSubjects.find((s) => s.id === es.subjectId)!;
      const maxM = Number(es.totalMarks);
      const passM = Number(es.passingMarks);
      const scoreRatio = Math.max(0.45, Math.min(0.95, 0.92 - idx * 0.045 - sIdx * 0.015));
      const score = Math.round(maxM * scoreRatio);
      tot += maxM;
      obt += score;
      markInserts.push({
        organizationId: org.id,
        campusId: gulberg.id,
        examinationId: publishedExam.id,
        examinationSubjectId: es.id,
        enrollmentId: enr.id,
        studentId: enr.studentId,
        obtainedMarks: score.toFixed(2),
        isAbsent: false,
        status: 'published',
      });
      const pct = (score / maxM) * 100;
      const grade = pct >= 90 ? 'A+' : pct >= 80 ? 'A' : pct >= 70 ? 'B' : pct >= 60 ? 'C' : pct >= 50 ? 'D' : 'E';
      breakdown.push({
        subjectId: subObj.id,
        subjectName: subObj.name,
        subjectCode: subObj.code,
        totalMarks: maxM,
        passingMarks: passM,
        obtainedMarks: score,
        isAbsent: false,
        grade,
        passed: score >= passM,
      });
    }
    rawReports.push({ enr, total: tot, obtained: obt, breakdown });
  }
  if (markInserts.length > 0) await db.insert(studentMarks).values(markInserts);

  rawReports.sort((a, b) => b.obtained - a.obtained);
  if (rawReports.length > 0) {
    await db.insert(reportCards).values(
      rawReports.map((r, rankIdx) => {
        const pct = Number(((r.obtained / r.total) * 100).toFixed(2));
        const grade = pct >= 90 ? 'A+' : pct >= 80 ? 'A' : pct >= 70 ? 'B' : pct >= 60 ? 'C' : pct >= 50 ? 'D' : 'E';
        return {
          organizationId: org.id,
          campusId: gulberg.id,
          examinationId: publishedExam.id,
          enrollmentId: r.enr.id,
          studentId: r.enr.studentId,
          totalMarks: r.total.toFixed(2),
          obtainedMarks: r.obtained.toFixed(2),
          percentage: pct.toFixed(2),
          grade,
          isPassed: r.breakdown.every((b) => b.passed),
          classPosition: rankIdx + 1,
          sectionPosition: rankIdx + 1,
          teacherRemarks: pct >= 80 ? 'Consistent academic excellence and active participation.' : 'Good effort; focus on regular problem-solving practice.',
          principalRemarks: 'Keep up the dedicated work.',
          subjectBreakdown: r.breakdown,
        };
      }),
    );
  }

  // Conflict-free Timetable for Grade 9 Section A (Gulberg)
  const g9SecA = insertedGlbSections[9];
  const g5SecA = insertedGlbSections[5];
  const ttRows: Array<typeof timetableEntries.$inferInsert> = [];
  const g9Schedule = [
    { period: 'P1', sub: subByCode['MTH'].id, teacher: glbTeachers[0].id, room: 'G-301' },
    { period: 'P2', sub: subByCode['ENG'].id, teacher: glbTeachers[1].id, room: 'G-301' },
    { period: 'P3', sub: subByCode['PHY'].id, teacher: glbTeachers[2].id, room: 'LAB-SCI' },
    { period: 'P4', sub: subByCode['CSC'].id, teacher: glbTeachers[3].id, room: 'LAB-CS' },
    { period: 'P5', sub: subByCode['URD'].id, teacher: glbTeachers[4].id, room: 'G-301' },
    { period: 'P6', sub: subByCode['PST'].id, teacher: glbTeachers[7].id, room: 'G-301' },
  ];
  const g5Schedule = [
    { period: 'P1', sub: subByCode['ENG'].id, teacher: glbTeachers[1].id, room: 'G-201' },
    { period: 'P2', sub: subByCode['MTH'].id, teacher: glbTeachers[0].id, room: 'G-201' },
    { period: 'P3', sub: subByCode['URD'].id, teacher: glbTeachers[4].id, room: 'G-201' },
    { period: 'P4', sub: subByCode['SCI'].id, teacher: glbTeachers[8].id, room: 'G-201' },
  ];
  for (let day = 1; day <= 5; day++) {
    for (const s of g9Schedule) {
      ttRows.push({
        organizationId: org.id,
        campusId: gulberg.id,
        academicYearId: activeYear.id,
        sectionId: g9SecA.id,
        dayOfWeek: day,
        periodCode: s.period,
        subjectId: s.sub,
        teacherId: s.teacher,
        classroomCode: s.room,
      });
    }
    for (const s of g5Schedule) {
      ttRows.push({
        organizationId: org.id,
        campusId: gulberg.id,
        academicYearId: activeYear.id,
        sectionId: g5SecA.id,
        dayOfWeek: day,
        periodCode: s.period,
        subjectId: s.sub,
        teacherId: s.teacher,
        classroomCode: s.room,
      });
    }
  }
  await db.insert(timetableEntries).values(ttRows);

  // LMS Assignments, Materials & Quizzes
  const [hw1, hw2] = await db
    .insert(assignments)
    .values([
      {
        organizationId: org.id,
        campusId: gulberg.id,
        academicYearId: activeYear.id,
        sectionId: g9SecA.id,
        subjectId: subByCode['MTH'].id,
        teacherId: glbTeachers[0].id,
        title: 'Quadratic Equations & Factorization Worksheet 4.2',
        instructions: 'Solve Questions 1 to 12 in your neat notebook showing all intermediate factorization steps.',
        maxMarks: '20.00',
        dueAt: new Date('2026-11-25T17:00:00Z'),
      },
      {
        organizationId: org.id,
        campusId: gulberg.id,
        academicYearId: activeYear.id,
        sectionId: g9SecA.id,
        subjectId: subByCode['PHY'].id,
        teacherId: glbTeachers[2].id,
        title: 'Newton Laws of Motion Lab Numericals',
        instructions: 'Complete numericals 3.1 to 3.8 with SI units.',
        maxMarks: '15.00',
        dueAt: new Date('2026-11-28T17:00:00Z'),
      },
    ])
    .returning();

  await db.insert(assignmentSubmissions).values([
    {
      organizationId: org.id,
      assignmentId: hw1.id,
      studentId: insertedStudents[0].id,
      submissionText: 'Completed all 12 factorization problems and attached working scan.',
      marksAwarded: '18.50',
      teacherFeedback: 'Excellent step-by-step neatness!',
    },
    {
      organizationId: org.id,
      assignmentId: hw2.id,
      studentId: insertedStudents[2].id,
      submissionText: 'Submitted numericals 3.1–3.8 in PDF format.',
    },
  ]);

  await db.insert(studyMaterials).values([
    {
      organizationId: org.id,
      campusId: gulberg.id,
      classId: grade9Class.id,
      subjectId: subByCode['MTH'].id,
      title: 'Chapter 4 Formula Sheet & Solved Past Paper Notes',
      description: 'BISE Lahore past 5 years key algebraic identities.',
      fileUrl: 'https://crescentgrammar.edu.pk/notes/math-ch4.pdf',
      fileType: 'PDF',
    },
    {
      organizationId: org.id,
      campusId: gulberg.id,
      classId: grade9Class.id,
      subjectId: subByCode['CSC'].id,
      title: 'Binary Logic Gates & Truth Tables Slides',
      description: 'Interactive Boolean algebra slide deck.',
      fileUrl: 'https://crescentgrammar.edu.pk/notes/cs-logic-gates.pdf',
      fileType: 'Slides',
    },
  ]);

  const [quiz1] = await db
    .insert(quizzes)
    .values([
      {
        organizationId: org.id,
        campusId: gulberg.id,
        sectionId: g9SecA.id,
        subjectId: subByCode['CSC'].id,
        teacherId: glbTeachers[3].id,
        title: 'Binary Systems & Boolean Logic Quick Quiz',
        timeLimitMinutes: 15,
        questions: [
          {
            id: 'q1',
            questionText: 'What is the decimal equivalent of binary 1011?',
            options: ['9', '11', '13', '15'],
            correctOptionIndex: 1,
            marks: 5,
          },
          {
            id: 'q2',
            questionText: 'Which logic gate outputs 1 only when ALL inputs are 1?',
            options: ['OR', 'XOR', 'AND', 'NOR'],
            correctOptionIndex: 2,
            marks: 5,
          },
          {
            id: 'q3',
            questionText: 'How many bits make 1 Byte?',
            options: ['4', '8', '16', '32'],
            correctOptionIndex: 1,
            marks: 5,
          },
        ],
      },
    ])
    .returning();

  await db.insert(quizAttempts).values({
    organizationId: org.id,
    quizId: quiz1.id,
    studentId: insertedStudents[0].id,
    answers: { q1: 1, q2: 2, q3: 1 },
    score: '15.00',
  });

  // Library Books & Issues
  const seededBooks = await db
    .insert(libraryBooks)
    .values([
      { organizationId: org.id, campusId: gulberg.id, category: 'Mathematics', isbn: '978-0195479121', title: 'New Syllabus Mathematics Book 3 (7th Ed)', author: 'Teh Keng Seng', publisher: 'Oxford University Press', shelfLocation: 'Rack A-04', totalCopies: 18, availableCopies: 16 },
      { organizationId: org.id, campusId: gulberg.id, category: 'Physics', isbn: '978-9690024112', title: 'Physics for Class 9 (PTB Revised)', author: 'Prof. Tahir Hassan', publisher: 'Punjab Textbook Board', shelfLocation: 'Rack B-12', totalCopies: 25, availableCopies: 23 },
      { organizationId: org.id, campusId: gulberg.id, category: 'Urdu Literature', isbn: '978-9694162201', title: 'Kulliyat-e-Iqbal (Annotated Student Edition)', author: 'Allama Muhammad Iqbal', publisher: 'Iqbal Academy Pakistan', shelfLocation: 'Rack C-01', totalCopies: 10, availableCopies: 9 },
      { organizationId: org.id, campusId: gulberg.id, category: 'Computer Science', isbn: '978-1492078005', title: 'Algorithms & Problem Solving for Teens', author: 'Dr. Naveed Malik', publisher: 'TechPress PK', shelfLocation: 'Rack D-08', totalCopies: 12, availableCopies: 12 },
      { organizationId: org.id, campusId: dha.id, category: 'English', isbn: '978-0194420190', title: 'Oxford Advanced Learner Dictionary', author: 'A. S. Hornby', publisher: 'Oxford University Press', shelfLocation: 'DHA-R1', totalCopies: 14, availableCopies: 13 },
    ])
    .returning();

  await db.insert(bookIssues).values([
    {
      organizationId: org.id,
      campusId: gulberg.id,
      bookId: seededBooks[0].id,
      borrowerName: `${insertedStudents[0].firstName} ${insertedStudents[0].lastName}`,
      studentId: insertedStudents[0].id,
      issuedAt: '2026-11-01',
      dueDate: '2026-11-15',
      status: 'issued',
    },
    {
      organizationId: org.id,
      campusId: gulberg.id,
      bookId: seededBooks[2].id,
      borrowerName: `${insertedStudents[3].firstName} ${insertedStudents[3].lastName}`,
      studentId: insertedStudents[3].id,
      issuedAt: '2026-10-15',
      dueDate: '2026-10-29',
      fineAmount: '250.00',
      status: 'overdue',
    },
  ]);

  // Transport Routes & Student Allocations
  const [routeA, routeB] = await db
    .insert(transportRoutes)
    .values([
      {
        organizationId: org.id,
        campusId: gulberg.id,
        name: 'Route 01: Model Town – Garden Town – Gulberg',
        vehicleRegNo: 'LEA-2024-8841',
        vehicleType: 'Toyota Coaster (28-Seater)',
        vehicleCapacity: 28,
        driverName: 'Haji Muhammad Akram',
        driverPhone: '0300-4991102',
        licenseNumber: 'LHR-LTV-882910',
        gpsDeviceId: 'TRK-GLB-01',
        monthlyFee: '5500.00',
        stops: [
          { name: 'Model Town C-Block Gate', pickupTime: '06:55', dropTime: '14:25' },
          { name: 'Barkat Market Stop', pickupTime: '07:10', dropTime: '14:10' },
          { name: 'Kalma Chowk Underpass', pickupTime: '07:22', dropTime: '13:58' },
        ],
        maintenanceLogs: [{ date: '2026-10-12', description: 'Oil & Filter Service + Brake Inspection', cost: 14500 }],
      },
      {
        organizationId: org.id,
        campusId: dha.id,
        name: 'Route 02: DHA Phase 3 – Phase 5 – Phase 6',
        vehicleRegNo: 'LEB-2025-4412',
        vehicleType: 'Hyundai H-100 Van',
        vehicleCapacity: 18,
        driverName: 'Ch. Liaquat Ali',
        driverPhone: '0321-4991109',
        licenseNumber: 'LHR-LTV-771204',
        gpsDeviceId: 'TRK-DHA-02',
        monthlyFee: '6500.00',
        stops: [
          { name: 'DHA Phase 3 Y-Block Commercial', pickupTime: '07:00', dropTime: '14:20' },
          { name: 'Phase 5 Penta Square', pickupTime: '07:15', dropTime: '14:05' },
        ],
        maintenanceLogs: [],
      },
    ])
    .returning();

  await db.insert(studentTransportAssignments).values([
    { organizationId: org.id, studentId: insertedStudents[0].id, academicYearId: activeYear.id, routeId: routeA.id, stopName: 'Model Town C-Block Gate' },
    { organizationId: org.id, studentId: insertedStudents[1].id, academicYearId: activeYear.id, routeId: routeA.id, stopName: 'Model Town C-Block Gate' },
    { organizationId: org.id, studentId: insertedStudents[24].id, academicYearId: activeYear.id, routeId: routeB.id, stopName: 'Phase 5 Penta Square' },
  ]);

  // Inventory Items, Transactions & Purchase Orders
  const [invPaper, invChalk] = await db
    .insert(inventoryItems)
    .values([
      { organizationId: org.id, campusId: gulberg.id, category: 'Stationery', sku: 'SKU-A4-80G', name: 'A4 Printing Paper Ream (80gsm)', unit: 'reams', currentStock: '42.00', minStockLevel: '15.00', isAsset: false },
      { organizationId: org.id, campusId: gulberg.id, category: 'Classroom', sku: 'SKU-MRK-BLK', name: 'Whiteboard Markers Box (12s)', unit: 'boxes', currentStock: '6.00', minStockLevel: '10.00', isAsset: false },
      { organizationId: org.id, campusId: gulberg.id, category: 'IT Assets', sku: 'AST-PRJ-EPS', name: 'Epson Classroom Projector X51', unit: 'units', currentStock: '12.00', minStockLevel: '4.00', isAsset: true },
      { organizationId: org.id, campusId: dha.id, category: 'Science Lab', sku: 'SKU-CHM-KIT', name: 'Titration Glassware Set', unit: 'sets', currentStock: '3.00', minStockLevel: '5.00', isAsset: true },
    ])
    .returning();

  await db.insert(inventoryTransactions).values([
    { organizationId: org.id, campusId: gulberg.id, itemId: invPaper.id, txnType: 'stock_in', quantity: '50.00', balanceAfter: '50.00', remarks: 'Term 1 central procurement' },
    { organizationId: org.id, campusId: gulberg.id, itemId: invPaper.id, txnType: 'stock_out', quantity: '8.00', balanceAfter: '42.00', allocatedTo: 'Examination Cell', remarks: 'First Term paper printing' },
    { organizationId: org.id, campusId: gulberg.id, itemId: invChalk.id, txnType: 'stock_out', quantity: '4.00', balanceAfter: '6.00', allocatedTo: 'Senior Wing Staffroom' },
  ]);

  await db.insert(purchaseOrders).values([
    {
      organizationId: org.id,
      campusId: gulberg.id,
      vendorId: statVendor.id,
      poNumber: 'PO-2026-041',
      title: 'Whiteboard Markers & Exam Stationery Replenishment',
      items: [
        { itemName: 'Whiteboard Markers Box (12s)', quantity: 20, unitPrice: 950 },
        { itemName: 'A4 Printing Paper Ream (80gsm)', quantity: 25, unitPrice: 1450 },
      ],
      totalAmount: '55250.00',
      status: 'approved',
    },
  ]);

  // Announcements, Notifications & Initial Audit Logs
  await db.insert(announcements).values([
    {
      organizationId: org.id,
      campusId: gulberg.id,
      title: 'First Term Result Cards Published & PTM Schedule',
      body: 'Parents and students of Gulberg Campus can now view and print official First Term Report Cards. Parent-Teacher Meeting will be held this Saturday from 09:00 AM to 01:00 PM.',
      targetRoles: ['all'],
    },
    {
      organizationId: org.id,
      title: 'Winter Uniform Transition Notice (Effective Nov 16)',
      body: 'All students across Gulberg and DHA campuses are advised to wear complete winter school uniform starting Monday, November 16.',
      targetRoles: ['parent', 'student', 'teacher'],
    },
  ]);

  await db.insert(notifications).values([
    {
      organizationId: org.id,
      campusId: gulberg.id,
      recipientLabel: 'All Guardians & Students (Grade 9)',
      channel: 'in_app',
      deliveryStatus: 'delivered',
      eventCode: 'EXAM_PUBLISHED',
      title: 'First Term Results Published',
      message: 'Official report cards with class positions are now available in the Parent & Student Portals.',
    },
    {
      organizationId: org.id,
      campusId: gulberg.id,
      recipientLabel: 'Tariq Javed Khan (0300-9451101)',
      channel: 'sms',
      deliveryStatus: 'pending_configuration',
      eventCode: 'FEE_REMINDER',
      title: 'November Fee Challan Due Reminder',
      message: 'SMS gateway adapter queued: connect Pakistani SMS API credentials in Settings to dispatch live SMS alerts.',
    },
  ]);

  await db.insert(auditLogs).values([
    {
      organizationId: org.id,
      campusId: gulberg.id,
      actorName: 'System Bootstrap',
      action: 'SEED_DEMO_SCHOOL',
      module: 'settings',
      tableName: 'organizations',
      recordId: org.id,
      newValues: { name: 'Crescent Grammar School', campuses: 2, students: insertedStudents.length },
    },
    {
      organizationId: org.id,
      campusId: gulberg.id,
      actorName: 'Prof. Tariq Mahmood',
      action: 'PUBLISH_EXAM_RESULTS',
      module: 'examinations',
      tableName: 'examinations',
      recordId: publishedExam.id,
      newValues: { exam: 'First Term Examination 2026-27', reportCards: rawReports.length },
    },
  ]);

  return org.id;
}
