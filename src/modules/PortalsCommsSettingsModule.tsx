import React, { useState, useEffect, useCallback } from 'react';
import { Megaphone, Download, Shield, Save, Bell, Smartphone, QrCode, CheckCheck, BookOpen, CalendarCheck, CreditCard, MessageSquare, Send } from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { PageHeader, StatusLabel, Modal, KpiCard } from '../components/UiPrimitives';
import { QrCodeGraphic } from '../components/QrCodeGraphic';
import { GatewayCheckoutModal, type GatewayChallanTarget } from '../components/GatewayCheckoutModal';
import { formatPKR, formatDateShort, downloadCsv, DAY_NAMES } from '../lib/formatters';
import { exportStudentIdCardsPdf } from '../lib/idCardPdf';
import { exportReportCardPdf, computeAttendanceSummaryFromLogs } from '../lib/reportCardPdf';
import { authFetch } from '../lib/firebase';
import { UsersAccess } from '../components/UsersAccess';
import { useFormState } from '../lib/useFormState';
import { attendedDays } from '../lib/attendanceRate';

// ============================================================================
// PARENT PORTAL (STRICTLY SCOPED TO LINKED CHILDREN)
// ============================================================================

const amountDue = (inv: any) => (inv.status === 'void' ? 0 : Math.max(0, Number(inv.totalAmount) - Number(inv.paidAmount)));

const HowToPay: React.FC<{ inv: any }> = ({ inv }) => {
  if (!amountDue(inv)) return null;
  if (inv.oneBillNumber) return <div className="font-mono text-[10px] text-indigo-800">1-Bill ID: {inv.oneBillNumber}</div>;
  return <div className="text-[11px] text-slate-500">{inv.paymentInstructions || 'Pay by cash or bank at the campus office.'}</div>;
};

const HomeworkGrade: React.FC<{ hw: any; sub: any }> = ({ hw, sub }) => (
  <>
    {sub.marksAwarded != null && <div className="font-medium text-emerald-700">Marks: {sub.marksAwarded} / {hw.maxMarks}</div>}
    {sub.teacherFeedback && <div className="text-slate-600">Teacher: {sub.teacherFeedback}</div>}
  </>
);

