import {
  pgTable,
  uuid,
  text,
  integer,
  numeric,
  boolean,
  date,
  time,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';

// ============================================================================
// SHARED JSONB DOMAIN TYPES
// ============================================================================

export interface SchoolSettingsConfig {
  /** False until the admin finishes the first-login setup; missing on schools that existed before it. */
  setupCompleted?: boolean;
  workingDays: number[];
  schoolStartTime: string;
  schoolEndTime: string;
  attendanceLowThreshold: number;
  lateGraceMinutes?: number;
  halfDayAfterMinutes?: number;
  autoMarkAbsentTime?: string;
  qrCheckInEnabled?: boolean;
  kioskAllowStaffCheckIn?: boolean;
  biometricSyncMode?: 'manual' | 'qr_kiosk' | 'csv_import';
  autoNotifyAbsentParents?: boolean;
  /** Where staff must be to check in, by campus id. `since` is when it was first set. */
  campusLocations?: Record<string, { latitude: number; longitude: number; radius: number; since: string }>;
  feeDueDay: number;
  lateFeeGraceDays: number;
  lateFeeType: 'fixed' | 'percentage';
  lateFeeValue: number;
  autoApplyLateFee?: boolean;
  challanInstructions: string;
  notificationChannels: { inApp: boolean; email: boolean; sms: boolean; whatsapp: boolean };
  paymentGateways: { jazzcashConfigured: boolean; easypaisaConfigured: boolean; bank1LinkConfigured: boolean; saved?: boolean };
}

export interface FeeCategoryConfig {
  id: string;
  name: string;
  code: string;
  isRecurring: boolean;
  isActive: boolean;
}

export interface DiscountConfig {
  id: string;
  name: string;
  discountScope: 'sibling' | 'scholarship' | 'staff_ward' | 'merit' | 'custom';
  calcType: 'fixed' | 'percentage';
  value: number;
  isActive: boolean;
}

export interface GradingRuleItem {
  grade: string;
  minPercentage: number;
  maxPercentage: number;
  gpaPoint: number;
  remarks: string;
}

export interface GradingScaleConfig {
  id: string;
  name: string;
  isDefault: boolean;
  rules: GradingRuleItem[];
}

export interface PeriodConfig {
  id: string;
  name: string;
  periodOrder: number;
  startTime: string;
  endTime: string;
  isBreak: boolean;
}

export interface ClassroomConfig {
  id: string;
  roomCode: string;
  name: string;
  capacity: number;
  isLab: boolean;
}

export interface CalendarEventItem {
  id: string;
  title: string;
  eventType: 'term_start' | 'term_end' | 'exam' | 'holiday' | 'event' | 'ptm';
  startDate: string;
  endDate: string;
  isHoliday: boolean;
  description?: string;
}

export interface SyllabusTopicItem {
  id: string;
  title: string;
  targetDate?: string;
  status: 'pending' | 'in_progress' | 'completed';
}

export interface ReportCardSubjectItem {
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  totalMarks: number;
  passingMarks: number;
  obtainedMarks: number | null;
  isAbsent: boolean;
  grade: string;
  passed: boolean;
}

export interface QuizQuestionItem {
  id: string;
  questionText: string;
  options: string[];
  correctOptionIndex: number;
  marks: number;
}

// ============================================================================
// A. ORGANIZATIONS, SAAS PLANS, CAMPUSES & ACADEMIC YEARS
// ============================================================================

export const organizations = pgTable('organizations', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  registrationNo: text('registration_no'),
  logoUrl: text('logo_url'),
  email: text('email'),
  phone: text('phone'),
  address: text('address'),
  city: text('city'),
  country: text('country').notNull().default('Pakistan'),
  currencyCode: text('currency_code').notNull().default('PKR'),
  admissionPrefix: text('admission_prefix').notNull().default('CGS'),
  planCode: text('plan_code').notNull().default('enterprise'),
  subscriptionStatus: text('subscription_status').notNull().default('active'),
  planLimits: jsonb('plan_limits').$type<{ maxCampuses: number; maxStudents: number; maxUsers: number }>().notNull().default({ maxCampuses: 10, maxStudents: 5000, maxUsers: 500 }),
  settings: jsonb('settings').$type<SchoolSettingsConfig>().notNull(),
  feeCategories: jsonb('fee_categories').$type<FeeCategoryConfig[]>().notNull().default([]),
  discounts: jsonb('discounts').$type<DiscountConfig[]>().notNull().default([]),
  gradingScales: jsonb('grading_scales').$type<GradingScaleConfig[]>().notNull().default([]),
  isDemo: boolean('is_demo').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const campuses = pgTable(
  'campuses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'restrict' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    address: text('address'),
    city: text('city'),
    phone: text('phone'),
    email: text('email'),
    principalName: text('principal_name'),
    periods: jsonb('periods').$type<PeriodConfig[]>().notNull().default([]),
    classrooms: jsonb('classrooms').$type<ClassroomConfig[]>().notNull().default([]),
    isMain: boolean('is_main').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('uq_campuses_org_code').on(t.organizationId, t.code)],
);

export const academicYears = pgTable('academic_years', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'restrict' }),
  name: text('name').notNull(),
  startDate: date('start_date').notNull(),
  endDate: date('end_date').notNull(),
  calendarEvents: jsonb('calendar_events').$type<CalendarEventItem[]>().notNull().default([]),
  isActive: boolean('is_active').notNull().default(false),
  isArchived: boolean('is_archived').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// ============================================================================
