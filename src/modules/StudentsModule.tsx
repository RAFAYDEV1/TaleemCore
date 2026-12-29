import React, { useState, useEffect, useCallback } from 'react';
import {
  UserPlus,
  Download,
  Upload,
  ArrowLeft,
  CreditCard,
  ArrowRightLeft,
  TrendingUp,
  Pencil,
  Search,
  QrCode,
  FileDown,
} from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { PageHeader, StatusLabel, Modal, PrintSheetModal } from '../components/UiPrimitives';
import { BFORM_INPUT, capitalizeWords, cleanPhone, formatBForm, PHONE_INPUT } from '../lib/schoolForm';
import { QrCodeGraphic } from '../components/QrCodeGraphic';
import { formatDateShort, formatPKR, downloadCsv } from '../lib/formatters';
import { exportStudentIdCardsPdf } from '../lib/idCardPdf';
import { exportReportCardPdf, computeAttendanceSummaryFromLogs } from '../lib/reportCardPdf';
import { useFormState } from '../lib/useFormState';

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

const StudentsScreen: React.FC = () => {
  const {
    apiFetch,
    activeCampusId,
    activeAcademicYearId,
    bootstrap,
    can,
    notify,
    selectedStudentId,
    setSelectedStudentId,
  } = useErp();

  const [studentsList, setStudentsList] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterClass, setFilterClass] = useState('all');
  const [profileData, setProfileData] = useState<any | null>(null);
  const [activeTab, setActiveTab] = useState('overview');

  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [promoteOpen, setPromoteOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [idCardOpen, setIdCardOpen] = useState(false);
  const [bulkIdCardsOpen, setBulkIdCardsOpen] = useState(false);
  const [discOpen, setDiscOpen] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [saving, setSaving] = useState(false);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [csvText, setCsvText, resetCsvText] = useFormState('firstName,lastName,gender,dateOfBirth,guardianName,guardianPhone\nOmar,Farooq,male,2014-04-12,Farooq Ahmed,0300-1122334');

  const campusClasses = (bootstrap?.classes || []).filter((c) => c.campusId === activeCampusId);
  const campusSections = (bootstrap?.sections || []).filter((s) => s.campusId === activeCampusId);
  const classMap = Object.fromEntries((bootstrap?.classes || []).map((c) => [c.id, c.name]));
  const sectionMap = Object.fromEntries((bootstrap?.sections || []).map((s) => [s.id, s.name]));
  const schoolName = bootstrap?.organization?.name || 'TaleemCore School';
  const activeCampusName = bootstrap?.campuses.find((c) => c.id === activeCampusId)?.name || 'Main Campus';
  const academicYears: any[] = bootstrap?.academicYears || [];
  const currentYear = academicYears.find((y) => y.id === activeAcademicYearId);
  const activeYearLabel = currentYear?.name || '';
  // Newest first, so the last one is the year right after the current one.
  const laterYears = academicYears.filter((y) => currentYear && y.startDate > currentYear.startDate);
  const discounts: any[] = bootstrap?.organization?.discounts || [];

  const [addForm, setAddForm, resetAddForm] = useFormState({
    firstName: '',
    lastName: '',
    gender: 'male',
    dateOfBirth: '2014-06-15',
    bFormNumber: '',
    bloodGroup: '',
    sectionId: campusSections[0]?.id || '',
    guardianName: '',
    guardianPhone: '',
    guardianCnic: '',
    address: 'Lahore',
  });

  const [promoteForm, setPromoteForm, resetPromoteForm] = useFormState({
    targetSectionId: '',
    targetAcademicYearId: '',
  });

  const [transferForm, setTransferForm, resetTransferForm] = useFormState({
    eventType: 'inter_campus_transfer',
    toCampusId: bootstrap?.campuses.find((c) => c.id !== activeCampusId)?.id || activeCampusId,
    toSectionId: '',
    remarks: '',
  });

  const [importSectionId, setImportSectionId] = useState('');
  const [editForm, setEditForm] = useState<any | null>(null);
  const [discForm, setDiscForm] = useState({ title: '', severity: 'minor', action: 'Parent Intimation' });

  const loadDirectory = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/students');
      setStudentsList(res.students || []);
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, notify]);

  const loadProfile = useCallback(
    async (id: string) => {
      try {
        const res = await apiFetch(`/api/students/${id}`);
        setProfileData(res);
      } catch (err: any) {
        notify(err.message, 'error');
        setSelectedStudentId(null);
      }
    },
    [apiFetch, notify, setSelectedStudentId],
  );

  useEffect(() => {
    loadDirectory();
  }, [loadDirectory, activeCampusId]);

  useEffect(() => {
    if (selectedStudentId) {
      loadProfile(selectedStudentId);
      setActiveTab('overview');
    } else {
      setProfileData(null);
    }
  }, [selectedStudentId, loadProfile]);

  const handleAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch('/api/students', {
        method: 'POST',
        body: JSON.stringify({ ...addForm, sectionId: addForm.sectionId || campusSections[0]?.id }),
      });
      notify('Student enrolled successfully.');
      if (res.failed) notify(`${res.failed} sign-in(s) could not be created. Open Settings, Users, Students & parents and press "Create missing logins".`, 'error');
      setAddOpen(false);
      await loadDirectory();
      resetAddForm();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleBulkImport = async (e: React.FormEvent) => {
    e.preventDefault();
    const lines = csvText.trim().split(/\r?\n/);
    if (lines.length < 2) return;
    const headers = lines[0].split(',').map((h) => h.trim());
    const rows = lines.slice(1).map((ln) => {
      const vals = ln.split(',').map((v) => v.trim());
      const obj: any = {};
      headers.forEach((h, i) => (obj[h] = vals[i] || ''));
      return obj;
    });
    setSaving(true);
    try {
      const res = await apiFetch('/api/students/import', {
        method: 'POST',
        body: JSON.stringify({ rows, sectionId: importSectionId }),
      });
      notify(`Imported ${res.imported} students.`);
      if (res.failed) notify(`${res.failed} sign-in(s) could not be created. Open Settings, Users, Students & parents and press "Create missing logins".`, 'error');
      setImportOpen(false);
      await loadDirectory();
      resetCsvText();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  // Withdrawn and transferred students stay behind.
  const promotableIds = studentsList.filter((s) => selectedIds.includes(s.id) && s.status === 'active').map((s) => s.id);

  const handlePromote = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch('/api/students/promote', {
        method: 'POST',
        body: JSON.stringify({
          studentIds: promotableIds,
          targetSectionId: promoteForm.targetSectionId,
          targetAcademicYearId: promoteForm.targetAcademicYearId || laterYears[laterYears.length - 1]?.id,
        }),
      });
      notify(`Promoted ${res.promotedCount} students.`);
      setPromoteOpen(false);
      setSelectedIds([]);
      await loadDirectory();
      resetPromoteForm();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileData) return;
    setSaving(true);
    try {
      await apiFetch(`/api/students/${profileData.student.id}/transfer`, {
        method: 'POST',
        body: JSON.stringify(transferForm),
      });
      notify('Student lifecycle event recorded.');
      setTransferOpen(false);
      setSelectedStudentId(null);
      await loadDirectory();
      resetTransferForm();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (st: any) =>
    setEditForm({
      firstName: st.firstName,
      lastName: st.lastName,
      gender: st.gender,
      dateOfBirth: st.dateOfBirth,
      bFormNumber: st.bFormNumber || '',
      bloodGroup: st.bloodGroup || '',
      emergencyContact: st.emergencyContact,
      city: st.city,
      address: st.address,
      concessionIds: st.concessionIds || [],
    });

  const handleEditStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileData) return;
    setSaving(true);
    try {
      await apiFetch(`/api/students/${profileData.student.id}`, {
        method: 'PATCH',
        body: JSON.stringify(editForm),
      });
      notify('Student details updated.');
      setEditForm(null);
      await Promise.all([loadProfile(profileData.student.id), loadDirectory()]);
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleAddDisciplinary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileData) return;
    setSaving(true);
    try {
      await apiFetch(`/api/students/${profileData.student.id}/disciplinary`, {
        method: 'POST',
        body: JSON.stringify(discForm),
      });
      notify('Disciplinary note logged.');
      setDiscOpen(false);
      setDiscForm({ title: '', severity: 'minor', action: 'Parent Intimation' });
      await loadProfile(profileData.student.id);
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleExportCsv = () => {
    downloadCsv(
      'students-directory.csv',
      ['Admission No', 'Full Name', 'Class', 'Section', 'Roll No', 'Guardian', 'Phone', 'Status'],
      filtered.map((s) => [
        s.admissionNumber,
        `${s.firstName} ${s.lastName}`,
        classMap[s.enrollment?.classId] || '',
        sectionMap[s.enrollment?.sectionId] || '',
        s.enrollment?.rollNumber || '',
        s.primaryGuardian?.guardianName || '',
        s.primaryGuardian?.guardianPhone || s.emergencyContact,
        s.status,
      ]),
    );
  };

  const handleExportSingleIdPdf = async (student: any, enrollment: any) => {
    setExportingPdf(true);
    try {
      await exportStudentIdCardsPdf({
        schoolName,
        campusName: activeCampusName,
        academicYearLabel: activeYearLabel,
        singleCardLayout: true,
        filename: `ID-Card-${student.admissionNumber}.pdf`,
        cards: [
          {
            admissionNumber: student.admissionNumber,
            fullName: `${student.firstName} ${student.lastName}`,
            className: classMap[enrollment?.classId] || 'Unassigned',
            sectionName: sectionMap[enrollment?.sectionId] || '—',
            rollNumber: enrollment?.rollNumber || '—',
            bloodGroup: student.bloodGroup,
            emergencyContact: student.emergencyContact,
          },
        ],
      });
      notify(`Exported CR80 ID card PDF for ${student.admissionNumber}.`);
    } catch (err: any) {
      notify(err?.message || 'Failed to export ID card PDF.', 'error');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportBulkIdCardsPdf = async (targetStudents: any[]) => {
    if (targetStudents.length === 0) {
      notify('No students matched the current selection for ID card PDF export.', 'error');
      return;
    }
    setExportingPdf(true);
    try {
      await exportStudentIdCardsPdf({
        schoolName,
        campusName: activeCampusName,
        academicYearLabel: activeYearLabel,
        singleCardLayout: false,
        cards: targetStudents.map((stu) => ({
          admissionNumber: stu.admissionNumber,
          fullName: `${stu.firstName} ${stu.lastName}`,
          className: classMap[stu.enrollment?.classId] || 'Unassigned',
          sectionName: sectionMap[stu.enrollment?.sectionId] || '—',
          rollNumber: stu.enrollment?.rollNumber || '—',
          bloodGroup: stu.bloodGroup,
          emergencyContact: stu.primaryGuardian?.guardianPhone || stu.emergencyContact,
        })),
      });
      notify(`Exported ${targetStudents.length} student ID card(s) to printable A4 PDF.`);
    } catch (err: any) {
      notify(err?.message || 'Failed to generate bulk ID card PDF.', 'error');
    } finally {
      setExportingPdf(false);
    }
  };

  // 10-TAB STUDENT PROFILE VIEW
  if (selectedStudentId && profileData) {
    const st = profileData.student;
    const currEnr = profileData.enrollments[0];
    const TABS = [
      { id: 'overview', label: 'Overview' },
      { id: 'academics', label: 'Enrollments' },
      { id: 'guardians', label: 'Guardians' },
      { id: 'attendance', label: 'Attendance' },
      { id: 'fees', label: 'Fees & Ledger' },
      { id: 'exams', label: 'Exam Results' },
      { id: 'transport', label: 'Transport' },
      { id: 'library', label: 'Library' },
      { id: 'documents', label: 'Documents' },
      { id: 'lifecycle', label: 'Discipline & Lifecycle' },
    ].filter((t) => t.id !== 'fees' || can('fees.view'));

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 no-print">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSelectedStudentId(null)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Directory
            </button>
            <div>
              <h1 className="text-xl font-bold text-slate-900">
                {st.firstName} {st.lastName}
              </h1>
              <div className="text-xs text-slate-500 font-mono">
                {st.admissionNumber} · {classMap[currEnr?.classId] || 'Unassigned'} ({sectionMap[currEnr?.sectionId] || '—'}) · Roll #{currEnr?.rollNumber || '—'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <StatusLabel status={st.status} />
            <button
              onClick={() => handleExportSingleIdPdf(st, currEnr)}
              disabled={exportingPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-indigo-800 text-white rounded hover:bg-indigo-900 disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              <FileDown className="w-3.5 h-3.5" />
              {exportingPdf ? 'Exporting PDF...' : 'Export ID Card PDF'}
            </button>
            <button
              onClick={() => setIdCardOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <CreditCard className="w-3.5 h-3.5" />
              Print ID Card
            </button>
            {can('students.edit') && (
              <button
                onClick={() => openEdit(st)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                <Pencil className="w-3.5 h-3.5" />
                Edit Details
              </button>
            )}
            {can('students.edit') && (
              <button
                onClick={() => setTransferOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-amber-50 text-amber-900 border border-amber-200 rounded hover:bg-amber-100 cursor-pointer whitespace-nowrap"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                Transfer / Withdraw
              </button>
            )}
          </div>
        </div>

        {/* 10 Tabs */}
        <div className="flex flex-wrap gap-1 border-b border-slate-200 no-print">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id)}
              className={`px-3.5 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                activeTab === t.id
                  ? 'border-indigo-800 text-indigo-900 font-semibold'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 text-xs">
          {activeTab === 'overview' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div>
                <div className="text-slate-400 uppercase font-semibold mb-2">Personal Identity</div>
                <dl className="space-y-2">
                  <div className="flex justify-between"><dt className="text-slate-500">Gender</dt><dd className="capitalize font-medium">{st.gender}</dd></div>
                  <div className="flex justify-between"><dt className="text-slate-500">Date of Birth</dt><dd className="font-mono">{formatDateShort(st.dateOfBirth)}</dd></div>
                  <div className="flex justify-between"><dt className="text-slate-500">NADRA B-Form</dt><dd className="font-mono">{st.bFormNumber || '—'}</dd></div>
                  <div className="flex justify-between"><dt className="text-slate-500">Blood Group</dt><dd className="font-mono">{st.bloodGroup || '—'}</dd></div>
                </dl>
              </div>
              <div>
                <div className="text-slate-400 uppercase font-semibold mb-2">Contact &amp; Address</div>
                <dl className="space-y-2">
                  <div className="flex justify-between"><dt className="text-slate-500">Emergency Phone</dt><dd className="font-mono">{st.emergencyContact}</dd></div>
                  <div className="flex justify-between"><dt className="text-slate-500">City</dt><dd>{st.city}</dd></div>
                  <div><dt className="text-slate-500">Address</dt><dd className="mt-0.5 text-slate-800">{st.address}</dd></div>
                </dl>
              </div>
              <div>
                <div className="text-slate-400 uppercase font-semibold mb-2">Financial &amp; Concession Summary</div>
                <dl className="space-y-2">
                  {can('fees.view') && (<>
                  <div className="flex justify-between">
                    <dt className="text-slate-500">Total Billed</dt>
                    <dd className="font-mono font-semibold">
                      {formatPKR(profileData.invoices.reduce((s: number, i: any) => s + Number(i.totalAmount), 0))}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500">Total Paid</dt>
                    <dd className="font-mono text-emerald-700 font-semibold">
                      {formatPKR(profileData.invoices.reduce((s: number, i: any) => s + Number(i.paidAmount), 0))}
                    </dd>
                  </div>
                  </>)}
                  <div className="flex justify-between">
                    <dt className="text-slate-500">Concessions</dt>
                    <dd>{(st.concessionIds || []).map((id: string) => discounts.find((d) => d.id === id)?.name || id).join(', ') || 'None'}</dd>
                  </div>
                </dl>
              </div>
            </div>
          )}

          {activeTab === 'academics' && (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2">Class</th><th className="py-2">Section</th><th className="py-2">Roll No</th><th className="py-2">Enrollment Date</th><th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {profileData.enrollments.map((enr: any) => (
                  <tr key={enr.id}>
                    <td className="py-2.5 font-medium">{classMap[enr.classId] || '—'}</td>
                    <td className="py-2.5">{sectionMap[enr.sectionId] || '—'}</td>
                    <td className="py-2.5 font-mono">{enr.rollNumber}</td>
                    <td className="py-2.5 font-mono">{formatDateShort(enr.enrollmentDate)}</td>
                    <td className="py-2.5"><StatusLabel status={enr.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {activeTab === 'guardians' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {profileData.guardians.map((g: any) => (
                <div key={g.id} className="border border-slate-200 rounded p-4 space-y-1.5">
                  <div className="font-semibold text-sm text-slate-900">{g.fullName}</div>
                  <div className="text-slate-500 capitalize">{g.relationship} · {g.occupation || 'Guardian'}</div>
                  <div className="font-mono text-slate-700">Phone: {g.primaryPhone} · CNIC: {g.cnic || '—'}</div>
                  <div className="text-slate-600">{g.address}</div>
                </div>
              ))}
            </div>
          )}

          {activeTab === 'attendance' && (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2">Date</th><th className="py-2">Status</th><th className="py-2">Source</th><th className="py-2">Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {profileData.attendance.map((a: any) => (
                  <tr key={a.id}>
                    <td className="py-2 font-mono">{formatDateShort(a.attendanceDate)}</td>
                    <td className="py-2"><StatusLabel status={a.status} /></td>
                    <td className="py-2 capitalize">{a.source}</td>
                    <td className="py-2 text-slate-500">{a.remarks || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {activeTab === 'fees' && (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2">Challan #</th><th className="py-2">Month</th><th className="py-2">Total</th><th className="py-2">Paid</th><th className="py-2">Due Date</th><th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {profileData.invoices.map((inv: any) => (
                  <tr key={inv.id}>
                    <td className="py-2 font-mono font-semibold">{inv.invoiceNumber}</td>
                    <td className="py-2 font-mono">{inv.billingMonth.slice(0, 7)}</td>
                    <td className="py-2 font-mono">{formatPKR(inv.totalAmount)}</td>
                    <td className="py-2 font-mono text-emerald-700">{formatPKR(inv.paidAmount)}</td>
                    <td className="py-2 font-mono">{formatDateShort(inv.dueDate)}</td>
                    <td className="py-2"><StatusLabel status={inv.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {activeTab === 'exams' && (
            <div className="space-y-4">
              {profileData.reportCards.length === 0 ? (
                <p className="text-slate-500">No published examination report cards yet.</p>
              ) : (
                profileData.reportCards.map((rc: any) => {
                  const scales = bootstrap?.organization?.gradingScales || [];
                  const scale = scales.find((s: any) => s.isDefault) || scales[0];
                  const currEnr =
                    profileData.enrollments?.find((e: any) => e.id === rc.enrollmentId) ||
                    profileData.enrollments?.[0];
                  const campusName =
                    bootstrap?.campuses.find((c) => c.id === profileData.student.campusId)?.name || 'Main Campus';
                  const yearLabel = academicYears.find((y) => y.id === currEnr?.academicYearId)?.name || activeYearLabel;

                  return (
                    <div key={rc.id} className="border border-slate-200 rounded p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-sm">
                        <span>
                          Percentage: {rc.percentage}% · Grade {rc.grade}
                        </span>
                        <div className="flex items-center gap-2 whitespace-nowrap">
                          <span className="font-mono text-xs">
                            Class Pos: #{rc.classPosition} · Section Pos: #{rc.sectionPosition}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              exportReportCardPdf({
                                schoolName: bootstrap?.organization?.name || 'TaleemCore School',
                                registrationNo: bootstrap?.organization?.registrationNo,
                                campusName,
                                academicYearLabel: yearLabel,
                                examName: 'Term Examination Transcript',
                                studentName: `${profileData.student.firstName} ${profileData.student.lastName}`,
                                admissionNumber: profileData.student.admissionNumber,
                                className: classMap[currEnr?.classId] || '—',
                                sectionName: sectionMap[currEnr?.sectionId] || '',
                                rollNumber: currEnr?.rollNumber || '—',
                                totalMarks: Number(rc.totalMarks),
                                obtainedMarks: Number(rc.obtainedMarks),
                                percentage: Number(rc.percentage),
                                grade: rc.grade,
                                isPassed: Boolean(rc.isPassed),
                                classPosition: rc.classPosition,
                                sectionPosition: rc.sectionPosition,
                                teacherRemarks: rc.teacherRemarks,
                                principalRemarks: rc.principalRemarks,
                                publishedAt: rc.publishedAt,
                                subjectBreakdown: rc.subjectBreakdown || [],
                                attendanceSummary: computeAttendanceSummaryFromLogs(profileData.attendance || []),
                                gradingScaleName: scale?.name,
                                gradingRules: scale?.rules,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-indigo-800 hover:bg-indigo-900 text-white text-xs font-semibold rounded cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" /> Download PDF
                          </button>
                        </div>
                      </div>
                      <table className="w-full text-left">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500">
                            <th className="py-1.5">Subject</th>
                            <th className="py-1.5">Max</th>
                            <th className="py-1.5">Obtained</th>
                            <th className="py-1.5">Grade</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {rc.subjectBreakdown.map((sb: any) => (
                            <tr key={sb.subjectId}>
                              <td className="py-1.5">{sb.subjectName}</td>
                              <td className="py-1.5 font-mono">{sb.totalMarks}</td>
                              <td className="py-1.5 font-mono font-semibold">{sb.isAbsent ? 'AB' : sb.obtainedMarks}</td>
                              <td className="py-1.5 font-mono">{sb.grade}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {activeTab === 'transport' && (
            profileData.transport ? (
              <div className="space-y-2">
                <div className="font-semibold text-sm">{profileData.transport.route.name}</div>
                <div>Stop: <span className="font-medium">{profileData.transport.assignment.stopName}</span></div>
                <div>Vehicle: <span className="font-mono">{profileData.transport.route.vehicleRegNo}</span> · Driver: {profileData.transport.route.driverName} ({profileData.transport.route.driverPhone})</div>
              </div>
            ) : (
              <p className="text-slate-500">No active school transport allocation.</p>
            )
          )}

          {activeTab === 'library' && (
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2">Book</th><th className="py-2">Issued</th><th className="py-2">Due</th><th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {profileData.libraryIssues.map((li: any) => (
                  <tr key={li.issue.id}>
                    <td className="py-2 font-medium">{li.book.title}</td>
                    <td className="py-2 font-mono">{formatDateShort(li.issue.issuedAt)}</td>
                    <td className="py-2 font-mono">{formatDateShort(li.issue.dueDate)}</td>
                    <td className="py-2"><StatusLabel status={li.issue.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {activeTab === 'documents' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {(st.documents || []).map((doc: any) => (
                <div key={doc.id} className="border border-slate-200 rounded p-3 flex justify-between items-center">
                  <div>
                    <div className="font-semibold">{doc.title}</div>
                    <div className="text-slate-500 font-mono">Uploaded {doc.uploadedAt}</div>
                  </div>
                  <StatusLabel status="verified" />
                </div>
              ))}
            </div>
          )}

          {activeTab === 'lifecycle' && (
            <div className="space-y-5">
              <div className="flex justify-between items-center">
                <h4 className="font-semibold text-sm">Disciplinary Records</h4>
                {can('students.edit') && (
                  <button
                    onClick={() => setDiscOpen(true)}
                    className="px-3 py-1.5 bg-indigo-800 text-white rounded text-xs font-medium cursor-pointer"
                  >
                    Log Behavioral Note
                  </button>
                )}
              </div>
              {(st.disciplinaryRecords || []).length === 0 ? (
                <p className="text-slate-500">Clean conduct record — no incidents logged.</p>
              ) : (
                st.disciplinaryRecords.map((dr: any) => (
                  <div key={dr.id} className="border border-slate-200 rounded p-3">
                    <div className="font-semibold">{dr.title} ({dr.severity})</div>
                    <div className="text-slate-500">{dr.date} · Action: {dr.action}</div>
                  </div>
                ))
              )}

              <div className="border-t border-slate-200 pt-4">
                <h4 className="font-semibold text-sm mb-2">Lifecycle &amp; Transfer History</h4>
                {profileData.lifecycleEvents.length === 0 ? (
                  <p className="text-slate-500">No transfers or promotions recorded yet.</p>
                ) : (
                  profileData.lifecycleEvents.map((ev: any) => (
                    <div key={ev.id} className="border border-slate-200 rounded p-3 mb-2 flex justify-between">
                      <div>
                        <span className="font-semibold capitalize">{ev.eventType.replace(/_/g, ' ')}</span>
                        <div className="text-slate-500">{ev.remarks || '—'} {ev.tcNumber ? `· TC # ${ev.tcNumber}` : ''}</div>
                      </div>
                      <span className="font-mono text-slate-500">{formatDateShort(ev.eventDate)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {/* Printable Student ID Card with Scannable QR */}
        <PrintSheetModal
          open={idCardOpen}
          onClose={() => setIdCardOpen(false)}
          title="Printable Student ID Card (QR Enabled)"
          extraActions={
            <button
              onClick={() => handleExportSingleIdPdf(st, currEnr)}
              disabled={exportingPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-800 rounded hover:bg-slate-50 disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              <FileDown className="w-3.5 h-3.5 text-indigo-700" />
              {exportingPdf ? 'Generating...' : 'Download CR80 PDF'}
            </button>
          }
        >
          <div className="max-w-sm mx-auto border-2 border-indigo-900 rounded-lg overflow-hidden bg-white">
            <div className="bg-indigo-900 text-white p-4 text-center">
              <div className="text-sm font-bold">{bootstrap?.organization?.name}</div>
              <div className="text-[11px] opacity-80">STUDENT IDENTITY CARD · AY {activeYearLabel}</div>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-base font-bold text-slate-900">{st.firstName} {st.lastName}</div>
                  <div className="font-mono text-indigo-800 font-semibold mt-0.5">{st.admissionNumber}</div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    {classMap[currEnr?.classId] || '—'} ({sectionMap[currEnr?.sectionId] || '—'})
                  </div>
                </div>
                <div className="shrink-0 text-center">
                  <QrCodeGraphic value={`TALEEMCORE:STU:${st.admissionNumber}`} size={88} alt={`QR for ${st.admissionNumber}`} />
                  <div className="text-[9px] font-mono text-slate-400 mt-0.5">SCAN AT GATE</div>
                </div>
              </div>
              <div className="border-t border-slate-200 pt-3 space-y-1.5">
                <div className="flex justify-between"><span className="text-slate-500">Roll Number:</span><span className="font-mono font-semibold">{currEnr?.rollNumber || '—'}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Blood Group:</span><span className="font-mono">{st.bloodGroup || '—'}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Emergency Contact:</span><span className="font-mono">{st.emergencyContact}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">QR Kiosk Token:</span><span className="font-mono text-[10px]">TALEEMCORE:STU:{st.admissionNumber}</span></div>
              </div>
            </div>
          </div>
        </PrintSheetModal>

        <Modal open={transferOpen} onClose={() => setTransferOpen(false)} title="Student Transfer / Withdrawal">
          <form onSubmit={handleTransfer} className="space-y-4 text-xs">
            <div>
              <label className="block font-medium mb-1">Action Type</label>
              <select
                value={transferForm.eventType}
                onChange={(e) => setTransferForm({ ...transferForm, eventType: e.target.value })}
                className="w-full border border-slate-200 rounded px-3 py-2"
              >
                <option value="inter_campus_transfer">Inter-Campus Transfer</option>
                <option value="external_transfer">External School Transfer (Issue TC)</option>
                <option value="withdrawal">Student Withdrawal</option>
              </select>
            </div>
            {transferForm.eventType === 'inter_campus_transfer' && (
              <>
                <div>
                  <label className="block font-medium mb-1">Destination Campus</label>
                  <select
                    value={transferForm.toCampusId}
                    onChange={(e) => setTransferForm({ ...transferForm, toCampusId: e.target.value })}
                    className="w-full border border-slate-200 rounded px-3 py-2"
                  >
                    {(bootstrap?.campuses || []).map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Destination Section</label>
                  <select
                    required
                    value={transferForm.toSectionId}
                    onChange={(e) => setTransferForm({ ...transferForm, toSectionId: e.target.value })}
                    className="w-full border border-slate-200 rounded px-3 py-2"
                  >
                    <option value="">Select section...</option>
                    {(bootstrap?.sections || [])
                      .filter((s) => s.campusId === transferForm.toCampusId)
                      .map((s) => (
                        <option key={s.id} value={s.id}>{classMap[s.classId]} — {s.name}</option>
                      ))}
                  </select>
                </div>
              </>
            )}
            <div>
              <label className="block font-medium mb-1">Remarks / Reason</label>
              <textarea
                value={transferForm.remarks}
                onChange={(e) => setTransferForm({ ...transferForm, remarks: e.target.value })}
                className="w-full border border-slate-200 rounded px-3 py-2"
                rows={2}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setTransferOpen(false)} className="px-4 py-2 border border-slate-200 rounded">Cancel</button>
              <button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded disabled:opacity-60">Confirm Lifecycle Action</button>
            </div>
          </form>
        </Modal>

        <Modal open={!!editForm} onClose={() => setEditForm(null)} title="Edit Student Details" wide>
          {editForm && (
            <form onSubmit={handleEditStudent} className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div><label className="block font-medium mb-1">First Name *</label><input required value={editForm.firstName} onChange={(e) => setEditForm({ ...editForm, firstName: capitalizeWords(e.target.value) })} className="w-full border border-slate-200 rounded px-3 py-2" /></div>
              <div><label className="block font-medium mb-1">Last Name *</label><input required value={editForm.lastName} onChange={(e) => setEditForm({ ...editForm, lastName: capitalizeWords(e.target.value) })} className="w-full border border-slate-200 rounded px-3 py-2" /></div>
              <div>
                <label className="block font-medium mb-1">Gender</label>
                <select value={editForm.gender} onChange={(e) => setEditForm({ ...editForm, gender: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
                  <option value="male">Male</option><option value="female">Female</option>
                </select>
              </div>
              <div><label className="block font-medium mb-1">Date of Birth *</label><input type="date" required value={editForm.dateOfBirth} onChange={(e) => setEditForm({ ...editForm, dateOfBirth: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" /></div>
              <div><label className="block font-medium mb-1">NADRA B-Form</label><input placeholder="35202-xxxxxxx-x" value={editForm.bFormNumber} onChange={(e) => setEditForm({ ...editForm, bFormNumber: formatBForm(e.target.value) })} className="w-full border border-slate-200 rounded px-3 py-2" /></div>
              <div>
                <label className="block font-medium mb-1">Blood Group</label>
                <select value={editForm.bloodGroup} onChange={(e) => setEditForm({ ...editForm, bloodGroup: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
                  <option value="">Not known</option>
                  {BLOOD_GROUPS.map((g) => <option key={g} value={g}>{g}</option>)}
                </select>
              </div>
              <div><label className="block font-medium mb-1">Emergency Contact *</label><input required value={editForm.emergencyContact} onChange={(e) => setEditForm({ ...editForm, emergencyContact: cleanPhone(e.target.value) })} className="w-full border border-slate-200 rounded px-3 py-2" /></div>
              <div><label className="block font-medium mb-1">City *</label><input required value={editForm.city} onChange={(e) => setEditForm({ ...editForm, city: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" /></div>
              <div className="sm:col-span-2"><label className="block font-medium mb-1">Address *</label><input required value={editForm.address} onChange={(e) => setEditForm({ ...editForm, address: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" /></div>
              <fieldset className="sm:col-span-2">
                <legend className="font-medium mb-1">Fee Concessions</legend>
                {discounts.length === 0 && <p className="text-slate-500">No concessions are defined for this school.</p>}
                <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                  {discounts
                    .filter((d) => d.isActive || editForm.concessionIds.includes(d.id))
                    .map((d) => (
                      <label key={d.id} className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editForm.concessionIds.includes(d.id)}
                          onChange={(e) =>
                            setEditForm({
                              ...editForm,
                              concessionIds: e.target.checked
                                ? [...editForm.concessionIds, d.id]
                                : editForm.concessionIds.filter((id: string) => id !== d.id),
                            })
                          }
                        />
                        {d.name}
                      </label>
                    ))}
                </div>
              </fieldset>
              <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditForm(null)} className="px-4 py-2 border border-slate-200 rounded">Cancel</button>
                <button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded disabled:opacity-60">Save Changes</button>
              </div>
            </form>
          )}
        </Modal>

        <Modal open={discOpen} onClose={() => setDiscOpen(false)} title="Log Disciplinary Note">
          <form onSubmit={handleAddDisciplinary} className="space-y-3 text-xs">
            <input required placeholder="Incident title" value={discForm.title} onChange={(e) => setDiscForm({ ...discForm, title: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
            <select value={discForm.severity} onChange={(e) => setDiscForm({ ...discForm, severity: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
              <option value="minor">Minor</option><option value="moderate">Moderate</option><option value="major">Major</option>
            </select>
            <input required placeholder="Action taken" value={discForm.action} onChange={(e) => setDiscForm({ ...discForm, action: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
            <div className="flex justify-end gap-2"><button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-800 text-white rounded font-semibold disabled:opacity-60">Save Record</button></div>
          </form>
        </Modal>
      </div>
    );
  }

  // DIRECTORY VIEW
  const filtered = studentsList.filter((s) => {
    const q = search.toLowerCase();
    const matchesSearch =
      !q ||
      `${s.firstName} ${s.lastName}`.toLowerCase().includes(q) ||
      s.admissionNumber.toLowerCase().includes(q) ||
      (s.primaryGuardian?.guardianPhone || '').includes(q);
    const matchesClass = filterClass === 'all' || s.enrollment?.classId === filterClass;
    return matchesSearch && matchesClass;
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Student Information System"
        subtitle={`${studentsList.length} students registered in active campus`}
        actions={
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() =>
                handleExportBulkIdCardsPdf(
                  selectedIds.length > 0 ? filtered.filter((s) => selectedIds.includes(s.id)) : filtered,
                )
              }
              disabled={exportingPdf || filtered.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-indigo-200 text-indigo-900 text-xs font-semibold rounded-md hover:bg-indigo-50 disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              <FileDown className="w-3.5 h-3.5 text-indigo-700" />
              {exportingPdf
                ? 'Exporting PDF...'
                : `Export ID Cards PDF ${selectedIds.length > 0 ? `(${selectedIds.length})` : `(${filtered.length})`}`}
            </button>
            <button
              onClick={() => setBulkIdCardsOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 text-xs font-medium rounded-md hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <QrCode className="w-3.5 h-3.5 text-indigo-700" />
              Print QR ID Cards {selectedIds.length > 0 ? `(${selectedIds.length})` : ''}
            </button>
            <button
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 text-xs font-medium rounded-md hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
            {can('students.create') && (
              <>
                <button
                  onClick={() => setImportOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 text-xs font-medium rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Bulk Import
                </button>
                <button
                  onClick={() => setAddOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-800 text-white text-xs font-semibold rounded-md hover:bg-indigo-900 cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Add Student
                </button>
              </>
            )}
          </div>
        }
      />

      <div className="bg-white border border-slate-200 rounded-lg">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, admission #, phone..."
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-md"
              />
            </div>
            <select
              value={filterClass}
              onChange={(e) => setFilterClass(e.target.value)}
              className="text-xs border border-slate-200 rounded-md px-2.5 py-1.5 bg-white"
            >
              <option value="all">All Classes</option>
              {campusClasses.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>

          {selectedIds.length > 0 && can('students.edit') && (
            <button
              onClick={() => setPromoteOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 text-white text-xs font-semibold rounded cursor-pointer"
            >
              <TrendingUp className="w-3.5 h-3.5" />
              Promote Selected ({selectedIds.length})
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 uppercase tracking-wider">
                <th className="py-3 px-4 w-8">
                  <input
                    type="checkbox"
                    checked={selectedIds.length > 0 && selectedIds.length === filtered.length}
                    onChange={(e) => setSelectedIds(e.target.checked ? filtered.map((s) => s.id) : [])}
                  />
                </th>
                <th className="py-3 px-4 font-semibold">Adm No</th>
                <th className="py-3 px-4 font-semibold">Student Name</th>
                <th className="py-3 px-4 font-semibold">Class &amp; Section</th>
                <th className="py-3 px-4 font-semibold">Roll #</th>
                <th className="py-3 px-4 font-semibold">Guardian &amp; Phone</th>
                <th className="py-3 px-4 font-semibold">Status</th>
                <th className="py-3 px-4 font-semibold text-right">Profile</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={8} className="py-8 text-center text-slate-500">Loading students...</td></tr>
              ) : (
                filtered.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(s.id)}
                        onChange={(e) =>
                          setSelectedIds((prev) =>
                            e.target.checked ? [...prev, s.id] : prev.filter((id) => id !== s.id),
                          )
                        }
                      />
                    </td>
                    <td className="py-3 px-4 font-mono font-semibold text-indigo-900">{s.admissionNumber}</td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{s.firstName} {s.lastName}</div>
                      <div className="text-slate-400 font-mono">{s.bFormNumber || 'No B-Form'}</div>
                    </td>
                    <td className="py-3 px-4 text-slate-800">
                      {classMap[s.enrollment?.classId] || '—'} · {sectionMap[s.enrollment?.sectionId] || '—'}
                    </td>
                    <td className="py-3 px-4 font-mono">{s.enrollment?.rollNumber || '—'}</td>
                    <td className="py-3 px-4">
                      <div>{s.primaryGuardian?.guardianName || '—'}</div>
                      <div className="font-mono text-slate-500">{s.primaryGuardian?.guardianPhone || s.emergencyContact}</div>
                    </td>
                    <td className="py-3 px-4"><StatusLabel status={s.status} /></td>
                    <td className="py-3 px-4 text-right">
                      <button
                        onClick={() => setSelectedStudentId(s.id)}
                        className="px-2.5 py-1 text-xs font-medium bg-indigo-50 text-indigo-800 border border-indigo-200 rounded hover:bg-indigo-100 cursor-pointer"
                      >
                        10-Tab Profile
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Direct Student Admission" wide>
        <form onSubmit={handleAddStudent} className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div><label className="block font-medium mb-1">First Name *</label><input required value={addForm.firstName} onChange={(e) => setAddForm({ ...addForm, firstName: capitalizeWords(e.target.value) })} className="w-full border border-slate-200 rounded px-3 py-2" /></div>
          <div><label className="block font-medium mb-1">Last Name *</label><input required value={addForm.lastName} onChange={(e) => setAddForm({ ...addForm, lastName: capitalizeWords(e.target.value) })} className="w-full border border-slate-200 rounded px-3 py-2" /></div>
          <div>
            <label className="block font-medium mb-1">Class &amp; Section *</label>
            <select required value={addForm.sectionId || campusSections[0]?.id || ''} onChange={(e) => setAddForm({ ...addForm, sectionId: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
              {campusSections.map((sec) => (
                <option key={sec.id} value={sec.id}>{classMap[sec.classId]} — {sec.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium mb-1">Gender</label>
            <select value={addForm.gender} onChange={(e) => setAddForm({ ...addForm, gender: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
              <option value="male">Male</option><option value="female">Female</option>
            </select>
          </div>
          <div><label className="block font-medium mb-1">Date of Birth *</label><input type="date" required value={addForm.dateOfBirth} onChange={(e) => setAddForm({ ...addForm, dateOfBirth: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" /></div>
          <div><label className="block font-medium mb-1">NADRA B-Form</label><input {...BFORM_INPUT} value={addForm.bFormNumber} onChange={(e) => setAddForm({ ...addForm, bFormNumber: formatBForm(e.target.value) })} className="w-full border border-slate-200 rounded px-3 py-2" /></div>
          <div>
            <label className="block font-medium mb-1">Blood Group</label>
            <select value={addForm.bloodGroup} onChange={(e) => setAddForm({ ...addForm, bloodGroup: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
              <option value="">Not known</option>
              {BLOOD_GROUPS.map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
          </div>
          <div><label className="block font-medium mb-1">Guardian Name *</label><input required value={addForm.guardianName} onChange={(e) => setAddForm({ ...addForm, guardianName: capitalizeWords(e.target.value) })} className="w-full border border-slate-200 rounded px-3 py-2" /></div>
          <div><label className="block font-medium mb-1">Guardian Phone *</label><input required {...PHONE_INPUT} value={addForm.guardianPhone} onChange={(e) => setAddForm({ ...addForm, guardianPhone: cleanPhone(e.target.value) })} className="w-full border border-slate-200 rounded px-3 py-2" /></div>
          <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAddOpen(false)} className="px-4 py-2 border border-slate-200 rounded">Cancel</button>
            <button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded disabled:opacity-60">Enroll Student</button>
          </div>
        </form>
      </Modal>

      <Modal open={importOpen} onClose={() => setImportOpen(false)} title="Bulk CSV Student Import" wide>
        <form onSubmit={handleBulkImport} className="space-y-3 text-xs">
          <p className="text-slate-600">Paste CSV rows with header: <code className="font-mono">firstName,lastName,gender,dateOfBirth,guardianName,guardianPhone</code></p>
          <div>
            <label className="block font-medium mb-1">Class &amp; Section for these students *</label>
            <select required value={importSectionId} onChange={(e) => setImportSectionId(e.target.value)} className="w-full border border-slate-200 rounded px-3 py-2">
              <option value="">Select section...</option>
              {campusSections.map((s) => (
                <option key={s.id} value={s.id}>{classMap[s.classId]} — {s.name}</option>
              ))}
            </select>
          </div>
          <p className="text-slate-500">Optional: add <span className="font-mono">class</span> and <span className="font-mono">section</span> columns (for example Class 5, A) to enrol the whole school in one file. Rows without them go to the section above.</p>
          <textarea rows={6} value={csvText} onChange={(e) => setCsvText(e.target.value)} className="w-full border border-slate-200 rounded p-3 font-mono" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setImportOpen(false)} className="px-4 py-2 border border-slate-200 rounded">Cancel</button>
            <button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded disabled:opacity-60">Import Students</button>
          </div>
        </form>
      </Modal>

      <Modal open={promoteOpen} onClose={() => setPromoteOpen(false)} title={`Promote ${promotableIds.length} Selected Students`}>
        {laterYears.length === 0 ? (
          <p className="text-xs text-slate-600">
            Students are promoted into a later academic year, and there is none after {activeYearLabel || 'the current one'} yet. Add it first under Academics, Academic Calendar.
          </p>
        ) : (
        <form onSubmit={handlePromote} className="space-y-4 text-xs">
          <div>
            <label className="block font-medium mb-1">Target Academic Year</label>
            <select value={promoteForm.targetAcademicYearId || laterYears[laterYears.length - 1].id} onChange={(e) => setPromoteForm({ ...promoteForm, targetAcademicYearId: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
              {laterYears.map((y) => (
                <option key={y.id} value={y.id}>{y.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium mb-1">Target Class &amp; Section</label>
            <select required value={promoteForm.targetSectionId} onChange={(e) => setPromoteForm({ ...promoteForm, targetSectionId: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
              <option value="">Select section...</option>
              {campusSections.map((s) => (
                <option key={s.id} value={s.id}>{classMap[s.classId]} — {s.name}</option>
              ))}
            </select>
          </div>
          {promotableIds.length < selectedIds.length && (
            <p className="text-slate-500">{selectedIds.length - promotableIds.length} selected student(s) are not active and will be left out.</p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setPromoteOpen(false)} className="px-4 py-2 border border-slate-200 rounded">Cancel</button>
            <button type="submit" disabled={saving || promotableIds.length === 0} className="px-4 py-2 bg-emerald-700 text-white font-semibold rounded disabled:opacity-60">Confirm Promotion</button>
          </div>
        </form>
        )}
      </Modal>

      {/* Bulk Student QR ID Card Print Sheet */}
      <PrintSheetModal
        open={bulkIdCardsOpen}
        onClose={() => setBulkIdCardsOpen(false)}
        title={`Printable Student QR ID Cards (${selectedIds.length > 0 ? selectedIds.length : Math.min(20, filtered.length)} Students)`}
        extraActions={
          <button
            onClick={() =>
              handleExportBulkIdCardsPdf(
                selectedIds.length > 0 ? filtered.filter((s) => selectedIds.includes(s.id)) : filtered,
              )
            }
            disabled={exportingPdf || filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-800 rounded hover:bg-slate-50 disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5 text-indigo-700" />
            {exportingPdf ? 'Generating...' : 'Download A4 PDF Sheet'}
          </button>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(selectedIds.length > 0
            ? filtered.filter((s) => selectedIds.includes(s.id))
            : filtered.slice(0, 20)
          ).map((stu) => (
            <div key={stu.id} className="border-2 border-indigo-900 rounded-lg overflow-hidden bg-white break-inside-avoid">
              <div className="bg-indigo-900 text-white px-4 py-2.5 flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold">{bootstrap?.organization?.name}</div>
                  <div className="text-[10px] opacity-80">STUDENT IDENTITY CARD</div>
                </div>
                <span className="font-mono text-[10px] opacity-90">AY {activeYearLabel}</span>
              </div>
              <div className="p-4 flex items-center justify-between gap-3 text-xs">
                <div className="space-y-1 min-w-0">
                  <div className="font-bold text-sm text-slate-900 truncate">{stu.firstName} {stu.lastName}</div>
                  <div className="font-mono text-indigo-800 font-semibold">{stu.admissionNumber}</div>
                  <div className="text-slate-600">
                    {classMap[stu.enrollment?.classId] || '—'} · {sectionMap[stu.enrollment?.sectionId] || '—'} (Roll #{stu.enrollment?.rollNumber || '—'})
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono">
                    Emergency: {stu.primaryGuardian?.guardianPhone || stu.emergencyContact}
                  </div>
                </div>
                <div className="shrink-0 text-center">
                  <QrCodeGraphic value={`TALEEMCORE:STU:${stu.admissionNumber}`} size={76} alt={`QR ${stu.admissionNumber}`} />
                  <div className="text-[9px] font-mono text-slate-400 mt-0.5">GATE QR</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </PrintSheetModal>
    </div>
  );
};

/** A new campus or academic year starts the screen afresh, so no form keeps a class or section of the old one. */
export const StudentsModule: React.FC = () => {
  const { activeCampusId, activeAcademicYearId } = useErp();
  return <StudentsScreen key={`${activeCampusId}|${activeAcademicYearId}`} />;
};