export const ParentPortalModule: React.FC = () => {
  const { apiFetch, bootstrap, notify } = useErp();
  const [data, setData] = useState<any>(null);
  const [childIdx, setChildIdx] = useState(0);
  const [checkoutTarget, setCheckoutTarget] = useState<GatewayChallanTarget | null>(null);

  const classMap = Object.fromEntries((bootstrap?.classes || []).map((c) => [c.id, c.name]));
  const sectionMap = Object.fromEntries((bootstrap?.sections || []).map((s) => [s.id, s.name]));
  const subMap = Object.fromEntries((bootstrap?.subjects || []).map((s) => [s.id, s.name]));

  const load = useCallback(() => {
    apiFetch('/api/portal/parent')
      .then(setData)
      .catch((err) => notify(err.message, 'error'));
  }, [apiFetch, notify]);

  useEffect(() => {
    load();
  }, [load]);

  if (!data) return <div className="text-sm text-slate-500">Loading parent portal...</div>;
  if (!data.children?.length) {
    return <div className="bg-white border border-slate-200 rounded-lg p-8 text-sm text-slate-600">No children are linked to this parent account yet.</div>;
  }

  // A real school has no live payment provider yet, so online payment is demo-only.
  const online = Boolean(bootstrap?.organization?.isDemo);
  const active = data.children[childIdx] || data.children[0];
  const presentDays = attendedDays(active.attendance);
  const attRate = active.attendance.length ? `${Math.round((presentDays / active.attendance.length) * 100)}%` : '—';
  const unpaidBal = active.invoices.reduce((s: number, i: any) => s + amountDue(i), 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Parent & Guardian Portal"
        subtitle="Real-time attendance, fee challans, published report cards, and homework for your linked children"
        actions={
          <div className="flex flex-wrap gap-1.5">
            {data.children.map((ch: any, idx: number) => (
              <button
                key={ch.student.id}
                onClick={() => setChildIdx(idx)}
                className={`px-3 py-1.5 text-xs font-semibold rounded border cursor-pointer ${
                  idx === childIdx ? 'bg-indigo-800 text-white border-indigo-800' : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                {ch.student.firstName} {ch.student.lastName}
              </button>
            ))}
          </div>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <KpiCard label="Class & Roll #" value={`${classMap[active.enrollment?.classId] || '—'} · #${active.enrollment?.rollNumber || '—'}`} hint={sectionMap[active.enrollment?.sectionId]} />
        <KpiCard label="Attendance Rate" value={attRate} hint={`${presentDays} of ${active.attendance.length} days`} />
        <KpiCard label="Pending Fee Balance" value={formatPKR(unpaidBal)} hint={`${active.invoices.length} challans issued`} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">Fee Challans{online && ' & Online Payment'}</h3>
            {online && <span className="font-mono text-[11px] text-slate-500">JazzCash · Easypaisa · 1-Bill</span>}
          </div>
          {active.invoices.map((inv: any) => {
            const bal = amountDue(inv);
            return (
              <div key={inv.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 border-b border-slate-100">
                <div>
                  <div className="font-mono font-semibold text-slate-900">{inv.invoiceNumber}</div>
                  <div className="text-slate-500">Month {inv.billingMonth.slice(0, 7)} · Due {formatDateShort(inv.dueDate)}</div>
                  <HowToPay inv={inv} />
                </div>
                <div className="flex items-center gap-2 whitespace-nowrap">
                  <div className="text-right">
                    <div className="font-mono font-semibold">{formatPKR(bal > 0 ? bal : inv.totalAmount)}</div>
                    {Number(inv.paidAmount) > 0 && bal > 0 && (
                      <div className="font-mono text-[10px] text-slate-400">of {formatPKR(inv.totalAmount)}</div>
                    )}
                  </div>
                  <StatusLabel status={inv.status} />
                  {online && bal > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setCheckoutTarget({
                          ...inv,
                          studentName: `${active.student.firstName} ${active.student.lastName}`,
                          admissionNumber: active.student.admissionNumber,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded cursor-pointer whitespace-nowrap"
                    >
                      <Smartphone className="w-3.5 h-3.5" /> Pay Online
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">Published Exam Report Cards &amp; Homework</h3>
          {active.reportCards.length === 0 ? (
            <p className="text-slate-500">No examination report cards published yet.</p>
          ) : (
            active.reportCards.map((rc: any) => {
              const scales = data?.gradingScales || bootstrap?.organization?.gradingScales || [];
              const scale =
                scales.find((s: any) => s.id === rc.exam?.gradingScaleId) ||
                scales.find((s: any) => s.isDefault) ||
                scales[0];
              const campusName =
                bootstrap?.campuses.find((c) => c.id === active.student.campusId)?.name || 'Main Campus';
              const yearLabel =
                bootstrap?.academicYears.find((y: any) => y.isActive)?.name ||
                bootstrap?.academicYears[0]?.name ||
                'AY 2026-27';

              return (
                <div key={rc.report.id} className="p-3 bg-indigo-50/60 border border-indigo-200 rounded space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-indigo-950">
                    <span>{rc.exam.name}</span>
                    <div className="flex items-center gap-2 whitespace-nowrap">
                      <span className="font-mono">
                        {rc.report.percentage}% · Grade {rc.report.grade} (Pos #{rc.report.classPosition})
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          exportReportCardPdf({
                            schoolName: bootstrap?.organization?.name || 'TaleemCore School',
                            registrationNo: bootstrap?.organization?.registrationNo,
                            campusName,
                            academicYearLabel: yearLabel,
                            examName: rc.exam.name,
                            examPeriod: `${formatDateShort(rc.exam.startDate)} – ${formatDateShort(rc.exam.endDate)}`,
                            studentName: `${active.student.firstName} ${active.student.lastName}`,
                            admissionNumber: active.student.admissionNumber,
                            className: classMap[active.enrollment?.classId] || '—',
                            sectionName: sectionMap[active.enrollment?.sectionId] || '',
                            rollNumber: active.enrollment?.rollNumber || '—',
                            totalMarks: Number(rc.report.totalMarks),
                            obtainedMarks: Number(rc.report.obtainedMarks),
                            percentage: Number(rc.report.percentage),
                            grade: rc.report.grade,
                            isPassed: Boolean(rc.report.isPassed),
                            classPosition: rc.report.classPosition,
                            sectionPosition: rc.report.sectionPosition,
                            teacherRemarks: rc.report.teacherRemarks,
                            principalRemarks: rc.report.principalRemarks,
                            publishedAt: rc.report.publishedAt,
                            subjectBreakdown: rc.report.subjectBreakdown || [],
                            attendanceSummary: computeAttendanceSummaryFromLogs(active.attendance || []),
                            gradingScaleName: scale?.name,
                            gradingRules: scale?.rules,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 bg-indigo-800 hover:bg-indigo-900 text-white text-[11px] font-semibold rounded cursor-pointer"
                      >
                        <Download className="w-3 h-3" /> PDF
                      </button>
                    </div>
                  </div>
                  <p className="text-slate-600">{rc.report.teacherRemarks}</p>
                  {rc.report.principalRemarks && (
                    <p className="text-[11px] text-slate-500">Principal: {rc.report.principalRemarks}</p>
                  )}
                </div>
              );
            })
          )}
          <div className="pt-2 border-t border-slate-100">
            <div className="font-semibold text-slate-700 mb-1.5">Active Homework</div>
            {active.assignments.map((hw: any) => {
              const sub = active.submissions?.find((s: any) => s.assignmentId === hw.id);
              return (
                <div key={hw.id} className="py-1.5">
                  <div className="flex justify-between">
                    <span>{hw.title} ({subMap[hw.subjectId]})</span>
                    <span className="font-mono text-slate-500">{sub ? 'Submitted' : `Due ${formatDateShort(hw.dueAt)}`}</span>
                  </div>
                  {sub && <HomeworkGrade hw={hw} sub={sub} />}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <GatewayCheckoutModal
        open={!!checkoutTarget}
        onClose={() => setCheckoutTarget(null)}
        challan={checkoutTarget}
        gatewayFlags={data?.paymentGateways}
        onSuccess={async () => {
          load();
        }}
      />
    </div>
  );
};

// ============================================================================
// STUDENT PORTAL (STRICTLY SCOPED TO SELF)
// ============================================================================

export const StudentPortalModule: React.FC = () => {
  const { apiFetch, bootstrap, notify } = useErp();
  const [data, setData] = useState<any>(null);
  const [mobileFeed, setMobileFeed] = useState<any>(null);
  const [hwText, setHwText] = useState<Record<string, string>>({});
  const [quizAnswers, setQuizAnswers, resetQuizAnswers] = useFormState<Record<string, number>>({});
  const [checkoutTarget, setCheckoutTarget] = useState<GatewayChallanTarget | null>(null);

  const classMap = Object.fromEntries((bootstrap?.classes || []).map((c) => [c.id, c.name]));
  const sectionMap = Object.fromEntries((bootstrap?.sections || []).map((s) => [s.id, s.name]));
  const subMap = Object.fromEntries((bootstrap?.subjects || []).map((s) => [s.id, s.name]));

  const load = useCallback(() => {
    apiFetch('/api/portal/student')
      .then(setData)
      .catch((err) => notify(err.message, 'error'));
    apiFetch('/api/mobile/student')
      .then(setMobileFeed)
      .catch(() => {});
  }, [apiFetch, notify]);

  useEffect(() => {
    load();
  }, [load]);

  const handleHwSubmit = async (assignmentId: string) => {
    const submissionText = hwText[assignmentId]?.trim();
    if (!submissionText) return;
    try {
      await apiFetch(`/api/lms/assignments/${assignmentId}/submit`, {
        method: 'POST',
        body: JSON.stringify({ submissionText }),
      });
      notify('Homework submitted!');
      setHwText((t) => ({ ...t, [assignmentId]: '' }));
      load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleQuizSubmit = async (quizId: string) => {
    try {
      const res = await apiFetch(`/api/lms/quizzes/${quizId}/attempt`, {
        method: 'POST',
        body: JSON.stringify({ answers: quizAnswers }),
      });
      notify(`Quiz submitted! Auto-graded score: ${res.attempt.score}`);
      load();
      resetQuizAnswers();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  if (!data) return <div className="text-sm text-slate-500">Loading student portal...</div>;
  if (!data.student) {
    return <div className="bg-white border border-slate-200 rounded-lg p-8 text-sm text-slate-600">No student record is linked to this account.</div>;
  }

  const online = Boolean(bootstrap?.organization?.isDemo);
  const attendanceRate = mobileFeed?.attendanceSummary?.attendanceRate;
  const studentNotifications = mobileFeed?.notifications || [];
  const feeAlertsCount = studentNotifications.filter((n: any) => n.category === 'fee_alert').length;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome, ${data.student.firstName} ${data.student.lastName}`}
        subtitle={`${data.student.admissionNumber} · ${classMap[data.enrollment?.classId] || ''} · Roll #${data.enrollment?.rollNumber || ''}`}
        actions={
          <button
            onClick={() =>
              exportStudentIdCardsPdf({
                schoolName: bootstrap?.organization?.name || 'TaleemCore School',
                campusName:
                  bootstrap?.campuses.find((c) => c.id === data.student.campusId)?.name || 'Main Campus',
                academicYearLabel:
                  bootstrap?.academicYears.find((y: any) => y.isActive)?.name ||
                  bootstrap?.academicYears[0]?.name ||
                  'AY 2026-27',
                singleCardLayout: true,
                filename: `ID-Card-${data.student.admissionNumber}.pdf`,
                cards: [
                  {
                    admissionNumber: data.student.admissionNumber,
                    fullName: `${data.student.firstName} ${data.student.lastName}`,
                    className: classMap[data.enrollment?.classId] || 'Unassigned',
                    sectionName: sectionMap[data.enrollment?.sectionId] || '—',
                    rollNumber: data.enrollment?.rollNumber || '—',
                    bloodGroup: data.student.bloodGroup,
                    emergencyContact: data.student.emergencyContact,
                  },
                ],
              }).catch((err: any) => notify(err?.message || 'Failed to export ID card PDF.', 'error'))
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-800 text-white text-xs font-semibold rounded-md hover:bg-indigo-900 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Download ID Card PDF
          </button>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
        <KpiCard
          label="Attendance Rate"
          value={attendanceRate == null ? '—' : `${attendanceRate}%`}
          hint={`${mobileFeed?.attendanceSummary?.presentDays ?? 0} of ${mobileFeed?.attendanceSummary?.totalDays ?? 0} days`}
        />
        <KpiCard
          label="Pending Fee Balance"
          value={formatPKR(mobileFeed?.fees?.pendingBalance ?? 0)}
          hint={`${mobileFeed?.fees?.overdueCount ?? 0} overdue challan(s)`}
        />
        <KpiCard
          label="Fee & Alert Notifications"
          value={studentNotifications.length}
          hint={`${feeAlertsCount} fee notice(s)`}
        />
        <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex items-center gap-3">
          <QrCodeGraphic value={`TALEEMCORE:STU:${data.student.admissionNumber}`} size={72} alt="Student Gate QR" />
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Digital Gate Pass</div>
            <div className="text-xs font-mono font-bold text-slate-900 truncate mt-0.5">{data.student.admissionNumber}</div>
            <div className="text-[11px] text-slate-500">Scan at campus kiosk</div>
          </div>
        </div>
      </div>

      {studentNotifications.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <Bell className="w-4 h-4 text-indigo-700" /> My Fee &amp; Alert Notifications
            </h3>
            <span className="font-mono text-[11px] text-slate-500">Synced with Mobile Student Portal</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {studentNotifications.slice(0, 6).map((n: any) => (
              <div
                key={n.id}
                className={`p-3 rounded border ${
                  n.category === 'fee_alert'
                    ? 'bg-amber-50/70 border-amber-200'
                    : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">{n.title}</span>
                  <span className="px-1.5 py-0.5 text-[10px] font-mono uppercase rounded bg-white border border-slate-200 text-slate-600">
                    {n.category.replace('_', ' ')}
                  </span>
                </div>
                <p className="text-slate-600 mt-1">{n.message}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Fee Challans & Online Payment */}
      {data.invoices?.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <CreditCard className="w-4 h-4 text-emerald-700" /> My Fee Challans{online && ' & Online Payment'}
            </h3>
            {online && <span className="font-mono text-[11px] text-slate-500">JazzCash · Easypaisa · 1-Bill / 1Link</span>}
          </div>
          <div className="divide-y divide-slate-100">
            {data.invoices.map((inv: any) => {
              const bal = amountDue(inv);
              return (
                <div key={inv.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-mono font-semibold text-slate-900">{inv.invoiceNumber}</div>
                    <div className="text-slate-500">Month {inv.billingMonth.slice(0, 7)} · Due {formatDateShort(inv.dueDate)}</div>
                    <HowToPay inv={inv} />
                  </div>
                  <div className="flex items-center gap-2.5 whitespace-nowrap">
                    <span className="font-mono font-semibold">{formatPKR(bal > 0 ? bal : inv.totalAmount)}</span>
                    <StatusLabel status={inv.status} />
                    {online && bal > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setCheckoutTarget({
                            ...inv,
                            studentName: `${data.student.firstName} ${data.student.lastName}`,
                            admissionNumber: data.student.admissionNumber,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded cursor-pointer whitespace-nowrap"
                      >
                        <Smartphone className="w-3.5 h-3.5" /> Pay Online
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Published Exam Report Cards */}
      {data.reportCards?.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <BookOpen className="w-4 h-4 text-indigo-700" /> My Published Report Cards
            </h3>
            <span className="font-mono text-[11px] text-slate-500">Official Term Transcripts</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {data.reportCards.map((rc: any) => {
              const scales = data?.gradingScales || bootstrap?.organization?.gradingScales || [];
              const scale =
                scales.find((s: any) => s.id === rc.exam?.gradingScaleId) ||
                scales.find((s: any) => s.isDefault) ||
                scales[0];
              const campusName =
                bootstrap?.campuses.find((c) => c.id === data.student.campusId)?.name || 'Main Campus';
              const yearLabel =
                bootstrap?.academicYears.find((y: any) => y.isActive)?.name ||
                bootstrap?.academicYears[0]?.name ||
                'AY 2026-27';

              return (
                <div key={rc.report.id} className="p-3.5 rounded border border-indigo-200 bg-indigo-50/50 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-indigo-950">{rc.exam.name}</div>
                      <div className="font-mono text-[11px] text-slate-600">
                        {rc.report.obtainedMarks}/{rc.report.totalMarks} ({rc.report.percentage}%) · Grade{' '}
                        {rc.report.grade} · Class Pos #{rc.report.classPosition}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        exportReportCardPdf({
                          schoolName: bootstrap?.organization?.name || 'TaleemCore School',
                          registrationNo: bootstrap?.organization?.registrationNo,
                          campusName,
                          academicYearLabel: yearLabel,
                          examName: rc.exam.name,
                          examPeriod: `${formatDateShort(rc.exam.startDate)} – ${formatDateShort(rc.exam.endDate)}`,
                          studentName: `${data.student.firstName} ${data.student.lastName}`,
                          admissionNumber: data.student.admissionNumber,
                          className: classMap[data.enrollment?.classId] || '—',
                          sectionName: sectionMap[data.enrollment?.sectionId] || '',
                          rollNumber: data.enrollment?.rollNumber || '—',
                          totalMarks: Number(rc.report.totalMarks),
                          obtainedMarks: Number(rc.report.obtainedMarks),
                          percentage: Number(rc.report.percentage),
                          grade: rc.report.grade,
                          isPassed: Boolean(rc.report.isPassed),
                          classPosition: rc.report.classPosition,
                          sectionPosition: rc.report.sectionPosition,
                          teacherRemarks: rc.report.teacherRemarks,
                          principalRemarks: rc.report.principalRemarks,
                          publishedAt: rc.report.publishedAt,
                          subjectBreakdown: rc.report.subjectBreakdown || [],
                          attendanceSummary: computeAttendanceSummaryFromLogs(data.attendance || []),
                          gradingScaleName: scale?.name,
                          gradingRules: scale?.rules,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-indigo-800 hover:bg-indigo-900 text-white font-semibold rounded cursor-pointer whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" /> Download PDF
                    </button>
                  </div>
                  {rc.report.teacherRemarks && (
                    <p className="text-slate-600">Teacher: {rc.report.teacherRemarks}</p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Study Materials & Downloads */}
      {data.materials?.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs">
          <h3 className="text-sm font-semibold text-slate-900">Class Study Materials</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {data.materials.map((m: any) => {
              const isInternal = String(m.fileUrl || '').startsWith('/api/');
              const isSafeExternal = /^https?:\/\//i.test(String(m.fileUrl || ''));
              return (
                <div key={m.id} className="p-3 rounded border border-slate-200 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 truncate">{m.title}</div>
                    <div className="text-slate-500">
                      {subMap[m.subjectId] || 'Subject'} · <span className="font-mono">{m.fileType}</span>
                    </div>
                  </div>
                  {isInternal ? (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const res = await authFetch(m.fileUrl);
                          if (!res.ok) throw new Error('Unable to download study material.');
                          const blob = await res.blob();
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          const ext = String(m.fileType || 'pdf').toLowerCase();
                          const safeName = String(m.description || m.title || 'study-material').replace(/[^a-zA-Z0-9._ -]+/g, '_');
                          a.download = safeName.toLowerCase().endsWith(`.${ext}`) ? safeName : `${safeName}.${ext}`;
                          document.body.appendChild(a);
                          a.click();
                          a.remove();
                          URL.revokeObjectURL(url);
                        } catch (err: any) {
                          notify(err.message || 'Unable to download study material.', 'error');
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-indigo-50 text-indigo-800 border border-indigo-200 rounded font-semibold hover:bg-indigo-100 cursor-pointer whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" /> Download
                    </button>
                  ) : isSafeExternal ? (
                    <a
                      href={m.fileUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2.5 py-1.5 bg-indigo-50 text-indigo-800 border border-indigo-200 rounded font-medium whitespace-nowrap"
                    >
                      Open
                    </a>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">My Homework &amp; Online Quizzes</h3>
          {data.assignments.map((hw: any) => {
            const sub = data.submissions.find((s: any) => s.assignmentId === hw.id);
            return (
              <div key={hw.id} className="border border-slate-200 rounded p-3 space-y-2">
                <div className="flex justify-between font-semibold">
                  <span>{hw.title}</span>
                  <span className="font-mono text-slate-500">Due {formatDateShort(hw.dueAt)}</span>
                </div>
                {sub ? (
                  <>
                    <div className="text-emerald-700 font-medium">Submitted: {sub.submissionText}</div>
                    <HomeworkGrade hw={hw} sub={sub} />
                  </>
                ) : (
                  <div className="flex gap-2">
                    <input value={hwText[hw.id] || ''} onChange={(e) => setHwText({ ...hwText, [hw.id]: e.target.value })} placeholder="Type answer or link..." className="flex-1 border border-slate-200 rounded px-2 py-1" />
                    <button onClick={() => handleHwSubmit(hw.id)} className="px-3 py-1 bg-indigo-800 text-white rounded font-semibold cursor-pointer">Submit</button>
                  </div>
                )}
              </div>
            );
          })}

          {data.quizzes.map((q: any) => {
            const att = data.quizAttempts.find((a: any) => a.quizId === q.id);
            return (
              <div key={q.id} className="border border-indigo-200 bg-indigo-50/40 rounded p-3 space-y-2">
                <div className="flex justify-between font-semibold">
                  <span>Quiz: {q.title}</span>
                  {att && <span className="font-mono text-emerald-700">Score: {att.score} / {q.questions.reduce((n: number, qu: any) => n + Number(qu.marks || 0), 0)}</span>}
                </div>
                {!att && q.questions.map((qu: any) => (
                  <div key={qu.id} className="space-y-1">
                    <div className="font-medium">{qu.questionText}</div>
                    <div className="flex flex-wrap gap-2">
                      {qu.options.map((opt: string, idx: number) => (
                        <label key={idx} className="flex items-center gap-1 cursor-pointer">
                          <input type="radio" name={qu.id} checked={quizAnswers[qu.id] === idx} onChange={() => setQuizAnswers({ ...quizAnswers, [qu.id]: idx })} />
                          {opt}
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
                {!att && (
                  <button onClick={() => handleQuizSubmit(q.id)} className="px-3 py-1.5 bg-indigo-800 text-white font-semibold rounded cursor-pointer">Submit Quiz</button>
                )}
              </div>
            );
          })}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">Weekly Class Timetable (Mon–Sat)</h3>
          {[1, 2, 3, 4, 5, 6].map((day) => {
            const slots = data.timetable.filter((t: any) => t.dayOfWeek === day);
            return (
              <div key={day} className="border-b border-slate-100 pb-2">
                <div className="font-semibold text-slate-800">{DAY_NAMES[day]}</div>
                <div className="flex flex-wrap gap-2 mt-1">
                  {slots.map((sl: any) => (
                    <span key={sl.id} className="px-2 py-1 bg-slate-50 border border-slate-200 rounded font-mono">
                      {sl.periodCode}: {subMap[sl.subjectId]} ({sl.classroomCode})
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {data.libraryIssues?.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 text-xs">
          <h3 className="text-sm font-semibold text-slate-900 mb-2">My Library Books</h3>
          <div className="divide-y divide-slate-100">
            {data.libraryIssues.map(({ issue, book }: any) => (
              <div key={issue.id} className="py-2 flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-slate-900">{book.title}</div>
                  <div className="text-slate-500">
                    Due {formatDateShort(issue.dueDate)}
                    {Number(issue.fineAmount) > 0 && ` · Fine ${formatPKR(issue.fineAmount)}`}
                  </div>
                </div>
                <StatusLabel status={issue.status} />
              </div>
            ))}
          </div>
        </div>
      )}

      <GatewayCheckoutModal
        open={!!checkoutTarget}
        onClose={() => setCheckoutTarget(null)}
        challan={checkoutTarget}
        gatewayFlags={data?.paymentGateways}
        onSuccess={async () => {
          load();
        }}
      />
    </div>
  );
};

// ============================================================================
// TEACHER PORTAL (SCOPED TO ASSIGNED SECTIONS, TIMETABLE & ALERTS)
// ============================================================================

export const TeacherPortalModule: React.FC = () => {
  const { apiFetch, activeCampusId, notify, setActiveModule } = useErp();
  const [data, setData] = useState<any>(null);

  const load = useCallback(() => {
    apiFetch('/api/mobile/teacher')
      .then(setData)
      .catch((err) => notify(err.message, 'error'));
  }, [apiFetch, notify]);

  useEffect(() => {
    load();
  }, [load, activeCampusId]);

  if (!data) return <div className="text-sm text-slate-500">Loading teacher portal...</div>;
  if (!data.teacher) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-8 text-sm text-slate-600">
        No teacher profile is linked to this account in the selected campus.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Teacher Portal — ${data.teacher.fullName}`}
        subtitle={`${data.teacher.employeeCode} · ${data.teacher.designation} · ${data.teacher.department}`}
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard label="Assigned Class Slots" value={data.assignedClasses?.length || 0} hint="Active academic year" />
        <KpiCard label="Weekly Periods" value={data.timetable?.length || 0} hint="Scheduled timetable" />
        <KpiCard label="Ungraded Submissions" value={data.ungradedSubmissionsCount || 0} hint="Pending LMS review" />
        <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex items-center gap-3">
          <QrCodeGraphic value={data.teacher.qrPayload} size={72} alt="Teacher Staff Gate QR" />
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Staff Gate Pass</div>
            <div className="text-xs font-mono font-bold text-slate-900 truncate mt-0.5">{data.teacher.employeeCode}</div>
            <div className="text-[11px] text-slate-500">Kiosk attendance scan</div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 text-xs">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
            <BookOpen className="w-4 h-4 text-indigo-700" /> My Assigned Classes &amp; Subjects
          </h3>
          {data.assignedClasses?.length === 0 ? (
            <div className="text-slate-500 py-4">No section/subject allocations assigned yet.</div>
          ) : (
            data.assignedClasses.map((a: any) => (
              <div key={a.id} className="p-3 border border-slate-200 rounded flex items-center justify-between">
                <div>
                  <div className="font-semibold text-slate-900">{a.className} · {a.sectionName}</div>
                  <div className="text-slate-500">{a.subjectName}</div>
                </div>
                <div className="text-right space-y-1">
                  <span className="font-mono text-indigo-900 font-semibold">{a.studentCount} students</span>
                  <div className="flex gap-3 justify-end">
                    <button type="button" onClick={() => setActiveModule('attendance')} className="text-indigo-800 font-medium cursor-pointer">Attendance</button>
                    <button type="button" onClick={() => setActiveModule('lms')} className="text-indigo-800 font-medium cursor-pointer">Homework</button>
                  </div>
                </div>
              </div>
            ))
          )}

          <div className="pt-3 border-t border-slate-100 space-y-2">
            <h4 className="font-semibold text-slate-800 flex items-center gap-1.5">
              <CalendarCheck className="w-3.5 h-3.5 text-indigo-700" /> Recent Attendance &amp; Leave Status
            </h4>
            {data.attendanceHistory?.slice(0, 5).map((att: any) => (
              <div key={att.id} className="flex items-center justify-between py-1 border-b border-slate-100">
                <span className="font-mono text-slate-600">{formatDateShort(att.attendanceDate)}</span>
                <StatusLabel status={att.status} />
              </div>
            ))}
            {data.leaveApplications?.slice(0, 3).map((lv: any) => (
              <div key={lv.id} className="flex items-center justify-between p-2 bg-slate-50 border border-slate-200 rounded">
                <span>{lv.leaveType} ({lv.startDate} to {lv.endDate})</span>
                <StatusLabel status={lv.status} />
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-7 space-y-6">
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">Weekly Teaching Schedule</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {[1, 2, 3, 4, 5, 6].map((day) => {
                const slots = (data.timetable || []).filter((t: any) => t.dayOfWeek === day);
                return (
                  <div key={day} className="p-2.5 border border-slate-200 rounded bg-slate-50/50">
                    <div className="font-semibold text-slate-800 mb-1">{DAY_NAMES[day]}</div>
                    {slots.length === 0 ? (
                      <div className="text-slate-400">No periods</div>
                    ) : (
                      slots.map((sl: any) => (
                        <div key={sl.id} className="font-mono text-[11px] text-slate-700 py-0.5">
                          {sl.periodCode}: {sl.subjectName} ({sl.className} {sl.sectionName}) · {sl.classroomCode}
                        </div>
                      ))
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <Bell className="w-4 h-4 text-indigo-700" /> Teacher Alert Notifications &amp; Homework Queue
            </h3>
            {(data.notifications || []).slice(0, 6).map((n: any) => (
              <div key={n.id} className="p-3 border border-slate-200 rounded bg-slate-50/70">
                <div className="flex justify-between items-center gap-2">
                  <span className="font-semibold text-slate-900">{n.title}</span>
                  <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 bg-white border border-slate-200 rounded text-slate-600">
                    {n.category.replace('_', ' ')}
                  </span>
                </div>
                <p className="text-slate-600 mt-1">{n.message}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// COMMUNICATIONS & MOBILE PORTALS HUB
// ============================================================================

export const CommunicationsModule: React.FC = () => {
  const { apiFetch, activeCampusId, bootstrap, can, notify, refreshBootstrap } = useErp();
  const canManage = can('communications.manage');
  const [sectionTab, setSectionTab] = useState<'sms' | 'alerts' | 'mobile_api'>(canManage ? 'sms' : 'alerts');
  const [data, setData] = useState<any>({ announcements: [], notifications: [] });
  const [notifCategory, setNotifCategory] = useState<'all' | 'fee_alert' | 'attendance_alert' | 'approval_alert' | 'exam_alert' | 'announcement'>('all');
  const [mobileNotifs, setMobileNotifs] = useState<any[]>([]);
  const [smsOverview, setSmsOverview] = useState<any>(null);
  const [smsForm, setSmsForm, resetSmsForm] = useFormState({
    audience: 'fee_defaulters' as 'fee_defaulters' | 'all_guardians' | 'class_guardians' | 'all_staff' | 'custom',
    classId: '',
    customPhones: '',
    title: 'Fee Reminder',
    message: '',
  });
  const [sendingSms, setSendingSms] = useState(false);
  const [savingSmsSettings, setSavingSmsSettings] = useState(false);

  const [portalPreview, setPortalPreview] = useState<'student' | 'teacher' | 'admin'>('student');
  const [previewPayload, setPreviewPayload] = useState<any>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [form, setForm, resetForm] = useFormState({ title: '', body: '', audience: 'all', allCampuses: true });

  const campusClasses = (bootstrap?.classes || []).filter((c) => c.campusId === activeCampusId);

  // The sender's own copy of a homework notice; the families' copy is changed along with it.
  const editHomeworkNotice = async (n: any) => {
    const message = window.prompt('Change the homework message', n.message);
    if (!message?.trim()) return;
    try {
      await apiFetch(`/api/lms/homework-notice/${n.id}`, { method: 'PATCH', body: JSON.stringify({ title: n.title.replace(/^Sent: /, ''), message }) });
      notify('Homework notice updated.');
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };
  const deleteHomeworkNotice = async (n: any) => {
    if (!window.confirm('Delete this homework notice for students and parents too?')) return;
    try {
      await apiFetch(`/api/lms/homework-notice/${n.id}`, { method: 'DELETE' });
      notify('Homework notice deleted.');
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const load = useCallback(async () => {
    try {
      const [commRes, mobRes, smsRes] = await Promise.all([
        apiFetch('/api/communications'),
        apiFetch(`/api/mobile/notifications?category=${notifCategory}`),
        canManage ? apiFetch('/api/communications/sms/overview') : null,
      ]);
      setData(commRes);
      setMobileNotifs(mobRes.notifications || []);
      setSmsOverview(smsRes);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  }, [apiFetch, canManage, notifCategory, notify]);

  useEffect(() => {
    load();
  }, [load, activeCampusId]);

  const handleToggleSmsSettings = async (nextSmsEnabled: boolean, nextAutoAbsent: boolean) => {
    setSavingSmsSettings(true);
    try {
      await apiFetch('/api/communications/sms/settings', {
        method: 'PATCH',
        body: JSON.stringify({ smsEnabled: nextSmsEnabled, autoNotifyAbsentParents: nextAutoAbsent }),
      });
      notify('SMS notification automation settings updated.');
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSavingSmsSettings(false);
    }
  };

  const handleSendSms = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendingSms(true);
    try {
      const res = await apiFetch('/api/communications/sms/send', {
        method: 'POST',
        body: JSON.stringify(smsForm),
      });
      notify(
        `SMS dispatched to ${res.sentCount} recipient${res.sentCount === 1 ? '' : 's'} via ${res.providerMode} mode${
          res.failedCount > 0 ? ` (${res.failedCount} failed)` : ''
        }${res.skippedCount > 0 ? `. ${res.skippedCount} were NOT sent: the list was too long for one go` : ''}.`,
      );
      resetSmsForm();
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSendingSms(false);
    }
  };

  const handlePreviewPortal = async (portal: 'student' | 'teacher' | 'admin') => {
    setPortalPreview(portal);
    setPreviewLoading(true);
    try {
      const res = await apiFetch(`/api/mobile/${portal}`);
      setPreviewPayload(res);
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await apiFetch('/api/mobile/notifications/mark-all-read', { method: 'POST' });
      notify('All notifications marked as read.');
      await Promise.all([load(), refreshBootstrap()]);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/communications/announcements', {
        method: 'POST',
        body: JSON.stringify({
          title: form.title,
          body: form.body,
          targetRoles: [form.audience],
          campusId: form.allCampuses ? null : activeCampusId,
        }),
      });
      notify('Announcement published.');
      setOpen(false);
      resetForm();
      await Promise.all([load(), refreshBootstrap()]);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const smsSegments = Math.max(1, Math.ceil((smsForm.message.length || 1) / 160));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Communications, SMS Alerts & Mobile Hub"
        subtitle="Bulk & automated SMS notifications, categorized fee/attendance alerts, announcements, and Mobile App APIs"
        actions={
          <div className="flex flex-wrap gap-2">
            <button
              onClick={handleMarkAllRead}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap"
            >
              <CheckCheck className="w-4 h-4" /> Mark All Read
            </button>
            {canManage && (
              <button onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-800 text-white text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap">
                <Megaphone className="w-4 h-4" /> New Announcement
              </button>
            )}
          </div>
        }
      />

      <div className="flex flex-wrap gap-1 border-b border-slate-200">
        {[
          ...(canManage ? [{ id: 'sms', label: `SMS Notifications (${smsOverview?.smsLogs?.length ?? 0})` }] : []),
          { id: 'alerts', label: `Alerts & Announcements (${mobileNotifs.length})` },
          ...(canManage ? [{ id: 'mobile_api', label: 'Mobile App Portals API' }] : []),
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setSectionTab(t.id as any)}
            className={`px-4 py-2 text-xs font-medium border-b-2 cursor-pointer whitespace-nowrap ${
              sectionTab === t.id
                ? 'border-indigo-800 text-indigo-900 font-semibold'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {sectionTab === 'sms' && (
        <div className="space-y-6 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              label="SMS Dispatch Engine"
              value={
                smsOverview?.gatewayStatus?.providerMode === 'twilio'
                  ? 'Twilio Live'
                  : smsOverview?.gatewayStatus?.providerMode === 'webhook'
                    ? 'HTTPS Webhook'
                    : 'Built-in Queue'
              }
              hint={`Sender: ${smsOverview?.gatewayStatus?.senderLabel || 'TaleemCore SMS Queue'}`}
            />
            <KpiCard
              label="Total SMS Logged"
              value={smsOverview?.smsLogs?.length ?? 0}
              hint={smsOverview?.smsEnabled ? 'Automated SMS triggers active' : 'Automated triggers paused'}
            />
            <KpiCard
              label="Parent Contacts"
              value={smsOverview?.counts?.activeStudents ?? 0}
              hint={`${smsOverview?.counts?.feeDefaulters ?? 0} with open/overdue challans`}
            />
            <KpiCard
              label="Staff Contacts"
              value={smsOverview?.counts?.activeStaff ?? 0}
              hint="Active campus employees"
            />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            {/* SMS Composer */}
            <form onSubmit={handleSendSms} className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="border-b border-slate-100 pb-3">
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                  <MessageSquare className="w-4 h-4 text-indigo-700" /> Send SMS Notification
                </h3>
                <p className="text-slate-500 mt-0.5">
                  Send instant SMS notifications to parents, fee defaulters, class guardians, staff, or custom numbers.
                </p>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Target Audience</label>
                <select
                  value={smsForm.audience}
                  onChange={(e) => setSmsForm({ ...smsForm, audience: e.target.value as any })}
                  className="w-full border border-slate-200 rounded px-2.5 py-2 bg-white"
                >
                  <option value="fee_defaulters">
                    Fee Defaulters / Open Challans ({smsOverview?.counts?.feeDefaulters ?? 0} students)
                  </option>
                  <option value="all_guardians">
                    All Active Student Guardians ({smsOverview?.counts?.activeStudents ?? 0} students)
                  </option>
                  <option value="class_guardians">Specific Class Guardians</option>
                  <option value="all_staff">
                    All Active Campus Staff ({smsOverview?.counts?.activeStaff ?? 0} staff)
                  </option>
                  <option value="custom">Custom Phone Numbers</option>
                </select>
              </div>

              {smsForm.audience === 'class_guardians' && (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Select Class *</label>
                  <select
                    required
                    value={smsForm.classId}
                    onChange={(e) => setSmsForm({ ...smsForm, classId: e.target.value })}
                    className="w-full border border-slate-200 rounded px-2.5 py-2 bg-white"
                  >
                    <option value="">Choose class...</option>
                    {campusClasses.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
              )}

              {smsForm.audience === 'custom' && (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Recipient Phone Numbers *</label>
                  <textarea
                    required
                    rows={2}
                    value={smsForm.customPhones}
                    onChange={(e) => setSmsForm({ ...smsForm, customPhones: e.target.value })}
                    placeholder="+923001234567, 0321-7654321"
                    className="w-full border border-slate-200 rounded px-3 py-2 font-mono"
                  />
                </div>
              )}

              <div>
                <label className="block font-medium text-slate-700 mb-1">Alert Title / Category Label</label>
                <input
                  required
                  value={smsForm.title}
                  onChange={(e) => setSmsForm({ ...smsForm, title: e.target.value })}
                  placeholder="e.g. Monthly Fee Reminder"
                  className="w-full border border-slate-200 rounded px-3 py-2"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-medium text-slate-700">SMS Message Body *</label>
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {smsForm.message.length}/640 · {smsSegments} SMS segment{smsSegments === 1 ? '' : 's'}
                  </span>
                </div>
                <textarea
                  required
                  rows={4}
                  maxLength={640}
                  value={smsForm.message}
                  onChange={(e) => setSmsForm({ ...smsForm, message: e.target.value })}
                  placeholder="Dear Parent, please clear your child's monthly fee challan before the due date to avoid late surcharge."
                  className="w-full border border-slate-200 rounded px-3 py-2"
                />
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {[
                    {
                      label: 'Fee Due Template',
                      title: 'Fee Due Reminder',
                      body: `${bootstrap?.organization?.name || 'School'}: Monthly fee challan is due. Please deposit at bank/counter before due date to avoid late fee surcharge.`,
                    },
                    {
                      label: 'PTM Notice',
                      title: 'Parent Teacher Meeting',
                      body: `${bootstrap?.organization?.name || 'School'}: Parent-Teacher Meeting is scheduled this Saturday 9:00 AM - 1:00 PM. Your attendance is requested.`,
                    },
                    {
                      label: 'Campus Holiday',
                      title: 'Campus Holiday Notice',
                      body: `${bootstrap?.organization?.name || 'School'}: Campus will remain closed tomorrow. Classes will resume as per regular timetable.`,
                    },
                  ].map((tpl) => (
                    <button
                      key={tpl.label}
                      type="button"
                      onClick={() => setSmsForm((prev) => ({ ...prev, title: tpl.title, message: tpl.body }))}
                      className="px-2 py-1 border border-slate-200 rounded bg-slate-50 hover:bg-slate-100 text-slate-700 cursor-pointer"
                    >
                      {tpl.label}
                    </button>
                  ))}
                </div>
              </div>

              {can('communications.manage') && (
                <button
                  type="submit"
                  disabled={sendingSms}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 bg-indigo-800 hover:bg-indigo-900 disabled:opacity-50 text-white font-semibold rounded-md cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  {sendingSms ? 'Dispatching SMS...' : 'Dispatch SMS Notification'}
                </button>
              )}

              {/* Automation Settings */}
              <div className="pt-3 border-t border-slate-200 space-y-2.5">
                <div className="font-semibold text-slate-800">Automated SMS Triggers</div>
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={savingSmsSettings || (!can('communications.manage') && !can('settings.manage'))}
                    checked={Boolean(smsOverview?.smsEnabled)}
                    onChange={(e) =>
                      handleToggleSmsSettings(e.target.checked, Boolean(smsOverview?.autoNotifyAbsentParents))
                    }
                    className="mt-0.5"
                  />
                  <span>
                    <strong className="text-slate-900">Enable SMS Channel for Challans &amp; Late Surcharges</strong>
                    <span className="block text-slate-500">Automatically send SMS notices when challans are issued or late surcharges apply.</span>
                  </span>
                </label>
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={savingSmsSettings || (!can('communications.manage') && !can('settings.manage'))}
                    checked={Boolean(smsOverview?.autoNotifyAbsentParents)}
                    onChange={(e) =>
                      handleToggleSmsSettings(Boolean(smsOverview?.smsEnabled), e.target.checked)
                    }
                    className="mt-0.5"
                  />
                  <span>
                    <strong className="text-slate-900">Auto-SMS Parents on Student Absence</strong>
                    <span className="block text-slate-500">Dispatch an absent SMS alert to guardians whenever attendance marks a student absent.</span>
                  </span>
                </label>
              </div>
            </form>

            {/* SMS Delivery Log Table */}
            <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="p-4 border-b border-slate-200 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">SMS Dispatch &amp; Delivery Ledger</h3>
                  <p className="text-slate-500">Normalized E.164 recipient numbers, event codes, and gateway delivery status</p>
                </div>
              </div>
              <div className="overflow-x-auto max-h-[540px] overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2.5 px-4">Timestamp</th>
                      <th className="py-2.5 px-4">Recipient &amp; Phone</th>
                      <th className="py-2.5 px-4">Event / Message</th>
                      <th className="py-2.5 px-4">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {!smsOverview?.smsLogs?.length ? (
                      <tr>
                        <td colSpan={4} className="py-8 text-center text-slate-500">
                          No SMS notifications dispatched yet. Use the composer on the left to send your first SMS alert.
                        </td>
                      </tr>
                    ) : (
                      smsOverview.smsLogs.map((log: any) => (
                        <tr key={log.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                            {new Date(log.createdAt).toLocaleString()}
                          </td>
                          <td className="py-2.5 px-4 font-medium text-slate-900">
                            <div>{log.recipientLabel}</div>
                            <div className="font-mono text-[11px] text-slate-400">{log.eventCode}</div>
                          </td>
                          <td className="py-2.5 px-4 text-slate-700 max-w-sm">
                            <div className="font-semibold text-slate-900">{log.title}</div>
                            <div className="text-slate-600 mt-0.5">{log.message}</div>
                          </td>
                          <td className="py-2.5 px-4">
                            <StatusLabel status={log.deliveryStatus} />
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {sectionTab === 'alerts' && (
        <div className="space-y-6">
          {/* Categorized Notification Feed */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <Bell className="w-4 h-4 text-indigo-700" /> Categorized Alert &amp; Fee Notifications ({mobileNotifs.length})
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'all', label: 'All' },
                  { id: 'fee_alert', label: 'Fee Notifications' },
                  { id: 'attendance_alert', label: 'Attendance Alerts' },
                  { id: 'approval_alert', label: 'Approvals' },
                  { id: 'exam_alert', label: 'Exam & LMS' },
                  { id: 'announcement', label: 'Announcements' },
                ].map((c) => (
                  <button
                    key={c.id}
                    onClick={() => setNotifCategory(c.id as any)}
                    className={`px-2.5 py-1 rounded border cursor-pointer font-medium ${
                      notifCategory === c.id
                        ? 'bg-indigo-800 text-white border-indigo-800'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-80 overflow-y-auto">
              {mobileNotifs.length === 0 ? (
                <div className="text-slate-500 py-4">No notifications recorded for this category yet.</div>
              ) : (
                mobileNotifs.map((n: any) => (
                  <div key={n.id} className="p-3 border border-slate-200 rounded flex justify-between items-start gap-2 bg-slate-50/40">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-semibold text-slate-900 truncate">{n.title}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-mono text-[11px] text-slate-500 shrink-0">{n.category.replace('_', ' ')}</span>
                      </div>
                      <p className="text-slate-600 mt-1">{n.message}</p>
                      <div className="text-[11px] font-mono text-slate-400 mt-1">
                        {n.recipientLabel} · {n.channel.toUpperCase()}
                      </div>
                    </div>
                    <StatusLabel status={n.deliveryStatus} />
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">Official Announcements</h3>
              {data.announcements.map((a: any) => (
                <div key={a.id} className="border border-slate-200 rounded p-3.5">
                  <div className="flex justify-between font-semibold text-slate-900">
                    <span>{a.title}</span>
                    <span className="font-mono text-slate-400">{formatDateShort(a.publishedAt)}</span>
                  </div>
                  <p className="text-slate-600 mt-1.5">{a.body}</p>
                </div>
              ))}
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">Notification Delivery Logs</h3>
              {data.notifications.map((n: any) => (
                <div key={n.id} className="border-b border-slate-100 pb-2.5 flex justify-between items-start gap-2">
                  <div>
                    <div className="font-semibold">{n.title}</div>
                    <div className="text-slate-500">{n.recipientLabel} · {n.channel.toUpperCase()}</div>
                    {n.eventCode === 'HOMEWORK_NOTICE' && n.noticeGroup && n.recipientProfileId === bootstrap?.user.profileId && (
                      <div className="mt-1 flex gap-3">
                        <button type="button" onClick={() => editHomeworkNotice(n)} className="text-indigo-800 font-medium cursor-pointer">Edit</button>
                        <button type="button" onClick={() => deleteHomeworkNotice(n)} className="text-rose-700 font-medium cursor-pointer">Delete</button>
                      </div>
                    )}
                  </div>
                  <StatusLabel status={n.deliveryStatus} />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {sectionTab === 'mobile_api' && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <Smartphone className="w-4 h-4 text-indigo-700" /> Mobile App Portals Integration Endpoints (Bearer Firebase JWT)
              </h3>
              <p className="text-slate-500 mt-0.5">
                Connect your Student, Teacher, and Admin mobile clients directly to these role-scoped JSON endpoints.
              </p>
            </div>
            <div className="flex gap-1.5">
              {(['student', 'teacher', 'admin'] as const).map((p) => (
                <button
                  key={p}
                  onClick={() => handlePreviewPortal(p)}
                  className={`px-3 py-1.5 rounded font-semibold border cursor-pointer capitalize ${
                    portalPreview === p && previewPayload
                      ? 'bg-indigo-800 text-white border-indigo-800'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Inspect {p} API
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="p-3 bg-slate-50 border border-slate-200 rounded space-y-1">
              <div className="font-semibold text-slate-900 flex items-center gap-1.5"><QrCode className="w-3.5 h-3.5 text-indigo-700" /> Student Mobile Portal</div>
              <div className="font-mono text-[11px] text-indigo-900">GET /api/mobile/student</div>
              <p className="text-slate-500">Attendance rate, fee balance &amp; challans, timetable, LMS quizzes, report cards, QR gate pass, fee &amp; attendance alerts.</p>
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded space-y-1">
              <div className="font-semibold text-slate-900 flex items-center gap-1.5"><BookOpen className="w-3.5 h-3.5 text-indigo-700" /> Teacher Mobile Portal</div>
              <div className="font-mono text-[11px] text-indigo-900">GET /api/mobile/teacher</div>
              <p className="text-slate-500">Assigned classes, weekly timetable, ungraded homework queue, staff attendance/leaves, teacher QR pass &amp; alerts.</p>
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded space-y-1">
              <div className="font-semibold text-slate-900 flex items-center gap-1.5"><CreditCard className="w-3.5 h-3.5 text-indigo-700" /> Admin Mobile Portal</div>
              <div className="font-mono text-[11px] text-indigo-900">GET /api/mobile/admin</div>
              <p className="text-slate-500">Campus KPIs, pending leaves/corrections/expenses/admissions, overdue fee alerts, and recent audit trail.</p>
            </div>
          </div>

          {previewLoading && <div className="text-slate-500 font-mono">Fetching live /api/mobile/{portalPreview} payload...</div>}
          {previewPayload && !previewLoading && (
            <pre className="p-3 bg-slate-900 text-slate-100 rounded text-[11px] font-mono overflow-x-auto max-h-64">
              {JSON.stringify(previewPayload, null, 2)}
            </pre>
          )}
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Broadcast Announcement">
        <form onSubmit={handlePublish} className="space-y-3 text-xs">
          <input required placeholder="Announcement Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <textarea required placeholder="Message body..." value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" rows={4} />
          <select aria-label="Audience" value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
            <option value="all">Everyone</option>
            <option value="parent">Parents</option>
            <option value="student">Students</option>
            <option value="teacher">Teachers</option>
            <option value="staff">Staff</option>
          </select>
          <select aria-label="Campus" value={form.allCampuses ? 'all' : 'active'} onChange={(e) => setForm({ ...form, allCampuses: e.target.value === 'all' })} className="w-full border border-slate-200 rounded px-3 py-2">
            <option value="all">All campuses</option>
            <option value="active">{bootstrap?.campuses.find((c) => c.id === activeCampusId)?.name || 'This campus'} only</option>
          </select>
          <div className="flex justify-end"><button type="submit" className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded">Broadcast</button></div>
        </form>
      </Modal>
    </div>
  );
};

// ============================================================================
// REPORTS & EXPORTS MODULE
// ============================================================================

export const ReportsModule: React.FC = () => {
  const { apiFetch, activeCampusId, notify } = useErp();
  const [summary, setSummary] = useState<any>(null);

  useEffect(() => {
    apiFetch('/api/reports/summary')
      .then(setSummary)
      .catch((err) => notify(err.message, 'error'));
  }, [apiFetch, activeCampusId, notify]);

  if (!summary) return <div className="text-sm text-slate-500">Compiling institutional reports...</div>;

  const exportDefaulters = () => {
    downloadCsv(
      'fee-defaulters-report.csv',
      ['Challan No', 'Billing Month', 'Due Date', 'Total PKR', 'Paid PKR', 'Balance PKR', 'Status'],
      summary.overdueChallans.map((c: any) => [
        c.invoiceNumber,
        c.billingMonth,
        c.dueDate,
        c.totalAmount,
        c.paidAmount,
        (Number(c.totalAmount) - Number(c.paidAmount)).toFixed(2),
        c.status,
      ]),
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports & Executive Exports"
        subtitle="Audit-ready financial, attendance, payroll, and defaulter summaries"
        actions={
          <button onClick={exportDefaulters} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-800 text-white text-xs font-semibold rounded-md cursor-pointer">
            <Download className="w-4 h-4" /> Export Fee Defaulters CSV
          </button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard label="Total Campus Students" value={summary.studentCount} hint={`${summary.activeStudents} active`} />
        <KpiCard label="Total Fee Billed" value={formatPKR(summary.totalFeeBilled)} />
        <KpiCard label="Total Fee Collected" value={formatPKR(summary.totalFeeCollected)} />
        <KpiCard label="Monthly Payroll Base" value={formatPKR(summary.monthlyPayrollCommitment)} hint={`${summary.staffCount} staff`} />
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <div className="p-4 border-b border-slate-200 font-semibold text-sm">Open &amp; Overdue Challans Report ({summary.overdueChallans.length})</div>
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <th className="py-2.5 px-4">Challan #</th><th className="py-2.5 px-4">Month</th><th className="py-2.5 px-4">Due Date</th><th className="py-2.5 px-4">Total</th><th className="py-2.5 px-4">Balance</th><th className="py-2.5 px-4">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {summary.overdueChallans.map((c: any) => (
              <tr key={c.id}>
                <td className="py-2.5 px-4 font-mono font-semibold">{c.invoiceNumber}</td>
                <td className="py-2.5 px-4 font-mono">{c.billingMonth.slice(0, 7)}</td>
                <td className="py-2.5 px-4 font-mono">{formatDateShort(c.dueDate)}</td>
                <td className="py-2.5 px-4 font-mono">{formatPKR(c.totalAmount)}</td>
                <td className="py-2.5 px-4 font-mono font-semibold text-rose-700">{formatPKR(Number(c.totalAmount) - Number(c.paidAmount))}</td>
                <td className="py-2.5 px-4"><StatusLabel status={c.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

// ============================================================================
// SETTINGS, RBAC & AUDIT LOGS MODULE
// ============================================================================

export const SettingsModule: React.FC = () => {
  const { apiFetch, can, notify, refreshBootstrap } = useErp();
  const [data, setData] = useState<any>(null);
  const [tab, setTab] = useState<'org' | 'users' | 'rbac' | 'audit'>('org');
  const [orgName, setOrgName] = useState('');
  const [orgPhone, setOrgPhone] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/settings');
      setData(res);
      setOrgName(res.organization?.name || '');
      setOrgPhone(res.organization?.phone || '');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  }, [apiFetch, notify]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSaveOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/settings/organization', {
        method: 'PATCH',
        body: JSON.stringify({ name: orgName, phone: orgPhone }),
      });
      notify('Organization profile updated.');
      await Promise.all([load(), refreshBootstrap()]);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  if (!data) return <div className="text-sm text-slate-500">Loading settings &amp; security audit...</div>;

  return (
    <div className="space-y-6">
      <PageHeader
        title="System Settings, RBAC & Audit Logs"
        subtitle="School configuration, 11-role permission matrix, and immutable activity trail"
        actions={can('settings.manage') ? <button type="button" onClick={() => window.dispatchEvent(new Event('open-setup'))} className="px-3 py-2 bg-white border border-slate-200 text-xs font-medium rounded-md cursor-pointer">Run school setup again</button> : undefined}
      />

      <div className="flex gap-1 border-b border-slate-200">
        {[
          { id: 'org', label: 'School & Campuses' },
          ...(can('settings.manage') ? [{ id: 'users', label: 'Users & Access' }] : []),
          { id: 'rbac', label: 'Roles & Permissions Matrix' },
          { id: 'audit', label: 'Immutable Audit Logs' },
        ].map((t) => (
          <button key={t.id} onClick={() => setTab(t.id as any)} className={`px-4 py-2 text-xs font-medium border-b-2 cursor-pointer ${tab === t.id ? 'border-indigo-800 text-indigo-900 font-semibold' : 'border-transparent text-slate-500'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'org' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
          <form onSubmit={handleSaveOrg} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">Organization Profile</h3>
            <div><label className="block font-medium mb-1">School Name</label><input required value={orgName} onChange={(e) => setOrgName(e.target.value)} className="w-full border border-slate-200 rounded px-3 py-2" /></div>
            <div><label className="block font-medium mb-1">Phone</label><input value={orgPhone} onChange={(e) => setOrgPhone(e.target.value)} className="w-full border border-slate-200 rounded px-3 py-2 font-mono" /></div>
            {can('settings.manage') && (
              <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-800 text-white font-semibold rounded cursor-pointer">
                <Save className="w-3.5 h-3.5" /> Save Organization
              </button>
            )}
          </form>

          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">Registered Campuses ({data.campuses.length})</h3>
            {data.campuses.map((c: any) => (
              <div key={c.id} className="border border-slate-200 rounded p-3">
                <div className="font-semibold text-slate-900">{c.name} <span className="font-mono text-slate-400">({c.code})</span></div>
                <div className="text-slate-600 mt-0.5">{c.address}, {c.city} · Principal: {c.principalName}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'users' && <UsersAccess campuses={data.campuses} roles={data.roles} />}

      {tab === 'rbac' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {data.roles.map((r: any) => (
            <div key={r.id} className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-semibold text-sm text-slate-900"><Shield className="w-4 h-4 text-indigo-700" /> {r.name}</span>
                <span className="font-mono text-slate-400">{r.code}</span>
              </div>
              <p className="text-slate-600">{r.description}</p>
              <div className="font-mono text-[11px] text-slate-500 bg-slate-50 p-2 rounded border border-slate-100">
                Permissions ({r.permissions.length}): {r.permissions.slice(0, 8).join(', ')}{r.permissions.length > 8 ? '...' : ''}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'audit' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <th className="py-2.5 px-4">Timestamp</th><th className="py-2.5 px-4">Actor</th><th className="py-2.5 px-4">Action</th><th className="py-2.5 px-4">Module</th><th className="py-2.5 px-4">Target Table</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.auditLogs.map((log: any) => (
                <tr key={log.id}>
                  <td className="py-2.5 px-4 font-mono text-slate-500">{new Date(log.createdAt).toLocaleString()}</td>
                  <td className="py-2.5 px-4 font-semibold">{log.actorName || 'System'}</td>
                  <td className="py-2.5 px-4 font-mono text-indigo-900">{log.action}</td>
                  <td className="py-2.5 px-4 capitalize">{log.module}</td>
                  <td className="py-2.5 px-4 font-mono text-slate-500">{log.tableName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