// B. AUTHENTICATION & RBAC
// ============================================================================

export const profiles = pgTable('profiles', {
  id: uuid('id').defaultRandom().primaryKey(),
  firebaseUid: text('firebase_uid').unique(),
  organizationId: uuid('organization_id').references(() => organizations.id, { onDelete: 'restrict' }),
  fullName: text('full_name').notNull(),
  email: text('email').notNull().unique(),
  phone: text('phone'),
  avatarUrl: text('avatar_url'),
  isSuperAdmin: boolean('is_super_admin').notNull().default(false),
  activeDemoRole: text('active_demo_role'),
  activeCampusId: uuid('active_campus_id'),
  campusAccessIds: jsonb('campus_access_ids').$type<string[]>().notNull().default([]),
  isActive: boolean('is_active').notNull().default(true),
  mustChangePassword: boolean('must_change_password').notNull().default(false),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  /** When an admin last reset the password to the temporary one; lets us tell that apart from the person changing it. */
  tempPasswordAt: timestamp('temp_password_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const roles = pgTable('roles', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id'),
  code: text('code').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  permissions: jsonb('permissions').$type<string[]>().notNull().default([]),
  isSystem: boolean('is_system').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const userRoles = pgTable('user_roles', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').notNull().references(() => profiles.id, { onDelete: 'cascade' }),
  roleId: uuid('role_id').notNull().references(() => roles.id, { onDelete: 'restrict' }),
  organizationId: uuid('organization_id'),
  campusId: uuid('campus_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// ============================================================================
// C. TEACHERS, STAFF & HR
// ============================================================================

export const employees = pgTable(
  'employees',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    campusId: uuid('campus_id').notNull().references(() => campuses.id, { onDelete: 'restrict' }),
    profileId: uuid('profile_id').references(() => profiles.id, { onDelete: 'set null' }),
    employeeCode: text('employee_code').notNull(),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    gender: text('gender').notNull(),
    dateOfBirth: date('date_of_birth'),
    cnic: text('cnic'),
    email: text('email'),
    phone: text('phone').notNull(),
    address: text('address'),
    qualification: text('qualification'),
    experienceYears: numeric('experience_years', { precision: 4, scale: 1 }).default('0.0'),
    department: text('department').notNull(),
    designation: text('designation').notNull(),
    isTeacher: boolean('is_teacher').notNull().default(false),
    joiningDate: date('joining_date').notNull(),
    employmentStatus: text('employment_status').notNull().default('active'),
    basicSalary: numeric('basic_salary', { precision: 12, scale: 2 }).notNull().default('0.00'),
    allowances: jsonb('allowances').$type<Array<{ name: string; amount: number }>>().notNull().default([]),
    deductions: jsonb('deductions').$type<Array<{ name: string; amount: number }>>().notNull().default([]),
    // Unused: nothing creates or deducts advances. Kept so no data is dropped.
    salaryAdvances: jsonb('salary_advances').$type<Array<{ id: string; amount: number; remaining: number; monthlyDeduction: number; reason: string; status: string }>>().notNull().default([]),
    documents: jsonb('documents').$type<Array<{ title: string; type: string; uploadedAt: string }>>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('uq_employees_org_code').on(t.organizationId, t.employeeCode),
    index('idx_employees_org_campus').on(t.organizationId, t.campusId),
  ],
);

// ============================================================================
// D. ACADEMICS & CURRICULUM
// ============================================================================

export const classes = pgTable(
  'classes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    campusId: uuid('campus_id').notNull().references(() => campuses.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    code: text('code'),
    numericOrder: integer('numeric_order').notNull().default(1),
    capacity: integer('capacity').notNull().default(40),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('uq_classes_campus_name').on(t.campusId, t.name)],
);

export const sections = pgTable(
  'sections',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    campusId: uuid('campus_id').notNull(),
    classId: uuid('class_id').notNull().references(() => classes.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    capacity: integer('capacity').notNull().default(35),
    classTeacherId: uuid('class_teacher_id'),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [uniqueIndex('uq_sections_class_name').on(t.classId, t.name)],
);

export const subjects = pgTable(
  'subjects',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    name: text('name').notNull(),
    code: text('code').notNull(),
    subjectType: text('subject_type').notNull().default('compulsory'),
    defaultMaxMarks: numeric('default_max_marks', { precision: 6, scale: 2 }).notNull().default('100.00'),
    defaultPassingMarks: numeric('default_passing_marks', { precision: 6, scale: 2 }).notNull().default('33.00'),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [uniqueIndex('uq_subjects_org_code').on(t.organizationId, t.code)],
);

export const classSubjects = pgTable(
  'class_subjects',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    classId: uuid('class_id').notNull().references(() => classes.id, { onDelete: 'cascade' }),
    subjectId: uuid('subject_id').notNull().references(() => subjects.id, { onDelete: 'restrict' }),
    maxMarks: numeric('max_marks', { precision: 6, scale: 2 }).notNull().default('100.00'),
    passingMarks: numeric('passing_marks', { precision: 6, scale: 2 }).notNull().default('33.00'),
    weeklyPeriods: integer('weekly_periods').notNull().default(5),
    syllabusTopics: jsonb('syllabus_topics').$type<SyllabusTopicItem[]>().notNull().default([]),
  },
  (t) => [uniqueIndex('uq_class_subject').on(t.classId, t.subjectId)],
);

export const teacherAssignments = pgTable(
  'teacher_assignments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    campusId: uuid('campus_id').notNull(),
    academicYearId: uuid('academic_year_id').notNull(),
    teacherId: uuid('teacher_id').notNull().references(() => employees.id, { onDelete: 'cascade' }),
    classId: uuid('class_id').notNull(),
    sectionId: uuid('section_id').notNull().references(() => sections.id, { onDelete: 'cascade' }),
    subjectId: uuid('subject_id').notNull().references(() => subjects.id, { onDelete: 'restrict' }),
  },
  (t) => [uniqueIndex('uq_teacher_alloc').on(t.academicYearId, t.sectionId, t.subjectId, t.teacherId)],
);

// ============================================================================
// E. ADMISSIONS, STUDENTS, GUARDIANS & ENROLLMENTS
// ============================================================================

export const admissionApplications = pgTable(
  'admission_applications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    campusId: uuid('campus_id').notNull(),
    academicYearId: uuid('academic_year_id').notNull(),
    stage: text('stage').notNull().default('application'), // inquiry | application
    applicationNo: text('application_no').notNull(),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    gender: text('gender').notNull(),
    dateOfBirth: date('date_of_birth').notNull(),
    bFormNumber: text('b_form_number'),
    previousSchool: text('previous_school'),
    targetClassId: uuid('target_class_id').notNull().references(() => classes.id),
    fatherName: text('father_name').notNull(),
    motherName: text('mother_name'),
    guardianName: text('guardian_name').notNull(),
    guardianPhone: text('guardian_phone').notNull(),
    guardianEmail: text('guardian_email'),
    guardianCnic: text('guardian_cnic'),
    address: text('address').notNull(),
    city: text('city').notNull(),
    status: text('status').notNull().default('new'), // new | under_review | documents_required | approved | rejected | enrolled
    admissionFeePaid: boolean('admission_fee_paid').notNull().default(false),
    admissionFeeAmount: numeric('admission_fee_amount', { precision: 12, scale: 2 }).default('0.00'),
    documents: jsonb('documents').$type<Array<{ type: string; title: string; verified: boolean }>>().notNull().default([]),
    statusLogs: jsonb('status_logs').$type<Array<{ from: string | null; to: string; by: string; at: string; remarks?: string }>>().notNull().default([]),
    reviewRemarks: text('review_remarks'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('uq_adm_org_app_no').on(t.organizationId, t.applicationNo)],
);

export const students = pgTable(
  'students',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    campusId: uuid('campus_id').notNull().references(() => campuses.id, { onDelete: 'restrict' }),
    profileId: uuid('profile_id').references(() => profiles.id, { onDelete: 'set null' }),
    admissionApplicationId: uuid('admission_application_id'),
    admissionNumber: text('admission_number').notNull(),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    gender: text('gender').notNull(),
    dateOfBirth: date('date_of_birth').notNull(),
    bFormNumber: text('b_form_number'),
    nationality: text('nationality').notNull().default('Pakistani'),
    religion: text('religion'),
    bloodGroup: text('blood_group'),
    photoUrl: text('photo_url'),
    previousSchool: text('previous_school'),
    admissionDate: date('admission_date').notNull(),
    address: text('address').notNull(),
    city: text('city').notNull(),
    emergencyContact: text('emergency_contact').notNull(),
    status: text('status').notNull().default('active'), // active | transferred | withdrawn | graduated | archived
    concessionIds: jsonb('concession_ids').$type<string[]>().notNull().default([]),
    documents: jsonb('documents').$type<Array<{ id: string; type: string; title: string; uploadedAt: string }>>().notNull().default([]),
    disciplinaryRecords: jsonb('disciplinary_records').$type<Array<{ id: string; date: string; severity: string; title: string; action: string }>>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('uq_students_org_adm').on(t.organizationId, t.admissionNumber),
    index('idx_students_org_campus').on(t.organizationId, t.campusId, t.status),
  ],
);

