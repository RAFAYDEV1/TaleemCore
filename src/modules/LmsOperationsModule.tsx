import React, { useState, useEffect, useCallback } from 'react';
import {
  Plus,
  BookOpen,
  CheckCircle,
  AlertTriangle,
  Bus,
  Package,
  ArrowDownUp,
  Upload,
  FileText,
  Link2,
  Download,
  X,
} from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { PageHeader, StatusLabel, Modal } from '../components/UiPrimitives';
import { formatDateShort, formatPKR } from '../lib/formatters';
import { authFetch } from '../lib/firebase';
import { useFormState } from '../lib/useFormState';
import { todayPK } from '../lib/today';

/** Runs one save at a time, so a double click cannot send it twice, and reports failures. */
function useSave() {
  const { notify } = useErp();
  const [saving, setSaving] = useState(false);
  const save = async (work: () => Promise<void>) => {
    setSaving(true);
    try {
      await work();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };
  return { saving, save };
}

/** `blocked` says why the form cannot be sent yet, e.g. a new school with no sections. */
const SaveButton: React.FC<{ saving: boolean; blocked?: string | false; children: React.ReactNode }> = ({ saving, blocked, children }) => (
  <div className="flex items-center justify-end gap-3">
    {blocked && <span className="text-amber-700">{blocked}</span>}
    <button type="submit" disabled={saving || !!blocked} className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded cursor-pointer disabled:opacity-50">
      {saving ? 'Saving...' : children}
    </button>
  </div>
);

const blankQuestion = () => ({ questionText: '', options: ['', '', '', ''], correct: 0, marks: '1' });
const blankPoItem = () => ({ itemName: '', quantity: '1', unitPrice: '' });

// ============================================================================
// LMS MODULE (HOMEWORK, MATERIALS, AUTO-GRADED QUIZZES)
// ============================================================================

export const LmsModule: React.FC = () => {
  const { apiFetch, activeCampusId, bootstrap, can, notify } = useErp();
  const [data, setData] = useState<any>(null);
  const [tab, setTab] = useState<'homework' | 'materials' | 'quizzes'>('homework');
  const [hwOpen, setHwOpen] = useState(false);
  const [matOpen, setMatOpen] = useState(false);
  const [quizOpen, setQuizOpen] = useState(false);
  const [gradeTarget, setGradeTarget] = useState<{ sub: any; hw: any } | null>(null);
  const [gradeForm, setGradeForm] = useState({ marksAwarded: '', teacherFeedback: '' });
  const { saving, save } = useSave();

  const campusSections = (bootstrap?.sections || []).filter((s) => s.campusId === activeCampusId);
  // A teacher sets work only for their own sections.
  const formSections = campusSections.filter((s) => !data?.ownSectionIds || data.ownSectionIds.includes(s.id));
  const formClasses = (bootstrap?.classes || []).filter(
    (c) => c.campusId === activeCampusId && (!data?.ownSectionIds || formSections.some((s) => s.classId === c.id)),
  );
  const classMap = Object.fromEntries((bootstrap?.classes || []).map((c) => [c.id, c.name]));
  const subMap = Object.fromEntries((bootstrap?.subjects || []).map((s) => [s.id, s.name]));
  const secMap = Object.fromEntries(campusSections.map((s) => [s.id, `${classMap[s.classId]} ${s.name}`]));

  const [hwForm, setHwForm, resetHwForm] = useFormState({ sectionId: '', subjectId: '', title: '', instructions: '', maxMarks: '10', dueAt: todayPK(3) });
  const [noticeOnly, setNoticeOnly] = useState(true); // most homework is written in notebooks
  const [quizForm, setQuizForm, resetQuizForm] = useFormState({ sectionId: '', subjectId: '', title: '', timeLimitMinutes: '20', questions: [blankQuestion()] });
  const setQuestion = (index: number, patch: Partial<ReturnType<typeof blankQuestion>>) =>
    setQuizForm((prev) => ({ ...prev, questions: prev.questions.map((q, i) => (i === index ? { ...q, ...patch } : q)) }));
  const noSubjects = !bootstrap?.subjects.length;
  const noClass = data?.ownSectionIds ? 'Ask the school office to assign you to a class first.' : 'Add a class section and a subject in Academics first.';
  const blockedForSection = (!formSections.length || noSubjects) && noClass;
  const blockedForClass = (!formClasses.length || noSubjects) && noClass;
  const [matForm, setMatForm] = useState({
    classId: '',
    subjectId: '',
    title: '',
    fileUrl: '',
    fileType: 'PDF',
  });
  const [matSourceMode, setMatSourceMode] = useState<'file' | 'url'>('file');
  const [selectedFile, setSelectedFile] = useState<{
    name: string;
    size: number;
    dataBase64: string;
  } | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [uploadingMat, setUploadingMat] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/lms/overview');
      setData(res);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  }, [apiFetch, notify]);

  useEffect(() => {
    load();
  }, [load, activeCampusId]);

  // The picked section or class belongs to the campus it was picked on.
  useEffect(() => {
    setHwForm((prev) => ({ ...prev, sectionId: '' }));
    setQuizForm((prev) => ({ ...prev, sectionId: '' }));
    setMatForm((prev) => ({ ...prev, classId: '' }));
  }, [activeCampusId]);

  const handleCreateHw = (e: React.FormEvent) => {
    e.preventDefault();
    return save(async () => {
      const body = { ...hwForm, sectionId: hwForm.sectionId || formSections[0]?.id, subjectId: hwForm.subjectId || bootstrap?.subjects[0]?.id };
      if (noticeOnly) {
        const res = await apiFetch('/api/lms/homework-notice', { method: 'POST', body: JSON.stringify({ ...body, details: hwForm.instructions, dueDate: hwForm.dueAt }) });
        notify(`Homework announced to ${res.notified} students and their parents.`);
      } else {
        await apiFetch('/api/lms/assignments', { method: 'POST', body: JSON.stringify(body) });
        notify('Homework assignment published.');
      }
      setHwOpen(false);
      await load();
      resetHwForm();
    });
  };

  const handleCreateQuiz = (e: React.FormEvent) => {
    e.preventDefault();
    return save(async () => {
      const questions = quizForm.questions.map((q, n) => {
        // Unused option boxes are dropped, so the right answer's position is counted again.
        const kept = q.options.map((text, index) => ({ text: text.trim(), index })).filter((o) => o.text);
        const correctOptionIndex = kept.findIndex((o) => o.index === q.correct);
        if (kept.length < 2 || correctOptionIndex < 0) {
          throw new Error(`Question ${n + 1} needs at least two options and a correct answer that is filled in.`);
        }
        return { questionText: q.questionText.trim(), options: kept.map((o) => o.text), correctOptionIndex, marks: Number(q.marks) };
      });
      await apiFetch('/api/lms/quizzes', {
        method: 'POST',
        body: JSON.stringify({
          ...quizForm,
          sectionId: quizForm.sectionId || formSections[0]?.id,
          subjectId: quizForm.subjectId || bootstrap?.subjects[0]?.id,
          timeLimitMinutes: Number(quizForm.timeLimitMinutes),
          questions,
        }),
      });
      notify('Quiz published.');
      setQuizOpen(false);
      setTab('quizzes');
      await load();
      resetQuizForm();
    });
  };

  const handlePickMaterialFile = (file: File | null | undefined) => {
    if (!file) return;
    const allowedExts = ['.pdf', '.doc', '.docx', '.ppt', '.pptx', '.xls', '.xlsx', '.csv', '.txt', '.png', '.jpg', '.jpeg', '.webp', '.zip'];
    const lowerName = file.name.toLowerCase();
    const hasAllowedExt = allowedExts.some((ext) => lowerName.endsWith(ext));
    if (!hasAllowedExt) {
      notify('Unsupported file format. Please choose PDF, Word, PowerPoint, Excel, CSV, TXT, Image, or ZIP.', 'error');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      notify('File exceeds the 10 MB upload limit.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result) {
        notify('Could not read the selected file.', 'error');
        return;
      }
      setSelectedFile({
        name: file.name,
        size: file.size,
        dataBase64: result,
      });
      setMatForm((prev) => {
        if (prev.title.trim()) return prev;
        const cleanTitle = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
        return { ...prev, title: cleanTitle };
      });
    };
    reader.onerror = () => notify('Failed to read selected file from device.', 'error');
    reader.readAsDataURL(file);
  };

  const handleCreateMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (matSourceMode === 'file' && !selectedFile) {
      notify('Please choose a file from your computer first.', 'error');
      return;
    }
    if (matSourceMode === 'url' && !matForm.fileUrl.trim()) {
      notify('Please enter a valid http/https resource URL.', 'error');
      return;
    }

    setUploadingMat(true);
    try {
      const payload =
        matSourceMode === 'file'
          ? {
              classId: matForm.classId || formClasses[0]?.id,
              subjectId: matForm.subjectId || bootstrap?.subjects[0]?.id,
              title: matForm.title,
              fileName: selectedFile!.name,
              fileDataBase64: selectedFile!.dataBase64,
            }
          : {
              ...matForm,
              classId: matForm.classId || formClasses[0]?.id,
              subjectId: matForm.subjectId || bootstrap?.subjects[0]?.id,
            };

      await apiFetch('/api/lms/materials', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      notify('Study material uploaded.');
      setMatOpen(false);
      setSelectedFile(null);
      setMatForm({ classId: '', subjectId: '', title: '', fileUrl: '', fileType: 'PDF' });
      setTab('materials');
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setUploadingMat(false);
    }
  };

  const handleDownloadInternalMaterial = async (m: any) => {
    try {
      const res = await authFetch(m.fileUrl);
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Download failed' }));
        throw new Error(err.error || 'Unable to download study material.');
      }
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
      notify(err.message || 'Unable to download resource.', 'error');
    }
  };

  const openGrade = (sub: any, hw: any) => {
    setGradeForm({ marksAwarded: sub.marksAwarded ?? '', teacherFeedback: sub.teacherFeedback ?? '' });
    setGradeTarget({ sub, hw });
  };

  const handleGradeSubmission = (e: React.FormEvent) => {
    e.preventDefault();
    return save(async () => {
      await apiFetch(`/api/lms/submissions/${gradeTarget!.sub.id}/grade`, {
        method: 'PATCH',
        body: JSON.stringify({ marksAwarded: Number(gradeForm.marksAwarded), teacherFeedback: gradeForm.teacherFeedback }),
      });
      notify('Submission graded.');
      setGradeTarget(null);
      await load();
    });
  };

  if (!data) return <div className="text-sm text-slate-500">Loading LMS workspace...</div>;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Learning Management System (LMS)"
        subtitle="Homework distribution, student submissions, study materials, and MCQ quizzes"
        actions={
          can('lms.manage') && (
            <div className="flex gap-2">
              <button onClick={() => setMatOpen(true)} className="px-3 py-2 bg-white border border-slate-200 text-xs font-medium rounded-md cursor-pointer">Upload Material</button>
              <button onClick={() => setQuizOpen(true)} className="px-3 py-2 bg-white border border-slate-200 text-xs font-medium rounded-md cursor-pointer">Create Quiz</button>
              <button onClick={() => setHwOpen(true)} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-800 text-white text-xs font-semibold rounded-md cursor-pointer">
                <Plus className="w-4 h-4" /> Assign Homework
              </button>
            </div>
          )
        }
      />

      <div className="flex gap-1 border-b border-slate-200">
        {[
          { id: 'homework', label: `Homework (${data.assignments.length})` },
          { id: 'materials', label: `Study Materials (${data.materials.length})` },
          { id: 'quizzes', label: `Online Quizzes (${data.quizzes.length})` },
        ].map((t) => (
          <button key={t.id} onClick={() => setTab(t.id as any)} className={`px-4 py-2 text-xs font-medium border-b-2 cursor-pointer ${tab === t.id ? 'border-indigo-800 text-indigo-900 font-semibold' : 'border-transparent text-slate-500'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'homework' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {data.assignments.map((hw: any) => {
            const subs = data.submissions.filter((s: any) => s.assignmentId === hw.id);
            return (
              <div key={hw.id} className="bg-white border border-slate-200 rounded-lg p-4 space-y-3 text-xs">
                <div className="flex justify-between items-start gap-2">
                  <div>
                    <div className="font-semibold text-sm text-slate-900">{hw.title}</div>
                    <div className="text-slate-500">{secMap[hw.sectionId] || 'Section'} · {subMap[hw.subjectId] || 'Subject'}</div>
                  </div>
                  <span className="font-mono text-slate-500">Due {formatDateShort(hw.dueAt)}</span>
                </div>
                <p className="text-slate-600">{hw.instructions}</p>
                <div className="border-t border-slate-100 pt-2">
                  <div className="font-semibold text-slate-700 mb-1.5">Submissions ({subs.length})</div>
                  {subs.map((sub: any) => (
                    <div key={sub.id} className="flex items-center justify-between py-1 border-b border-slate-50">
                      <span className="text-slate-700 truncate max-w-xs">{sub.submissionText}</span>
                      <div className="flex items-center gap-2 whitespace-nowrap">
                        {sub.marksAwarded ? (
                          <span className="font-mono font-semibold text-emerald-700">{sub.marksAwarded}/{hw.maxMarks}</span>
                        ) : (
                          <StatusLabel status="submitted" />
                        )}
                        {can('lms.manage') && (
                          <button onClick={() => openGrade(sub, hw)} className="text-indigo-700 font-semibold hover:underline cursor-pointer">{sub.marksAwarded ? 'Edit' : 'Grade'}</button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {tab === 'materials' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {data.materials.map((m: any) => {
            const isInternal = String(m.fileUrl || '').startsWith('/api/');
            const isSafeExternal = /^https?:\/\//i.test(String(m.fileUrl || ''));
            return (
              <div key={m.id} className="bg-white border border-slate-200 rounded-lg p-4 flex justify-between items-center gap-3">
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-slate-900 truncate">{m.title}</div>
                  <div className="text-slate-500">
                    {classMap[m.classId]} · {subMap[m.subjectId]} · <span className="font-mono">{m.fileType}</span>
                  </div>
                  {m.description && (
                    <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5">{m.description}</div>
                  )}
                </div>
                {isInternal ? (
                  <button
                    type="button"
                    onClick={() => handleDownloadInternalMaterial(m)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 text-indigo-800 border border-indigo-200 rounded font-semibold hover:bg-indigo-100 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" /> Download
                  </button>
                ) : isSafeExternal ? (
                  <a
                    href={m.fileUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="px-3 py-1.5 bg-indigo-50 text-indigo-800 border border-indigo-200 rounded font-medium hover:bg-indigo-100 whitespace-nowrap"
                  >
                    Open Resource
                  </a>
                ) : (
                  <span className="text-slate-400 font-mono">Unavailable</span>
                )}
              </div>
            );
          })}
        </div>
      )}

      {tab === 'quizzes' && (
        <div className="space-y-4 text-xs">
          {data.quizzes.map((q: any) => (
            <div key={q.id} className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="flex justify-between items-center mb-2">
                <div className="font-semibold text-sm text-slate-900">{q.title}</div>
                <span className="font-mono text-slate-500">{q.questions.length} MCQs · {q.timeLimitMinutes} mins</span>
              </div>
              <div className="text-slate-600">
                Attempts recorded: <span className="font-mono font-semibold">{data.quizAttempts.filter((a: any) => a.quizId === q.id).length}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={hwOpen} onClose={() => setHwOpen(false)} title="Assign Homework">
        <form onSubmit={handleCreateHw} className="space-y-3 text-xs">
          <label className="flex items-center gap-2 text-slate-700">
            <input type="checkbox" checked={noticeOnly} onChange={(e) => setNoticeOnly(e.target.checked)} /> Handwritten in notebook: only announce it to students and parents
          </label>
          <select value={hwForm.sectionId || formSections[0]?.id} onChange={(e) => setHwForm({ ...hwForm, sectionId: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
            {formSections.map((s) => <option key={s.id} value={s.id}>{classMap[s.classId]} — {s.name}</option>)}
          </select>
          <select value={hwForm.subjectId || bootstrap?.subjects[0]?.id} onChange={(e) => setHwForm({ ...hwForm, subjectId: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
            {(bootstrap?.subjects || []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <input required placeholder="Assignment Title" value={hwForm.title} onChange={(e) => setHwForm({ ...hwForm, title: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <textarea placeholder="Instructions" value={hwForm.instructions} onChange={(e) => setHwForm({ ...hwForm, instructions: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" rows={3} />
          <div className="grid grid-cols-2 gap-2">
            {!noticeOnly && <label className="text-slate-600">
              Total marks
              <input type="number" min="1" step="0.5" required value={hwForm.maxMarks} onChange={(e) => setHwForm({ ...hwForm, maxMarks: e.target.value })} className="mt-1 w-full border border-slate-200 rounded px-3 py-2 font-mono" />
            </label>}
            <label className="text-slate-600">
              Due date
              <input type="date" min={todayPK()} required value={hwForm.dueAt} onChange={(e) => setHwForm({ ...hwForm, dueAt: e.target.value })} className="mt-1 w-full border border-slate-200 rounded px-3 py-2" />
            </label>
          </div>
          <SaveButton saving={saving} blocked={blockedForSection}>{noticeOnly ? 'Announce' : 'Publish'}</SaveButton>
        </form>
      </Modal>

      <Modal open={!!gradeTarget} onClose={() => setGradeTarget(null)} title="Grade Submission">
        {gradeTarget && (
          <form onSubmit={handleGradeSubmission} className="space-y-3 text-xs">
            <div className="font-semibold text-slate-900">{gradeTarget.hw.title}</div>
            <p className="text-slate-600 whitespace-pre-wrap break-words">{gradeTarget.sub.submissionText}</p>
            <label className="block text-slate-600">
              Marks (out of {gradeTarget.hw.maxMarks})
              <input type="number" min="0" max={gradeTarget.hw.maxMarks} step="any" required value={gradeForm.marksAwarded} onChange={(e) => setGradeForm({ ...gradeForm, marksAwarded: e.target.value })} className="mt-1 w-full border border-slate-200 rounded px-3 py-2 font-mono" />
            </label>
            <textarea placeholder="Feedback (Optional)" value={gradeForm.teacherFeedback} onChange={(e) => setGradeForm({ ...gradeForm, teacherFeedback: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" rows={3} />
            <SaveButton saving={saving}>Save Grade</SaveButton>
          </form>
        )}
      </Modal>

      <Modal open={quizOpen} onClose={() => setQuizOpen(false)} title="Create Online Quiz">
        <form onSubmit={handleCreateQuiz} className="space-y-3 text-xs">
          <select value={quizForm.sectionId || formSections[0]?.id} onChange={(e) => setQuizForm({ ...quizForm, sectionId: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
            {formSections.map((s) => <option key={s.id} value={s.id}>{classMap[s.classId]} — {s.name}</option>)}
          </select>
          <select value={quizForm.subjectId || bootstrap?.subjects[0]?.id} onChange={(e) => setQuizForm({ ...quizForm, subjectId: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
            {(bootstrap?.subjects || []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <input required placeholder="Quiz Title" value={quizForm.title} onChange={(e) => setQuizForm({ ...quizForm, title: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <label className="block text-slate-600">
            Time limit (minutes)
            <input type="number" min="1" required value={quizForm.timeLimitMinutes} onChange={(e) => setQuizForm({ ...quizForm, timeLimitMinutes: e.target.value })} className="mt-1 w-full border border-slate-200 rounded px-3 py-2 font-mono" />
          </label>
          {quizForm.questions.map((q, n) => (
            <fieldset key={n} className="border border-slate-200 rounded p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-700">Question {n + 1}</span>
                {quizForm.questions.length > 1 && (
                  <button type="button" onClick={() => setQuizForm({ ...quizForm, questions: quizForm.questions.filter((_, i) => i !== n) })} className="text-rose-700 font-semibold hover:underline cursor-pointer">Remove</button>
                )}
              </div>
              <input required placeholder="Question" value={q.questionText} onChange={(e) => setQuestion(n, { questionText: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
              <div className="text-slate-500">Select the correct answer.</div>
              {q.options.map((opt, o) => (
                <div key={o} className="flex items-center gap-2">
                  <input type="radio" name={`correct-${n}`} aria-label={`Option ${o + 1} is correct`} checked={q.correct === o} onChange={() => setQuestion(n, { correct: o })} />
                  <input required={o < 2} placeholder={o < 2 ? `Option ${o + 1}` : `Option ${o + 1} (Optional)`} value={opt} onChange={(e) => setQuestion(n, { options: q.options.map((x, i) => (i === o ? e.target.value : x)) })} className="flex-1 border border-slate-200 rounded px-3 py-1.5" />
                </div>
              ))}
              <label className="flex items-center gap-2 text-slate-600">
                Marks
                <input type="number" min="1" required value={q.marks} onChange={(e) => setQuestion(n, { marks: e.target.value })} className="w-20 border border-slate-200 rounded px-2 py-1 font-mono" />
              </label>
            </fieldset>
          ))}
          <button type="button" onClick={() => setQuizForm({ ...quizForm, questions: [...quizForm.questions, blankQuestion()] })} className="inline-flex items-center gap-1 text-indigo-700 font-semibold cursor-pointer">
            <Plus className="w-3.5 h-3.5" /> Add Question
          </button>
          <SaveButton saving={saving} blocked={blockedForSection}>Publish Quiz</SaveButton>
        </form>
      </Modal>

      <Modal
        open={matOpen}
        onClose={() => {
          setMatOpen(false);
          setDragActive(false);
        }}
        title="Upload Study Material"
      >
        <form onSubmit={handleCreateMaterial} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 border border-slate-200 rounded-md">
            <button
              type="button"
              onClick={() => setMatSourceMode('file')}
              className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded font-semibold cursor-pointer ${
                matSourceMode === 'file' ? 'bg-white text-indigo-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              <Upload className="w-3.5 h-3.5" /> Select from Computer
            </button>
            <button
              type="button"
              onClick={() => setMatSourceMode('url')}
              className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded font-semibold cursor-pointer ${
                matSourceMode === 'url' ? 'bg-white text-indigo-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" /> External Link (URL)
            </button>
          </div>

          <select
            value={matForm.classId || formClasses[0]?.id}
            onChange={(e) => setMatForm({ ...matForm, classId: e.target.value })}
            className="w-full border border-slate-200 rounded px-3 py-2"
          >
            {formClasses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={matForm.subjectId || bootstrap?.subjects[0]?.id}
            onChange={(e) => setMatForm({ ...matForm, subjectId: e.target.value })}
            className="w-full border border-slate-200 rounded px-3 py-2"
          >
            {(bootstrap?.subjects || []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <input
            required
            placeholder="Material Title"
            value={matForm.title}
            onChange={(e) => setMatForm({ ...matForm, title: e.target.value })}
            className="w-full border border-slate-200 rounded px-3 py-2"
          />

          {matSourceMode === 'file' ? (
            selectedFile ? (
              <div className="flex items-center justify-between gap-3 p-3 bg-indigo-50/70 border border-indigo-200 rounded-md">
                <div className="flex items-center gap-2.5 min-w-0">
                  <FileText className="w-5 h-5 text-indigo-700 shrink-0" />
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 truncate">{selectedFile.name}</div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {(selectedFile.size / 1024).toFixed(1)} KB · Ready to upload
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedFile(null)}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-white border border-slate-200 rounded hover:bg-slate-50 cursor-pointer shrink-0"
                >
                  <X className="w-3 h-3" /> Change
                </button>
              </div>
            ) : (
              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  handlePickMaterialFile(e.dataTransfer.files?.[0]);
                }}
                className={`flex flex-col items-center justify-center gap-1.5 border-2 border-dashed rounded-md p-5 text-center cursor-pointer transition-colors ${
                  dragActive
                    ? 'border-indigo-600 bg-indigo-50/70'
                    : 'border-slate-300 bg-slate-50/70 hover:border-indigo-400 hover:bg-indigo-50/30'
                }`}
              >
                <input
                  type="file"
                  accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.txt,.png,.jpg,.jpeg,.webp,.zip"
                  onChange={(e) => handlePickMaterialFile(e.target.files?.[0])}
                  className="sr-only"
                />
                <Upload className="w-5 h-5 text-indigo-700" />
                <span className="font-semibold text-slate-800">
                  Click to browse file from your system or drag &amp; drop
                </span>
                <span className="text-[11px] text-slate-500">
                  PDF, Word, PowerPoint, Excel, CSV, TXT, Images, or ZIP (max 10 MB)
                </span>
              </label>
            )
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                required
                placeholder="https://..."
                value={matForm.fileUrl}
                onChange={(e) => setMatForm({ ...matForm, fileUrl: e.target.value })}
                className="sm:col-span-2 border border-slate-200 rounded px-3 py-2"
              />
              <select
                value={matForm.fileType}
                onChange={(e) => setMatForm({ ...matForm, fileType: e.target.value })}
                className="border border-slate-200 rounded px-3 py-2"
              >
                <option value="PDF">PDF</option>
                <option value="DOCX">DOCX</option>
                <option value="PPTX">PPTX</option>
                <option value="VIDEO">VIDEO</option>
                <option value="LINK">LINK</option>
              </select>
            </div>
          )}

          <SaveButton saving={uploadingMat} blocked={blockedForClass}>Save Resource</SaveButton>
        </form>
      </Modal>
    </div>
  );
};

// ============================================================================
// LIBRARY MODULE
// ============================================================================

export const LibraryModule: React.FC = () => {
  const { apiFetch, activeCampusId, can, notify } = useErp();
  const [data, setData] = useState<any>({ books: [], issues: [], borrowers: [] });
  const { saving, save } = useSave();
  const [bookOpen, setBookOpen] = useState(false);
  const [issueOpen, setIssueOpen] = useState(false);
  const [bookForm, setBookForm, resetBookForm] = useFormState({ title: '', author: '', category: 'Science', isbn: '', totalCopies: '5', shelfLocation: 'Rack A-1' });
  const [issueForm, setIssueForm, resetIssueForm] = useFormState({ bookId: '', borrower: '', dueDate: todayPK(14) });

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/library');
      setData(res);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  }, [apiFetch, notify]);

  useEffect(() => {
    load();
  }, [load, activeCampusId]);

  // Books and borrowers belong to one campus.
  useEffect(() => {
    setIssueForm((prev) => ({ ...prev, bookId: '', borrower: '' }));
  }, [activeCampusId]);

  const borrowers: any[] = data.borrowers || [];
  const availableBooks = data.books.filter((b: any) => b.availableCopies > 0);

  const handleAddBook = (e: React.FormEvent) => {
    e.preventDefault();
    return save(async () => {
      await apiFetch('/api/library/books', { method: 'POST', body: JSON.stringify(bookForm) });
      notify('Book cataloged.');
      setBookOpen(false);
      await load();
      resetBookForm();
    });
  };

  const handleIssueBook = (e: React.FormEvent) => {
    e.preventDefault();
    return save(async () => {
      const [kind, id] = issueForm.borrower.split(':');
      await apiFetch('/api/library/issue', {
        method: 'POST',
        body: JSON.stringify({
          bookId: issueForm.bookId || availableBooks[0]?.id,
          [kind === 'student' ? 'studentId' : 'employeeId']: id,
          dueDate: issueForm.dueDate,
        }),
      });
      notify('Book issued.');
      setIssueOpen(false);
      await load();
      resetIssueForm();
    });
  };

  const handleReturn = (issueId: string) =>
    save(async () => {
      await apiFetch(`/api/library/return/${issueId}`, { method: 'POST', body: JSON.stringify({}) });
      notify('Book returned to shelf.');
      await load();
    });

  const bookMap = Object.fromEntries(data.books.map((b: any) => [b.id, b.title]));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Library Catalog & Circulation"
        subtitle="Book inventory, student/staff borrowing, due dates, and overdue fine tracking"
        actions={
          can('library.manage') && (
            <div className="flex gap-2">
              <button onClick={() => setIssueOpen(true)} className="px-3 py-2 bg-white border border-slate-200 text-xs font-medium rounded-md cursor-pointer">Issue Book</button>
              <button onClick={() => setBookOpen(true)} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-800 text-white text-xs font-semibold rounded-md cursor-pointer">
                <BookOpen className="w-4 h-4" /> Add Book
              </button>
            </div>
          )
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="p-4 border-b border-slate-200 font-semibold text-sm">Catalog ({data.books.length})</div>
          <div className="divide-y divide-slate-100 text-xs">
            {data.books.map((b: any) => (
              <div key={b.id} className="p-3.5 flex justify-between items-center gap-2">
                <div>
                  <div className="font-semibold text-slate-900">{b.title}</div>
                  <div className="text-slate-500">{b.author} · {b.category} · {b.shelfLocation}</div>
                </div>
                <div className="font-mono font-semibold text-indigo-900">{b.availableCopies} / {b.totalCopies} avail</div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="p-4 border-b border-slate-200 font-semibold text-sm">Active &amp; Past Circulation</div>
          <div className="divide-y divide-slate-100 text-xs">
            {data.issues.map((iss: any) => (
              <div key={iss.id} className="p-3.5 flex justify-between items-center gap-2">
                <div>
                  <div className="font-semibold text-slate-900">{bookMap[iss.bookId] || 'Book'}</div>
                  <div className="text-slate-500">{iss.borrowerName} · Due {formatDateShort(iss.dueDate)}</div>
                </div>
                <div className="flex items-center gap-2">
                  <StatusLabel status={iss.status} />
                  {iss.status !== 'returned' && can('library.manage') && (
                    <button onClick={() => handleReturn(iss.id)} disabled={saving} className="px-2.5 py-1 bg-emerald-700 text-white rounded cursor-pointer disabled:opacity-50">Return</button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <Modal open={bookOpen} onClose={() => setBookOpen(false)} title="Catalog New Book">
        <form onSubmit={handleAddBook} className="space-y-3 text-xs">
          <input required placeholder="Book Title" value={bookForm.title} onChange={(e) => setBookForm({ ...bookForm, title: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <input required placeholder="Author" value={bookForm.author} onChange={(e) => setBookForm({ ...bookForm, author: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <div className="grid grid-cols-2 gap-2">
            <input placeholder="Category" value={bookForm.category} onChange={(e) => setBookForm({ ...bookForm, category: e.target.value })} className="border border-slate-200 rounded px-3 py-2" />
            <input type="number" min="1" placeholder="Copies" value={bookForm.totalCopies} onChange={(e) => setBookForm({ ...bookForm, totalCopies: e.target.value })} className="border border-slate-200 rounded px-3 py-2 font-mono" />
          </div>
          <SaveButton saving={saving}>Add Book</SaveButton>
        </form>
      </Modal>

      <Modal open={issueOpen} onClose={() => setIssueOpen(false)} title="Issue Book">
        <form onSubmit={handleIssueBook} className="space-y-3 text-xs">
          <select value={issueForm.bookId || availableBooks[0]?.id} onChange={(e) => setIssueForm({ ...issueForm, bookId: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
            {availableBooks.map((b: any) => <option key={b.id} value={b.id}>{b.title} ({b.availableCopies} avail)</option>)}
          </select>
          <select required value={issueForm.borrower} onChange={(e) => setIssueForm({ ...issueForm, borrower: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
            <option value="">Select borrower</option>
            {[{ kind: 'student', label: 'Students' }, { kind: 'employee', label: 'Staff' }].map((g) => (
              <optgroup key={g.kind} label={g.label}>
                {borrowers.filter((b) => b.kind === g.kind).map((b) => <option key={b.id} value={`${b.kind}:${b.id}`}>{b.name}</option>)}
              </optgroup>
            ))}
          </select>
          <input type="date" min={todayPK()} required value={issueForm.dueDate} onChange={(e) => setIssueForm({ ...issueForm, dueDate: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <SaveButton saving={saving} blocked={!availableBooks.length ? 'No book has a copy available to issue.' : !borrowers.length && 'Add a student or staff member first.'}>Issue</SaveButton>
        </form>
      </Modal>
    </div>
  );
};

// ============================================================================
// TRANSPORT MODULE
// ============================================================================

export const TransportModule: React.FC = () => {
  const { apiFetch, activeCampusId, can, notify } = useErp();
  const [data, setData] = useState<any>({ routes: [], allocations: [], students: [] });
  const [routeOpen, setRouteOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignForm, setAssignForm, resetAssignForm] = useFormState({ studentId: '', routeId: '', stopName: '' });
  const { saving, save } = useSave();
  const [form, setForm, resetForm] = useFormState({ name: '', vehicleRegNo: '', driverName: '', driverPhone: '', monthlyFee: '5500' });

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/transport');
      setData(res);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  }, [apiFetch, notify]);

  useEffect(() => {
    load();
  }, [load, activeCampusId]);

  // Students and routes belong to one campus.
  useEffect(() => {
    resetAssignForm();
  }, [activeCampusId]);

  const students: any[] = data.students || [];
  const routeMap = Object.fromEntries(data.routes.map((r: any) => [r.id, r.name]));
  const assignRoute = data.routes.find((r: any) => r.id === assignForm.routeId) || data.routes[0];

  const handleAssign = (e: React.FormEvent) => {
    e.preventDefault();
    return save(async () => {
      await apiFetch('/api/transport/assign', {
        method: 'POST',
        body: JSON.stringify({ ...assignForm, routeId: assignRoute?.id }),
      });
      notify('Student assigned to the route.');
      setAssignOpen(false);
      await load();
      resetAssignForm();
    });
  };

  const handleAddRoute = (e: React.FormEvent) => {
    e.preventDefault();
    return save(async () => {
      await apiFetch('/api/transport/routes', { method: 'POST', body: JSON.stringify(form) });
      notify('Transport route added.');
      setRouteOpen(false);
      await load();
      resetForm();
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="School Transport & Fleet"
        subtitle="Bus routes, driver licensing, stop timings, student allocations, and GPS tracker readiness"
        actions={
          can('transport.manage') && (
            <div className="flex gap-2">
              <button onClick={() => setAssignOpen(true)} className="px-3 py-2 bg-white border border-slate-200 text-xs font-medium rounded-md cursor-pointer">Assign Student</button>
              <button onClick={() => setRouteOpen(true)} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-800 text-white text-xs font-semibold rounded-md cursor-pointer">
                <Bus className="w-4 h-4" /> Add Route &amp; Vehicle
              </button>
            </div>
          )
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {data.routes.map((r: any) => (
          <div key={r.id} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs">
            <div className="flex justify-between items-start">
              <div>
                <h3 className="text-sm font-bold text-slate-900">{r.name}</h3>
                <div className="font-mono text-slate-500 mt-0.5">{r.vehicleRegNo} · {r.vehicleType} (Cap {r.vehicleCapacity})</div>
              </div>
              <span className="font-mono font-bold text-indigo-800">{formatPKR(r.monthlyFee)}/mo</span>
            </div>
            <div className="text-slate-700">
              Driver: <strong>{r.driverName}</strong> ({r.driverPhone}) · GPS ID: <span className="font-mono">{r.gpsDeviceId || 'Tracker Ready'}</span>
            </div>
            <div className="border-t border-slate-100 pt-2">
              <div className="font-semibold text-slate-600 mb-1">Stops</div>
              {(r.stops || []).map((st: any, idx: number) => (
                <div key={idx} className="flex justify-between py-0.5 text-slate-600">
                  <span>{st.name}</span>
                  <span className="font-mono">Pickup {st.pickupTime} · Drop {st.dropTime}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-4 border-b border-slate-200 font-semibold text-sm">Assigned Student Commuters ({data.allocations.length})</div>
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-500"><th className="py-2.5 px-4">Student</th><th className="py-2.5 px-4">Admission #</th><th className="py-2.5 px-4">Route</th><th className="py-2.5 px-4">Pickup Stop</th><th className="py-2.5 px-4">Status</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.allocations.map((a: any) => (
              <tr key={a.id}>
                <td className="py-2.5 px-4 font-semibold">{a.studentName}</td>
                <td className="py-2.5 px-4 font-mono">{a.admissionNumber}</td>
                <td className="py-2.5 px-4">{routeMap[a.routeId] || '—'}</td>
                <td className="py-2.5 px-4">{a.stopName}</td>
                <td className="py-2.5 px-4"><StatusLabel status={a.isActive ? 'active' : 'inactive'} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal open={routeOpen} onClose={() => setRouteOpen(false)} title="Add Transport Route">
        <form onSubmit={handleAddRoute} className="space-y-3 text-xs">
          <input required placeholder="Route Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <input required placeholder="Vehicle Reg # (e.g. LEA-2026-102)" value={form.vehicleRegNo} onChange={(e) => setForm({ ...form, vehicleRegNo: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2 font-mono" />
          <div className="grid grid-cols-2 gap-2">
            <input required placeholder="Driver Name" value={form.driverName} onChange={(e) => setForm({ ...form, driverName: e.target.value })} className="border border-slate-200 rounded px-3 py-2" />
            <input required placeholder="Driver Phone" value={form.driverPhone} onChange={(e) => setForm({ ...form, driverPhone: e.target.value })} className="border border-slate-200 rounded px-3 py-2" />
          </div>
          <input type="number" min="0" placeholder="Monthly Fee (PKR)" value={form.monthlyFee} onChange={(e) => setForm({ ...form, monthlyFee: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2 font-mono" />
          <SaveButton saving={saving}>Save Route</SaveButton>
        </form>
      </Modal>

      <Modal open={assignOpen} onClose={() => setAssignOpen(false)} title="Assign Student to Route">
        <form onSubmit={handleAssign} className="space-y-3 text-xs">
          <select required value={assignForm.studentId} onChange={(e) => setAssignForm({ ...assignForm, studentId: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
            <option value="">Select student</option>
            {students.map((st) => <option key={st.id} value={st.id}>{st.name}</option>)}
          </select>
          <select value={assignRoute?.id} onChange={(e) => setAssignForm({ ...assignForm, routeId: e.target.value, stopName: '' })} className="w-full border border-slate-200 rounded px-3 py-2">
            {data.routes.map((r: any) => <option key={r.id} value={r.id}>{r.name} ({formatPKR(r.monthlyFee)}/mo)</option>)}
          </select>
          <input required list="route-stops" placeholder="Pickup Stop" value={assignForm.stopName} onChange={(e) => setAssignForm({ ...assignForm, stopName: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <datalist id="route-stops">
            {(assignRoute?.stops || []).map((st: any) => <option key={st.name} value={st.name} />)}
          </datalist>
          <SaveButton saving={saving} blocked={!data.routes.length ? 'Add a transport route first.' : !students.length && 'Add a student first.'}>Assign</SaveButton>
        </form>
      </Modal>
    </div>
  );
};

// ============================================================================
// INVENTORY & PROCUREMENT MODULE
// ============================================================================

export const InventoryModule: React.FC = () => {
  const { apiFetch, activeCampusId, can, notify } = useErp();
  const [data, setData] = useState<any>({ items: [], transactions: [], purchaseOrders: [], vendors: [] });
  const [poOpen, setPoOpen] = useState(false);
  const [poForm, setPoForm, resetPoForm] = useFormState({ title: '', vendorId: '', items: [blankPoItem()] });
  const setPoItem = (index: number, patch: Partial<ReturnType<typeof blankPoItem>>) =>
    setPoForm((prev) => ({ ...prev, items: prev.items.map((it, i) => (i === index ? { ...it, ...patch } : it)) }));
  const { saving, save } = useSave();
  const [itemOpen, setItemOpen] = useState(false);
  const [txnOpen, setTxnOpen] = useState(false);
  const [itemForm, setItemForm, resetItemForm] = useFormState({ sku: '', name: '', category: 'Stationery', unit: 'pcs', currentStock: '10', minStockLevel: '5' });
  const [txnForm, setTxnForm, resetTxnForm] = useFormState({ itemId: '', txnType: 'stock_in', quantity: '5', allocatedTo: '', remarks: '' });

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/inventory');
      setData(res);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  }, [apiFetch, notify]);

  useEffect(() => {
    load();
  }, [load, activeCampusId]);

  // The picked item belongs to one campus.
  useEffect(() => {
    setTxnForm((prev) => ({ ...prev, itemId: '' }));
  }, [activeCampusId]);

  const vendors: any[] = data.vendors || [];
  const vendorMap = Object.fromEntries(vendors.map((v) => [v.id, v.name]));

  const handleCreatePo = (e: React.FormEvent) => {
    e.preventDefault();
    return save(async () => {
      await apiFetch('/api/inventory/purchase-orders', {
        method: 'POST',
        body: JSON.stringify({
          title: poForm.title,
          vendorId: poForm.vendorId || undefined,
          items: poForm.items.map((it) => ({ itemName: it.itemName.trim(), quantity: Number(it.quantity), unitPrice: Number(it.unitPrice) })),
        }),
      });
      notify('Purchase order created.');
      setPoOpen(false);
      await load();
      resetPoForm();
    });
  };

  const handleAddItem = (e: React.FormEvent) => {
    e.preventDefault();
    return save(async () => {
      await apiFetch('/api/inventory/items', { method: 'POST', body: JSON.stringify(itemForm) });
      notify('Inventory item added.');
      setItemOpen(false);
      await load();
      resetItemForm();
    });
  };

  const handleStockTxn = (e: React.FormEvent) => {
    e.preventDefault();
    return save(async () => {
      await apiFetch('/api/inventory/transactions', {
        method: 'POST',
        body: JSON.stringify({ ...txnForm, itemId: txnForm.itemId || data.items[0]?.id }),
      });
      notify('Stock balance updated.');
      setTxnOpen(false);
      await load();
      resetTxnForm();
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inventory & Campus Assets"
        subtitle="Stock levels, minimum stock alerts, asset allocations, and purchase orders"
        actions={
          can('inventory.manage') && (
            <div className="flex gap-2">
              <button onClick={() => setTxnOpen(true)} className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 text-xs font-medium rounded-md cursor-pointer">
                <ArrowDownUp className="w-3.5 h-3.5" /> Stock In / Out
              </button>
              <button onClick={() => setPoOpen(true)} className="px-3 py-2 bg-white border border-slate-200 text-xs font-medium rounded-md cursor-pointer">New Purchase Order</button>
              <button onClick={() => setItemOpen(true)} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-800 text-white text-xs font-semibold rounded-md cursor-pointer">
                <Package className="w-4 h-4" /> Add Item
              </button>
            </div>
          )
        }
      />

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <th className="py-3 px-4">SKU</th><th className="py-3 px-4">Item Name</th><th className="py-3 px-4">Category</th><th className="py-3 px-4">Current Stock</th><th className="py-3 px-4">Min Threshold</th><th className="py-3 px-4">Alert</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.items.map((it: any) => {
              const low = Number(it.currentStock) <= Number(it.minStockLevel);
              return (
                <tr key={it.id}>
                  <td className="py-3 px-4 font-mono font-semibold text-indigo-900">{it.sku}</td>
                  <td className="py-3 px-4 font-semibold">{it.name}</td>
                  <td className="py-3 px-4">{it.category}</td>
                  <td className="py-3 px-4 font-mono font-bold">{it.currentStock} {it.unit}</td>
                  <td className="py-3 px-4 font-mono text-slate-500">{it.minStockLevel} {it.unit}</td>
                  <td className="py-3 px-4">
                    {low ? (
                      <span className="inline-flex items-center gap-1 text-rose-700 font-semibold"><AlertTriangle className="w-3.5 h-3.5" /> Low Stock</span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-emerald-700"><CheckCircle className="w-3.5 h-3.5" /> Healthy</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <div className="p-4 border-b border-slate-200 font-semibold text-sm">Purchase Orders ({data.purchaseOrders.length})</div>
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <th className="py-3 px-4">PO #</th><th className="py-3 px-4">Title</th><th className="py-3 px-4">Vendor</th><th className="py-3 px-4">Items</th><th className="py-3 px-4">Total</th><th className="py-3 px-4">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.purchaseOrders.map((po: any) => (
              <tr key={po.id}>
                <td className="py-3 px-4 font-mono font-semibold text-indigo-900">{po.poNumber}</td>
                <td className="py-3 px-4 font-semibold">{po.title}</td>
                <td className="py-3 px-4">{vendorMap[po.vendorId] || '—'}</td>
                <td className="py-3 px-4">{(po.items || []).map((it: any) => `${it.itemName} × ${it.quantity}`).join(', ')}</td>
                <td className="py-3 px-4 font-mono">{formatPKR(po.totalAmount)}</td>
                <td className="py-3 px-4"><StatusLabel status={po.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal open={poOpen} onClose={() => setPoOpen(false)} title="New Purchase Order">
        <form onSubmit={handleCreatePo} className="space-y-3 text-xs">
          <input required placeholder="Title" value={poForm.title} onChange={(e) => setPoForm({ ...poForm, title: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <select value={poForm.vendorId} onChange={(e) => setPoForm({ ...poForm, vendorId: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
            <option value="">No vendor selected</option>
            {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
          {poForm.items.map((it, n) => (
            <div key={n} className="flex items-center gap-2">
              <input required placeholder="Item" value={it.itemName} onChange={(e) => setPoItem(n, { itemName: e.target.value })} className="flex-1 min-w-0 border border-slate-200 rounded px-3 py-2" />
              <input type="number" min="1" required placeholder="Qty" value={it.quantity} onChange={(e) => setPoItem(n, { quantity: e.target.value })} className="w-20 border border-slate-200 rounded px-2 py-2 font-mono" />
              <input type="number" min="0" step="0.01" required placeholder="Unit Price" value={it.unitPrice} onChange={(e) => setPoItem(n, { unitPrice: e.target.value })} className="w-28 border border-slate-200 rounded px-2 py-2 font-mono" />
              {poForm.items.length > 1 && (
                <button type="button" aria-label="Remove item" onClick={() => setPoForm({ ...poForm, items: poForm.items.filter((_, i) => i !== n) })} className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer">
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))}
          <div className="flex items-center justify-between">
            <button type="button" onClick={() => setPoForm({ ...poForm, items: [...poForm.items, blankPoItem()] })} className="inline-flex items-center gap-1 text-indigo-700 font-semibold cursor-pointer">
              <Plus className="w-3.5 h-3.5" /> Add Item Line
            </button>
            <span className="font-mono font-semibold">{formatPKR(poForm.items.reduce((sum, it) => sum + Number(it.quantity) * Number(it.unitPrice), 0))}</span>
          </div>
          <SaveButton saving={saving}>Create Order</SaveButton>
        </form>
      </Modal>

      <Modal open={itemOpen} onClose={() => setItemOpen(false)} title="Register Inventory Item">
        <form onSubmit={handleAddItem} className="space-y-3 text-xs">
          <input required placeholder="SKU Code" value={itemForm.sku} onChange={(e) => setItemForm({ ...itemForm, sku: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2 font-mono" />
          <input required placeholder="Item Name" value={itemForm.name} onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <div className="grid grid-cols-2 gap-2">
            <input type="number" min="0" placeholder="Opening Stock" value={itemForm.currentStock} onChange={(e) => setItemForm({ ...itemForm, currentStock: e.target.value })} className="border border-slate-200 rounded px-3 py-2 font-mono" />
            <input type="number" min="0" placeholder="Min Alert Level" value={itemForm.minStockLevel} onChange={(e) => setItemForm({ ...itemForm, minStockLevel: e.target.value })} className="border border-slate-200 rounded px-3 py-2 font-mono" />
          </div>
          <SaveButton saving={saving}>Add Item</SaveButton>
        </form>
      </Modal>

      <Modal open={txnOpen} onClose={() => setTxnOpen(false)} title="Record Stock In / Out">
        <form onSubmit={handleStockTxn} className="space-y-3 text-xs">
          <select value={txnForm.itemId || data.items[0]?.id} onChange={(e) => setTxnForm({ ...txnForm, itemId: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
            {data.items.map((it: any) => <option key={it.id} value={it.id}>{it.name} ({it.currentStock} {it.unit})</option>)}
          </select>
          <select value={txnForm.txnType} onChange={(e) => setTxnForm({ ...txnForm, txnType: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
            <option value="stock_in">Stock In (Restock)</option><option value="stock_out">Stock Out (Consume / Issue)</option>
          </select>
          <input type="number" min="1" required placeholder="Quantity" value={txnForm.quantity} onChange={(e) => setTxnForm({ ...txnForm, quantity: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2 font-mono" />
          <input placeholder="Allocated To (Optional)" value={txnForm.allocatedTo} onChange={(e) => setTxnForm({ ...txnForm, allocatedTo: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2" />
          <SaveButton saving={saving} blocked={!data.items.length && 'Add an inventory item first.'}>Post Movement</SaveButton>
        </form>
      </Modal>
    </div>
  );
};
