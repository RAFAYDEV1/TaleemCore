import React, { useState, useEffect, useCallback } from 'react';
import { Save, CheckCircle, XCircle, QrCode, Sliders, AlertTriangle, Clock, ScanLine } from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { PageHeader, StatusLabel, Modal } from '../components/UiPrimitives';
import { formatDateShort } from '../lib/formatters';
import { useFormState } from '../lib/useFormState';
import { todayPK, timePK } from '../lib/today';

const WEEKDAYS = [
  { id: 1, label: 'Mon' },
  { id: 2, label: 'Tue' },
  { id: 3, label: 'Wed' },
  { id: 4, label: 'Thu' },
  { id: 5, label: 'Fri' },
  { id: 6, label: 'Sat' },
  { id: 0, label: 'Sun' },
];

export const AttendanceModule: React.FC = () => {
  const { apiFetch, activeCampusId, bootstrap, can, notify, refreshBootstrap } = useErp();
  const [tab, setTab] = useState<'students' | 'staff' | 'kiosk' | 'config' | 'leaves' | 'corrections'>('students');
  const [dateStr, setDateStr] = useState(() => todayPK());
  const campusSections = (bootstrap?.sections || []).filter((s) => s.campusId === activeCampusId);
  const classMap = Object.fromEntries((bootstrap?.classes || []).map((c) => [c.id, c.name]));
  const sectionMap = Object.fromEntries((bootstrap?.sections || []).map((s) => [s.id, s.name]));

  const [sectionId, setSectionId] = useState(campusSections[0]?.id || '');
  const [stuRoster, setStuRoster] = useState<any[]>([]);
  const [staffRoster, setStaffRoster] = useState<any[]>([]);
  const [leaves, setLeaves] = useState<any[]>([]);
  const [corrections, setCorrections] = useState<any[]>([]);

  // Attendance Portal Config & Alerts
  const [portalConfig, setPortalConfig] = useState<any>({
    workingDays: [1, 2, 3, 4, 5, 6],
    schoolStartTime: '07:45',
    schoolEndTime: '13:45',
    attendanceLowThreshold: 75,
    lateGraceMinutes: 15,
    halfDayAfterMinutes: 120,
    autoMarkAbsentTime: '10:30',
    qrCheckInEnabled: true,
    kioskAllowStaffCheckIn: true,
    biometricSyncMode: 'qr_kiosk',
    autoNotifyAbsentParents: false,
    smsConfigured: false,
  });
  const [lowAlerts, setLowAlerts] = useState<any[]>([]);
  const [sampleCodes, setSampleCodes] = useState<Array<{ code: string; label: string }>>([]);
  const [savingConfig, setSavingConfig] = useState(false);

  // Kiosk Check-In State
  const [kioskCode, setKioskCode] = useState('');
  const [kioskTime, setKioskTime] = useState('') // empty = the time of the scan;
  const [kioskCheckingIn, setKioskCheckingIn] = useState(false);
  const [kioskLogs, setKioskLogs] = useState<any[]>([]);

  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leaveForm, setLeaveForm, resetLeaveForm] = useFormState({
    applicantType: 'student',
    leaveType: 'medical',
    startDate: todayPK(),
    endDate: todayPK(1),
    reason: '',
  });

  const loadRoster = useCallback(async () => {
    try {
      const targetSec = sectionId || campusSections[0]?.id || '';
      const [sRes, stRes, wfRes, cfgRes] = await Promise.all([
        apiFetch(`/api/attendance/students?date=${dateStr}&sectionId=${targetSec}`),
        apiFetch(`/api/attendance/staff?date=${dateStr}`),
        apiFetch('/api/attendance/workflows'),
        apiFetch('/api/attendance/config'),
      ]);
      setStuRoster(sRes.roster || []);
      setStaffRoster(stRes.roster || []);
      setLeaves(wfRes.leaves || []);
      setCorrections(wfRes.corrections || []);
      if (cfgRes.config) setPortalConfig(cfgRes.config);
      setLowAlerts(cfgRes.lowAttendanceAlerts || []);
      setSampleCodes(cfgRes.sampleCodes || []);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  }, [apiFetch, dateStr, sectionId, campusSections, notify]);

  useEffect(() => {
    loadRoster();
  }, [dateStr, sectionId, activeCampusId]);

  const markAllStudents = (status: string) => {
    setStuRoster((prev) => prev.map((r) => ({ ...r, status })));
  };

  const handleSaveStudentAtt = async () => {
    try {
      const res = await apiFetch('/api/attendance/students/bulk', {
        method: 'POST',
        body: JSON.stringify({ date: dateStr, entries: stuRoster }),
      });
      if (res.smsFailed) notify(`Attendance saved, but ${res.smsFailed} absence SMS could not be sent.`, 'error');
      else notify(res.smsSent ? `Attendance saved. ${res.smsSent} absence SMS sent.` : 'Student attendance saved.');
      await loadRoster();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleSaveStaffAtt = async () => {
    try {
      await apiFetch('/api/attendance/staff/bulk', {
        method: 'POST',
        body: JSON.stringify({ date: dateStr, entries: staffRoster }),
      });
      notify('Staff attendance saved.');
      await loadRoster();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleKioskCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kioskCode.trim()) return;
    setKioskCheckingIn(true);
    try {
      const res = await apiFetch('/api/attendance/kiosk-checkin', {
        method: 'POST',
        body: JSON.stringify({
          code: kioskCode.trim(),
          date: dateStr,
          checkInTime: kioskTime || timePK(),
        }),
      });
      setKioskLogs((prev) => [res.record, ...prev.slice(0, 14)]);
      notify(
        `${res.record.fullName} checked in as ${res.record.status.toUpperCase()}${
          res.record.lateMinutes > 0 ? ` (${res.record.lateMinutes}m late)` : ''
        }`,
      );
      setKioskCode('');
      await loadRoster();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setKioskCheckingIn(false);
    }
  };

  const toggleWorkingDay = (dayId: number) => {
    setPortalConfig((prev: any) => {
      const exists = (prev.workingDays || []).includes(dayId);
      const next = exists
        ? prev.workingDays.filter((d: number) => d !== dayId)
        : [...prev.workingDays, dayId];
      return { ...prev, workingDays: next };
    });
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    try {
      await apiFetch('/api/attendance/config', {
        method: 'PATCH',
        body: JSON.stringify(portalConfig),
      });
      notify('Attendance portal configuration saved.');
      await Promise.all([loadRoster(), refreshBootstrap()]);
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleLeaveAction = async (id: string, status: 'approved' | 'rejected') => {
    try {
      await apiFetch(`/api/attendance/leaves/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      notify(`Leave ${status}.`);
      await loadRoster();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleCorrectionAction = async (id: string, status: 'approved' | 'rejected') => {
    try {
      await apiFetch(`/api/attendance/corrections/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      notify(`Correction request ${status}.`);
      await loadRoster();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleSubmitLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/attendance/leaves', { method: 'POST', body: JSON.stringify(leaveForm) });
      notify('Leave application submitted.');
      setLeaveOpen(false);
      await loadRoster();
      resetLeaveForm();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance Portal & Leave Governance"
        subtitle="Daily section roll-call, QR/Kiosk check-in portal, timing rules, and approval queues"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {can('attendance.mark') && (
              <button
                onClick={() => setTab('kiosk')}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 rounded-md text-xs font-semibold text-slate-700 cursor-pointer"
              >
                <QrCode className="w-3.5 h-3.5 text-indigo-700" />
                Open Check-In Kiosk
              </button>
            )}
            {can('attendance.approve') && (
              <button
                onClick={() => setTab('config')}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 rounded-md text-xs font-semibold text-slate-700 cursor-pointer"
              >
                <Sliders className="w-3.5 h-3.5 text-indigo-700" />
                Configure Portal
              </button>
            )}
            <button
              onClick={() => setLeaveOpen(true)}
              className="px-3.5 py-2 bg-indigo-800 hover:bg-indigo-900 text-white text-xs font-semibold rounded-md cursor-pointer"
            >
              Submit Leave Request
            </button>
          </div>
        }
      />

      {/* Active Portal Policy Strip */}
      <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-4 text-xs">
        <div className="flex flex-wrap items-center gap-5">
          <div className="flex items-center gap-1.5 text-slate-700">
            <Clock className="w-3.5 h-3.5 text-indigo-700" />
            <span>School Hours:</span>
            <strong className="font-mono text-slate-900">{portalConfig.schoolStartTime} – {portalConfig.schoolEndTime}</strong>
          </div>
          <div className="text-slate-700">
            Late Grace: <strong className="font-mono text-slate-900">{portalConfig.lateGraceMinutes} mins</strong>
          </div>
          <div className="text-slate-700">
            Low-Attendance Alert: <strong className="font-mono text-slate-900">&lt; {portalConfig.attendanceLowThreshold}%</strong>
          </div>
          <div className="text-slate-700">
            Kiosk Mode:{' '}
            <span className={`inline-block px-2 py-0.5 rounded font-medium ${portalConfig.qrCheckInEnabled ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-slate-100 text-slate-600 border border-slate-200'}`}>
              {portalConfig.qrCheckInEnabled ? 'Active' : 'Disabled'}
            </span>
          </div>
        </div>
        {lowAlerts.length > 0 && (
          <button
            onClick={() => setTab('config')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-amber-50 border border-amber-200 text-amber-900 rounded font-medium cursor-pointer"
          >
            <AlertTriangle className="w-3.5 h-3.5 text-amber-700" />
            {lowAlerts.length} Student{lowAlerts.length === 1 ? '' : 's'} Below {portalConfig.attendanceLowThreshold}%
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-1 border-b border-slate-200">
        {[
          { id: 'students', label: 'Student Roll-Call' },
          { id: 'staff', label: 'Staff Attendance' },
          ...(can('attendance.mark') ? [{ id: 'kiosk', label: 'Check-In Kiosk (QR / ID)' }] : []),
          { id: 'config', label: `Portal Configuration${lowAlerts.length > 0 ? ` (${lowAlerts.length} Alerts)` : ''}` },
          { id: 'leaves', label: `Leave Requests (${leaves.filter((l) => l.status === 'pending').length})` },
          { id: 'corrections', label: `Corrections (${corrections.filter((c) => c.status === 'pending').length})` },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id as any)}
            className={`px-4 py-2 text-xs font-medium border-b-2 cursor-pointer ${
              tab === t.id ? 'border-indigo-800 text-indigo-900 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'students' && (
        <div className="bg-white border border-slate-200 rounded-lg">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={dateStr}
                onChange={(e) => setDateStr(e.target.value)}
                className="text-xs border border-slate-200 rounded px-2.5 py-1.5 font-mono"
              />
              <select
                value={sectionId || campusSections[0]?.id || ''}
                onChange={(e) => setSectionId(e.target.value)}
                className="text-xs border border-slate-200 rounded px-2.5 py-1.5 bg-white"
              >
                {campusSections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {classMap[s.classId]} — {s.name}
                  </option>
                ))}
              </select>
            </div>
            {can('attendance.mark') && (
              <div className="flex items-center gap-2">
                <button
                  onClick={() => markAllStudents('present')}
                  className="px-3 py-1.5 text-xs bg-emerald-50 text-emerald-800 border border-emerald-200 rounded cursor-pointer"
                >
                  Mark All Present
                </button>
                <button
                  onClick={handleSaveStudentAtt}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-indigo-800 text-white rounded cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  Save Attendance
                </button>
              </div>
            )}
          </div>

          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <th className="py-2.5 px-4">Roll #</th>
                <th className="py-2.5 px-4">Adm No</th>
                <th className="py-2.5 px-4">Student Name</th>
                <th className="py-2.5 px-4">Attendance Status</th>
                <th className="py-2.5 px-4">Remarks</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {stuRoster.map((row, idx) => (
                <tr key={row.studentId}>
                  <td className="py-2.5 px-4 font-mono">{row.rollNumber}</td>
                  <td className="py-2.5 px-4 font-mono text-slate-600">{row.admissionNumber}</td>
                  <td className="py-2.5 px-4 font-semibold text-slate-900">{row.fullName}</td>
                  <td className="py-2.5 px-4">
                    <div className="flex flex-wrap gap-1">
                      {['present', 'absent', 'late', 'leave'].map((st) => (
                        <button
                          key={st}
                          disabled={!can('attendance.mark')}
                          onClick={() =>
                            setStuRoster((prev) => prev.map((r, i) => (i === idx ? { ...r, status: st } : r)))
                          }
                          className={`px-2.5 py-1 rounded border text-[11px] font-medium capitalize cursor-pointer ${
                            row.status === st
                              ? st === 'present'
                                ? 'bg-emerald-700 text-white border-emerald-700'
                                : st === 'absent'
                                  ? 'bg-rose-700 text-white border-rose-700'
                                  : 'bg-amber-600 text-white border-amber-600'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                  </td>
                  <td className="py-2.5 px-4">
                    <input
                      value={row.remarks}
                      onChange={(e) =>
                        setStuRoster((prev) => prev.map((r, i) => (i === idx ? { ...r, remarks: e.target.value } : r)))
                      }
                      placeholder="Optional note"
                      className="border border-slate-200 rounded px-2 py-1 w-full max-w-[200px]"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'staff' && (
        <div className="bg-white border border-slate-200 rounded-lg">
          <div className="p-4 border-b border-slate-200 flex justify-between items-center">
            <input type="date" value={dateStr} onChange={(e) => setDateStr(e.target.value)} className="text-xs border border-slate-200 rounded px-2.5 py-1.5 font-mono" />
            {can('attendance.mark') && (
              <button onClick={handleSaveStaffAtt} className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-indigo-800 text-white text-xs font-semibold rounded cursor-pointer">
                <Save className="w-3.5 h-3.5" /> Save Staff Attendance
              </button>
            )}
          </div>
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <th className="py-2.5 px-4">Emp Code</th><th className="py-2.5 px-4">Staff Member</th><th className="py-2.5 px-4">Designation</th><th className="py-2.5 px-4">Status</th><th className="py-2.5 px-4">Late (mins)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {staffRoster.map((r, idx) => (
                <tr key={r.employeeId}>
                  <td className="py-2.5 px-4 font-mono">{r.employeeCode}</td>
                  <td className="py-2.5 px-4 font-semibold">{r.fullName}</td>
                  <td className="py-2.5 px-4 text-slate-600">{r.designation}</td>
                  <td className="py-2.5 px-4">
                    <select
                      disabled={!can('attendance.mark')}
                      value={r.status === 'unmarked' ? 'present' : r.status}
                      onChange={(e) => setStaffRoster((prev) => prev.map((x, i) => (i === idx ? { ...x, status: e.target.value } : x)))}
                      className="border border-slate-200 rounded px-2 py-1"
                    >
                      <option value="present">Present</option><option value="late">Late</option><option value="absent">Absent</option><option value="leave">Leave</option>
                    </select>
                  </td>
                  <td className="py-2.5 px-4 font-mono">{r.lateMinutes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'kiosk' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4 text-xs">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <ScanLine className="w-4 h-4 text-indigo-800" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900">QR / ID Gate Check-In Kiosk</h3>
                <p className="text-slate-500">Automatically evaluates Present vs Late using configured start time ({portalConfig.schoolStartTime}) + {portalConfig.lateGraceMinutes}m grace.</p>
              </div>
            </div>

            {!portalConfig.qrCheckInEnabled && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded text-amber-900">
                Kiosk check-in is currently disabled in Portal Configuration. Enable it under the Configuration tab to record gate scans.
              </div>
            )}

            <form onSubmit={handleKioskCheckIn} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Attendance Date</label>
                  <input
                    type="date"
                    value={dateStr}
                    onChange={(e) => setDateStr(e.target.value)}
                    className="w-full border border-slate-200 rounded px-2.5 py-2 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Scan Time (HH:MM)</label>
                  <input
                    type="time"
                    value={kioskTime}
                    onChange={(e) => setKioskTime(e.target.value)}
                    className="w-full border border-slate-200 rounded px-2.5 py-2 font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Student Admission # or Employee Code *</label>
                <input
                  type="text"
                  required
                  value={kioskCode}
                  onChange={(e) => setKioskCode(e.target.value)}
                  placeholder="e.g. CGS-26-0001 or EMP-1001"
                  className="w-full border border-slate-300 rounded px-3 py-2.5 font-mono text-sm uppercase focus:outline-none focus:border-indigo-700"
                />
              </div>

              <button
                type="submit"
                disabled={kioskCheckingIn || !portalConfig.qrCheckInEnabled}
                className="w-full py-2.5 bg-indigo-800 hover:bg-indigo-900 disabled:opacity-50 text-white font-semibold rounded-md cursor-pointer"
              >
                {kioskCheckingIn ? 'Recording Check-In...' : 'Record Gate Check-In'}
              </button>
            </form>

            {sampleCodes.length > 0 && (
              <div className="pt-2 border-t border-slate-100 space-y-2">
                <div className="text-[11px] font-medium text-slate-500">Quick Sample IDs (click to fill):</div>
                <div className="flex flex-wrap gap-1.5">
                  {sampleCodes.map((sc) => (
                    <button
                      key={sc.code}
                      type="button"
                      onClick={() => setKioskCode(sc.code)}
                      className="px-2 py-1 bg-slate-50 hover:bg-indigo-50 border border-slate-200 rounded font-mono text-[11px] text-slate-700 cursor-pointer"
                      title={sc.label}
                    >
                      {sc.code}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Recent Kiosk Check-In Feed</h3>
                <p className="text-xs text-slate-500">Real-time attendance punches written to PostgreSQL ({dateStr})</p>
              </div>
            </div>
            {kioskLogs.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Scan or enter an Admission # or Employee Code on the left to record a gate check-in.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="py-2.5 px-4">Code</th>
                    <th className="py-2.5 px-4">Person</th>
                    <th className="py-2.5 px-4">Type</th>
                    <th className="py-2.5 px-4">Time</th>
                    <th className="py-2.5 px-4">Computed Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {kioskLogs.map((log, i) => (
                    <tr key={`${log.code}-${i}`}>
                      <td className="py-2.5 px-4 font-mono font-semibold text-indigo-900">{log.code}</td>
                      <td className="py-2.5 px-4 font-medium">{log.fullName}</td>
                      <td className="py-2.5 px-4 capitalize text-slate-600">{log.type}</td>
                      <td className="py-2.5 px-4 font-mono">{log.checkInTime}</td>
                      <td className="py-2.5 px-4">
                        <StatusLabel status={log.status} />
                        {log.lateMinutes > 0 && (
                          <span className="ml-2 font-mono text-[11px] text-amber-700">+{log.lateMinutes}m</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {tab === 'config' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <form onSubmit={handleSaveConfig} className="xl:col-span-6 bg-white border border-slate-200 rounded-lg p-5 space-y-4 text-xs">
            <div className="border-b border-slate-100 pb-3">
              <h3 className="text-sm font-semibold text-slate-900">Attendance Portal Configuration</h3>
              <p className="text-slate-500 mt-0.5">Define school timings, working days, late arrival thresholds, and kiosk ingestion rules.</p>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1.5">Active School Working Days</label>
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAYS.map((wd) => {
                  const active = (portalConfig.workingDays || []).includes(wd.id);
                  return (
                    <button
                      key={wd.id}
                      type="button"
                      disabled={!can('attendance.approve')}
                      onClick={() => toggleWorkingDay(wd.id)}
                      className={`px-3 py-1.5 rounded border font-medium cursor-pointer ${
                        active
                          ? 'bg-indigo-800 text-white border-indigo-800'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {wd.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">School Start Time</label>
                <input
                  type="time"
                  disabled={!can('attendance.approve')}
                  value={portalConfig.schoolStartTime}
                  onChange={(e) => setPortalConfig({ ...portalConfig, schoolStartTime: e.target.value })}
                  className="w-full border border-slate-200 rounded px-2.5 py-2 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">School End Time</label>
                <input
                  type="time"
                  disabled={!can('attendance.approve')}
                  value={portalConfig.schoolEndTime}
                  onChange={(e) => setPortalConfig({ ...portalConfig, schoolEndTime: e.target.value })}
                  className="w-full border border-slate-200 rounded px-2.5 py-2 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Auto-Absent Cutoff</label>
                <input
                  type="time"
                  disabled={!can('attendance.approve')}
                  value={portalConfig.autoMarkAbsentTime}
                  onChange={(e) => setPortalConfig({ ...portalConfig, autoMarkAbsentTime: e.target.value })}
                  className="w-full border border-slate-200 rounded px-2.5 py-2 font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Late Grace (Minutes)</label>
                <input
                  type="number"
                  min={0}
                  max={180}
                  disabled={!can('attendance.approve')}
                  value={portalConfig.lateGraceMinutes}
                  onChange={(e) => setPortalConfig({ ...portalConfig, lateGraceMinutes: Number(e.target.value) })}
                  className="w-full border border-slate-200 rounded px-2.5 py-2 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Half-Day After (Mins)</label>
                <input
                  type="number"
                  min={15}
                  max={360}
                  disabled={!can('attendance.approve')}
                  value={portalConfig.halfDayAfterMinutes}
                  onChange={(e) => setPortalConfig({ ...portalConfig, halfDayAfterMinutes: Number(e.target.value) })}
                  className="w-full border border-slate-200 rounded px-2.5 py-2 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Low Alert Threshold (%)</label>
                <input
                  type="number"
                  min={40}
                  max={99}
                  disabled={!can('attendance.approve')}
                  value={portalConfig.attendanceLowThreshold}
                  onChange={(e) => setPortalConfig({ ...portalConfig, attendanceLowThreshold: Number(e.target.value) })}
                  className="w-full border border-slate-200 rounded px-2.5 py-2 font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Primary Check-In / Ingestion Mode</label>
              <select
                disabled={!can('attendance.approve')}
                value={portalConfig.biometricSyncMode}
                onChange={(e) => setPortalConfig({ ...portalConfig, biometricSyncMode: e.target.value })}
                className="w-full border border-slate-200 rounded px-2.5 py-2 bg-white"
              >
                <option value="qr_kiosk">QR / Admission ID Kiosk + Manual Roll-Call</option>
                <option value="manual">Teacher Manual Roll-Call Only</option>
                <option value="csv_import">Biometric Device CSV Sync + Manual</option>
              </select>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded space-y-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!can('attendance.approve')}
                  checked={Boolean(portalConfig.qrCheckInEnabled)}
                  onChange={(e) => setPortalConfig({ ...portalConfig, qrCheckInEnabled: e.target.checked })}
                />
                <span>Enable Gate Check-In Kiosk (Student Admission # &amp; QR Scan)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!can('attendance.approve')}
                  checked={Boolean(portalConfig.kioskAllowStaffCheckIn)}
                  onChange={(e) => setPortalConfig({ ...portalConfig, kioskAllowStaffCheckIn: e.target.checked })}
                />
                <span>Allow Faculty &amp; Staff Check-In via Kiosk</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!can('attendance.approve')}
                  checked={Boolean(portalConfig.autoNotifyAbsentParents)}
                  onChange={(e) => setPortalConfig({ ...portalConfig, autoNotifyAbsentParents: e.target.checked })}
                />
                <span>
                  Queue absent parent alerts{' '}
                  <span className="text-[11px] text-amber-800 font-mono">
                    ({portalConfig.smsConfigured ? 'SMS Ready' : 'pending_configuration for external SMS'})
                  </span>
                </span>
              </label>
            </div>

            {can('attendance.approve') ? (
              <button
                type="submit"
                disabled={savingConfig}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-800 hover:bg-indigo-900 disabled:opacity-50 text-white font-semibold rounded-md cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {savingConfig ? 'Saving Configuration...' : 'Save Attendance Portal Settings'}
              </button>
            ) : (
              <div className="text-slate-500">Only Principal, HR Manager, or Admin roles can modify portal configuration.</div>
            )}
          </form>

          {/* Low-Attendance Watchlist */}
          <div className="xl:col-span-6 bg-white border border-slate-200 rounded-lg">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Low-Attendance Alert Watchlist (&lt; {portalConfig.attendanceLowThreshold}%)
                </h3>
                <p className="text-xs text-slate-500">Active campus students currently below your configured threshold</p>
              </div>
            </div>
            {lowAlerts.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                All active students meet or exceed the {portalConfig.attendanceLowThreshold}% attendance threshold.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                      <th className="py-2.5 px-4">Adm #</th>
                      <th className="py-2.5 px-4">Student</th>
                      <th className="py-2.5 px-4">Class / Sec</th>
                      <th className="py-2.5 px-4 text-right">Present / Days</th>
                      <th className="py-2.5 px-4 text-right">Rate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {lowAlerts.map((stu) => (
                      <tr key={stu.studentId}>
                        <td className="py-2.5 px-4 font-mono text-slate-600">{stu.admissionNumber}</td>
                        <td className="py-2.5 px-4 font-semibold text-slate-900">{stu.fullName}</td>
                        <td className="py-2.5 px-4 text-slate-600">
                          {classMap[stu.classId] || '—'} · {sectionMap[stu.sectionId] || '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono">{stu.presentDays} / {stu.totalDays}</td>
                        <td className="py-2.5 px-4 text-right">
                          <span className="inline-block px-2 py-0.5 rounded font-mono font-semibold bg-rose-50 text-rose-800 border border-rose-200">
                            {stu.attendancePct}%
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'leaves' && (
        <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
          {leaves.map((lv) => (
            <div key={lv.id} className="p-4 flex items-center justify-between gap-4 text-xs">
              <div>
                <div className="font-semibold text-slate-900 capitalize">{lv.applicantType} · {lv.leaveType} Leave</div>
                <div className="text-slate-500 font-mono mt-0.5">{formatDateShort(lv.startDate)} → {formatDateShort(lv.endDate)}</div>
                <div className="text-slate-700 mt-1">{lv.reason}</div>
              </div>
              <div className="flex items-center gap-2">
                <StatusLabel status={lv.status} />
                {lv.status === 'pending' && can('attendance.approve') && (
                  <>
                    <button onClick={() => handleLeaveAction(lv.id, 'approved')} className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer"><CheckCircle className="w-4 h-4" /></button>
                    <button onClick={() => handleLeaveAction(lv.id, 'rejected')} className="p-1.5 text-rose-700 hover:bg-rose-50 rounded cursor-pointer"><XCircle className="w-4 h-4" /></button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'corrections' && (
        <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
          {corrections.map((cr) => (
            <div key={cr.id} className="p-4 flex items-center justify-between gap-4 text-xs">
              <div>
                <div className="font-semibold text-slate-900">{cr.targetLabel}</div>
                <div className="text-slate-600 mt-0.5">Change: <span className="font-mono">{cr.previousValue}</span> → <span className="font-mono font-semibold">{cr.requestedValue}</span></div>
                <div className="text-slate-500 mt-1">{cr.reason}</div>
              </div>
              <div className="flex items-center gap-2">
                <StatusLabel status={cr.status} />
                {cr.status === 'pending' && can('attendance.approve') && (
                  <>
                    <button onClick={() => handleCorrectionAction(cr.id, 'approved')} className="px-2.5 py-1 bg-emerald-700 text-white rounded cursor-pointer">Approve</button>
                    <button onClick={() => handleCorrectionAction(cr.id, 'rejected')} className="px-2.5 py-1 border border-slate-200 rounded cursor-pointer">Reject</button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={leaveOpen} onClose={() => setLeaveOpen(false)} title="Submit Leave Application">
        <form onSubmit={handleSubmitLeave} className="space-y-3 text-xs">
          <select value={leaveForm.applicantType} onChange={(e) => setLeaveForm({ ...leaveForm, applicantType: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
            <option value="student">Student Leave</option><option value="employee">Staff / Faculty Leave</option>
          </select>
          <select value={leaveForm.leaveType} onChange={(e) => setLeaveForm({ ...leaveForm, leaveType: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
            <option value="medical">Medical</option><option value="casual">Casual</option><option value="annual">Annual</option>
          </select>
          <div className="grid grid-cols-2 gap-2">
            <input type="date" value={leaveForm.startDate} onChange={(e) => setLeaveForm({ ...leaveForm, startDate: e.target.value })} className="border border-slate-200 rounded px-3 py-2" />
            <input type="date" value={leaveForm.endDate} onChange={(e) => setLeaveForm({ ...leaveForm, endDate: e.target.value })} className="border border-slate-200 rounded px-3 py-2" />
          </div>
          <textarea required placeholder="Reason for leave..." value={leaveForm.reason} onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" rows={3} />
          <div className="flex justify-end"><button type="submit" className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded">Submit</button></div>
        </form>
      </Modal>
    </div>
  );
};