export const guardians = pgTable('guardians', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  profileId: uuid('profile_id').references(() => profiles.id, { onDelete: 'set null' }),
  fullName: text('full_name').notNull(),
  fatherName: text('father_name'),
  motherName: text('mother_name'),
  cnic: text('cnic'),
  primaryPhone: text('primary_phone').notNull(),
  secondaryPhone: text('secondary_phone'),
  email: text('email'),
  occupation: text('occupation'),
  address: text('address'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const studentGuardians = pgTable(
  'student_guardians',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    studentId: uuid('student_id').notNull().references(() => students.id, { onDelete: 'cascade' }),
    guardianId: uuid('guardian_id').notNull().references(() => guardians.id, { onDelete: 'cascade' }),
    relationship: text('relationship').notNull(),
    isPrimary: boolean('is_primary').notNull().default(false),
    canPickup: boolean('can_pickup').notNull().default(true),
    receivesFeeChallan: boolean('receives_fee_challan').notNull().default(true),
  },
  (t) => [uniqueIndex('uq_student_guardian').on(t.studentId, t.guardianId)],
);

export const studentEnrollments = pgTable(
  'student_enrollments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    campusId: uuid('campus_id').notNull(),
    studentId: uuid('student_id').notNull().references(() => students.id, { onDelete: 'cascade' }),
    academicYearId: uuid('academic_year_id').notNull().references(() => academicYears.id),
    classId: uuid('class_id').notNull().references(() => classes.id),
    sectionId: uuid('section_id').notNull().references(() => sections.id),
    rollNumber: text('roll_number').notNull(),
    enrollmentDate: date('enrollment_date').notNull(),
    status: text('status').notNull().default('active'), // active | promoted | retained | transferred | withdrawn | graduated
    isCurrent: boolean('is_current').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('uq_enrollment_student_year').on(t.studentId, t.academicYearId),
    uniqueIndex('uq_enrollment_section_roll').on(t.academicYearId, t.sectionId, t.rollNumber),
  ],
);

