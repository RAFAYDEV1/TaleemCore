import React, { useState, useEffect, useCallback } from 'react';
import { Plus, Calendar, BookOpen, CheckSquare } from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { PageHeader, StatusLabel, Modal } from '../components/UiPrimitives';
import { formatDateShort } from '../lib/formatters';
import { useFormState } from '../lib/useFormState';
import { todayPK } from '../lib/today';

export const AcademicsModule: React.FC = () => {
  const { apiFetch, activeCampusId, can, notify, refreshBootstrap } = useErp();
  const [data, setData] = useState<any>(null);
  const [tab, setTab] = useState<'classes' | 'syllabus' | 'allocations' | 'calendar'>('classes');
  const [classModal, setClassModal] = useState(false);
  const [secModal, setSecModal] = useState(false);
  const [allocModal, setAllocModal] = useState(false);
  const [eventModal, setEventModal] = useState(false);

  const [clsForm, setClsForm, resetClsForm] = useFormState({ name: '', code: '', numericOrder: '13', capacity: '40' });
  const [secForm, setSecForm, resetSecForm] = useFormState({ classId: '', name: 'Section C', capacity: '35' });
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
    try {
      await apiFetch('/api/academics/classes', { method: 'POST', body: JSON.stringify(clsForm) });
      notify('Class created.');
      setClassModal(false);
      await Promise.all([load(), refreshBootstrap()]);
      resetClsForm();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleCreateSection = async (e: React.FormEvent) => {
    e.preventDefault();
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
    }
  };

  const handleToggleTopic = async (cs: any, topicId: string) => {
    if (!can('academics.manage')) return;
    const nextOrder: Record<string, 'pending' | 'in_progress' | 'completed'> = {
      pending: 'in_progress',
      in_progress: 'completed',
      completed: 'pending',
    };
    const updatedTopics = cs.syllabusTopics.map((t: any) =>
      t.id === topicId ? { ...t, status: nextOrder[t.status] || 'completed' } : t,
    );
    try {
      await apiFetch(`/api/academics/class-subjects/${cs.id}/syllabus`, {
        method: 'PATCH',
        body: JSON.stringify({ syllabusTopics: updatedTopics }),
      });
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleAssignTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/academics/teacher-assignments', {
        method: 'POST',
        body: JSON.stringify({
          teacherId: allocForm.teacherId || data.teachers[0]?.id,
          sectionId: allocForm.sectionId || data.sections[0]?.id,
          subjectId: allocForm.subjectId || data.subjects[0]?.id,
        }),
      });
      notify('Teacher subject allocation saved.');
      setAllocModal(false);
      await load();
      resetAllocForm();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleAddEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    const activeYear = data?.academicYears?.find((y: any) => y.isActive) || data?.academicYears?.[0];
    if (!activeYear) return;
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
    }
  };

  if (!data) return <div className="text-sm text-slate-500">Loading academic configuration...</div>;

  const classMap = Object.fromEntries(data.classes.map((c: any) => [c.id, c.name]));
  const subMap = Object.fromEntries(data.subjects.map((s: any) => [s.id, s.name]));
  const secMap = Object.fromEntries(data.sections.map((s: any) => [s.id, `${classMap[s.classId] || ''} ${s.name}`]));
  const teacherMap = Object.fromEntries(data.teachers.map((t: any) => [t.id, `${t.firstName} ${t.lastName}`]));
  const activeYear = data.academicYears.find((y: any) => y.isActive) || data.academicYears[0];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Academics & Curriculum"
        subtitle="Classes, sections, subjects, syllabus completion tracking, and academic calendar"
        actions={
          can('academics.manage') && (
            <div className="flex gap-2">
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
                        {teacherMap[sec.classTeacherId] || 'No Class Teacher'} · Cap {sec.capacity}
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
            .slice(0, 12)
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
                        className="flex items-center justify-between p-2.5 text-left text-xs border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                      >
                        <span className="flex items-center gap-2 font-medium text-slate-800">
                          <CheckSquare className="w-3.5 h-3.5 text-indigo-600" />
                          {topic.title}
                        </span>
                        <StatusLabel status={topic.status} />
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
        </div>
      )}

      {tab === 'allocations' && (
        <div className="bg-white border border-slate-200 rounded-lg">
          <div className="p-4 border-b border-slate-200 flex justify-between items-center">
            <span className="text-xs font-semibold text-slate-700">Active Section-Subject Faculty Mapping</span>
            {can('academics.manage') && (
              <button onClick={() => setAllocModal(true)} className="px-3 py-1.5 bg-indigo-800 text-white text-xs font-semibold rounded cursor-pointer">
                Assign Teacher
              </button>
            )}
          </div>
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <th className="py-2.5 px-4">Class &amp; Section</th><th className="py-2.5 px-4">Subject</th><th className="py-2.5 px-4">Assigned Teacher</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.teacherAssignments.map((ta: any) => (
                <tr key={ta.id}>
                  <td className="py-2.5 px-4 font-medium">{secMap[ta.sectionId] || '—'}</td>
                  <td className="py-2.5 px-4">{subMap[ta.subjectId] || '—'}</td>
                  <td className="py-2.5 px-4 font-semibold text-indigo-900">{teacherMap[ta.teacherId] || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'calendar' && (
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-indigo-700" />
              <h3 className="text-sm font-semibold">Academic Year {activeYear?.name} Calendar Events</h3>
            </div>
            {can('academics.manage') && (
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
          <div className="flex justify-end gap-2"><button type="submit" className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded">Create Class</button></div>
        </form>
      </Modal>

      <Modal open={secModal} onClose={() => setSecModal(false)} title="Add Section">
        <form onSubmit={handleCreateSection} className="space-y-3 text-xs">
          <select value={secForm.classId || data.classes[0]?.id} onChange={(e) => setSecForm({ ...secForm, classId: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
            {data.classes.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <input required placeholder="Section Name" value={secForm.name} onChange={(e) => setSecForm({ ...secForm, name: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <div className="flex justify-end gap-2"><button type="submit" className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded">Add Section</button></div>
        </form>
      </Modal>

      <Modal open={allocModal} onClose={() => setAllocModal(false)} title="Assign Teacher to Section & Subject">
        <form onSubmit={handleAssignTeacher} className="space-y-3 text-xs">
          <select value={allocForm.teacherId || data.teachers[0]?.id} onChange={(e) => setAllocForm({ ...allocForm, teacherId: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
            {data.teachers.map((t: any) => <option key={t.id} value={t.id}>{t.firstName} {t.lastName}</option>)}
          </select>
          <select value={allocForm.sectionId || data.sections[0]?.id} onChange={(e) => setAllocForm({ ...allocForm, sectionId: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
            {data.sections.map((s: any) => <option key={s.id} value={s.id}>{classMap[s.classId]} — {s.name}</option>)}
          </select>
          <select value={allocForm.subjectId || data.subjects[0]?.id} onChange={(e) => setAllocForm({ ...allocForm, subjectId: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
            {data.subjects.map((sub: any) => <option key={sub.id} value={sub.id}>{sub.name}</option>)}
          </select>
          <div className="flex justify-end"><button type="submit" className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded">Assign</button></div>
        </form>
      </Modal>

      <Modal open={eventModal} onClose={() => setEventModal(false)} title="Add Academic Calendar Event">
        <form onSubmit={handleAddEvent} className="space-y-3 text-xs">
          <input required placeholder="Event Title" value={evForm.title} onChange={(e) => setEvForm({ ...evForm, title: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <input type="date" value={evForm.startDate} onChange={(e) => setEvForm({ ...evForm, startDate: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <label className="flex items-center gap-2"><input type="checkbox" checked={evForm.isHoliday} onChange={(e) => setEvForm({ ...evForm, isHoliday: e.target.checked })} /> Mark as Gazetted Holiday</label>
          <div className="flex justify-end"><button type="submit" className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded">Save Event</button></div>
        </form>
      </Modal>
    </div>
  );
};
