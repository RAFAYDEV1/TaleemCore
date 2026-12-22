import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Plus,
  Award,
  Save,
  Printer,
  Download,
  SlidersHorizontal,
  Trash2,
  CheckCircle2,
  Search,
  RefreshCw,
} from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { PageHeader, StatusLabel, Modal, PrintSheetModal, KpiCard } from '../components/UiPrimitives';
import { formatDateShort } from '../lib/formatters';
import {
  exportReportCardPdf,
  exportBulkReportCardsPdf,
  type ReportCardPdfPayload,
  type ReportCardGradingRule,
} from '../lib/reportCardPdf';
import { useFormState } from '../lib/useFormState';
import { todayPK } from '../lib/today';

interface GradingScale {
  id: string;
  name: string;
  isDefault: boolean;
  rules: ReportCardGradingRule[];
}

const SCALE_PRESETS: Array<{ label: string; name: string; rules: ReportCardGradingRule[] }> = [
  {
    label: 'Pakistan BISE',
    name: 'Pakistan BISE Standard Scale',
    rules: [
      { grade: 'A+', minPercentage: 90, maxPercentage: 100, gpaPoint: 4.0, remarks: 'Exceptional distinction' },
      { grade: 'A', minPercentage: 80, maxPercentage: 89.99, gpaPoint: 3.7, remarks: 'Excellent performance' },
      { grade: 'B', minPercentage: 70, maxPercentage: 79.99, gpaPoint: 3.2, remarks: 'Very good progress' },
      { grade: 'C', minPercentage: 60, maxPercentage: 69.99, gpaPoint: 2.6, remarks: 'Good steady work' },
      { grade: 'D', minPercentage: 50, maxPercentage: 59.99, gpaPoint: 2.0, remarks: 'Satisfactory' },
      { grade: 'E', minPercentage: 40, maxPercentage: 49.99, gpaPoint: 1.4, remarks: 'Pass — requires effort' },
      { grade: 'F', minPercentage: 0, maxPercentage: 39.99, gpaPoint: 0.0, remarks: 'Needs remedial support' },
    ],
  },
  {
    label: 'Cambridge A*–U',
    name: 'Cambridge Assessment (A*–U)',
    rules: [
      { grade: 'A*', minPercentage: 90, maxPercentage: 100, gpaPoint: 4.0, remarks: 'Outstanding mastery' },
      { grade: 'A', minPercentage: 80, maxPercentage: 89.99, gpaPoint: 3.8, remarks: 'High distinction' },
      { grade: 'B', minPercentage: 70, maxPercentage: 79.99, gpaPoint: 3.3, remarks: 'Commendable achievement' },
      { grade: 'C', minPercentage: 60, maxPercentage: 69.99, gpaPoint: 2.7, remarks: 'Credit standard' },
      { grade: 'D', minPercentage: 50, maxPercentage: 59.99, gpaPoint: 2.1, remarks: 'Basic pass' },
      { grade: 'E', minPercentage: 40, maxPercentage: 49.99, gpaPoint: 1.5, remarks: 'Borderline pass' },
      { grade: 'U', minPercentage: 0, maxPercentage: 39.99, gpaPoint: 0.0, remarks: 'Ungraded — retake advised' },
    ],
  },
  {
    label: 'GPA 4.0 Scale',
    name: 'Standard 4.0 GPA Scale',
    rules: [
      { grade: 'A', minPercentage: 85, maxPercentage: 100, gpaPoint: 4.0, remarks: 'Honors distinction' },
      { grade: 'B+', minPercentage: 78, maxPercentage: 84.99, gpaPoint: 3.5, remarks: 'Above average' },
      { grade: 'B', minPercentage: 70, maxPercentage: 77.99, gpaPoint: 3.0, remarks: 'Proficient' },
      { grade: 'C+', minPercentage: 62, maxPercentage: 69.99, gpaPoint: 2.5, remarks: 'Competent' },
      { grade: 'C', minPercentage: 50, maxPercentage: 61.99, gpaPoint: 2.0, remarks: 'Satisfactory pass' },
      { grade: 'F', minPercentage: 0, maxPercentage: 49.99, gpaPoint: 0.0, remarks: 'Below passing threshold' },
    ],
  },
];