export const studentLifecycleEvents = pgTable('student_lifecycle_events', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  studentId: uuid('student_id').notNull().references(() => students.id, { onDelete: 'cascade' }),
  eventType: text('event_type').notNull(), // promoted | retained | graduated | inter_campus_transfer | external_transfer | withdrawal
  fromCampusId: uuid('from_campus_id'),
  toCampusId: uuid('to_campus_id'),
  fromAcademicYearId: uuid('from_academic_year_id'),
  toAcademicYearId: uuid('to_academic_year_id'),
  tcNumber: text('tc_number'),
  remarks: text('remarks'),
  approvedBy: uuid('approved_by'),
  eventDate: date('event_date').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// ============================================================================
// F. ATTENDANCE, LEAVES & CORRECTIONS
// ============================================================================

export const studentAttendance = pgTable(
  'student_attendance',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    campusId: uuid('campus_id').notNull(),
    academicYearId: uuid('academic_year_id').notNull(),
    enrollmentId: uuid('enrollment_id').notNull(),
    studentId: uuid('student_id').notNull().references(() => students.id, { onDelete: 'cascade' }),
    classId: uuid('class_id').notNull(),
    sectionId: uuid('section_id').notNull(),
    attendanceDate: date('attendance_date').notNull(),
    status: text('status').notNull(), // present | absent | late | half_day | leave
    source: text('source').notNull().default('manual'),
    markedBy: uuid('marked_by'),
    remarks: text('remarks'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('uq_student_att_day').on(t.studentId, t.attendanceDate)],
);

export const staffAttendance = pgTable(
  'staff_attendance',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    campusId: uuid('campus_id').notNull(),
    employeeId: uuid('employee_id').notNull().references(() => employees.id, { onDelete: 'cascade' }),
    attendanceDate: date('attendance_date').notNull(),
    status: text('status').notNull(),
    checkInAt: timestamp('check_in_at', { withTimezone: true }),
    checkOutAt: timestamp('check_out_at', { withTimezone: true }),
    lateMinutes: integer('late_minutes').notNull().default(0),
    source: text('source').notNull().default('manual'),
    markedBy: uuid('marked_by'),
    remarks: text('remarks'),
  },
  (t) => [uniqueIndex('uq_staff_att_day').on(t.employeeId, t.attendanceDate)],
);

