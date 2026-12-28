import React, { useState } from 'react';
import { useErp } from '../context/ErpContext';
import { FeeCatalogEditor, FEE_CATEGORY_PRESETS, DISCOUNT_PRESETS, type FeeCategory, type Discount } from './FeeCatalogEditor';

type Period = { name: string; startTime: string; endTime: string; isBreak: boolean };
type Rule = { grade: string; minPercentage: number; maxPercentage: number; gpaPoint: number; remarks: string };

const p = (name: string, startTime: string, endTime: string, isBreak = false): Period => ({ name, startTime, endTime, isBreak });
const TIMETABLES: Record<string, { label: string; periods: Period[] }> = {
  standard: { label: '7 periods + recess (08:00-13:05)', periods: [p('Period 1', '08:00', '08:40'), p('Period 2', '08:40', '09:20'), p('Period 3', '09:20', '10:00'), p('Period 4', '10:00', '10:40'), p('Recess Break', '10:40', '11:05', true), p('Period 5', '11:05', '11:45'), p('Period 6', '11:45', '12:25'), p('Period 7', '12:25', '13:05')] },
  short: { label: '6 periods + recess (08:00-13:00)', periods: [p('Period 1', '08:00', '08:45'), p('Period 2', '08:45', '09:30'), p('Period 3', '09:30', '10:15'), p('Recess Break', '10:15', '10:45', true), p('Period 4', '10:45', '11:30'), p('Period 5', '11:30', '12:15'), p('Period 6', '12:15', '13:00')] },
  full: { label: '8 periods + recess (08:00-14:00)', periods: [p('Period 1', '08:00', '08:40'), p('Period 2', '08:40', '09:20'), p('Period 3', '09:20', '10:00'), p('Period 4', '10:00', '10:40'), p('Recess Break', '10:40', '11:10', true), p('Period 5', '11:10', '11:50'), p('Period 6', '11:50', '12:30'), p('Period 7', '12:30', '13:10'), p('Period 8', '13:10', '13:50')] },
};
const rule = (grade: string, min: number, max: number, gpaPoint: number, remarks: string): Rule => ({ grade, minPercentage: min, maxPercentage: max, gpaPoint, remarks });
const GRADING: Record<string, { label: string; rules: Rule[] }> = {
  bise: { label: 'Pakistan BISE (A+ to F)', rules: [rule('A+', 90, 100, 4, 'Outstanding'), rule('A', 80, 89.99, 3.7, 'Excellent'), rule('B', 70, 79.99, 3.2, 'Very Good'), rule('C', 60, 69.99, 2.7, 'Good'), rule('D', 50, 59.99, 2.2, 'Satisfactory'), rule('E', 33, 49.99, 1, 'Pass'), rule('F', 0, 32.99, 0, 'Needs Improvement')] },
  simple: { label: 'Simple (A to F)', rules: [rule('A', 80, 100, 4, 'Excellent'), rule('B', 70, 79.99, 3, 'Good'), rule('C', 60, 69.99, 2, 'Fair'), rule('D', 50, 59.99, 1, 'Pass'), rule('F', 0, 49.99, 0, 'Fail')] },
  passfail: { label: 'Pass / Fail (40% pass mark)', rules: [rule('Pass', 40, 100, 1, 'Passed'), rule('Fail', 0, 39.99, 0, 'Failed')] },
};
const CLASS_PRESETS = ['Nursery', 'Prep', ...Array.from({ length: 10 }, (_, i) => `Class ${i + 1}`)];
const SECTION_PRESETS = ['A', 'B', 'C', 'D'];
const SUBJECT_PRESETS = ['Maths', 'English', 'Urdu', 'Science', 'Islamiat', 'Social Studies', 'Computer Science', 'Pak Studies', 'Drawing'];
const DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']] as const;
const STEPS = ['Academic year', 'Timetable', 'School rules', 'Fees & discounts', 'Grading', 'Classes & subjects'];

const field = 'border border-slate-200 rounded px-2 py-1.5';

/** Chips with a tick each, plus a box to add your own. */
const Picker: React.FC<{ options: string[]; chosen: string[]; onChange: (v: string[]) => void }> = ({ options, chosen, onChange }) => {
  const [extra, setExtra] = useState('');
  const all = [...options, ...chosen.filter((c) => !options.includes(c))];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {all.map((o) => (
          <label key={o} className="inline-flex items-center gap-1.5 px-2 py-1 border border-slate-200 rounded">
            <input type="checkbox" checked={chosen.includes(o)} onChange={(e) => onChange(e.target.checked ? [...chosen, o] : chosen.filter((c) => c !== o))} /> {o}
          </label>
        ))}
      </div>
      <div className="flex gap-2">
        <input value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="Add your own…" className={`${field} flex-1`} />
        <button type="button" onClick={() => { const v = extra.trim(); if (v && !chosen.includes(v)) onChange([...chosen, v]); setExtra(''); }} className="px-3 py-1.5 bg-indigo-800 text-white rounded cursor-pointer">Add</button>
      </div>
    </div>
  );
};