export const ExaminationsModule: React.FC = () => {
  const { apiFetch, activeCampusId, activeAcademicYearId, bootstrap, refreshBootstrap, can, notify } = useErp();
  const [exams, setExams] = useState<any[]>([]);
  const [examSubjects, setExamSubjects] = useState<any[]>([]);
  const [gradingScales, setGradingScales] = useState<GradingScale[]>([]);
  const [selectedExamId, setSelectedExamId] = useState('');
  const [selectedExamSubId, setSelectedExamSubId] = useState('');
  const [marksSheet, setMarksSheet] = useState<any | null>(null);
  const [reportCards, setReportCards] = useState<any[]>([]);
  const [activeReportScale, setActiveReportScale] = useState<GradingScale | null>(null);
  const [tab, setTab] = useState<'reports' | 'scales' | 'marks'>('reports');

  // Builder filters & inline remarks
  const [filterClassId, setFilterClassId] = useState('');
  const [filterSectionId, setFilterSectionId] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [builderScaleId, setBuilderScaleId] = useState('');
  const [remarkDrafts, setRemarkDrafts] = useState<Record<string, { teacherRemarks: string; principalRemarks: string }>>({});
  const [savingRowId, setSavingRowId] = useState<string | null>(null);
  const [savingAllRemarks, setSavingAllRemarks] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);

  // Modals
  const [createOpen, setCreateOpen] = useState(false);
  const [paperOpen, setPaperOpen] = useState(false);
  const [printCard, setPrintCard] = useState<any | null>(null);

  // Grading scale editor state
  const [editingScaleId, setEditingScaleId] = useState<string | 'new'>('new');
  const [scaleName, setScaleName] = useState('');
  const [scaleIsDefault, setScaleIsDefault] = useState(false);
  const [scaleRules, setScaleRules] = useState<ReportCardGradingRule[]>(SCALE_PRESETS[0].rules);
  const [savingScale, setSavingScale] = useState(false);
  const [saving, setSaving] = useState(false); // new exam, new paper or marks sheet

  const campusClasses = useMemo(
    () => (bootstrap?.classes || []).filter((c) => c.campusId === activeCampusId),
    [bootstrap?.classes, activeCampusId],
  );
  const campusSections = useMemo(
    () => (bootstrap?.sections || []).filter((s) => !filterClassId || s.classId === filterClassId),
    [bootstrap?.sections, filterClassId],
  );
  const classMap = useMemo(
    () => Object.fromEntries((bootstrap?.classes || []).map((c) => [c.id, c.name])),
    [bootstrap?.classes],
  );
  const sectionMap = useMemo(
    () => Object.fromEntries((bootstrap?.sections || []).map((s) => [s.id, s.name])),
    [bootstrap?.sections],
  );
  const subMap = useMemo(
    () => Object.fromEntries((bootstrap?.subjects || []).map((s) => [s.id, s.name])),
    [bootstrap?.subjects],
  );

  const [examForm, setExamForm, resetExamForm] = useFormState({
    name: '',
    examType: 'term',
    gradingScaleId: '',
    startDate: todayPK(),
    endDate: todayPK(10),
  });
  const [paperForm, setPaperForm, resetPaperForm] = useFormState({
    classId: '',
    subjectId: '',
    totalMarks: '100',
    passingMarks: '33',
    examDate: todayPK(),
  });

  const loadExamsAndScales = useCallback(async () => {
    try {
      const [examRes, scaleRes] = await Promise.all([
        apiFetch('/api/exams'),
        apiFetch('/api/exams/grading-scales'),
      ]);
      const nextExams = examRes.examinations || [];
      const nextScales: GradingScale[] = scaleRes.gradingScales || [];
      setExams(nextExams);
      setExamSubjects(examRes.examinationSubjects || []);
      setGradingScales(nextScales);

      if (nextExams.length && !nextExams.some((e: any) => e.id === selectedExamId)) {
        setSelectedExamId(nextExams[0].id);
      }
      if (nextScales.length && editingScaleId === 'new' && !scaleName) {
        const def = nextScales.find((s) => s.isDefault) || nextScales[0];
        setEditingScaleId(def.id);
        setScaleName(def.name);
        setScaleIsDefault(def.isDefault);
        setScaleRules(def.rules.map((r) => ({ ...r })));
      }
    } catch (err: any) {
      notify(err.message, 'error');
    }
  }, [apiFetch, notify, selectedExamId, editingScaleId, scaleName]);

  useEffect(() => {
    loadExamsAndScales();
  }, [activeCampusId, activeAcademicYearId]);

  // Classes and sections belong to one campus.
  useEffect(() => {
    setFilterClassId('');
    setFilterSectionId('');
    setPaperForm((prev) => ({ ...prev, classId: '' }));
  }, [activeCampusId]);

  const defaultScaleId = (gradingScales.find((s) => s.isDefault) || gradingScales[0])?.id || '';
  const activeExam = exams.find((e) => e.id === selectedExamId) || exams[0];
  const papersForExam = examSubjects.filter((es) => es.examinationId === activeExam?.id);
  const activePaperId = (papersForExam.find((p) => p.id === selectedExamSubId) || papersForExam[0])?.id || '';
  const paperBlocked =
    (!campusClasses.length || !bootstrap?.subjects.length) && 'Add a class and a subject in Academics first.';

  const loadReportCards = useCallback(
    async (examId: string) => {
      try {
        const qs = new URLSearchParams();
        if (filterClassId) qs.set('classId', filterClassId);
        if (filterSectionId) qs.set('sectionId', filterSectionId);
        const query = qs.toString() ? `?${qs.toString()}` : '';
        const res = await apiFetch(`/api/exams/${examId}/report-cards${query}`);
        const cards = res.reportCards || [];
        setReportCards(cards);
        setActiveReportScale(res.gradingScale || null);

        const nextDrafts: Record<string, { teacherRemarks: string; principalRemarks: string }> = {};
        for (const r of cards) {
          nextDrafts[r.reportCard.id] = {
            teacherRemarks: r.reportCard.teacherRemarks || '',
            principalRemarks: r.reportCard.principalRemarks || '',
          };
        }
        setRemarkDrafts(nextDrafts);
      } catch (err: any) {
        notify(err.message, 'error');
      }
    },
    [apiFetch, filterClassId, filterSectionId, notify],
  );

  useEffect(() => {
    if (!activeExam) {
      // Another campus or year without exams: do not keep showing the previous one's cards.
      setReportCards([]);
      setActiveReportScale(null);
      return;
    }
    setBuilderScaleId(activeExam.gradingScaleId || defaultScaleId);
    loadReportCards(activeExam.id);
  }, [activeExam?.id, filterClassId, filterSectionId]);

  useEffect(() => {
    setMarksSheet(null);
    if (!activeExam || !activePaperId) return;
    let current = true;
    apiFetch(`/api/exams/${activeExam.id}/marks?examinationSubjectId=${activePaperId}`)
      .then((res) => current && setMarksSheet(res))
      .catch((err) => current && notify(err.message, 'error'));
    return () => {
      current = false;
    };
  }, [activeExam?.id, activePaperId, apiFetch, notify]);

  // Only edited rows are saved, so another teacher's marks on the same sheet are left alone.
  const editMark = (idx: number, patch: Record<string, unknown>) =>
    setMarksSheet((prev: any) => ({
      ...prev,
      students: prev.students.map((r: any, i: number) => (i === idx ? { ...r, ...patch, edited: true } : r)),
    }));

  const filteredReportCards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return reportCards;
    return reportCards.filter((r) => {
      const fullName = `${r.student.firstName} ${r.student.lastName}`.toLowerCase();
      return (
        fullName.includes(q) ||
        String(r.student.admissionNumber || '').toLowerCase().includes(q) ||
        String(r.enrollment.rollNumber || '').toLowerCase().includes(q)
      );
    });
  }, [reportCards, searchQuery]);

  const builderSummary = useMemo(() => {
    const total = filteredReportCards.length;
    if (total === 0) return { total: 0, passRate: 0, topPct: 0, avgAttendance: 100 };
    const passed = filteredReportCards.filter((r) => r.reportCard.isPassed).length;
    const topPct = Math.max(...filteredReportCards.map((r) => Number(r.reportCard.percentage || 0)));
    const avgAtt =
      filteredReportCards.reduce((sum, r) => sum + Number(r.attendanceSummary?.attendanceRate ?? 100), 0) / total;
    return {
      total,
      passRate: Math.round((passed / total) * 100),
      topPct: Number(topPct.toFixed(1)),
      avgAttendance: Number(avgAtt.toFixed(1)),
    };
  }, [filteredReportCards]);

  const buildPdfPayload = useCallback(
    (row: any): ReportCardPdfPayload => {
      const draft = remarkDrafts[row.reportCard.id];
      const campusName = bootstrap?.campuses.find((c) => c.id === activeCampusId)?.name || 'Main Campus';
      const academicYearLabel =
        bootstrap?.academicYears.find((y) => y.id === (activeExam?.academicYearId || activeAcademicYearId))?.name ||
        bootstrap?.academicYears.find((y) => y.isActive)?.name ||
        'AY 2026-27';
      const resolvedScale =
        gradingScales.find((g) => g.id === (builderScaleId || activeExam?.gradingScaleId)) ||
        activeReportScale ||
        gradingScales.find((g) => g.isDefault) ||
        gradingScales[0];

      return {
        schoolName: bootstrap?.organization?.name || 'TaleemCore School',
        registrationNo: bootstrap?.organization?.registrationNo,
        campusName,
        academicYearLabel,
        examName: activeExam?.name || 'Term Examination',
        examPeriod: activeExam ? `${formatDateShort(activeExam.startDate)} – ${formatDateShort(activeExam.endDate)}` : undefined,
        studentName: `${row.student.firstName} ${row.student.lastName}`,
        admissionNumber: row.student.admissionNumber,
        className: classMap[row.enrollment.classId] || '—',
        sectionName: sectionMap[row.enrollment.sectionId] || '',
        rollNumber: row.enrollment.rollNumber || '—',
        totalMarks: Number(row.reportCard.totalMarks),
        obtainedMarks: Number(row.reportCard.obtainedMarks),
        percentage: Number(row.reportCard.percentage),
        grade: row.reportCard.grade,
        isPassed: Boolean(row.reportCard.isPassed),
        classPosition: row.reportCard.classPosition,
        sectionPosition: row.reportCard.sectionPosition,
        teacherRemarks: draft?.teacherRemarks ?? row.reportCard.teacherRemarks,
        principalRemarks: draft?.principalRemarks ?? row.reportCard.principalRemarks,
        publishedAt: row.reportCard.publishedAt,
        subjectBreakdown: row.reportCard.subjectBreakdown || [],
        attendanceSummary: row.attendanceSummary,
        gradingScaleName: resolvedScale?.name,
        gradingRules: resolvedScale?.rules,
      };
    },
    [
      remarkDrafts,
      bootstrap,
      activeCampusId,
      activeAcademicYearId,
      gradingScales,
      builderScaleId,
      activeExam,
      activeReportScale,
      classMap,
      sectionMap,
    ],
  );

  const handleCreateExam = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch('/api/exams', {
        method: 'POST',
        body: JSON.stringify({ ...examForm, gradingScaleId: examForm.gradingScaleId || defaultScaleId }),
      });
      notify('Examination created.');
      setCreateOpen(false);
      setSelectedExamId(res.examination.id);
      await loadExamsAndScales();
      resetExamForm();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleAddPaper = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeExam) return;
    setSaving(true);
    try {
      await apiFetch(`/api/exams/${activeExam.id}/subjects`, {
        method: 'POST',
        body: JSON.stringify({
          ...paperForm,
          classId: paperForm.classId || campusClasses[0]?.id,
          subjectId: paperForm.subjectId || bootstrap?.subjects[0]?.id,
        }),
      });
      notify('Exam paper scheduled.');
      setPaperOpen(false);
      await loadExamsAndScales();
      resetPaperForm();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveMarks = async () => {
    if (!activeExam || !marksSheet) return;
    const entries = marksSheet.students.filter((st: any) => st.edited);
    if (!entries.length) {
      notify('No marks were changed.', 'info');
      return;
    }
    setSaving(true);
    try {
      await apiFetch(`/api/exams/${activeExam.id}/marks/bulk`, {
        method: 'POST',
        body: JSON.stringify({ examinationSubjectId: marksSheet.examSubject.id, entries }),
      });
      setMarksSheet((prev: any) => prev && { ...prev, students: prev.students.map((st: any) => (entries.includes(st) ? { ...st, edited: false } : st)) });
      notify('Exam marks saved.');
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handlePublishOrRebuild = async (preserveExistingRemarks = true) => {
    if (!activeExam) return;
    setRebuilding(true);
    try {
      const res = await apiFetch(`/api/exams/${activeExam.id}/publish`, {
        method: 'POST',
        body: JSON.stringify({
          gradingScaleId: builderScaleId || activeExam.gradingScaleId,
          classId: filterClassId || undefined,
          preserveExistingRemarks,
        }),
      });
      notify(`Generated ${res.reportCardsGenerated} report card(s) with updated grades & rankings.`);
      await loadExamsAndScales();
      await loadReportCards(activeExam.id);
      setTab('reports');
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setRebuilding(false);
    }
  };

  const canEditTeacherRemarks = can('exams.marks');
  const canEditPrincipalRemarks = can('exams.publish');
  const canEditRemarks = canEditTeacherRemarks || canEditPrincipalRemarks;

  /** Only what this user changed and may change, so a stale page cannot overwrite someone else's remark. */
  const changedRemarks = (reportCard: any) => {
    const draft = remarkDrafts[reportCard.id];
    const changes: { teacherRemarks?: string; principalRemarks?: string } = {};
    if (!draft) return changes;
    if (canEditTeacherRemarks && draft.teacherRemarks !== (reportCard.teacherRemarks || '')) changes.teacherRemarks = draft.teacherRemarks;
    if (canEditPrincipalRemarks && draft.principalRemarks !== (reportCard.principalRemarks || '')) changes.principalRemarks = draft.principalRemarks;
    return changes;
  };

  const handleSaveRowRemarks = async (reportCard: any) => {
    if (!activeExam) return;
    const reportCardId = reportCard.id;
    setSavingRowId(reportCardId);
    try {
      await apiFetch(`/api/exams/${activeExam.id}/report-cards/${reportCardId}`, {
        method: 'PATCH',
        body: JSON.stringify(changedRemarks(reportCard)),
      });
      notify('Report card remarks updated.');
      await loadReportCards(activeExam.id);
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSavingRowId(null);
    }
  };

  const handleSaveAllRemarks = async () => {
    if (!activeExam) return;
    const entries = filteredReportCards
      .map((r) => ({ reportCardId: r.reportCard.id, ...changedRemarks(r.reportCard) }))
      .filter((entry) => Object.keys(entry).length > 1);
    if (!entries.length) {
      notify('No remarks were changed.', 'info');
      return;
    }
    setSavingAllRemarks(true);
    try {
      const res = await apiFetch(`/api/exams/${activeExam.id}/report-cards/bulk-remarks`, {
        method: 'POST',
        body: JSON.stringify({ entries }),
      });
      notify(`Saved remarks across ${res.savedCount} report cards.`);
      await loadReportCards(activeExam.id);
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSavingAllRemarks(false);
    }
  };

  const selectScaleForEdit = (scale: GradingScale) => {
    setEditingScaleId(scale.id);
    setScaleName(scale.name);
    setScaleIsDefault(scale.isDefault);
    setScaleRules(scale.rules.map((r) => ({ ...r })));
  };

  const startNewScale = (preset?: { name: string; rules: ReportCardGradingRule[] }) => {
    setEditingScaleId('new');
    setScaleName(preset?.name || 'Custom Term Grading Scale');
    setScaleIsDefault(false);
    setScaleRules((preset?.rules || SCALE_PRESETS[0].rules).map((r) => ({ ...r })));
  };

  const handleSaveScale = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingScale(true);
    try {
      if (editingScaleId === 'new') {
        const res = await apiFetch('/api/exams/grading-scales', {
          method: 'POST',
          body: JSON.stringify({ name: scaleName, isDefault: scaleIsDefault, rules: scaleRules }),
        });
        notify('Grading scale created.');
        setGradingScales(res.gradingScales || []);
        if (res.scale) selectScaleForEdit(res.scale);
      } else {
        const res = await apiFetch(`/api/exams/grading-scales/${editingScaleId}`, {
          method: 'PUT',
          body: JSON.stringify({ name: scaleName, isDefault: scaleIsDefault, rules: scaleRules }),
        });
        notify('Grading scale saved.');
        setGradingScales(res.gradingScales || []);
      }
      await refreshBootstrap();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSavingScale(false);
    }
  };

  const handleDeleteScale = async (scaleId: string) => {
    setSavingScale(true);
    try {
      const res = await apiFetch(`/api/exams/grading-scales/${scaleId}`, { method: 'DELETE' });
      const next = res.gradingScales || [];
      setGradingScales(next);
      notify('Grading scale removed.');
      if (next.length > 0) selectScaleForEdit(next[0]);
      await refreshBootstrap();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSavingScale(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Examinations & Report Card Builder"
        subtitle="Term report card builder, customizable grading scales, teacher remarks, attendance summaries & PDF transcripts"
        actions={
          <div className="flex flex-wrap gap-2">
            {can('exams.manage') && (
              <>
                <button
                  onClick={() => setCreateOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 text-xs font-medium rounded-md hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" /> New Exam
                </button>
                {activeExam && (
                  <button
                    onClick={() => setPaperOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 text-xs font-medium rounded-md hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Subject Paper
                  </button>
                )}
              </>
            )}
            {can('exams.publish') && activeExam && (
              <button
                onClick={() => handlePublishOrRebuild(true)}
                disabled={rebuilding}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-800 hover:bg-indigo-900 text-white text-xs font-semibold rounded-md cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <Award className="w-3.5 h-3.5" /> {rebuilding ? 'Building...' : 'Publish Report Cards'}
              </button>
            )}
          </div>
        }
      />

      {/* Exam & Workspace Mode Switcher */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={activeExam?.id || ''}
            onChange={(e) => setSelectedExamId(e.target.value)}
            className="text-xs font-semibold border border-slate-200 rounded px-3 py-2 bg-white"
          >
            {exams.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.name} ({formatDateShort(ex.startDate)})
              </option>
            ))}
          </select>
          {activeExam && <StatusLabel status={activeExam.status} />}
          {activeReportScale && (
            <span className="text-xs text-slate-500 font-medium">
              Scale: <span className="text-slate-800 font-semibold">{activeReportScale.name}</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap gap-1 border border-slate-200 rounded p-0.5 bg-slate-50">
          <button
            onClick={() => setTab('reports')}
            className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer whitespace-nowrap ${
              tab === 'reports' ? 'bg-white shadow-sm text-indigo-900 font-semibold' : 'text-slate-600'
            }`}
          >
            Report Card Builder ({reportCards.length})
          </button>
          <button
            onClick={() => setTab('scales')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer whitespace-nowrap ${
              tab === 'scales' ? 'bg-white shadow-sm text-indigo-900 font-semibold' : 'text-slate-600'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" /> Grading Scales ({gradingScales.length})
          </button>
          <button
            onClick={() => setTab('marks')}
            className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer whitespace-nowrap ${
              tab === 'marks' ? 'bg-white shadow-sm text-indigo-900 font-semibold' : 'text-slate-600'
            }`}
          >
            Marks Entry Sheet
          </button>
        </div>
      </div>

      {/* TAB 1: REPORT CARD BUILDER */}
      {tab === 'reports' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard label="Report Cards" value={builderSummary.total} hint={filterClassId ? classMap[filterClassId] : 'All classes'} />
            <KpiCard label="Pass Rate" value={builderSummary.total ? `${builderSummary.passRate}%` : '—'} hint="Based on passing threshold" />
            <KpiCard label="Top Score" value={builderSummary.total ? `${builderSummary.topPct}%` : '—'} hint="Highest aggregate percentage" />
            <KpiCard label="Avg Attendance" value={builderSummary.total ? `${builderSummary.avgAttendance}%` : '—'} hint="Academic year term summary" />
          </div>

          {/* Builder Toolbar */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={filterClassId}
                onChange={(e) => {
                  setFilterClassId(e.target.value);
                  setFilterSectionId('');
                }}
                className="border border-slate-200 rounded px-2.5 py-1.5 bg-white"
              >
                <option value="">All Classes</option>
                {campusClasses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>

              <select
                value={filterSectionId}
                onChange={(e) => setFilterSectionId(e.target.value)}
                disabled={!filterClassId}
                className="border border-slate-200 rounded px-2.5 py-1.5 bg-white disabled:opacity-50"
              >
                <option value="">All Sections</option>
                {campusSections.map((s) => (
                  <option key={s.id} value={s.id}>
                    Section {s.name}
                  </option>
                ))}
              </select>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search student or roll #..."
                  className="border border-slate-200 rounded pl-8 pr-3 py-1.5 w-48"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {can('exams.publish') && activeExam && (
                <>
                  <select
                    value={builderScaleId}
                    onChange={(e) => setBuilderScaleId(e.target.value)}
                    className="border border-slate-200 rounded px-2.5 py-1.5 bg-white font-medium"
                  >
                    {gradingScales.map((sc) => (
                      <option key={sc.id} value={sc.id}>
                        {sc.name}
                        {sc.isDefault ? ' (Default)' : ''}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => handlePublishOrRebuild(true)}
                    disabled={rebuilding}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-indigo-200 text-indigo-800 hover:bg-indigo-50 font-semibold rounded cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Apply Scale &amp; Rebuild
                  </button>
                </>
              )}

              {canEditRemarks && filteredReportCards.length > 0 && (
                <button
                  type="button"
                  onClick={handleSaveAllRemarks}
                  disabled={savingAllRemarks}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <Save className="w-3.5 h-3.5" /> {savingAllRemarks ? 'Saving...' : 'Save All Remarks'}
                </button>
              )}

              {filteredReportCards.length > 0 && (
                <button
                  type="button"
                  onClick={() => exportBulkReportCardsPdf(filteredReportCards.map((r) => buildPdfPayload(r)))}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-800 hover:bg-indigo-900 text-white font-semibold rounded cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" /> Export Class PDF Packet ({filteredReportCards.length})
                </button>
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="py-3 px-3">Rank</th>
                  <th className="py-3 px-3">Student</th>
                  <th className="py-3 px-3">Class</th>
                  <th className="py-3 px-3">Score</th>
                  <th className="py-3 px-3">Grade</th>
                  <th className="py-3 px-3">Attendance</th>
                  <th className="py-3 px-3 min-w-[200px]">Class Teacher Remarks</th>
                  <th className="py-3 px-3 min-w-[180px]">Principal Remarks</th>
                  <th className="py-3 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredReportCards.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-slate-500">
                      No published report cards match this selection. Enter marks and click Publish Report Cards.
                    </td>
                  </tr>
                ) : (
                  filteredReportCards.map((r) => {
                    const draft = remarkDrafts[r.reportCard.id] || {
                      teacherRemarks: r.reportCard.teacherRemarks || '',
                      principalRemarks: r.reportCard.principalRemarks || '',
                    };
                    const att = r.attendanceSummary;
                    const dirty = Object.keys(changedRemarks(r.reportCard)).length > 0;

                    return (
                      <tr key={r.reportCard.id} className="hover:bg-slate-50/70 align-top">
                        <td className="py-3 px-3 font-mono font-bold text-indigo-900 whitespace-nowrap">
                          #{r.reportCard.classPosition}
                          <div className="text-[10px] font-normal text-slate-400">Sec #{r.reportCard.sectionPosition}</div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-semibold text-slate-900">
                            {r.student.firstName} {r.student.lastName}
                          </div>
                          <div className="font-mono text-[11px] text-slate-400">
                            {r.student.admissionNumber} · Roll #{r.enrollment.rollNumber}
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div>{classMap[r.enrollment.classId]}</div>
                          <div className="text-[11px] text-slate-400">Sec {sectionMap[r.enrollment.sectionId] || '—'}</div>
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums whitespace-nowrap">
                          <div className="font-semibold text-slate-900">{r.reportCard.percentage}%</div>
                          <div className="text-[11px] text-slate-500">
                            {r.reportCard.obtainedMarks}/{r.reportCard.totalMarks}
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="font-mono font-bold text-slate-900 mb-1">{r.reportCard.grade}</div>
                          <StatusLabel status={r.reportCard.isPassed ? 'passed' : 'failed'} />
                        </td>
                        <td className="py-3 px-3 font-mono whitespace-nowrap">
                          <div className="font-semibold text-slate-800">{att?.attendanceRate ?? 100}%</div>
                          <div className="text-[11px] text-slate-500">
                            {(att?.presentDays ?? 0) + (att?.lateDays ?? 0)}/{att?.totalDays ?? 0} days · {att?.absentDays ?? 0} abs
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <textarea
                            rows={2}
                            disabled={!canEditTeacherRemarks}
                            value={draft.teacherRemarks}
                            onChange={(e) =>
                              setRemarkDrafts((prev) => ({
                                ...prev,
                                [r.reportCard.id]: { ...draft, teacherRemarks: e.target.value },
                              }))
                            }
                            placeholder="Class teacher remarks..."
                            className="w-full border border-slate-200 rounded px-2 py-1 text-xs focus:outline-none focus:border-indigo-500 disabled:bg-slate-50"
                          />
                        </td>
                        <td className="py-3 px-3">
                          <textarea
                            rows={2}
                            disabled={!canEditPrincipalRemarks}
                            value={draft.principalRemarks}
                            onChange={(e) =>
                              setRemarkDrafts((prev) => ({
                                ...prev,
                                [r.reportCard.id]: { ...draft, principalRemarks: e.target.value },
                              }))
                            }
                            placeholder="Principal remarks..."
                            className="w-full border border-slate-200 rounded px-2 py-1 text-xs focus:outline-none focus:border-indigo-500 disabled:bg-slate-50"
                          />
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {canEditRemarks && dirty && (
                              <button
                                type="button"
                                onClick={() => handleSaveRowRemarks(r.reportCard)}
                                disabled={savingRowId === r.reportCard.id}
                                className="inline-flex items-center gap-1 px-2 py-1 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded hover:bg-emerald-100 cursor-pointer"
                              >
                                <Save className="w-3 h-3" /> Save
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setPrintCard(r)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 bg-white text-slate-700 border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                            >
                              <Printer className="w-3.5 h-3.5" /> Preview
                            </button>
                            <button
                              type="button"
                              onClick={() => exportReportCardPdf(buildPdfPayload(r))}
                              className="inline-flex items-center gap-1 px-2.5 py-1 bg-indigo-50 text-indigo-800 border border-indigo-200 rounded hover:bg-indigo-100 cursor-pointer font-semibold"
                            >
                              <Download className="w-3.5 h-3.5" /> PDF
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: CUSTOMIZABLE GRADING SCALES */}
      {tab === 'scales' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 text-xs">
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Configured Grading Scales</h3>
              {can('exams.manage') && (
                <button
                  type="button"
                  onClick={() => startNewScale()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-indigo-800 text-white font-semibold rounded cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" /> New Scale
                </button>
              )}
            </div>

            <div className="space-y-2">
              {gradingScales.map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => selectScaleForEdit(sc)}
                  className={`w-full text-left p-3 rounded border cursor-pointer transition-colors ${
                    editingScaleId === sc.id
                      ? 'border-indigo-500 bg-indigo-50/70'
                      : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{sc.name}</span>
                    {sc.isDefault && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded">
                        <CheckCircle2 className="w-3 h-3" /> Default
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono mt-1">
                    {sc.rules.length} grade bands ({sc.rules.map((r) => r.grade).join(', ')})
                  </div>
                </button>
              ))}
            </div>

            {can('exams.manage') && (
              <div className="pt-3 border-t border-slate-200 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Quick Starter Presets
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {SCALE_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => startNewScale(preset)}
                      className="px-2.5 py-1 bg-slate-50 border border-slate-200 rounded hover:bg-slate-100 text-slate-700 font-medium cursor-pointer"
                    >
                      + {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-lg p-5">
            <form onSubmit={handleSaveScale} className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {editingScaleId === 'new' ? 'Create New Grading Scale' : 'Edit Grading Scale'}
                  </h3>
                  <p className="text-slate-500 mt-0.5">
                    Define percentage bands, GPA points, and default performance remarks applied to term report cards.
                  </p>
                </div>
                {can('exams.manage') && editingScaleId !== 'new' && !scaleIsDefault && (
                  <button
                    type="button"
                    onClick={() => handleDeleteScale(editingScaleId)}
                    disabled={savingScale}
                    className="disabled:opacity-50 inline-flex items-center gap-1 px-2.5 py-1.5 bg-rose-50 text-rose-700 border border-rose-200 rounded hover:bg-rose-100 font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete Scale
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Scale Name</label>
                  <input
                    required
                    disabled={!can('exams.manage')}
                    value={scaleName}
                    onChange={(e) => setScaleName(e.target.value)}
                    placeholder="e.g. Cambridge O-Level Grading"
                    className="w-full border border-slate-200 rounded px-3 py-2"
                  />
                </div>
                <label className="flex items-center gap-2 pt-5 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!can('exams.manage')}
                    checked={scaleIsDefault}
                    onChange={(e) => setScaleIsDefault(e.target.checked)}
                  />
                  <span className="font-medium text-slate-800">Set as default institutional grading scale</span>
                </label>
              </div>

              <div className="border border-slate-200 rounded-lg overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                      <th className="py-2 px-3">Grade</th>
                      <th className="py-2 px-3">Min %</th>
                      <th className="py-2 px-3">Max %</th>
                      <th className="py-2 px-3">GPA</th>
                      <th className="py-2 px-3">Auto-Remark</th>
                      <th className="py-2 px-3 w-10" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {scaleRules.map((rule, idx) => (
                      <tr key={idx}>
                        <td className="py-2 px-3">
                          <input
                            required
                            disabled={!can('exams.manage')}
                            value={rule.grade}
                            onChange={(e) =>
                              setScaleRules((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, grade: e.target.value } : r)),
                              )
                            }
                            className="w-16 border border-slate-200 rounded px-2 py-1 font-mono font-bold"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            max="100"
                            disabled={!can('exams.manage')}
                            value={rule.minPercentage}
                            onChange={(e) =>
                              setScaleRules((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, minPercentage: Number(e.target.value) } : r)),
                              )
                            }
                            className="w-20 border border-slate-200 rounded px-2 py-1 font-mono"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            max="100"
                            disabled={!can('exams.manage')}
                            value={rule.maxPercentage}
                            onChange={(e) =>
                              setScaleRules((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, maxPercentage: Number(e.target.value) } : r)),
                              )
                            }
                            className="w-20 border border-slate-200 rounded px-2 py-1 font-mono"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="number"
                            step="0.1"
                            min="0"
                            max="5"
                            disabled={!can('exams.manage')}
                            value={rule.gpaPoint}
                            onChange={(e) =>
                              setScaleRules((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, gpaPoint: Number(e.target.value) } : r)),
                              )
                            }
                            className="w-16 border border-slate-200 rounded px-2 py-1 font-mono"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <input
                            disabled={!can('exams.manage')}
                            value={rule.remarks}
                            onChange={(e) =>
                              setScaleRules((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, remarks: e.target.value } : r)),
                              )
                            }
                            className="w-full min-w-[160px] border border-slate-200 rounded px-2 py-1"
                          />
                        </td>
                        <td className="py-2 px-3 text-right">
                          {can('exams.manage') && scaleRules.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setScaleRules((prev) => prev.filter((_, i) => i !== idx))}
                              className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {can('exams.manage') && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() =>
                      setScaleRules((prev) => [
                        ...prev,
                        { grade: 'G', minPercentage: 0, maxPercentage: 39.99, gpaPoint: 0, remarks: 'Custom band' },
                      ])
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 bg-white border border-slate-200 rounded hover:bg-slate-50 font-medium cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Grade Band
                  </button>
                  <button
                    type="submit"
                    disabled={savingScale}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-800 hover:bg-indigo-900 text-white font-semibold rounded cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" /> {savingScale ? 'Saving...' : 'Save Grading Scale'}
                  </button>
                </div>
              )}
            </form>
          </div>
        </div>
      )}

      {/* TAB 3: MARKS ENTRY SHEET */}
      {tab === 'marks' && (
        <div className="bg-white border border-slate-200 rounded-lg">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <select
              value={activePaperId}
              onChange={(e) => setSelectedExamSubId(e.target.value)}
              className="text-xs border border-slate-200 rounded px-3 py-2 bg-white"
            >
              {papersForExam.map((p) => (
                <option key={p.id} value={p.id}>
                  {classMap[p.classId]} — {subMap[p.subjectId]} (Max {p.totalMarks})
                </option>
              ))}
            </select>

            {can('exams.marks') && marksSheet && (
              <button
                onClick={handleSaveMarks}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-800 text-white text-xs font-semibold rounded cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" /> {saving ? 'Saving...' : 'Save Subject Marks'}
              </button>
            )}
          </div>

          {marksSheet ? (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="py-2.5 px-4">Roll #</th>
                  <th className="py-2.5 px-4">Student</th>
                  <th className="py-2.5 px-4">Obtained (Max {marksSheet.examSubject.totalMarks})</th>
                  <th className="py-2.5 px-4">Absent</th>
                  <th className="py-2.5 px-4">Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {marksSheet.students.map((st: any, idx: number) => (
                  <tr key={st.studentId}>
                    <td className="py-2.5 px-4 font-mono">{st.rollNumber}</td>
                    <td className="py-2.5 px-4 font-semibold">
                      {st.fullName} <span className="text-slate-400 font-mono">({st.admissionNumber})</span>
                    </td>
                    <td className="py-2.5 px-4">
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        max={marksSheet.examSubject.totalMarks}
                        disabled={st.isAbsent || !can('exams.marks')}
                        value={st.isAbsent ? '' : st.obtainedMarks}
                        onChange={(e) => editMark(idx, { obtainedMarks: e.target.value })}
                        className="w-24 border border-slate-200 rounded px-2 py-1 font-mono"
                      />
                    </td>
                    <td className="py-2.5 px-4">
                      <input
                        type="checkbox"
                        checked={st.isAbsent}
                        disabled={!can('exams.marks')}
                        onChange={(e) => editMark(idx, { isAbsent: e.target.checked })}
                      />
                    </td>
                    <td className="py-2.5 px-4">
                      <input
                        value={st.remarks}
                        disabled={!can('exams.marks')}
                        onChange={(e) => editMark(idx, { remarks: e.target.value })}
                        className="border border-slate-200 rounded px-2 py-1 w-full max-w-[200px]"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="p-8 text-center text-xs text-slate-500">
              {activePaperId
                ? 'Loading marks sheet...'
                : 'Schedule a subject paper for this exam to begin marks entry.'}
            </div>
          )}
        </div>
      )}

      {/* Create Exam Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create Examination">
        <form onSubmit={handleCreateExam} className="space-y-3 text-xs">
          <input
            required
            placeholder="Examination Title (e.g. Final Term 2027)"
            value={examForm.name}
            onChange={(e) => setExamForm({ ...examForm, name: e.target.value })}
            className="w-full border border-slate-200 rounded px-3 py-2"
          />
          <div className="grid grid-cols-2 gap-2">
            <select
              value={examForm.examType}
              onChange={(e) => setExamForm({ ...examForm, examType: e.target.value })}
              className="w-full border border-slate-200 rounded px-3 py-2"
            >
              <option value="term">Term Examination</option>
              <option value="monthly">Monthly Assessment</option>
              <option value="final">Annual Final</option>
            </select>
            <select
              value={examForm.gradingScaleId || defaultScaleId}
              onChange={(e) => setExamForm({ ...examForm, gradingScaleId: e.target.value })}
              className="w-full border border-slate-200 rounded px-3 py-2"
            >
              {gradingScales.map((sc) => (
                <option key={sc.id} value={sc.id}>
                  {sc.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <input
              type="date"
              value={examForm.startDate}
              onChange={(e) => setExamForm({ ...examForm, startDate: e.target.value })}
              className="border border-slate-200 rounded px-3 py-2"
            />
            <input
              type="date"
              value={examForm.endDate}
              onChange={(e) => setExamForm({ ...examForm, endDate: e.target.value })}
              className="border border-slate-200 rounded px-3 py-2"
            />
          </div>
          <div className="flex items-center justify-end gap-3">
            <button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded cursor-pointer disabled:opacity-50">
              {saving ? 'Saving...' : 'Create Exam'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Schedule Exam Paper Modal */}
      <Modal open={paperOpen} onClose={() => setPaperOpen(false)} title="Schedule Exam Paper">
        <form onSubmit={handleAddPaper} className="space-y-3 text-xs">
          <select
            value={paperForm.classId || campusClasses[0]?.id}
            onChange={(e) => setPaperForm({ ...paperForm, classId: e.target.value })}
            className="w-full border border-slate-200 rounded px-3 py-2"
          >
            {campusClasses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            value={paperForm.subjectId || bootstrap?.subjects[0]?.id}
            onChange={(e) => setPaperForm({ ...paperForm, subjectId: e.target.value })}
            className="w-full border border-slate-200 rounded px-3 py-2"
          >
            {(bootstrap?.subjects || []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <div className="grid grid-cols-2 gap-2">
            <input
              type="number"
              min="1"
              required
              placeholder="Max Marks"
              value={paperForm.totalMarks}
              onChange={(e) => setPaperForm({ ...paperForm, totalMarks: e.target.value })}
              className="border border-slate-200 rounded px-3 py-2"
            />
            <input
              type="number"
              min="1"
              max={paperForm.totalMarks}
              required
              placeholder="Passing Marks"
              value={paperForm.passingMarks}
              onChange={(e) => setPaperForm({ ...paperForm, passingMarks: e.target.value })}
              className="border border-slate-200 rounded px-3 py-2"
            />
          </div>
          <div className="flex items-center justify-end gap-3">
            {paperBlocked && <span className="text-amber-700">{paperBlocked}</span>}
            <button type="submit" disabled={saving || !!paperBlocked} className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded cursor-pointer disabled:opacity-50">
              {saving ? 'Saving...' : 'Add Paper'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Printable Official Report Card */}
      <PrintSheetModal
        open={!!printCard}
        onClose={() => setPrintCard(null)}
        title="Official Examination Report Card"
        extraActions={
          printCard && (
            <button
              type="button"
              onClick={() => exportReportCardPdf(buildPdfPayload(printCard))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Download Official PDF
            </button>
          )
        }
      >
        {printCard && (() => {
          const payload = buildPdfPayload(printCard);
          const att = payload.attendanceSummary || {
            totalDays: 0,
            presentDays: 0,
            absentDays: 0,
            lateDays: 0,
            leaveDays: 0,
            halfDays: 0,
            attendanceRate: 100,
          };
          return (
            <div className="space-y-5 text-xs">
              <div className="text-center border-b border-slate-300 pb-4">
                <h2 className="text-lg font-bold text-slate-900">{payload.schoolName}</h2>
                <p className="text-slate-600">
                  {payload.campusName} · {payload.examName} · Official Academic Transcript
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3 rounded border border-slate-200">
                <div>
                  <span className="text-slate-500">Student:</span>
                  <div className="font-bold">{payload.studentName}</div>
                </div>
                <div>
                  <span className="text-slate-500">Admission #:</span>
                  <div className="font-mono font-semibold">{payload.admissionNumber}</div>
                </div>
                <div>
                  <span className="text-slate-500">Class / Roll #:</span>
                  <div className="font-semibold">
                    {payload.className} {payload.sectionName ? `(${payload.sectionName})` : ''} · #{payload.rollNumber}
                  </div>
                </div>
                <div>
                  <span className="text-slate-500">Class Position:</span>
                  <div className="font-mono font-bold text-indigo-900">
                    #{payload.classPosition ?? '—'} (Section #{payload.sectionPosition ?? '—'})
                  </div>
                </div>
              </div>

              <table className="w-full border border-slate-300 border-collapse">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-300">
                    <th className="p-2 text-left border-r border-slate-300">Subject</th>
                    <th className="p-2 text-right border-r border-slate-300">Max Marks</th>
                    <th className="p-2 text-right border-r border-slate-300">Passing</th>
                    <th className="p-2 text-right border-r border-slate-300">Obtained</th>
                    <th className="p-2 text-center">Grade</th>
                  </tr>
                </thead>
                <tbody>
                  {payload.subjectBreakdown.map((sb) => (
                    <tr key={sb.subjectId} className="border-b border-slate-200">
                      <td className="p-2 border-r border-slate-300 font-medium">{sb.subjectName}</td>
                      <td className="p-2 text-right font-mono border-r border-slate-300">{sb.totalMarks}</td>
                      <td className="p-2 text-right font-mono border-r border-slate-300">{sb.passingMarks}</td>
                      <td className="p-2 text-right font-mono font-semibold border-r border-slate-300">
                        {sb.isAbsent ? 'AB' : sb.obtainedMarks}
                      </td>
                      <td className="p-2 text-center font-mono font-bold">{sb.grade}</td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50 font-bold">
                    <td className="p-2 border-r border-slate-300">Grand Total</td>
                    <td className="p-2 text-right font-mono border-r border-slate-300">{payload.totalMarks}</td>
                    <td className="p-2 border-r border-slate-300" />
                    <td className="p-2 text-right font-mono border-r border-slate-300">
                      {payload.obtainedMarks} ({payload.percentage}%)
                    </td>
                    <td className="p-2 text-center font-mono">{payload.grade}</td>
                  </tr>
                </tbody>
              </table>

              {/* Term Attendance Summary */}
              <div className="bg-slate-50 border border-slate-200 rounded p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800">Term Attendance Summary</span>
                  <span className="font-mono font-bold text-indigo-900">{att.attendanceRate}% Attendance Rate</span>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 font-mono">
                  <div>
                    <div className="text-[10px] text-slate-500 uppercase">Working</div>
                    <div className="font-bold text-slate-900">{att.totalDays}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 uppercase">Present</div>
                    <div className="font-bold text-emerald-700">{att.presentDays}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 uppercase">Absent</div>
                    <div className="font-bold text-rose-700">{att.absentDays}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 uppercase">Late</div>
                    <div className="font-bold text-amber-700">{att.lateDays}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 uppercase">Leave/Half</div>
                    <div className="font-bold text-slate-700">{att.leaveDays + att.halfDays}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 uppercase">Rate</div>
                    <div className="font-bold text-indigo-900">{att.attendanceRate}%</div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="border border-slate-200 rounded p-3">
                  <span className="font-semibold text-slate-800">Class Teacher Remarks:</span>
                  <p className="text-slate-600 mt-1">{payload.teacherRemarks || '—'}</p>
                </div>
                <div className="border border-slate-200 rounded p-3">
                  <span className="font-semibold text-slate-800">Principal Remarks:</span>
                  <p className="text-slate-600 mt-1">{payload.principalRemarks || '—'}</p>
                </div>
              </div>

              {payload.gradingRules && payload.gradingRules.length > 0 && (
                <div className="pt-2 border-t border-slate-200 text-[11px] text-slate-500">
                  <span className="font-semibold text-slate-700">{payload.gradingScaleName}: </span>
                  <span className="font-mono">
                    {payload.gradingRules
                      .map((r) => `${r.grade} (${r.minPercentage}–${r.maxPercentage}%)`)
                      .join(' · ')}
                  </span>
                </div>
              )}
            </div>
          );
        })()}
      </PrintSheetModal>
    </div>
  );
};
