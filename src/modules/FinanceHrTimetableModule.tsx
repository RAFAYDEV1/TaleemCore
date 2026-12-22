import React, { useState, useEffect, useCallback } from 'react';
import { Plus, Trash2, Printer, CheckCircle, Wallet } from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { PageHeader, StatusLabel, Modal, PrintSheetModal, KpiCard } from '../components/UiPrimitives';
import { formatPKR, formatDateShort, DAY_NAMES } from '../lib/formatters';
import { useFormState } from '../lib/useFormState';
import { todayPK, monthStartPK } from '../lib/today';

// ============================================================================
// TIMETABLE MODULE (CONFLICT-PREVENTED)
// ============================================================================

export const TimetableModule: React.FC = () => {
  const { apiFetch, activeCampusId, bootstrap, can, notify } = useErp();
  const [data, setData] = useState<any>(null);
  const [viewMode, setViewMode] = useState<'section' | 'teacher'>('section');
  const campusSections = (bootstrap?.sections || []).filter((s) => s.campusId === activeCampusId);
  const classMap = Object.fromEntries((bootstrap?.classes || []).map((c) => [c.id, c.name]));
  const subMap = Object.fromEntries((bootstrap?.subjects || []).map((s) => [s.id, s.name]));

  const [selectedSectionId, setSelectedSectionId] = useState('');
  const [selectedTeacherId, setSelectedTeacherId] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [slotForm, setSlotForm, resetSlotForm] = useFormState({ dayOfWeek: '1', periodCode: 'P1', subjectId: '', teacherId: '', classroomCode: '' });

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/timetable');
      setData(res);
      if (!selectedSectionId && campusSections.length) setSelectedSectionId(campusSections[0].id);
      if (!selectedTeacherId && res.teachers?.length) setSelectedTeacherId(res.teachers[0].id);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  }, [apiFetch, notify]);

  useEffect(() => {
    load();
  }, [activeCampusId]);

  const handleAddSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/timetable', {
        method: 'POST',
        body: JSON.stringify({
          ...slotForm,
          sectionId: selectedSectionId || campusSections[0]?.id,
          subjectId: slotForm.subjectId || bootstrap?.subjects[0]?.id,
          teacherId: slotForm.teacherId || data.teachers[0]?.id,
          classroomCode: slotForm.classroomCode || data.classrooms[0]?.roomCode,
        }),
      });
      notify('Timetable slot scheduled.');
      setAddOpen(false);
      await load();
      resetSlotForm();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleDeleteSlot = async (id: string) => {
    try {
      await apiFetch(`/api/timetable/${id}`, { method: 'DELETE' });
      notify('Slot removed.');
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  if (!data) return <div className="text-sm text-slate-500">Loading timetable...</div>;

  const teacherMap = Object.fromEntries(data.teachers.map((t: any) => [t.id, `${t.firstName} ${t.lastName}`]));
  const secMap = Object.fromEntries(campusSections.map((s) => [s.id, `${classMap[s.classId]} ${s.name}`]));
  const entries = (data.entries || []).filter((e: any) =>
    viewMode === 'section' ? e.sectionId === (selectedSectionId || campusSections[0]?.id) : e.teacherId === (selectedTeacherId || data.teachers[0]?.id),
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Master Timetable & Conflict Engine"
        subtitle="Section & teacher schedules with database-enforced teacher, room, and section conflict prevention"
        actions={
          <div className="flex gap-2">
            <button onClick={() => window.print()} className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 text-xs font-medium rounded-md cursor-pointer">
              <Printer className="w-3.5 h-3.5" /> Print Grid
            </button>
            {can('timetable.manage') && (
              <button onClick={() => setAddOpen(true)} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-800 text-white text-xs font-semibold rounded-md cursor-pointer">
                <Plus className="w-3.5 h-3.5" /> Assign Period Slot
              </button>
            )}
          </div>
        }
      />

      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex gap-2">
          <button onClick={() => setViewMode('section')} className={`px-3 py-1.5 text-xs font-medium rounded border cursor-pointer ${viewMode === 'section' ? 'bg-indigo-800 text-white border-indigo-800' : 'bg-white text-slate-600 border-slate-200'}`}>Class / Section View</button>
          <button onClick={() => setViewMode('teacher')} className={`px-3 py-1.5 text-xs font-medium rounded border cursor-pointer ${viewMode === 'teacher' ? 'bg-indigo-800 text-white border-indigo-800' : 'bg-white text-slate-600 border-slate-200'}`}>Teacher Schedule View</button>
        </div>
        {viewMode === 'section' ? (
          <select value={selectedSectionId || campusSections[0]?.id || ''} onChange={(e) => setSelectedSectionId(e.target.value)} className="text-xs border border-slate-200 rounded px-3 py-1.5">
            {campusSections.map((s) => <option key={s.id} value={s.id}>{classMap[s.classId]} — {s.name}</option>)}
          </select>
        ) : (
          <select value={selectedTeacherId || data.teachers[0]?.id || ''} onChange={(e) => setSelectedTeacherId(e.target.value)} className="text-xs border border-slate-200 rounded px-3 py-1.5">
            {data.teachers.map((t: any) => <option key={t.id} value={t.id}>{t.firstName} {t.lastName}</option>)}
          </select>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto print-only-sheet">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <th className="py-3 px-3 border-r border-slate-200 w-28">Period</th>
              {[1, 2, 3, 4, 5].map((d) => <th key={d} className="py-3 px-3 border-r border-slate-200">{DAY_NAMES[d]}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {data.periods.map((p: any) => (
              <tr key={p.id} className={p.isBreak ? 'bg-slate-50' : ''}>
                <td className="py-3 px-3 border-r border-slate-200 font-mono">
                  <div className="font-semibold text-slate-900">{p.name}</div>
                  <div className="text-[10px] text-slate-500">{p.startTime}–{p.endTime}</div>
                </td>
                {p.isBreak ? (
                  <td colSpan={5} className="py-2 text-center text-slate-500 font-medium tracking-wide">RECESS BREAK</td>
                ) : (
                  [1, 2, 3, 4, 5].map((day) => {
                    const slot = entries.find((e: any) => e.dayOfWeek === day && e.periodCode === p.id);
                    return (
                      <td key={day} className="py-2.5 px-3 border-r border-slate-200 align-top">
                        {slot ? (
                          <div className="p-2 bg-indigo-50/70 border border-indigo-200 rounded relative group">
                            <div className="font-semibold text-indigo-950">{subMap[slot.subjectId]}</div>
                            <div className="text-[11px] text-slate-600">{viewMode === 'section' ? teacherMap[slot.teacherId] : secMap[slot.sectionId]}</div>
                            <div className="text-[10px] font-mono text-indigo-700 mt-0.5">Room {slot.classroomCode}</div>
                            {can('timetable.manage') && (
                              <button onClick={() => handleDeleteSlot(slot.id)} className="absolute top-1.5 right-1.5 text-rose-600 opacity-0 group-hover:opacity-100 cursor-pointer no-print">
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                    );
                  })
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Assign Timetable Slot (Conflict-Checked)">
        <form onSubmit={handleAddSlot} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <select value={slotForm.dayOfWeek} onChange={(e) => setSlotForm({ ...slotForm, dayOfWeek: e.target.value })} className="border border-slate-200 rounded px-3 py-2">
              {[1, 2, 3, 4, 5, 6].map((d) => <option key={d} value={d}>{DAY_NAMES[d]}</option>)}
            </select>
            <select value={slotForm.periodCode} onChange={(e) => setSlotForm({ ...slotForm, periodCode: e.target.value })} className="border border-slate-200 rounded px-3 py-2">
              {data.periods.filter((p: any) => !p.isBreak).map((p: any) => <option key={p.id} value={p.id}>{p.name} ({p.startTime})</option>)}
            </select>
          </div>
          <select value={slotForm.subjectId || bootstrap?.subjects[0]?.id} onChange={(e) => setSlotForm({ ...slotForm, subjectId: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
            {(bootstrap?.subjects || []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select value={slotForm.teacherId || data.teachers[0]?.id} onChange={(e) => setSlotForm({ ...slotForm, teacherId: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
            {data.teachers.map((t: any) => <option key={t.id} value={t.id}>{t.firstName} {t.lastName}</option>)}
          </select>
          <select value={slotForm.classroomCode || data.classrooms[0]?.roomCode} onChange={(e) => setSlotForm({ ...slotForm, classroomCode: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
            {data.classrooms.map((r: any) => <option key={r.id} value={r.roomCode}>{r.name}</option>)}
          </select>
          <div className="flex justify-end"><button type="submit" className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded">Schedule Slot</button></div>
        </form>
      </Modal>
    </div>
  );
};

// ============================================================================
// TEACHERS & STAFF DIRECTORY
// ============================================================================

export const StaffModule: React.FC = () => {
  const { apiFetch, activeCampusId, can, notify } = useErp();
  const [staff, setStaff] = useState<any[]>([]);
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm, resetForm] = useFormState({ firstName: '', lastName: '', phone: '', department: 'Sciences', designation: 'Subject Teacher', isTeacher: true, basicSalary: '65000', qualification: 'M.Sc' });

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/staff');
      setStaff(res.staff || []);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  }, [apiFetch, notify]);

  useEffect(() => {
    load();
  }, [load, activeCampusId]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/staff', { method: 'POST', body: JSON.stringify(form) });
      notify('Staff member added.');
      setAddOpen(false);
      await load();
      resetForm();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Teachers & Campus Staff"
        subtitle={`${staff.length} active faculty & administrative personnel`}
        actions={
          can('staff.manage') && (
            <button onClick={() => setAddOpen(true)} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-800 text-white text-xs font-semibold rounded-md cursor-pointer">
              <Plus className="w-4 h-4" /> Add Staff / Teacher
            </button>
          )
        }
      />
      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <th className="py-3 px-4">Code</th><th className="py-3 px-4">Name</th><th className="py-3 px-4">Department</th><th className="py-3 px-4">Designation</th><th className="py-3 px-4">Qualification</th><th className="py-3 px-4">Basic Salary</th><th className="py-3 px-4">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {staff.map((emp) => (
              <tr key={emp.id}>
                <td className="py-3 px-4 font-mono font-semibold text-indigo-900">{emp.employeeCode}</td>
                <td className="py-3 px-4"><div className="font-semibold">{emp.firstName} {emp.lastName}</div><div className="font-mono text-slate-400">{emp.phone}</div></td>
                <td className="py-3 px-4">{emp.department}</td>
                <td className="py-3 px-4">{emp.designation} {emp.isTeacher ? '· Faculty' : ''}</td>
                <td className="py-3 px-4 text-slate-600">{emp.qualification || '—'}</td>
                <td className="py-3 px-4 font-mono tabular-nums">{formatPKR(emp.basicSalary)}</td>
                <td className="py-3 px-4"><StatusLabel status={emp.employmentStatus} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Onboard Teacher / Staff">
        <form onSubmit={handleCreate} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <input required placeholder="First Name" value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} className="border border-slate-200 rounded px-3 py-2" />
            <input required placeholder="Last Name" value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} className="border border-slate-200 rounded px-3 py-2" />
          </div>
          <input required placeholder="Phone (0300-...)" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <div className="grid grid-cols-2 gap-2">
            <input placeholder="Department" value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} className="border border-slate-200 rounded px-3 py-2" />
            <input placeholder="Designation" value={form.designation} onChange={(e) => setForm({ ...form, designation: e.target.value })} className="border border-slate-200 rounded px-3 py-2" />
          </div>
          <input type="number" placeholder="Basic Salary (PKR)" value={form.basicSalary} onChange={(e) => setForm({ ...form, basicSalary: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2 font-mono" />
          <label className="flex items-center gap-2"><input type="checkbox" checked={form.isTeacher} onChange={(e) => setForm({ ...form, isTeacher: e.target.checked })} /> Teaching Faculty Member</label>
          <div className="flex justify-end"><button type="submit" className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded">Save Staff</button></div>
        </form>
      </Modal>
    </div>
  );
};

// ============================================================================
// HR & PAYROLL MODULE
// ============================================================================

export const PayrollModule: React.FC = () => {
  const { apiFetch, activeCampusId, bootstrap, can, notify } = useErp();
  const [data, setData] = useState<any>(null);
  const [selectedRunId, setSelectedRunId] = useState('');
  const [monthInput, setMonthInput] = useState(() => monthStartPK());
  const [printSlip, setPrintSlip] = useState<any | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/payroll');
      setData(res);
      if (res.runs?.length && !selectedRunId) setSelectedRunId(res.runs[0].id);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  }, [apiFetch, notify, selectedRunId]);

  useEffect(() => {
    load();
  }, [activeCampusId]);

  const handleGenerate = async () => {
    try {
      const res = await apiFetch('/api/payroll/runs', { method: 'POST', body: JSON.stringify({ payrollMonth: monthInput }) });
      notify('Monthly payroll generated!');
      setSelectedRunId(res.run.id);
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleDisburse = async (runId: string) => {
    try {
      await apiFetch(`/api/payroll/runs/${runId}/disburse`, {
        method: 'POST',
        body: JSON.stringify({ accountId: data.accounts[0]?.id }),
      });
      notify('Payroll disbursed and posted to accounting ledger!');
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  if (!data) return <div className="text-sm text-slate-500">Loading payroll workspace...</div>;
  const activeRun = data.runs.find((r: any) => r.id === selectedRunId) || data.runs[0];
  const runItems = activeRun ? data.items.filter((it: any) => it.payrollRunId === activeRun.id) : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="HR & Monthly Payroll"
        subtitle="Automated salary computation, advance deductions, disbursement, and printable payslips"
        actions={
          can('payroll.manage') && (
            <div className="flex items-center gap-2">
              <input type="date" value={monthInput} onChange={(e) => setMonthInput(e.target.value)} className="text-xs border border-slate-200 rounded px-2.5 py-1.5 font-mono bg-white" />
              <button onClick={handleGenerate} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-800 text-white text-xs font-semibold rounded-md cursor-pointer">
                <Wallet className="w-4 h-4" /> Run Payroll
              </button>
            </div>
          )
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <KpiCard label="Run Gross Salaries" value={formatPKR(activeRun?.totalGross || 0)} />
        <KpiCard label="Total Deductions & Advances" value={formatPKR(activeRun?.totalDeductions || 0)} />
        <KpiCard label="Net Payable Payroll" value={formatPKR(activeRun?.totalNet || 0)} />
      </div>

      <div className="bg-white border border-slate-200 rounded-lg">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <select value={activeRun?.id || ''} onChange={(e) => setSelectedRunId(e.target.value)} className="text-xs font-semibold border border-slate-200 rounded px-3 py-1.5">
              {data.runs.map((r: any) => <option key={r.id} value={r.id}>Payroll {r.payrollMonth.slice(0, 7)}</option>)}
            </select>
            {activeRun && <StatusLabel status={activeRun.status} />}
          </div>
          {activeRun && activeRun.status !== 'disbursed' && can('payroll.manage') && (
            <button onClick={() => handleDisburse(activeRun.id)} className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-700 text-white text-xs font-semibold rounded cursor-pointer">
              <CheckCircle className="w-3.5 h-3.5" /> Approve &amp; Disburse
            </button>
          )}
        </div>

        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <th className="py-3 px-4">Payslip #</th><th className="py-3 px-4">Employee</th><th className="py-3 px-4">Basic</th><th className="py-3 px-4">Allowances</th><th className="py-3 px-4">Deductions</th><th className="py-3 px-4">Net Pay</th><th className="py-3 px-4 text-right">Payslip</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {runItems.map((it: any) => (
              <tr key={it.id}>
                <td className="py-3 px-4 font-mono font-semibold">{it.payslipNo}</td>
                <td className="py-3 px-4"><div className="font-semibold">{it.employeeName}</div><div className="text-slate-400">{it.designation}</div></td>
                <td className="py-3 px-4 font-mono">{formatPKR(it.basicSalary)}</td>
                <td className="py-3 px-4 font-mono text-emerald-700">+{formatPKR(it.totalAllowances)}</td>
                <td className="py-3 px-4 font-mono text-rose-700">-{formatPKR(it.deductions)}</td>
                <td className="py-3 px-4 font-mono font-bold">{formatPKR(it.netSalary)}</td>
                <td className="py-3 px-4 text-right">
                  <button onClick={() => setPrintSlip(it)} className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-200 rounded cursor-pointer"><Printer className="w-3.5 h-3.5" /> Print</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <PrintSheetModal open={!!printSlip} onClose={() => setPrintSlip(null)} title="Official Staff Salary Payslip">
        {printSlip && (
          <div className="max-w-md mx-auto border border-slate-300 p-6 space-y-4 text-xs">
            <div className="text-center border-b border-slate-200 pb-3">
              <div className="text-base font-bold">{bootstrap?.organization?.name}</div>
              <div className="text-slate-500">SALARY PAYSLIP · {printSlip.payslipNo}</div>
            </div>
            <div className="space-y-1.5">
              <div className="flex justify-between"><span className="text-slate-500">Employee:</span><strong>{printSlip.employeeName} ({printSlip.employeeCode})</strong></div>
              <div className="flex justify-between"><span className="text-slate-500">Designation:</span><span>{printSlip.designation}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Basic Salary:</span><span className="font-mono">{formatPKR(printSlip.basicSalary)}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Total Allowances:</span><span className="font-mono">{formatPKR(printSlip.totalAllowances)}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Deductions / Advances:</span><span className="font-mono">-{formatPKR(printSlip.deductions)}</span></div>
              <div className="flex justify-between text-sm font-bold border-t border-slate-200 pt-2"><span>Net Disbursed Salary:</span><span className="font-mono">{formatPKR(printSlip.netSalary)}</span></div>
            </div>
          </div>
        )}
      </PrintSheetModal>
    </div>
  );
};

// ============================================================================
// ACCOUNTING & EXPENSE LEDGER MODULE
// ============================================================================

export const AccountingModule: React.FC = () => {
  const { apiFetch, activeCampusId, can, notify, setActiveModule } = useErp();
  const [data, setData] = useState<any>(null);
  const [expOpen, setExpOpen] = useState(false);
  const [expForm, setExpForm, resetExpForm] = useFormState({ title: '', category: 'Utilities', amount: '', expenseDate: todayPK(), vendorId: '', accountId: '' });

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/accounting/overview');
      setData(res);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  }, [apiFetch, notify]);

  useEffect(() => {
    load();
  }, [load, activeCampusId]);

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/accounting/expenses', { method: 'POST', body: JSON.stringify(expForm) });
      notify('Expense voucher logged for approval.');
      setExpOpen(false);
      await load();
      resetExpForm();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handlePayExpense = async (id: string) => {
    try {
      await apiFetch(`/api/accounting/expenses/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'paid', accountId: data.accounts[0]?.id }),
      });
      notify('Expense approved & posted to immutable ledger.');
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  if (!data) return <div className="text-sm text-slate-500">Loading accounting ledger...</div>;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Accounting, Expenses & Ledger"
        subtitle="Cash/bank balances, vendor expenses, and immutable financial transaction trail"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setActiveModule('petty_cash')}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap"
            >
              Petty Cash &amp; Daily Ledger
            </button>
            {can('accounting.manage') && (
              <button onClick={() => setExpOpen(true)} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-800 text-white text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap">
                <Plus className="w-4 h-4" /> Record Expense
              </button>
            )}
          </div>
        }
      />

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {data.accounts.map((acc: any) => (
          <KpiCard key={acc.id} label={acc.accountName} value={formatPKR(acc.currentBalance)} hint={`${acc.accountType.toUpperCase()} · ${acc.accountNumber || 'Counter'}`} />
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg">
          <div className="p-4 border-b border-slate-200 font-semibold text-sm">Campus Expenses</div>
          <div className="divide-y divide-slate-100 text-xs">
            {data.expenses.map((exp: any) => (
              <div key={exp.id} className="p-3.5 flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-slate-900">{exp.title}</div>
                  <div className="text-slate-500">{exp.category} · {formatDateShort(exp.expenseDate)}</div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono font-semibold">{formatPKR(exp.amount)}</span>
                  <StatusLabel status={exp.status} />
                  {exp.status === 'pending' && can('accounting.manage') && (
                    <button onClick={() => handlePayExpense(exp.id)} className="px-2 py-1 bg-emerald-700 text-white rounded cursor-pointer">Pay</button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg">
          <div className="p-4 border-b border-slate-200 font-semibold text-sm">Immutable Financial Ledger</div>
          <div className="divide-y divide-slate-100 text-xs max-h-96 overflow-y-auto">
            {data.transactions.map((txn: any) => (
              <div key={txn.id} className="p-3.5 flex items-center justify-between gap-3">
                <div>
                  <div className="font-medium text-slate-900">{txn.description}</div>
                  <div className="font-mono text-slate-400">{txn.referenceNo} · {formatDateShort(txn.txnDate)}</div>
                </div>
                <div className={`font-mono font-bold tabular-nums ${txn.txnType === 'income' ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {txn.txnType === 'income' ? '+' : '-'}{formatPKR(txn.amount)}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <Modal open={expOpen} onClose={() => setExpOpen(false)} title="Record Expense Voucher">
        <form onSubmit={handleAddExpense} className="space-y-3 text-xs">
          <input required placeholder="Expense Title" value={expForm.title} onChange={(e) => setExpForm({ ...expForm, title: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <div className="grid grid-cols-2 gap-2">
            <input required placeholder="Category" value={expForm.category} onChange={(e) => setExpForm({ ...expForm, category: e.target.value })} className="border border-slate-200 rounded px-3 py-2" />
            <input required type="number" placeholder="Amount PKR" value={expForm.amount} onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })} className="border border-slate-200 rounded px-3 py-2 font-mono" />
          </div>
          <input type="date" value={expForm.expenseDate} onChange={(e) => setExpForm({ ...expForm, expenseDate: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <div className="flex justify-end"><button type="submit" className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded">Save Voucher</button></div>
        </form>
      </Modal>
    </div>
  );
};