/** First login of a new school admin: pick prebuilt choices, change anything, finish. Everything stays editable in its own module. */
export const SetupWizard: React.FC<{ onSkip: () => void }> = ({ onSkip }) => {
  const { apiFetch, bootstrap, activeCampusId } = useErp();
  const org = bootstrap!.organization;
  const years: any[] = bootstrap!.academicYears;
  const now = new Date();
  const y = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  const yearChoices = [
    { id: 'apr', name: `${y}-${y + 1}`, startDate: `${y}-04-01`, endDate: `${y + 1}-03-31`, label: 'April to March' },
    { id: 'jan', name: `${now.getFullYear()}`, startDate: `${now.getFullYear()}-01-01`, endDate: `${now.getFullYear()}-12-31`, label: 'January to December' },
    { id: 'aug', name: `${y}-${y + 1} (Aug)`, startDate: `${y}-08-01`, endDate: `${y + 1}-07-31`, label: 'August to July' },
  ];

  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [yearId, setYearId] = useState('apr');
  const [custom, setCustom] = useState({ name: '', startDate: '', endDate: '' });
  const [ttKey, setTtKey] = useState('standard');
  const [periods, setPeriods] = useState<Period[]>(TIMETABLES.standard.periods);
  const [s, setS] = useState({ ...org.settings });
  const [catalog, setCatalog] = useState<{ categories: FeeCategory[]; discounts: Discount[] }>({ categories: org.feeCategories?.length ? org.feeCategories : FEE_CATEGORY_PRESETS.slice(0, 5), discounts: org.discounts?.length ? org.discounts : DISCOUNT_PRESETS.slice(0, 2) });
  const [gradeKey, setGradeKey] = useState('bise');
  const [rules, setRules] = useState<Rule[]>(GRADING.bise.rules);
  const [classNames, setClassNames] = useState<string[]>(CLASS_PRESETS.filter((c) => c !== 'Prep'));
  const [sectionNames, setSectionNames] = useState<string[]>(['A', 'B']);
  const [subjectNames, setSubjectNames] = useState<string[]>(SUBJECT_PRESETS.slice(0, 5));
  const set = (k: string, v: unknown) => setS((prev: any) => ({ ...prev, [k]: v }));
  const num = (k: string, label: string, min = 0, max = 100000) => (
    <label className="block">{label}<input type="number" min={min} max={max} value={s[k] ?? 0} onChange={(e) => set(k, Number(e.target.value))} className={`${field} w-full font-mono`} /></label>
  );

  const finish = async () => {
    setBusy(true);
    setError('');
    const post = (path: string, method: string, body: object) => apiFetch(path, { method, body: JSON.stringify(body) });
    try {
      const pick = yearId === 'custom' ? custom : yearChoices.find((c) => c.id === yearId)!;
      if (!pick.name || !pick.startDate || !pick.endDate) throw new Error('Fill in the academic year name and dates.');
      let year = years.find((x) => x.name === pick.name);
      if (!year) year = (await post('/api/academics/years', 'POST', pick)).academicYear;
      if (!year.isActive) await post(`/api/academics/years/${year.id}/activate`, 'POST', {});

      let breaks = 0;
      let lessons = 0;
      await post('/api/timetable/setup', 'PATCH', { periods: periods.map((x) => ({ ...x, id: x.isBreak ? `BRK${breaks++ || ''}` : `P${++lessons}` })) });
      await post('/api/settings/organization', 'PATCH', { settings: s });
      await post('/api/fees/catalog', 'PUT', { feeCategories: catalog.categories, discounts: catalog.discounts });
      if (gradeKey !== 'bise' || JSON.stringify(rules) !== JSON.stringify(GRADING.bise.rules)) {
        await post('/api/exams/grading-scales', 'POST', { name: GRADING[gradeKey].label, isDefault: true, rules });
      }

      const have = bootstrap!.classes.filter((c: any) => c.campusId === activeCampusId);
      for (const [i, name] of classNames.entries()) {
        let cls = have.find((c: any) => c.name === name);
        if (!cls) cls = (await post('/api/academics/classes', 'POST', { name, numericOrder: i + 1 })).class;
        for (const sec of sectionNames) {
          if (!bootstrap!.sections.some((x: any) => x.classId === cls.id && x.name === sec)) await post('/api/academics/sections', 'POST', { classId: cls.id, name: sec });
        }
      }
      const codes = new Set(bootstrap!.subjects.map((x: any) => x.code));
      for (const name of subjectNames) {
        if (bootstrap!.subjects.some((x: any) => x.name === name)) continue;
        const base = name.replace(/[^A-Za-z]/g, '').slice(0, 4).toUpperCase() || 'SUB';
        let code = base;
        for (let n = 2; codes.has(code); n++) code = `${base}${n}`;
        codes.add(code);
        await post('/api/academics/subjects', 'POST', { name, code });
      }
      await post('/api/settings/organization', 'PATCH', { settings: { setupCompleted: true } });
      window.location.reload(); // the active year and class lists changed
    } catch (e: any) {
      setError(e.message || 'Setup failed.');
      setBusy(false);
    }
  };

  const rowInput = (v: string | number, on: (v: string) => void, extra = '', type = 'text') => <input type={type} value={v} onChange={(e) => on(e.target.value)} className={`${field} ${extra}`} />;
  return (
    <div role="dialog" aria-modal="true" aria-label="School setup" className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/50 flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-lg shadow-xl my-8 text-xs">
        <div className="px-6 pt-5 pb-3 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">Set up {org.name}</h2>
          <p className="text-slate-500">Step {step + 1} of {STEPS.length}: {STEPS[step]}. Everything is prefilled and stays editable later.</p>
        </div>
        <div className="p-6 space-y-3 max-h-[65vh] overflow-y-auto">
          {error && <p role="alert" className="text-rose-800">{error}</p>}
          {step === 0 && (
            <div className="space-y-2">
              {[...yearChoices, { id: 'custom', name: '', label: 'My own dates', startDate: '', endDate: '' }].map((c) => (
                <label key={c.id} className="flex items-center gap-2"><input type="radio" name="year" checked={yearId === c.id} onChange={() => setYearId(c.id)} /> {c.id === 'custom' ? c.label : `${c.name} (${c.label})`}</label>
              ))}
              {yearId === 'custom' && (
                <div className="grid grid-cols-3 gap-2">
                  <input placeholder="Name, e.g. 2026-27" value={custom.name} onChange={(e) => setCustom({ ...custom, name: e.target.value })} className={field} />
                  <input aria-label="Start date" type="date" value={custom.startDate} onChange={(e) => setCustom({ ...custom, startDate: e.target.value })} className={field} />
                  <input aria-label="End date" type="date" value={custom.endDate} onChange={(e) => setCustom({ ...custom, endDate: e.target.value })} className={field} />
                </div>
              )}
            </div>
          )}
          {step === 1 && (
            <div className="space-y-2">
              <select aria-label="Timetable preset" value={ttKey} onChange={(e) => { setTtKey(e.target.value); setPeriods(TIMETABLES[e.target.value].periods); }} className={field}>
                {Object.entries(TIMETABLES).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
              </select>
              {periods.map((x, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  {rowInput(x.name, (v) => setPeriods(periods.map((q, j) => (j === i ? { ...q, name: v } : q))), 'flex-1 min-w-32')}
                  {rowInput(x.startTime, (v) => setPeriods(periods.map((q, j) => (j === i ? { ...q, startTime: v } : q))), '', 'time')}
                  {rowInput(x.endTime, (v) => setPeriods(periods.map((q, j) => (j === i ? { ...q, endTime: v } : q))), '', 'time')}
                  <label className="flex items-center gap-1"><input type="checkbox" checked={x.isBreak} onChange={(e) => setPeriods(periods.map((q, j) => (j === i ? { ...q, isBreak: e.target.checked } : q)))} /> Break</label>
                  <button type="button" onClick={() => setPeriods(periods.filter((_, j) => j !== i))} className="text-rose-700 font-medium cursor-pointer">Remove</button>
                </div>
              ))}
              <button type="button" onClick={() => setPeriods([...periods, p(`Period ${periods.length + 1}`, '13:00', '13:40')])} className="px-2 py-1 bg-indigo-800 text-white rounded cursor-pointer">+ Add period</button>
            </div>
          )}
          {step === 2 && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                {DAYS.map(([d, label]) => (
                  <label key={d} className="inline-flex items-center gap-1.5 px-2 py-1 border border-slate-200 rounded">
                    <input type="checkbox" checked={s.workingDays.includes(d)} onChange={(e) => set('workingDays', e.target.checked ? [...s.workingDays, d] : s.workingDays.filter((x: number) => x !== d))} /> {label}
                  </label>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="block">School starts<input type="time" value={s.schoolStartTime} onChange={(e) => set('schoolStartTime', e.target.value)} className={`${field} w-full`} /></label>
                <label className="block">School ends<input type="time" value={s.schoolEndTime} onChange={(e) => set('schoolEndTime', e.target.value)} className={`${field} w-full`} /></label>
                {num('attendanceLowThreshold', 'Low-attendance threshold (%)', 0, 100)}
                {num('lateGraceMinutes', 'Late grace (minutes)', 0, 240)}
                {num('feeDueDay', 'Fee due day of month', 1, 28)}
                {num('lateFeeGraceDays', 'Late fee after (grace days)', 0, 60)}
                <label className="block">Late fee type
                  <select value={s.lateFeeType} onChange={(e) => set('lateFeeType', e.target.value)} className={`${field} w-full`}><option value="fixed">Fixed (PKR)</option><option value="percentage">Percentage of balance</option></select>
                </label>
                {num('lateFeeValue', 'Late fee amount')}
              </div>
              <label className="flex items-center gap-2"><input type="checkbox" checked={!!s.qrCheckInEnabled} onChange={(e) => set('qrCheckInEnabled', e.target.checked)} /> QR check-in</label>
            </div>
          )}
          {step === 3 && <FeeCatalogEditor categories={catalog.categories} discounts={catalog.discounts} onChange={setCatalog} />}
          {step === 4 && (
            <div className="space-y-2">
              <select aria-label="Grading preset" value={gradeKey} onChange={(e) => { setGradeKey(e.target.value); setRules(GRADING[e.target.value].rules); }} className={field}>
                {Object.entries(GRADING).map(([k, g]) => <option key={k} value={k}>{g.label}</option>)}
              </select>
              {rules.map((r, i) => {
                const edit = (patch: Partial<Rule>) => setRules(rules.map((q, j) => (j === i ? { ...q, ...patch } : q)));
                return (
                  <div key={i} className="flex items-center gap-2">
                    {rowInput(r.grade, (v) => edit({ grade: v }), 'w-20')}
                    {rowInput(r.minPercentage, (v) => edit({ minPercentage: Number(v) }), 'w-20 font-mono', 'number')} to
                    {rowInput(r.maxPercentage, (v) => edit({ maxPercentage: Number(v) }), 'w-20 font-mono', 'number')} %
                    {rowInput(r.remarks, (v) => edit({ remarks: v }), 'flex-1')}
                    <button type="button" onClick={() => setRules(rules.filter((_, j) => j !== i))} className="text-rose-700 font-medium cursor-pointer">Remove</button>
                  </div>
                );
              })}
              <button type="button" onClick={() => setRules([...rules, rule('', 0, 0, 0, '')])} className="px-2 py-1 bg-indigo-800 text-white rounded cursor-pointer">+ Add grade</button>
            </div>
          )}
          {step === 5 && (
            <div className="space-y-4">
              <section><h4 className="font-semibold mb-1">Classes</h4><Picker options={CLASS_PRESETS} chosen={classNames} onChange={setClassNames} /></section>
              <section><h4 className="font-semibold mb-1">Sections in each class</h4><Picker options={SECTION_PRESETS} chosen={sectionNames} onChange={setSectionNames} /></section>
              <section><h4 className="font-semibold mb-1">Subjects</h4><Picker options={SUBJECT_PRESETS} chosen={subjectNames} onChange={setSubjectNames} /></section>
            </div>
          )}
        </div>
        <div className="px-6 py-4 border-t border-slate-200 flex items-center justify-between">
          <button type="button" onClick={onSkip} className="text-slate-500 cursor-pointer">Skip for now</button>
          <div className="flex gap-2">
            {step > 0 && <button type="button" disabled={busy} onClick={() => setStep(step - 1)} className="px-4 py-2 border border-slate-200 rounded font-medium cursor-pointer">Back</button>}
            {step < STEPS.length - 1 ? (
              <button type="button" onClick={() => setStep(step + 1)} className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded cursor-pointer">Next</button>
            ) : (
              <button type="button" disabled={busy} onClick={finish} className="px-4 py-2 bg-indigo-800 disabled:opacity-60 text-white font-semibold rounded cursor-pointer">{busy ? 'Setting up…' : 'Finish setup'}</button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
