import React, { useState, useEffect, useCallback } from 'react';
import { Plus, Trash2, Printer, CheckCircle, Wallet } from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { PageHeader, StatusLabel, Modal, PrintSheetModal, KpiCard } from '../components/UiPrimitives';
import { formatPKR, formatDateShort, DAY_NAMES } from '../lib/formatters';
import { useFormState } from '../lib/useFormState';
import { todayPK } from '../lib/today';

/** Remounts a screen on a campus or year change, so no section, run or account of the old one stays selected. */
const perCampus = (Screen: React.FC): React.FC => () => {
  const { activeCampusId, activeAcademicYearId } = useErp();
  return <Screen key={`${activeCampusId}|${activeAcademicYearId}`} />;
};

// ============================================================================
// TIMETABLE MODULE (CONFLICT-PREVENTED)
// ============================================================================

const TimetableScreen: React.FC = () => {
  const { apiFetch, activeCampusId, bootstrap, can, notify } = useErp();
  const [data, setData] = useState<any>(null);
  const [viewMode, setViewMode] = useState<'section' | 'teacher'>('section');
  const campusSections = (bootstrap?.sections || []).filter((s) => s.campusId === activeCampusId);
  const classMap = Object.fromEntries((bootstrap?.classes || []).map((c) => [c.id, c.name]));
  const subMap = Object.fromEntries((bootstrap?.subjects || []).map((s) => [s.id, s.name]));

  const [selectedSectionId, setSelectedSectionId] = useState('');
  const [selectedTeacherId, setSelectedTeacherId] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [slotForm, setSlotForm, resetSlotForm] = useFormState({ dayOfWeek: '1', periodCode: '', subjectId: '', teacherId: '', classroomCode: '' });
  const [setup, setSetup] = useState<{ periods: any[]; classrooms: any[] } | null>(null);
  const [saving, setSaving] = useState(false);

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
    setSaving(true);
    try {
      await apiFetch('/api/timetable', {
        method: 'POST',
        body: JSON.stringify({
          ...slotForm,
          sectionId: selectedSectionId || campusSections[0]?.id,
          periodCode: slotForm.periodCode || data.periods.find((p: any) => !p.isBreak)?.id,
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
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSlot = async (id: string) => {
    setSaving(true);
    try {
      await apiFetch(`/api/timetable/${id}`, { method: 'DELETE' });
      notify('Slot removed.');
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const editSetup = (list: 'periods' | 'classrooms', idx: number, change: any) =>
    setSetup((prev) => prev && { ...prev, [list]: prev[list].map((x, i) => (i === idx ? { ...x, ...change } : x)) });
  const dropSetup = (list: 'periods' | 'classrooms', idx: number) =>
    setSetup((prev) => prev && { ...prev, [list]: prev[list].filter((_, i) => i !== idx) });

  const addPeriod = () =>
    setSetup((prev) => {
      if (!prev) return prev;
      // Lessons point at the period id, so an id is never reused or renumbered.
      let n = 1;
      while ([...prev.periods, ...data.periods].some((p: any) => p.id === `P${n}`)) n++;
      return { ...prev, periods: [...prev.periods, { id: `P${n}`, name: `Period ${n}`, startTime: '', endTime: '', isBreak: false }] };
    });

  const handleSaveSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!setup) return;
    setSaving(true);
    try {
      await apiFetch('/api/timetable/setup', {
        method: 'PATCH',
        body: JSON.stringify({
          periods: [...setup.periods]
            .sort((a, b) => a.startTime.localeCompare(b.startTime))
            .map((p, i) => ({ ...p, name: p.name.trim(), periodOrder: i + 1 })),
          classrooms: setup.classrooms.map((r) => ({ ...r, roomCode: r.roomCode.trim(), name: r.name.trim(), capacity: Number(r.capacity) })),
        }),
      });
      notify('Periods and rooms saved.');
      setSetup(null);
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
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
              <button onClick={() => setSetup({ periods: data.periods, classrooms: data.classrooms })} className="px-3 py-2 bg-white border border-slate-200 text-xs font-medium rounded-md cursor-pointer">
                Periods &amp; Rooms
              </button>
            )}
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
              {[1, 2, 3, 4, 5, 6].map((d) => <th key={d} className="py-3 px-3 border-r border-slate-200">{DAY_NAMES[d]}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {data.periods.length === 0 && (
              <tr><td colSpan={7} className="py-8 text-center text-slate-500">No periods are set up for this campus yet. Add them under Periods &amp; Rooms.</td></tr>
            )}
            {data.periods.map((p: any) => (
              <tr key={p.id} className={p.isBreak ? 'bg-slate-50' : ''}>
                <td className="py-3 px-3 border-r border-slate-200 font-mono">
                  <div className="font-semibold text-slate-900">{p.name}</div>
                  <div className="text-[10px] text-slate-500">{p.startTime}–{p.endTime}</div>
                </td>
                {p.isBreak ? (
                  <td colSpan={6} className="py-2 text-center text-slate-500 font-medium tracking-wide">RECESS BREAK</td>
                ) : (
                  [1, 2, 3, 4, 5, 6].map((day) => {
                    const slot = entries.find((e: any) => e.dayOfWeek === day && e.periodCode === p.id);
                    return (
                      <td key={day} className="py-2.5 px-3 border-r border-slate-200 align-top">
                        {slot ? (
                          <div className="p-2 bg-indigo-50/70 border border-indigo-200 rounded relative group">
                            <div className="font-semibold text-indigo-950">{subMap[slot.subjectId]}</div>
                            <div className="text-[11px] text-slate-600">{viewMode === 'section' ? teacherMap[slot.teacherId] : secMap[slot.sectionId]}</div>
                            <div className="text-[10px] font-mono text-indigo-700 mt-0.5">Room {slot.classroomCode}</div>
                            {can('timetable.manage') && (
                              <button disabled={saving} onClick={() => handleDeleteSlot(slot.id)} className="absolute top-1.5 right-1.5 text-rose-600 opacity-0 group-hover:opacity-100 cursor-pointer no-print">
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
            <select value={slotForm.periodCode || data.periods.find((p: any) => !p.isBreak)?.id} onChange={(e) => setSlotForm({ ...slotForm, periodCode: e.target.value })} className="border border-slate-200 rounded px-3 py-2">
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
          <div className="flex justify-end"><button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-800 disabled:opacity-50 text-white font-semibold rounded">{saving ? 'Saving...' : 'Schedule Slot'}</button></div>
        </form>
      </Modal>

      <Modal open={!!setup} onClose={() => setSetup(null)} title="Periods & Rooms" wide>
        {setup && (
          <form onSubmit={handleSaveSetup} className="space-y-5 text-xs">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="font-semibold text-slate-900">Periods</h4>
                <button type="button" onClick={addPeriod} className="text-indigo-700 hover:underline font-medium cursor-pointer">+ Add Period</button>
              </div>
              {setup.periods.map((p, idx) => (
                <div key={p.id} className="flex flex-wrap items-center gap-2">
                  <input required aria-label="Period name" value={p.name} onChange={(e) => editSetup('periods', idx, { name: e.target.value })} className="flex-1 min-w-32 border border-slate-200 rounded px-2.5 py-1.5" />
                  <input required type="time" aria-label="Start time" value={p.startTime} onChange={(e) => editSetup('periods', idx, { startTime: e.target.value })} className="border border-slate-200 rounded px-2 py-1.5 font-mono" />
                  <input required type="time" aria-label="End time" min={p.startTime} value={p.endTime} onChange={(e) => editSetup('periods', idx, { endTime: e.target.value })} className="border border-slate-200 rounded px-2 py-1.5 font-mono" />
                  <label className="flex items-center gap-1.5"><input type="checkbox" checked={p.isBreak} onChange={(e) => editSetup('periods', idx, { isBreak: e.target.checked })} /> Break</label>
                  <button type="button" aria-label={`Remove ${p.name}`} onClick={() => dropSetup('periods', idx)} className="p-1.5 text-slate-400 hover:text-rose-700 cursor-pointer"><Trash2 className="w-3.5 h-3.5" /></button>
                </div>
              ))}
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="font-semibold text-slate-900">Rooms</h4>
                <button
                  type="button"
                  onClick={() => setSetup({ ...setup, classrooms: [...setup.classrooms, { id: crypto.randomUUID(), roomCode: '', name: '', capacity: 30, isLab: false }] })}
                  className="text-indigo-700 hover:underline font-medium cursor-pointer"
                >
                  + Add Room
                </button>
              </div>
              {setup.classrooms.map((r, idx) => (
                <div key={r.id} className="flex flex-wrap items-center gap-2">
                  <input required placeholder="Code" aria-label="Room code" value={r.roomCode} onChange={(e) => editSetup('classrooms', idx, { roomCode: e.target.value })} className="w-24 border border-slate-200 rounded px-2.5 py-1.5 font-mono" />
                  <input required placeholder="Room name" aria-label="Room name" value={r.name} onChange={(e) => editSetup('classrooms', idx, { name: e.target.value })} className="flex-1 min-w-32 border border-slate-200 rounded px-2.5 py-1.5" />
                  <input required type="number" min={1} aria-label="Capacity" value={r.capacity} onChange={(e) => editSetup('classrooms', idx, { capacity: e.target.value })} className="w-20 border border-slate-200 rounded px-2.5 py-1.5 font-mono" />
                  <label className="flex items-center gap-1.5"><input type="checkbox" checked={r.isLab} onChange={(e) => editSetup('classrooms', idx, { isLab: e.target.checked })} /> Lab</label>
                  <button type="button" aria-label={`Remove ${r.name}`} onClick={() => dropSetup('classrooms', idx)} className="p-1.5 text-slate-400 hover:text-rose-700 cursor-pointer"><Trash2 className="w-3.5 h-3.5" /></button>
                </div>
              ))}
            </div>
            <div className="flex justify-end"><button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-800 disabled:opacity-50 text-white font-semibold rounded">{saving ? 'Saving...' : 'Save Periods & Rooms'}</button></div>
          </form>
        )}
      </Modal>
    </div>
  );
};

export const TimetableModule = perCampus(TimetableScreen);

// ============================================================================
// TEACHERS & STAFF DIRECTORY
// ============================================================================

export const StaffModule: React.FC = () => {
  const { apiFetch, activeCampusId, can, notify } = useErp();
  const [staff, setStaff] = useState<any[]>([]);
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm, resetForm] = useFormState({ firstName: '', lastName: '', phone: '', department: 'Sciences', designation: 'Subject Teacher', isTeacher: true, basicSalary: '', qualification: '' });
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<{ id: string; name: string; basicSalary: string; employmentStatus: string } | null>(null);

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    try {
      await apiFetch(`/api/staff/${editing.id}`, { method: 'PATCH', body: JSON.stringify(editing) });
      notify('Staff member updated.');
      setEditing(null);
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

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

  const createMissing = async () => {
    setSaving(true);
    try {
      const res = await apiFetch('/api/staff/provision-logins', { method: 'POST' });
      if (res.failed) notify(`${res.failed} sign-in(s) could not be created. Try again.`, 'error');
      else notify(res.checked ? `${res.checked} teacher sign-in(s) created. Find them under Settings, Users.` : 'Every teacher already has a sign-in.');
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch('/api/staff', { method: 'POST', body: JSON.stringify(form) });
      if (res.failed) notify('Staff member added, but no sign-in could be made. Press "Create missing logins".', 'error');
      else notify(res.employee.isTeacher ? 'Teacher added. Their sign-in is under Settings, Users.' : 'Staff member added.');
      setAddOpen(false);
      await load();
      resetForm();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Teachers & Campus Staff"
        subtitle={`${staff.filter((e) => e.employmentStatus === 'active').length} active faculty & administrative personnel`}
        actions={
          can('staff.manage') && (
            <div className="flex gap-2">
              <button onClick={createMissing} disabled={saving} className="px-3.5 py-2 border border-slate-200 bg-white text-xs font-semibold rounded-md cursor-pointer disabled:opacity-50">
                Create missing logins
              </button>
              <button onClick={() => setAddOpen(true)} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-800 text-white text-xs font-semibold rounded-md cursor-pointer">
                <Plus className="w-4 h-4" /> Add Staff / Teacher
              </button>
            </div>
          )
        }
      />
      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <th className="py-3 px-4">Code</th><th className="py-3 px-4">Name</th><th className="py-3 px-4">Department</th><th className="py-3 px-4">Designation</th><th className="py-3 px-4">Qualification</th><th className="py-3 px-4">Basic Salary</th><th className="py-3 px-4">Status</th>{can('staff.manage') && <th className="py-3 px-4" />}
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
                {can('staff.manage') && (
                  <td className="py-3 px-4 text-right">
                    <button onClick={() => setEditing({ id: emp.id, name: `${emp.firstName} ${emp.lastName}`, basicSalary: emp.basicSalary, employmentStatus: emp.employmentStatus })} className="px-2.5 py-1 border border-slate-200 rounded cursor-pointer">Edit</button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal open={!!editing} onClose={() => setEditing(null)} title={`Edit ${editing?.name ?? ''}`}>
        {editing && (
          <form onSubmit={handleSaveEdit} className="space-y-3 text-xs">
            <label className="block font-medium text-slate-700">Basic Salary (PKR)
              <input required type="number" min={0} step="0.01" value={editing.basicSalary} onChange={(e) => setEditing({ ...editing, basicSalary: e.target.value })} className="mt-1 w-full border border-slate-200 rounded px-3 py-2 font-mono" />
            </label>
            <label className="block font-medium text-slate-700">Employment
              <select value={editing.employmentStatus} onChange={(e) => setEditing({ ...editing, employmentStatus: e.target.value })} className="mt-1 w-full border border-slate-200 rounded px-3 py-2">
                <option value="active">Active</option>
                <option value="left">Left the school (no more payroll)</option>
              </select>
            </label>
            <div className="flex justify-end"><button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-800 disabled:opacity-50 text-white font-semibold rounded">{saving ? 'Saving...' : 'Save'}</button></div>
          </form>
        )}
      </Modal>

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
          <input placeholder="Qualification (e.g. M.Sc)" value={form.qualification} onChange={(e) => setForm({ ...form, qualification: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <input required type="number" min={0} step="0.01" placeholder="Basic Salary (PKR)" value={form.basicSalary} onChange={(e) => setForm({ ...form, basicSalary: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2 font-mono" />
          <label className="flex items-center gap-2"><input type="checkbox" checked={form.isTeacher} onChange={(e) => setForm({ ...form, isTeacher: e.target.checked })} /> Teaching Faculty Member</label>
          <div className="flex justify-end"><button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-800 disabled:opacity-50 text-white font-semibold rounded">{saving ? 'Saving...' : 'Save Staff'}</button></div>
        </form>
      </Modal>
    </div>
  );
};

// ============================================================================
// HR & PAYROLL MODULE
// ============================================================================

const PayrollScreen: React.FC = () => {
  const { apiFetch, activeCampusId, bootstrap, can, notify } = useErp();
  const [data, setData] = useState<any>(null);
  const [selectedRunId, setSelectedRunId] = useState('');
  const [monthInput, setMonthInput] = useState(() => todayPK().slice(0, 7));
  const [payAccountId, setPayAccountId] = useState('');
  const [saving, setSaving] = useState(false);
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
    setSaving(true);
    try {
      const res = await apiFetch('/api/payroll/runs', { method: 'POST', body: JSON.stringify({ payrollMonth: monthInput }) });
      notify('Monthly payroll generated!');
      setSelectedRunId(res.run.id);
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDisburse = async (runId: string) => {
    setSaving(true);
    try {
      await apiFetch(`/api/payroll/runs/${runId}/disburse`, {
        method: 'POST',
        body: JSON.stringify({ accountId: payAccountId }),
      });
      notify('Payroll disbursed and posted to accounting ledger!');
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  if (!data) return <div className="text-sm text-slate-500">Loading payroll workspace...</div>;
  const activeRun = data.runs.find((r: any) => r.id === selectedRunId) || data.runs[0];
  const runItems = activeRun ? data.items.filter((it: any) => it.payrollRunId === activeRun.id) : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="HR & Monthly Payroll"
        subtitle="Automated salary computation, deductions, disbursement, and printable payslips"
        actions={
          can('payroll.manage') && (
            <div className="flex items-center gap-2">
              <input type="month" aria-label="Payroll month" value={monthInput} onChange={(e) => setMonthInput(e.target.value)} className="text-xs border border-slate-200 rounded px-2.5 py-1.5 font-mono bg-white" />
              <button onClick={handleGenerate} disabled={saving || !monthInput} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-800 disabled:opacity-50 text-white text-xs font-semibold rounded-md cursor-pointer">
                <Wallet className="w-4 h-4" /> Run Payroll
              </button>
            </div>
          )
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <KpiCard label="Run Gross Salaries" value={formatPKR(activeRun?.totalGross || 0)} />
        <KpiCard label="Total Deductions" value={formatPKR(activeRun?.totalDeductions || 0)} />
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
            <div className="flex flex-wrap items-center gap-2">
              <select aria-label="Pay salaries from" value={payAccountId} onChange={(e) => setPayAccountId(e.target.value)} className="text-xs border border-slate-200 rounded px-3 py-1.5 bg-white">
                <option value="">Pay salaries from...</option>
                {data.accounts.filter((a: any) => a.accountType !== 'petty_cash').map((a: any) => (
                  <option key={a.id} value={a.id}>{a.accountName} ({formatPKR(a.currentBalance)})</option>
                ))}
              </select>
              <button onClick={() => handleDisburse(activeRun.id)} disabled={saving || !payAccountId} className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold rounded cursor-pointer">
                <CheckCircle className="w-3.5 h-3.5" /> Approve &amp; Disburse
              </button>
            </div>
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
              <div className="flex justify-between"><span className="text-slate-500">Deductions:</span><span className="font-mono">-{formatPKR(printSlip.deductions)}</span></div>
              <div className="flex justify-between text-sm font-bold border-t border-slate-200 pt-2"><span>Net Disbursed Salary:</span><span className="font-mono">{formatPKR(printSlip.netSalary)}</span></div>
            </div>
          </div>
        )}
      </PrintSheetModal>
    </div>
  );
};

export const PayrollModule = perCampus(PayrollScreen);

// ============================================================================
// ACCOUNTING & EXPENSE LEDGER MODULE
// ============================================================================

const CREDIT_TXNS = ['income', 'petty_cash_replenishment'];

const AccountingScreen: React.FC = () => {
  const { apiFetch, activeCampusId, can, notify, setActiveModule } = useErp();
  const [data, setData] = useState<any>(null);
  const [expOpen, setExpOpen] = useState(false);
  const [expForm, setExpForm, resetExpForm] = useFormState({ title: '', category: 'Utilities', amount: '', expenseDate: todayPK(), vendorId: '', accountId: '' });
  const [accOpen, setAccOpen] = useState(false);
  const [accForm, setAccForm, resetAccForm] = useFormState({ accountName: '', accountType: 'bank', bankName: '', accountNumber: '', openingBalance: '' });
  const [vendorOpen, setVendorOpen] = useState(false);
  const [vendorForm, setVendorForm, resetVendorForm] = useFormState({ name: '', contactPerson: '', phone: '', ntnNumber: '' });
  const [payExpense, setPayExpense] = useState<any | null>(null);
  const [payAccountId, setPayAccountId] = useState('');
  const [saving, setSaving] = useState(false);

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

  const submit = async (e: React.FormEvent, path: string, method: string, body: unknown, done: string, close: () => void) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch(path, { method, body: JSON.stringify(body) });
      notify(done);
      close();
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  // A petty cash voucher is always paid from its own petty cash account.
  const isPettyCash = (exp: any) => data.accounts.some((a: any) => a.id === exp.accountId && a.accountType === 'petty_cash');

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
            {can('accounting.manage') && (
              <button onClick={() => setAccOpen(true)} className="px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap">Add Account</button>
            )}
            {can('accounting.manage') && (
              <button onClick={() => setVendorOpen(true)} className="px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap">Add Vendor</button>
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
                  {(exp.status === 'pending' || exp.status === 'approved') && can('accounting.manage') && (
                    <button onClick={() => { setPayExpense(exp); setPayAccountId(exp.accountId || ''); }} className="px-2 py-1 bg-emerald-700 text-white rounded cursor-pointer">Pay</button>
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
                <div className={`font-mono font-bold tabular-nums ${CREDIT_TXNS.includes(txn.txnType) ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {CREDIT_TXNS.includes(txn.txnType) ? '+' : '-'}{formatPKR(txn.amount)}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <Modal open={expOpen} onClose={() => setExpOpen(false)} title="Record Expense Voucher">
        <form onSubmit={(e) => submit(e, '/api/accounting/expenses', 'POST', expForm, 'Expense voucher logged for approval.', () => { setExpOpen(false); resetExpForm(); })} className="space-y-3 text-xs">
          <input required placeholder="Expense Title" value={expForm.title} onChange={(e) => setExpForm({ ...expForm, title: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <div className="grid grid-cols-2 gap-2">
            <input required placeholder="Category" value={expForm.category} onChange={(e) => setExpForm({ ...expForm, category: e.target.value })} className="border border-slate-200 rounded px-3 py-2" />
            <input required type="number" min="0.01" step="0.01" placeholder="Amount PKR" value={expForm.amount} onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })} className="border border-slate-200 rounded px-3 py-2 font-mono" />
          </div>
          <input type="date" value={expForm.expenseDate} onChange={(e) => setExpForm({ ...expForm, expenseDate: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <select aria-label="Vendor" value={expForm.vendorId} onChange={(e) => setExpForm({ ...expForm, vendorId: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2 bg-white">
            <option value="">No vendor</option>
            {data.vendors.map((v: any) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
          <div className="flex justify-end"><button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-800 disabled:opacity-50 text-white font-semibold rounded">{saving ? 'Saving...' : 'Save Voucher'}</button></div>
        </form>
      </Modal>

      <Modal open={!!payExpense} onClose={() => setPayExpense(null)} title="Pay Expense">
        {payExpense && (
          <form onSubmit={(e) => submit(e, `/api/accounting/expenses/${payExpense.id}`, 'PATCH', { status: 'paid', accountId: payAccountId }, 'Expense paid & posted to immutable ledger.', () => setPayExpense(null))} className="space-y-3 text-xs">
            <div className="p-3 bg-slate-50 border border-slate-200 rounded">
              <div className="font-semibold">{payExpense.title}</div>
              <div className="font-mono text-slate-600 mt-0.5">{formatPKR(payExpense.amount)}</div>
            </div>
            <label className="block font-medium">
              Pay From Account
              <select required disabled={isPettyCash(payExpense)} value={payAccountId} onChange={(e) => setPayAccountId(e.target.value)} className="mt-1 w-full border border-slate-200 rounded px-3 py-2 bg-white font-normal disabled:bg-slate-50">
                <option value="">Select cash or bank account...</option>
                {data.accounts.filter((a: any) => a.accountType !== 'petty_cash' || a.id === payExpense.accountId).map((a: any) => (
                  <option key={a.id} value={a.id}>{a.accountName} ({formatPKR(a.currentBalance)})</option>
                ))}
              </select>
            </label>
            <div className="flex justify-end"><button type="submit" disabled={saving} className="px-4 py-2 bg-emerald-700 disabled:opacity-50 text-white font-semibold rounded">{saving ? 'Paying...' : 'Pay Expense'}</button></div>
          </form>
        )}
      </Modal>

      <Modal open={accOpen} onClose={() => setAccOpen(false)} title="Add Account">
        <form onSubmit={(e) => submit(e, '/api/accounting/accounts', 'POST', accForm, 'Account added.', () => { setAccOpen(false); resetAccForm(); })} className="space-y-3 text-xs">
          <input required placeholder="Account Name" value={accForm.accountName} onChange={(e) => setAccForm({ ...accForm, accountName: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <div className="grid grid-cols-2 gap-2">
            <select aria-label="Account type" value={accForm.accountType} onChange={(e) => setAccForm({ ...accForm, accountType: e.target.value })} className="border border-slate-200 rounded px-3 py-2 bg-white">
              <option value="bank">Bank</option>
              <option value="cash">Cash</option>
              <option value="mobile_wallet">Mobile Wallet</option>
            </select>
            <input type="number" min={0} step="0.01" placeholder="Opening Balance PKR" value={accForm.openingBalance} onChange={(e) => setAccForm({ ...accForm, openingBalance: e.target.value })} className="border border-slate-200 rounded px-3 py-2 font-mono" />
            <input placeholder="Bank Name" value={accForm.bankName} onChange={(e) => setAccForm({ ...accForm, bankName: e.target.value })} className="border border-slate-200 rounded px-3 py-2" />
            <input placeholder="Account Number" value={accForm.accountNumber} onChange={(e) => setAccForm({ ...accForm, accountNumber: e.target.value })} className="border border-slate-200 rounded px-3 py-2 font-mono" />
          </div>
          <div className="flex justify-end"><button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-800 disabled:opacity-50 text-white font-semibold rounded">{saving ? 'Saving...' : 'Save Account'}</button></div>
        </form>
      </Modal>

      <Modal open={vendorOpen} onClose={() => setVendorOpen(false)} title="Add Vendor">
        <form onSubmit={(e) => submit(e, '/api/accounting/vendors', 'POST', vendorForm, 'Vendor added.', () => { setVendorOpen(false); resetVendorForm(); })} className="space-y-3 text-xs">
          <input required placeholder="Vendor Name" value={vendorForm.name} onChange={(e) => setVendorForm({ ...vendorForm, name: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <input required placeholder="Phone (0300-...)" value={vendorForm.phone} onChange={(e) => setVendorForm({ ...vendorForm, phone: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <div className="grid grid-cols-2 gap-2">
            <input placeholder="Contact Person" value={vendorForm.contactPerson} onChange={(e) => setVendorForm({ ...vendorForm, contactPerson: e.target.value })} className="border border-slate-200 rounded px-3 py-2" />
            <input placeholder="NTN Number" value={vendorForm.ntnNumber} onChange={(e) => setVendorForm({ ...vendorForm, ntnNumber: e.target.value })} className="border border-slate-200 rounded px-3 py-2 font-mono" />
          </div>
          <div className="flex justify-end"><button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-800 disabled:opacity-50 text-white font-semibold rounded">{saving ? 'Saving...' : 'Save Vendor'}</button></div>
        </form>
      </Modal>
    </div>
  );
};

export const AccountingModule = perCampus(AccountingScreen);