export const leaveApplications = pgTable('leave_applications', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  campusId: uuid('campus_id').notNull(),
  applicantType: text('applicant_type').notNull(), // student | employee
  studentId: uuid('student_id'),
  employeeId: uuid('employee_id'),
  leaveType: text('leave_type').notNull(),
  startDate: date('start_date').notNull(),
  endDate: date('end_date').notNull(),
  reason: text('reason').notNull(),
  status: text('status').notNull().default('pending'), // pending | approved | rejected
  submittedBy: uuid('submitted_by').notNull(),
  reviewedBy: uuid('reviewed_by'),
  reviewNotes: text('review_notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const correctionRequests = pgTable('correction_requests', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  campusId: uuid('campus_id').notNull(),
  correctionType: text('correction_type').notNull(), // student_attendance | student_marks
  targetId: uuid('target_id').notNull(),
  targetLabel: text('target_label').notNull(),
  previousValue: text('previous_value').notNull(),
  requestedValue: text('requested_value').notNull(),
  reason: text('reason').notNull(),
  status: text('status').notNull().default('pending'), // pending | approved | rejected
  requestedBy: uuid('requested_by').notNull(),
  approvedBy: uuid('approved_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// ============================================================================
// G. EXAMINATIONS & REPORT CARDS
// ============================================================================

export const examinations = pgTable('examinations', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  campusId: uuid('campus_id').notNull().references(() => campuses.id),
  academicYearId: uuid('academic_year_id').notNull().references(() => academicYears.id),
  gradingScaleId: text('grading_scale_id').notNull(),
  name: text('name').notNull(),
  examType: text('exam_type').notNull(),
  startDate: date('start_date').notNull(),
  endDate: date('end_date').notNull(),
  status: text('status').notNull().default('draft'), // draft | scheduled | marks_entry | published | archived
  publishedAt: timestamp('published_at', { withTimezone: true }),
  publishedBy: uuid('published_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const examinationSubjects = pgTable(
  'examination_subjects',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    examinationId: uuid('examination_id').notNull().references(() => examinations.id, { onDelete: 'cascade' }),
    classId: uuid('class_id').notNull().references(() => classes.id),
    subjectId: uuid('subject_id').notNull().references(() => subjects.id),
    totalMarks: numeric('total_marks', { precision: 6, scale: 2 }).notNull().default('100.00'),
    passingMarks: numeric('passing_marks', { precision: 6, scale: 2 }).notNull().default('33.00'),
    examDate: date('exam_date'),
    startTime: time('start_time'),
    endTime: time('end_time'),
    roomName: text('room_name'),
  },
  (t) => [uniqueIndex('uq_exam_class_subject').on(t.examinationId, t.classId, t.subjectId)],
);

export const studentMarks = pgTable(
  'student_marks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    campusId: uuid('campus_id').notNull(),
    examinationId: uuid('examination_id').notNull().references(() => examinations.id, { onDelete: 'cascade' }),
    examinationSubjectId: uuid('examination_subject_id').notNull().references(() => examinationSubjects.id, { onDelete: 'cascade' }),
    enrollmentId: uuid('enrollment_id').notNull(),
    studentId: uuid('student_id').notNull().references(() => students.id),
    obtainedMarks: numeric('obtained_marks', { precision: 6, scale: 2 }),
    isAbsent: boolean('is_absent').notNull().default(false),
    status: text('status').notNull().default('draft'), // draft | submitted | published
    remarks: text('remarks'),
    enteredBy: uuid('entered_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('uq_exam_sub_student_mark').on(t.examinationSubjectId, t.studentId)],
);

export const reportCards = pgTable(
  'report_cards',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    campusId: uuid('campus_id').notNull(),
    examinationId: uuid('examination_id').notNull().references(() => examinations.id, { onDelete: 'cascade' }),
    enrollmentId: uuid('enrollment_id').notNull(),
    studentId: uuid('student_id').notNull().references(() => students.id),
    totalMarks: numeric('total_marks', { precision: 8, scale: 2 }).notNull(),
    obtainedMarks: numeric('obtained_marks', { precision: 8, scale: 2 }).notNull(),
    percentage: numeric('percentage', { precision: 5, scale: 2 }).notNull(),
    grade: text('grade').notNull(),
    isPassed: boolean('is_passed').notNull(),
    classPosition: integer('class_position'),
    sectionPosition: integer('section_position'),
    teacherRemarks: text('teacher_remarks'),
    principalRemarks: text('principal_remarks'),
    subjectBreakdown: jsonb('subject_breakdown').$type<ReportCardSubjectItem[]>().notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('uq_report_exam_student').on(t.examinationId, t.studentId)],
);

// ============================================================================
// H. FEE MANAGEMENT, CHALLANS & ACCOUNTING
// ============================================================================

export const feeStructures = pgTable('fee_structures', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  campusId: uuid('campus_id').notNull().references(() => campuses.id),
  academicYearId: uuid('academic_year_id').notNull(),
  classId: uuid('class_id'),
  name: text('name').notNull(),
  billingFrequency: text('billing_frequency').notNull().default('monthly'),
  items: jsonb('items').$type<Array<{ categoryId: string; categoryName: string; amount: number }>>().notNull().default([]),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const invoices = pgTable(
  'invoices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    campusId: uuid('campus_id').notNull().references(() => campuses.id),
    academicYearId: uuid('academic_year_id').notNull(),
    studentId: uuid('student_id').notNull().references(() => students.id),
    enrollmentId: uuid('enrollment_id').notNull(),
    invoiceNumber: text('invoice_number').notNull(),
    billingMonth: date('billing_month').notNull(),
    issueDate: date('issue_date').notNull(),
    dueDate: date('due_date').notNull(),
    items: jsonb('items').$type<Array<{ categoryId?: string; description: string; amount: number }>>().notNull().default([]),
    subtotalAmount: numeric('subtotal_amount', { precision: 12, scale: 2 }).notNull(),
    discountAmount: numeric('discount_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    lateFineAmount: numeric('late_fine_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    totalAmount: numeric('total_amount', { precision: 12, scale: 2 }).notNull(),
    paidAmount: numeric('paid_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    status: text('status').notNull().default('unpaid'), // unpaid | partial | paid | overdue | void
    paymentInstructions: text('payment_instructions'),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('uq_invoices_org_no').on(t.organizationId, t.invoiceNumber),
    index('idx_invoices_lookup').on(t.organizationId, t.campusId, t.status, t.dueDate),
  ],
);

export const payments = pgTable(
  'payments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    campusId: uuid('campus_id').notNull(),
    studentId: uuid('student_id').notNull().references(() => students.id),
    invoiceId: uuid('invoice_id').notNull().references(() => invoices.id),
    paymentReference: text('payment_reference').notNull(),
    receiptNumber: text('receipt_number').notNull(),
    idempotencyKey: text('idempotency_key').unique(),
    paymentMethod: text('payment_method').notNull(), // cash | bank_transfer | cheque | jazzcash | easypaisa | bank_gateway
    gatewayProvider: text('gateway_provider'),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    paymentDate: timestamp('payment_date', { withTimezone: true }).defaultNow().notNull(),
    status: text('status').notNull().default('verified'), // pending_gateway_confirmation | verified | failed | reversed
    externalReference: text('external_reference'),
    receivedBy: uuid('received_by'),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('uq_payments_org_ref').on(t.organizationId, t.paymentReference)],
);

export const accounts = pgTable('accounts', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  campusId: uuid('campus_id'),
  accountName: text('account_name').notNull(),
  accountType: text('account_type').notNull(), // cash | bank | mobile_wallet
  bankName: text('bank_name'),
  accountNumber: text('account_number'),
  openingBalance: numeric('opening_balance', { precision: 12, scale: 2 }).notNull().default('0.00'),
  currentBalance: numeric('current_balance', { precision: 12, scale: 2 }).notNull().default('0.00'),
  isActive: boolean('is_active').notNull().default(true),
});

export const vendors = pgTable('vendors', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  name: text('name').notNull(),
  contactPerson: text('contact_person'),
  phone: text('phone').notNull(),
  email: text('email'),
  ntnNumber: text('ntn_number'),
  address: text('address'),
  isActive: boolean('is_active').notNull().default(true),
});

export const expenses = pgTable('expenses', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  campusId: uuid('campus_id').notNull(),
  category: text('category').notNull(),
  vendorId: uuid('vendor_id'),
  accountId: uuid('account_id'),
  title: text('title').notNull(),
  description: text('description'),
  amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
  expenseDate: date('expense_date').notNull(),
  status: text('status').notNull().default('pending'), // pending | approved | paid | rejected
  createdBy: uuid('created_by'),
  approvedBy: uuid('approved_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const payrollRuns = pgTable(
  'payroll_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    campusId: uuid('campus_id').notNull(),
    payrollMonth: date('payroll_month').notNull(),
    status: text('status').notNull().default('draft'), // draft | approved | disbursed
    totalGross: numeric('total_gross', { precision: 14, scale: 2 }).notNull().default('0.00'),
    totalDeductions: numeric('total_deductions', { precision: 14, scale: 2 }).notNull().default('0.00'),
    totalNet: numeric('total_net', { precision: 14, scale: 2 }).notNull().default('0.00'),
    accountId: uuid('account_id'),
    approvedBy: uuid('approved_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('uq_payroll_campus_month').on(t.campusId, t.payrollMonth)],
);

export const payrollItems = pgTable(
  'payroll_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    payrollRunId: uuid('payroll_run_id').notNull().references(() => payrollRuns.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id').notNull().references(() => employees.id),
    basicSalary: numeric('basic_salary', { precision: 12, scale: 2 }).notNull(),
    totalAllowances: numeric('total_allowances', { precision: 12, scale: 2 }).notNull().default('0.00'),
    bonuses: numeric('bonuses', { precision: 12, scale: 2 }).notNull().default('0.00'),
    deductions: numeric('deductions', { precision: 12, scale: 2 }).notNull().default('0.00'),
    netSalary: numeric('net_salary', { precision: 12, scale: 2 }).notNull(),
    payslipNo: text('payslip_no').notNull(),
  },
  (t) => [uniqueIndex('uq_payroll_run_emp').on(t.payrollRunId, t.employeeId)],
);

export const financialTransactions = pgTable('financial_transactions', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  campusId: uuid('campus_id').notNull(),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  txnType: text('txn_type').notNull(), // income | expense | payroll | reversal
  category: text('category').notNull(),
  amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
  txnDate: timestamp('txn_date', { withTimezone: true }).defaultNow().notNull(),
  referenceNo: text('reference_no'),
  description: text('description').notNull(),
  paymentId: uuid('payment_id'),
  expenseId: uuid('expense_id'),
  payrollRunId: uuid('payroll_run_id'),
  createdBy: uuid('created_by'),
});

// ============================================================================
// I. TIMETABLE & LMS
// ============================================================================

export const timetableEntries = pgTable(
  'timetable_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    campusId: uuid('campus_id').notNull(),
    academicYearId: uuid('academic_year_id').notNull(),
    sectionId: uuid('section_id').notNull().references(() => sections.id, { onDelete: 'cascade' }),
    dayOfWeek: integer('day_of_week').notNull(), // 1=Mon..6=Sat
    periodCode: text('period_code').notNull(),
    subjectId: uuid('subject_id').notNull().references(() => subjects.id),
    teacherId: uuid('teacher_id').notNull().references(() => employees.id),
    classroomCode: text('classroom_code').notNull(),
  },
  (t) => [
    uniqueIndex('uq_tt_section_slot').on(t.academicYearId, t.sectionId, t.dayOfWeek, t.periodCode),
    uniqueIndex('uq_tt_teacher_slot').on(t.campusId, t.academicYearId, t.dayOfWeek, t.periodCode, t.teacherId),
    uniqueIndex('uq_tt_room_slot').on(t.campusId, t.academicYearId, t.dayOfWeek, t.periodCode, t.classroomCode),
  ],
);

