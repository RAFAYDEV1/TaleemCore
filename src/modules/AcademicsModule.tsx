import React, { useState, useEffect, useCallback } from 'react';
import { Plus, Calendar, BookOpen, CheckSquare, Trash2 } from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { PageHeader, StatusLabel, Modal } from '../components/UiPrimitives';
import { formatDateShort } from '../lib/formatters';
import { useFormState } from '../lib/useFormState';
import { todayPK } from '../lib/today';

const AcademicsScreen: React.FC = () => {
  const { apiFetch, activeCampusId, activeAcademicYearId, bootstrap, can, notify, refreshBootstrap, switchAcademicYear } = useErp();
  // The school's structure is the office's job; a teacher only tracks the syllabus of their own classes.
  const canSetup = can('academics.manage') && can('timetable.manage');
  const [data, setData] = useState<any>(null);
  const [tab, setTab] = useState<'classes' | 'syllabus' | 'allocations' | 'calendar'>('classes');
  const [classModal, setClassModal] = useState(false);
  const [secModal, setSecModal] = useState(false);
  const [allocModal, setAllocModal] = useState(false);
  const [eventModal, setEventModal] = useState(false);
  const [subjectModal, setSubjectModal] = useState(false);
  const [yearModal, setYearModal] = useState(false);
  const [saving, setSaving] = useState(false);

  const [clsForm, setClsForm, resetClsForm] = useFormState({ name: '', code: '', numericOrder: '13', capacity: '40' });
  const [secForm, setSecForm, resetSecForm] = useFormState({ classId: '', name: 'Section C', capacity: '35' });
  const [subjectForm, setSubjectForm, resetSubjectForm] = useFormState({ name: '', code: '', defaultMaxMarks: '100', defaultPassingMarks: '33' });
  const [yearForm, setYearForm, resetYearForm] = useFormState({ name: '', startDate: '', endDate: '' });
  const [topicTitles, setTopicTitles] = useState<Record<string, string>>({});
  const [allocForm, setAllocForm, resetAllocForm] = useFormState({ teacherId: '', sectionId: '', subjectId: '' });
  const [evForm, setEvForm, resetEvForm] = useFormState({ title: '', eventType: 'event', startDate: todayPK(), isHoliday: false });

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/academics/overview');
      setData(res);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  }, [apiFetch, notify]);

  useEffect(() => {
    load();
  }, [load, activeCampusId]);

  const handleCreateClass = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/academics/classes', { method: 'POST', body: JSON.stringify(clsForm) });
      notify('Class created.');
      setClassModal(false);
      await Promise.all([load(), refreshBootstrap()]);
      resetClsForm();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateSection = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/academics/sections', {
        method: 'POST',
        body: JSON.stringify({ ...secForm, classId: secForm.classId || data.classes[0]?.id }),
      });
      notify('Section added.');
      setSecModal(false);
      await Promise.all([load(), refreshBootstrap()]);
      resetSecForm();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/academics/subjects', { method: 'POST', body: JSON.stringify(subjectForm) });
      notify('Subject added.');
      setSubjectModal(false);
      await Promise.all([load(), refreshBootstrap()]);
      resetSubjectForm();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateYear = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/academics/years', { method: 'POST', body: JSON.stringify(yearForm) });
      notify('Academic year added. Activate it when the new session starts.');
      setYearModal(false);
      await Promise.all([load(), refreshBootstrap()]);
      resetYearForm();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  // Brings last year's fee structures and teacher allocations into this year.
  const handleCopySetup = async (year: any) => {
    const others = data.academicYears.filter((y: any) => y.id !== year.id);
    const name = window.prompt(`Copy fee structures and teacher allocations into ${year.name} from which year?\n${others.map((y: any) => y.name).join(', ')}`, others.find((y: any) => y.isActive)?.name || '');
    const from = others.find((y: any) => y.name === name?.trim());
    if (!from) return name === null ? undefined : notify('Type one of the year names exactly.', 'error');
    setSaving(true);
    try {
      const res = await apiFetch(`/api/academics/years/${year.id}/copy-setup`, { method: 'POST', body: JSON.stringify({ fromYearId: from.id }) });
      notify(`Copied ${res.feeStructures} fee structures and ${res.teacherAllocations} teacher allocations.`);
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleActivateYear = async (year: any) => {
    if (!window.confirm(`Make ${year.name} the current academic year for everyone, on the web and in the mobile app?`)) return;
    setSaving(true);
    try {
      await apiFetch(`/api/academics/years/${year.id}/activate`, { method: 'POST' });
      notify(`${year.name} is now the current academic year.`);
      await refreshBootstrap();
      switchAcademicYear(year.id);
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSetClassTeacher = async (sectionId: string, classTeacherId: string) => {
    setSaving(true);
    try {
      await apiFetch(`/api/academics/sections/${sectionId}`, {
        method: 'PATCH',
        body: JSON.stringify({ classTeacherId: classTeacherId || null }),
      });
      notify('Class teacher updated.');
      await Promise.all([load(), refreshBootstrap()]);
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveAssignment = async (id: string) => {
    if (!window.confirm('Remove this teacher from the section and subject?')) return;
    setSaving(true);
    try {
      await apiFetch(`/api/academics/teacher-assignments/${id}`, { method: 'DELETE' });
      notify('Teacher allocation removed.');
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleAddTopic = async (e: React.FormEvent, cs: any) => {
    e.preventDefault();
    const title = (topicTitles[cs.id] || '').trim();
    if (!title) return;
    setSaving(true);
    try {
      await apiFetch(`/api/academics/class-subjects/${cs.id}/syllabus`, {
        method: 'PATCH',
        body: JSON.stringify({ syllabusTopics: [...cs.syllabusTopics, { id: `topic-${Date.now()}`, title, status: 'pending' }] }),
      });
      setTopicTitles((prev) => ({ ...prev, [cs.id]: '' }));
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleTopic = async (cs: any, topicId: string) => {
    const nextOrder: Record<string, 'pending' | 'in_progress' | 'completed'> = {
      pending: 'in_progress',
      in_progress: 'completed',
      completed: 'pending',
    };
    const updatedTopics = cs.syllabusTopics.map((t: any) =>
      t.id === topicId ? { ...t, status: nextOrder[t.status] || 'completed' } : t,
    );
    setSaving(true);
    try {
      await apiFetch(`/api/academics/class-subjects/${cs.id}/syllabus`, {
        method: 'PATCH',
        body: JSON.stringify({ syllabusTopics: updatedTopics }),
      });
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleAssignTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/academics/teacher-assignments', {
        method: 'POST',
        body: JSON.stringify(allocForm),
      });
      notify('Teacher subject allocation saved.');
      setAllocModal(false);
      await load();
      resetAllocForm();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const activeYear = data?.academicYears.find((y: any) => y.id === activeAcademicYearId);

  const handleAddEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeYear) return;
    setSaving(true);
    try {
      await apiFetch(`/api/academics/years/${activeYear.id}/events`, {
        method: 'POST',
        body: JSON.stringify(evForm),
      });
      notify('Calendar event added.');
      setEventModal(false);
      await load();
      resetEvForm();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  if (!data) return <div className="text-sm text-slate-500">Loading academic configuration...</div>;

  const classMap = Object.fromEntries(data.classes.map((c: any) => [c.id, c.name]));
  const subMap = Object.fromEntries(data.subjects.map((s: any) => [s.id, s.name]));
  const secMap = Object.fromEntries(data.sections.map((s: any) => [s.id, `${classMap[s.classId] || ''} ${s.name}`]));
  const teacherMap = Object.fromEntries(data.teachers.map((t: any) => [t.id, `${t.firstName} ${t.lastName}`]));
  const ownEmployeeId = bootstrap?.user.linkedEmployeeId;
  const canEditSyllabus = (cs: any) =>
    canSetup ||
    (can('academics.manage') &&
      !!ownEmployeeId &&
      (data.teacherAssignments.some((ta: any) => ta.teacherId === ownEmployeeId && ta.classId === cs.classId) ||
        data.sections.some((s: any) => s.classTeacherId === ownEmployeeId && s.classId === cs.classId)));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Academics & Curriculum"
        subtitle="Classes, sections, subjects, syllabus completion tracking, and academic calendar"
        actions={
          canSetup && (
            <div className="flex gap-2">
              <button onClick={() => setSubjectModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 text-xs font-medium rounded-md cursor-pointer">
                <Plus className="w-3.5 h-3.5" /> Add Subject
              </button>
              <button onClick={() => setClassModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 text-xs font-medium rounded-md cursor-pointer">
                <Plus className="w-3.5 h-3.5" /> Add Class
              </button>
              <button onClick={() => setSecModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 bg-indigo-800 text-white text-xs font-semibold rounded-md cursor-pointer">
                <Plus className="w-3.5 h-3.5" /> Add Section
              </button>
            </div>
          )
        }
      />

      <div className="flex flex-wrap gap-1 border-b border-slate-200">
        {[
          { id: 'classes', label: 'Classes & Sections' },
          { id: 'syllabus', label: 'Syllabus Tracker' },
          { id: 'allocations', label: 'Teacher Allocations' },
          { id: 'calendar', label: 'Academic Calendar' },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id as any)}
            className={`px-4 py-2 text-xs font-medium border-b-2 cursor-pointer ${
              tab === t.id ? 'border-indigo-800 text-indigo-900 font-semibold' : 'border-transparent text-slate-500'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'classes' && (
        <div className="bg-white border border-slate-200 rounded-lg p-4 text-xs">
          <h3 className="text-sm font-bold text-slate-900 mb-2">Subjects</h3>
          {data.subjects.length === 0 ? (
            <p className="text-slate-500">No subjects yet. Subjects are needed before teachers, timetable periods and exams can be set up.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {data.subjects.map((s: any) => (
                <span key={s.id} className="px-2 py-1 bg-slate-50 border border-slate-100 rounded">
                  {s.name} <span className="font-mono text-slate-500">{s.code}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'classes' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {data.classes.map((cls: any) => {
            const clsSections = data.sections.filter((s: any) => s.classId === cls.id);
            return (
              <div key={cls.id} className="bg-white border border-slate-200 rounded-lg p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900">{cls.name}</h3>
                  <span className="text-xs font-mono text-slate-500">{cls.code || 'CLS'}</span>
                </div>
                <div className="mt-3 space-y-1.5">
                  {clsSections.map((sec: any) => (
                    <div key={sec.id} className="flex items-center justify-between text-xs p-2 bg-slate-50 rounded border border-slate-100">
                      <span className="font-medium text-slate-800">{sec.name}</span>
                      <span className="text-slate-500">
                        {canSetup ? (
                          <select
                            aria-label={`Class teacher of ${cls.name} ${sec.name}`}
                            value={sec.classTeacherId || ''}
                            disabled={saving}
                            onChange={(e) => handleSetClassTeacher(sec.id, e.target.value)}
                            className="border border-slate-200 rounded px-1.5 py-1 bg-white max-w-[140px]"
                          >
                            <option value="">No Class Teacher</option>
                            {data.teachers.map((t: any) => <option key={t.id} value={t.id}>{t.firstName} {t.lastName}</option>)}
                          </select>
                        ) : (
                          teacherMap[sec.classTeacherId] || 'No Class Teacher'
                        )}{' '}
                        · Cap {sec.capacity}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {tab === 'syllabus' && (
        <div className="space-y-4">
          {data.classSubjects
            .filter((cs: any) => classMap[cs.classId])
            .map((cs: any) => {
              const completed = cs.syllabusTopics.filter((t: any) => t.status === 'completed').length;
              const pct = cs.syllabusTopics.length ? Math.round((completed / cs.syllabusTopics.length) * 100) : 0;
              return (
                <div key={cs.id} className="bg-white border border-slate-200 rounded-lg p-4">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <BookOpen className="w-4 h-4 text-indigo-700" />
                      <span className="text-sm font-semibold text-slate-900">
                        {classMap[cs.classId]} — {subMap[cs.subjectId]}
                      </span>
                    </div>
                    <span className="text-xs font-mono font-semibold text-indigo-800">{pct}% Completed</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {cs.syllabusTopics.map((topic: any) => (
                      <button
                        key={topic.id}
                        onClick={() => handleToggleTopic(cs, topic.id)}
                        disabled={saving || !canEditSyllabus(cs)}
                        className="flex items-center justify-between p-2.5 text-left text-xs border border-slate-200 rounded enabled:hover:bg-slate-50 enabled:cursor-pointer"
                      >
                        <span className="flex items-center gap-2 font-medium text-slate-800">
                          <CheckSquare className="w-3.5 h-3.5 text-indigo-600" />
                          {topic.title}
                        </span>
                        <StatusLabel status={topic.status} />
                      </button>
                    ))}
                  </div>
                  {canEditSyllabus(cs) && (
                    <form onSubmit={(e) => handleAddTopic(e, cs)} className="flex gap-2 mt-2 text-xs">
                      <input
                        required
                        placeholder="New topic"
                        aria-label={`New topic for ${classMap[cs.classId]} ${subMap[cs.subjectId]}`}
                        value={topicTitles[cs.id] || ''}
                        onChange={(e) => setTopicTitles((prev) => ({ ...prev, [cs.id]: e.target.value }))}
                        className="flex-1 border border-slate-200 rounded px-3 py-1.5"
                      />
                      <button type="submit" disabled={saving} className="px-3 py-1.5 border border-slate-200 font-medium rounded cursor-pointer disabled:opacity-60">Add Topic</button>
                    </form>
                  )}
                </div>
              );
            })}
        </div>
      )}

      {tab === 'allocations' && (
        <div className="bg-white border border-slate-200 rounded-lg">
          <div className="p-4 border-b border-slate-200 flex justify-between items-center">
            <span className="text-xs font-semibold text-slate-700">Active Section-Subject Faculty Mapping</span>
            {canSetup && (
              <button onClick={() => setAllocModal(true)} className="px-3 py-1.5 bg-indigo-800 text-white text-xs font-semibold rounded cursor-pointer">
                Assign Teacher
              </button>
            )}
          </div>
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <th className="py-2.5 px-4">Class &amp; Section</th><th className="py-2.5 px-4">Subject</th><th className="py-2.5 px-4">Assigned Teacher</th>{canSetup && <th className="py-2.5 px-4" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.teacherAssignments.map((ta: any) => (
                <tr key={ta.id}>
                  <td className="py-2.5 px-4 font-medium">{secMap[ta.sectionId] || '—'}</td>
                  <td className="py-2.5 px-4">{subMap[ta.subjectId] || '—'}</td>
                  <td className="py-2.5 px-4 font-semibold text-indigo-900">{teacherMap[ta.teacherId] || '—'}</td>
                  {canSetup && (
                    <td className="py-2.5 px-4 text-right">
                      <button onClick={() => handleRemoveAssignment(ta.id)} disabled={saving} aria-label="Remove allocation" className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer disabled:opacity-60">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'calendar' && (
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-sm font-semibold">Academic Years</h3>
            {canSetup && (
              <button onClick={() => setYearModal(true)} className="px-3 py-1.5 bg-indigo-800 text-white text-xs font-semibold rounded cursor-pointer">
                Add Academic Year
              </button>
            )}
          </div>
          <div className="divide-y divide-slate-100">
            {data.academicYears.map((y: any) => (
              <div key={y.id} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <span className="font-semibold text-slate-900">{y.name}</span>{' '}
                  <span className="text-slate-500 font-mono">{formatDateShort(y.startDate)} – {formatDateShort(y.endDate)}</span>
                </div>
                {y.isActive ? (
                  <StatusLabel status="active" />
                ) : (
                  can('settings.manage') && (
                    <div className="flex gap-2">
                      <button onClick={() => handleCopySetup(y)} disabled={saving} className="px-3 py-1 border border-slate-200 font-medium rounded cursor-pointer disabled:opacity-60">
                        Copy setup from…
                      </button>
                      <button onClick={() => handleActivateYear(y)} disabled={saving} className="px-3 py-1 border border-slate-200 font-medium rounded cursor-pointer disabled:opacity-60">
                        Activate
                      </button>
                    </div>
                  )
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'calendar' && (
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-indigo-700" />
              <h3 className="text-sm font-semibold">Academic Year {activeYear?.name} Calendar Events</h3>
            </div>
            {canSetup && (
              <button onClick={() => setEventModal(true)} className="px-3 py-1.5 bg-indigo-800 text-white text-xs font-semibold rounded cursor-pointer">
                Add Event
              </button>
            )}
          </div>
          <div className="divide-y divide-slate-100">
            {(activeYear?.calendarEvents || []).map((ev: any) => (
              <div key={ev.id} className="py-3 flex items-center justify-between text-xs">
                <div>
                  <div className="font-semibold text-slate-900">{ev.title}</div>
                  <div className="text-slate-500 font-mono">
                    {formatDateShort(ev.startDate)} {ev.endDate !== ev.startDate ? `– ${formatDateShort(ev.endDate)}` : ''}
                  </div>
                </div>
                <StatusLabel status={ev.isHoliday ? 'holiday' : ev.eventType} />
              </div>
            ))}
          </div>
        </div>
      )}

      <Modal open={classModal} onClose={() => setClassModal(false)} title="Create New Class">
        <form onSubmit={handleCreateClass} className="space-y-3 text-xs">
          <input required placeholder="Class Name (e.g. Grade 11)" value={clsForm.name} onChange={(e) => setClsForm({ ...clsForm, name: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <input placeholder="Code (e.g. G11)" value={clsForm.code} onChange={(e) => setClsForm({ ...clsForm, code: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <div className="flex justify-end gap-2"><button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded disabled:opacity-60">Create Class</button></div>
        </form>
      </Modal>

      <Modal open={secModal} onClose={() => setSecModal(false)} title="Add Section">
        <form onSubmit={handleCreateSection} className="space-y-3 text-xs">
          <select required value={secForm.classId || data.classes[0]?.id || ''} onChange={(e) => setSecForm({ ...secForm, classId: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
            {data.classes.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <input required placeholder="Section Name" value={secForm.name} onChange={(e) => setSecForm({ ...secForm, name: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <div className="flex justify-end gap-2"><button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded disabled:opacity-60">Add Section</button></div>
        </form>
      </Modal>

      <Modal open={subjectModal} onClose={() => setSubjectModal(false)} title="Add Subject">
        <form onSubmit={handleCreateSubject} className="space-y-3 text-xs">
          <input required placeholder="Subject Name (e.g. Mathematics)" value={subjectForm.name} onChange={(e) => setSubjectForm({ ...subjectForm, name: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <input required placeholder="Code (e.g. MTH)" value={subjectForm.code} onChange={(e) => setSubjectForm({ ...subjectForm, code: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <div className="grid grid-cols-2 gap-2">
            <label className="block">Maximum marks<input required type="number" min={1} value={subjectForm.defaultMaxMarks} onChange={(e) => setSubjectForm({ ...subjectForm, defaultMaxMarks: e.target.value })} className="mt-1 w-full border border-slate-200 rounded px-3 py-2" /></label>
            <label className="block">Passing marks<input required type="number" min={1} max={subjectForm.defaultMaxMarks} value={subjectForm.defaultPassingMarks} onChange={(e) => setSubjectForm({ ...subjectForm, defaultPassingMarks: e.target.value })} className="mt-1 w-full border border-slate-200 rounded px-3 py-2" /></label>
          </div>
          <div className="flex justify-end"><button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded disabled:opacity-60">Add Subject</button></div>
        </form>
      </Modal>

      <Modal open={yearModal} onClose={() => setYearModal(false)} title="Add Academic Year">
        <form onSubmit={handleCreateYear} className="space-y-3 text-xs">
          <input required placeholder="Name (e.g. 2027-2028)" value={yearForm.name} onChange={(e) => setYearForm({ ...yearForm, name: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <div className="grid grid-cols-2 gap-2">
            <label className="block">Starts<input required type="date" value={yearForm.startDate} onChange={(e) => setYearForm({ ...yearForm, startDate: e.target.value })} className="mt-1 w-full border border-slate-200 rounded px-3 py-2" /></label>
            <label className="block">Ends<input required type="date" min={yearForm.startDate} value={yearForm.endDate} onChange={(e) => setYearForm({ ...yearForm, endDate: e.target.value })} className="mt-1 w-full border border-slate-200 rounded px-3 py-2" /></label>
          </div>
          <div className="flex justify-end"><button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded disabled:opacity-60">Add Year</button></div>
        </form>
      </Modal>

      <Modal open={allocModal} onClose={() => setAllocModal(false)} title="Assign Teacher to Section & Subject">
        <form onSubmit={handleAssignTeacher} className="space-y-3 text-xs">
          <select required aria-label="Teacher" value={allocForm.teacherId} onChange={(e) => setAllocForm({ ...allocForm, teacherId: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
            <option value="">Select teacher...</option>
            {data.teachers.map((t: any) => <option key={t.id} value={t.id}>{t.firstName} {t.lastName}</option>)}
          </select>
          <select required aria-label="Section" value={allocForm.sectionId} onChange={(e) => setAllocForm({ ...allocForm, sectionId: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
            <option value="">Select section...</option>
            {data.sections.map((s: any) => <option key={s.id} value={s.id}>{classMap[s.classId]} — {s.name}</option>)}
          </select>
          <select required aria-label="Subject" value={allocForm.subjectId} onChange={(e) => setAllocForm({ ...allocForm, subjectId: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
            <option value="">Select subject...</option>
            {data.subjects.map((sub: any) => <option key={sub.id} value={sub.id}>{sub.name}</option>)}
          </select>
          {data.teachers.length === 0 && <p className="text-amber-800">No teachers on this campus yet. Add them under Teachers &amp; Staff.</p>}
          {data.subjects.length === 0 && <p className="text-amber-800">No subjects yet. Add one with Add Subject first.</p>}
          <div className="flex justify-end"><button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded disabled:opacity-60">Assign</button></div>
        </form>
      </Modal>

      <Modal open={eventModal} onClose={() => setEventModal(false)} title="Add Academic Calendar Event">
        <form onSubmit={handleAddEvent} className="space-y-3 text-xs">
          <input required placeholder="Event Title" value={evForm.title} onChange={(e) => setEvForm({ ...evForm, title: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <input type="date" value={evForm.startDate} onChange={(e) => setEvForm({ ...evForm, startDate: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <label className="flex items-center gap-2"><input type="checkbox" checked={evForm.isHoliday} onChange={(e) => setEvForm({ ...evForm, isHoliday: e.target.checked })} /> Mark as Gazetted Holiday</label>
          <div className="flex justify-end"><button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded disabled:opacity-60">Save Event</button></div>
        </form>
      </Modal>
    </div>
  );
};

/** A new campus or academic year starts the screen afresh, so no form keeps a class or section of the old one. */
export const AcademicsModule: React.FC = () => {
  const { activeCampusId, activeAcademicYearId } = useErp();
  return <AcademicsScreen key={`${activeCampusId}|${activeAcademicYearId}`} />;
};
