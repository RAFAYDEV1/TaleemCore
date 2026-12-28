import React, { useState, useEffect } from 'react';
import {
  Users,
  GraduationCap,
  Wallet,
  AlertTriangle,
  CalendarCheck,
  UserPlus,
  CheckSquare,
  TrendingDown,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { useErp } from '../context/ErpContext';
import { KpiCard, PageHeader, StatusLabel } from '../components/UiPrimitives';
import { formatPKR, formatDateShort } from '../lib/formatters';

const CHART_COLORS = ['#3730A3', '#0D9488', '#D97706', '#4F46E5', '#64748B'];

export const DashboardModule: React.FC = () => {
  const { apiFetch, activeCampusId, activeAcademicYearId, bootstrap, setActiveModule, can } = useErp();
  const [scope, setScope] = useState<'active' | 'all'>('active');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const qs = scope === 'all' && bootstrap?.user.orgWideAccess ? '?campusId=all' : '';
    apiFetch(`/api/dashboard/overview${qs}`)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [apiFetch, activeCampusId, activeAcademicYearId, scope, bootstrap?.user.orgWideAccess]);

  if (loading || !data) {
    return (
      <div className="space-y-4">
        <PageHeader title="Executive Dashboard" subtitle="Loading live campus analytics..." />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-lg animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  // The server sends null for what this role may not see, and for attendance that was never marked.
  const { kpis, charts, recentAnnouncements, pendingApprovals } = data;
  const leaves = pendingApprovals?.leaves;
  const corrections = pendingApprovals?.corrections;
  const pct = (rate: number | null) => (rate == null ? '—' : `${rate}%`);

  return (
    <div className="space-y-6">
      {bootstrap?.organization?.settings?.setupCompleted === false && can('settings.manage') && (
        <div className="flex items-center justify-between gap-3 p-3.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-950">
          <span><strong>Finish setting up your school.</strong> Timetable, fees, grading, classes and subjects are still on their defaults.</span>
          <button type="button" onClick={() => window.dispatchEvent(new Event('open-setup'))} className="px-3 py-1.5 bg-indigo-800 text-white font-semibold rounded cursor-pointer whitespace-nowrap">Continue setup</button>
        </div>
      )}
      <PageHeader
        title="Executive School Dashboard"
        subtitle={`${bootstrap?.organization?.name} · Academic Year ${
          bootstrap?.academicYears.find((y) => y.id === activeAcademicYearId)?.name || ''
        }`}
        actions={
          bootstrap?.user.orgWideAccess ? (
            <div className="inline-flex border border-slate-200 rounded-md overflow-hidden bg-white">
              <button
                onClick={() => setScope('active')}
                className={`px-3 py-1.5 text-xs font-medium cursor-pointer ${
                  scope === 'active' ? 'bg-indigo-800 text-white' : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                Active Campus
              </button>
              <button
                onClick={() => setScope('all')}
                className={`px-3 py-1.5 text-xs font-medium cursor-pointer ${
                  scope === 'all' ? 'bg-indigo-800 text-white' : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                All Campuses
              </button>
            </div>
          ) : null
        }
      />

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="Active Students"
          value={kpis.activeStudents}
          hint="Enrolled in selected scope"
          icon={<Users className="w-4 h-4" />}
        />
        <KpiCard
          label="Teaching Faculty"
          value={`${kpis.totalTeachers} / ${kpis.totalStaff}`}
          hint="Teachers of total active staff"
          icon={<GraduationCap className="w-4 h-4" />}
        />
        <KpiCard
          label="Student Attendance"
          value={pct(kpis.studentAttendanceRate)}
          hint={`Staff attendance: ${pct(kpis.staffAttendanceRate)}`}
          icon={<CalendarCheck className="w-4 h-4" />}
        />
        {kpis.totalCollected != null && (
          <KpiCard
            label="Fee Collected"
            value={formatPKR(kpis.totalCollected)}
            hint="Verified receipts posted"
            icon={<Wallet className="w-4 h-4" />}
          />
        )}
        {kpis.pendingFees != null && (
          <KpiCard
            label="Pending Fee Receivables"
            value={formatPKR(kpis.pendingFees)}
            hint="Unpaid, partial & overdue challans"
            icon={<AlertTriangle className="w-4 h-4" />}
          />
        )}
        {kpis.totalExpensePaid != null && (
          <KpiCard
            label="Operating Expenses Paid"
            value={formatPKR(kpis.totalExpensePaid)}
            hint="Approved & settled vouchers"
            icon={<TrendingDown className="w-4 h-4" />}
          />
        )}
        {kpis.pendingAdmissions != null && (
          <KpiCard
            label="Admission Pipeline"
            value={kpis.pendingAdmissions}
            hint="Active inquiries & applications"
            icon={<UserPlus className="w-4 h-4" />}
          />
        )}
        {kpis.pendingApprovals != null && (
          <KpiCard
            label="Pending Approvals"
            value={kpis.pendingApprovals}
            hint="Leaves, corrections, expenses & admissions"
            icon={<CheckSquare className="w-4 h-4" />}
          />
        )}
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {charts.monthlyFeeChart && <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">Monthly Fee Collection vs Pending (PKR)</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts.monthlyFeeChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v: any) => formatPKR(v)} />
                <Bar dataKey="collected" name="Collected" fill="#3730A3" radius={[3, 3, 0, 0]} />
                <Bar dataKey="pending" name="Pending" fill="#F59E0B" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>}

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">Daily Student Attendance Trend (%)</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={charts.attendanceTrend}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Line type="monotone" dataKey="presentPct" name="Attendance %" stroke="#0D9488" strokeWidth={2.5} dot={{ r: 4 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">Enrollment Distribution by Class</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts.enrollmentByClass}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="students" name="Students" fill="#4F46E5" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">{charts.paymentByMethod ? 'Fee Collection Channels & Gender Split' : 'Gender Split'}</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 h-64">
            {charts.paymentByMethod && <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={charts.paymentByMethod} dataKey="amount" nameKey="name" cx="50%" cy="50%" outerRadius={72} label={false}>
                  {charts.paymentByMethod.map((_: any, i: number) => (
                    <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip formatter={(v: any) => formatPKR(v)} />
              </PieChart>
            </ResponsiveContainer>}
            <div className="flex flex-col justify-center space-y-2 text-xs">
              {charts.paymentByMethod && <div className="font-semibold text-slate-700 mb-1">Payment Channels</div>}
              {charts.paymentByMethod?.map((m: any, i: number) => (
                <div key={m.name} className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-slate-600">
                    <span className="w-2.5 h-2.5 rounded-sm" style={{ background: CHART_COLORS[i % CHART_COLORS.length] }} />
                    {m.name}
                  </span>
                  <span className="font-mono tabular-nums font-medium text-slate-900">{formatPKR(m.amount)}</span>
                </div>
              ))}
              <div className="border-t border-slate-100 pt-2 mt-2 font-semibold text-slate-700">Student Gender</div>
              {charts.genderBreakdown.map((g: any) => (
                <div key={g.name} className="flex items-center justify-between text-slate-600">
                  <span>{g.name}</span>
                  <span className="font-mono tabular-nums font-medium text-slate-900">{g.value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Action & Announcements Panels */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {(leaves || corrections) && <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-900">Pending Leave &amp; Correction Approvals</h3>
            {can('attendance.view') && (
              <button
                onClick={() => setActiveModule('attendance')}
                className="text-xs font-medium text-indigo-700 hover:underline cursor-pointer"
              >
                Open Attendance Queue
              </button>
            )}
          </div>
          {!leaves?.length && !corrections?.length ? (
            <p className="text-sm text-slate-500">All leave and correction requests are up to date.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {leaves?.map((lv: any) => (
                <div key={lv.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-semibold text-slate-800">
                      {lv.applicantName || 'Unknown'} · {lv.applicantType === 'student' ? 'Student Leave' : 'Staff Leave'} · {lv.leaveType}
                    </div>
                    <div className="text-slate-500">
                      {formatDateShort(lv.startDate)} – {formatDateShort(lv.endDate)} · {lv.reason}
                    </div>
                  </div>
                  <StatusLabel status={lv.status} />
                </div>
              ))}
              {corrections?.map((cr: any) => (
                <div key={cr.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-semibold text-slate-800">{cr.targetLabel}</div>
                    <div className="text-slate-500">
                      {cr.previousValue} → {cr.requestedValue} · {cr.reason}
                    </div>
                  </div>
                  <StatusLabel status={cr.status} />
                </div>
              ))}
            </div>
          )}
        </div>}

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-900">Recent Campus Announcements</h3>
            {can('communications.view') && (
              <button
                onClick={() => setActiveModule('communications')}
                className="text-xs font-medium text-indigo-700 hover:underline cursor-pointer"
              >
                View All
              </button>
            )}
          </div>
          <div className="divide-y divide-slate-100">
            {recentAnnouncements.map((ann: any) => (
              <div key={ann.id} className="py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900">{ann.title}</span>
                  <span className="text-[11px] font-mono text-slate-400">{formatDateShort(ann.publishedAt)}</span>
                </div>
                <p className="text-xs text-slate-600 mt-1 line-clamp-2">{ann.body}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