export const assignments = pgTable('assignments', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  campusId: uuid('campus_id').notNull(),
  academicYearId: uuid('academic_year_id').notNull(),
  sectionId: uuid('section_id').notNull().references(() => sections.id),
  subjectId: uuid('subject_id').notNull().references(() => subjects.id),
  teacherId: uuid('teacher_id').notNull().references(() => employees.id),
  title: text('title').notNull(),
  instructions: text('instructions'),
  maxMarks: numeric('max_marks', { precision: 6, scale: 2 }).default('10.00'),
  dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
  status: text('status').notNull().default('published'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const assignmentSubmissions = pgTable(
  'assignment_submissions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    assignmentId: uuid('assignment_id').notNull().references(() => assignments.id, { onDelete: 'cascade' }),
    studentId: uuid('student_id').notNull().references(() => students.id, { onDelete: 'cascade' }),
    submissionText: text('submission_text'),
    attachmentUrl: text('attachment_url'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).defaultNow().notNull(),
    marksAwarded: numeric('marks_awarded', { precision: 6, scale: 2 }),
    teacherFeedback: text('teacher_feedback'),
  },
  (t) => [uniqueIndex('uq_assign_student').on(t.assignmentId, t.studentId)],
);

export const studyMaterials = pgTable('study_materials', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  campusId: uuid('campus_id').notNull(),
  classId: uuid('class_id').notNull().references(() => classes.id),
  subjectId: uuid('subject_id').notNull().references(() => subjects.id),
  title: text('title').notNull(),
  description: text('description'),
  fileUrl: text('file_url').notNull(),
  fileType: text('file_type').notNull(),
  uploadedBy: uuid('uploaded_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const quizzes = pgTable('quizzes', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  campusId: uuid('campus_id').notNull(),
  sectionId: uuid('section_id').notNull(),
  subjectId: uuid('subject_id').notNull(),
  teacherId: uuid('teacher_id').notNull(),
  title: text('title').notNull(),
  timeLimitMinutes: integer('time_limit_minutes').notNull().default(20),
  questions: jsonb('questions').$type<QuizQuestionItem[]>().notNull().default([]),
  isPublished: boolean('is_published').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const quizAttempts = pgTable(
  'quiz_attempts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    quizId: uuid('quiz_id').notNull().references(() => quizzes.id, { onDelete: 'cascade' }),
    studentId: uuid('student_id').notNull().references(() => students.id, { onDelete: 'cascade' }),
    answers: jsonb('answers').$type<Record<string, number>>().notNull().default({}),
    score: numeric('score', { precision: 6, scale: 2 }).notNull().default('0.00'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('uq_quiz_attempt').on(t.quizId, t.studentId)],
);

// ============================================================================
// J. LIBRARY, TRANSPORT, INVENTORY, COMMS & AUDIT
// ============================================================================

export const libraryBooks = pgTable('library_books', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  campusId: uuid('campus_id').notNull(),
  category: text('category').notNull(),
  isbn: text('isbn'),
  title: text('title').notNull(),
  author: text('author').notNull(),
  publisher: text('publisher'),
  shelfLocation: text('shelf_location'),
  totalCopies: integer('total_copies').notNull().default(1),
  availableCopies: integer('available_copies').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const bookIssues = pgTable('book_issues', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  campusId: uuid('campus_id').notNull(),
  bookId: uuid('book_id').notNull().references(() => libraryBooks.id),
  borrowerName: text('borrower_name').notNull(),
  studentId: uuid('student_id'),
  employeeId: uuid('employee_id'),
  issuedAt: date('issued_at').notNull(),
  dueDate: date('due_date').notNull(),
  returnedAt: date('returned_at'),
  fineAmount: numeric('fine_amount', { precision: 10, scale: 2 }).notNull().default('0.00'),
  status: text('status').notNull().default('issued'), // issued | returned | overdue | reserved
});

export const transportRoutes = pgTable('transport_routes', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  campusId: uuid('campus_id').notNull(),
  name: text('name').notNull(),
  vehicleRegNo: text('vehicle_reg_no').notNull(),
  vehicleType: text('vehicle_type').notNull().default('Coaster Bus'),
  vehicleCapacity: integer('vehicle_capacity').notNull().default(30),
  driverName: text('driver_name').notNull(),
  driverPhone: text('driver_phone').notNull(),
  licenseNumber: text('license_number').notNull(),
  gpsDeviceId: text('gps_device_id'),
  monthlyFee: numeric('monthly_fee', { precision: 12, scale: 2 }).notNull().default('0.00'),
  stops: jsonb('stops').$type<Array<{ name: string; pickupTime: string; dropTime: string }>>().notNull().default([]),
  maintenanceLogs: jsonb('maintenance_logs').$type<Array<{ date: string; description: string; cost: number }>>().notNull().default([]),
  isActive: boolean('is_active').notNull().default(true),
});

export const studentTransportAssignments = pgTable(
  'student_transport_assignments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    studentId: uuid('student_id').notNull().references(() => students.id, { onDelete: 'cascade' }),
    academicYearId: uuid('academic_year_id').notNull(),
    routeId: uuid('route_id').notNull().references(() => transportRoutes.id),
    stopName: text('stop_name').notNull(),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [uniqueIndex('uq_transport_student_year').on(t.studentId, t.academicYearId)],
);

export const inventoryItems = pgTable(
  'inventory_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    campusId: uuid('campus_id').notNull(),
    category: text('category').notNull(),
    sku: text('sku').notNull(),
    name: text('name').notNull(),
    unit: text('unit').notNull().default('pcs'),
    currentStock: numeric('current_stock', { precision: 12, scale: 2 }).notNull().default('0.00'),
    minStockLevel: numeric('min_stock_level', { precision: 12, scale: 2 }).notNull().default('5.00'),
    isAsset: boolean('is_asset').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('uq_inv_campus_sku').on(t.campusId, t.sku)],
);

export const inventoryTransactions = pgTable('inventory_transactions', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  campusId: uuid('campus_id').notNull(),
  itemId: uuid('item_id').notNull().references(() => inventoryItems.id),
  txnType: text('txn_type').notNull(), // stock_in | stock_out | allocation
  quantity: numeric('quantity', { precision: 12, scale: 2 }).notNull(),
  balanceAfter: numeric('balance_after', { precision: 12, scale: 2 }).notNull(),
  allocatedTo: text('allocated_to'),
  remarks: text('remarks'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const purchaseOrders = pgTable('purchase_orders', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  campusId: uuid('campus_id').notNull(),
  vendorId: uuid('vendor_id'),
  poNumber: text('po_number').notNull(),
  title: text('title').notNull(),
  items: jsonb('items').$type<Array<{ itemName: string; quantity: number; unitPrice: number }>>().notNull().default([]),
  totalAmount: numeric('total_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
  status: text('status').notNull().default('pending'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const announcements = pgTable('announcements', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  campusId: uuid('campus_id'),
  title: text('title').notNull(),
  body: text('body').notNull(),
  targetRoles: jsonb('target_roles').$type<string[]>().notNull().default(['all']),
  publishedAt: timestamp('published_at', { withTimezone: true }).defaultNow().notNull(),
  createdBy: uuid('created_by'),
});

export const notifications = pgTable('notifications', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  campusId: uuid('campus_id'),
  recipientProfileId: uuid('recipient_profile_id'),
  recipientLabel: text('recipient_label'),
  channel: text('channel').notNull().default('in_app'),
  deliveryStatus: text('delivery_status').notNull().default('delivered'),
  eventCode: text('event_code').notNull(),
  title: text('title').notNull(),
  message: text('message').notNull(),
  isRead: boolean('is_read').notNull().default(false), // legacy org-wide flag; per-user state is in notification_reads
  pushedAt: timestamp('pushed_at', { withTimezone: true }),
  /** Ties a homework notice for families to the sender's own copy, so both can be edited or deleted together. */
  noticeGroup: uuid('notice_group'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const notificationReads = pgTable(
  'notification_reads',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    notificationId: uuid('notification_id').notNull().references(() => notifications.id, { onDelete: 'cascade' }),
    profileId: uuid('profile_id').notNull(),
    readAt: timestamp('read_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('notification_reads_uq').on(t.notificationId, t.profileId)],
);

export const deviceTokens = pgTable('device_tokens', {
  token: text('token').primaryKey(),
  profileId: uuid('profile_id').notNull(),
  platform: text('platform').notNull(), // ios | android
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
});

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id'),
    campusId: uuid('campus_id'),
    actorUserId: uuid('actor_user_id'),
    actorName: text('actor_name'),
    action: text('action').notNull(),
    module: text('module').notNull(),
    tableName: text('table_name').notNull(),
    recordId: uuid('record_id'),
    previousValues: jsonb('previous_values').$type<Record<string, unknown> | null>(),
    newValues: jsonb('new_values').$type<Record<string, unknown> | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('idx_audit_org_time').on(t.organizationId, t.createdAt)],
);
