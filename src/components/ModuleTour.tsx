import React, { useEffect, useState } from 'react';
import { useErp, type ModuleId } from '../context/ErpContext';

// Worded for readers too: many roles can open a module but not change anything in it.
const GUIDE: Record<ModuleId, string> = {
  dashboard: 'Your starting page: today’s key numbers for attendance, fees and admissions.',
  parent_portal: 'Follow your children: attendance, fee challans, report cards and homework.',
  student_portal: 'Your attendance, timetable, homework, quizzes, results and fees.',
  teacher_portal: 'Your classes and timetable. Mark attendance and check homework from here.',
  admissions: 'Record an inquiry or application, check documents, then enroll the approved applicant.',
  students: 'Find a student and open the profile. Admit one directly or import many from a CSV file.',
  academics: 'Classes, sections, subjects, syllabus progress, teacher assignments and the school calendar.',
  attendance: 'Pick a class and section for the daily roll-call. Leave and correction requests are here too.',
  examinations: 'Create an exam, schedule its papers, enter marks, then publish report cards.',
  timetable: 'Set periods and rooms first, then place lessons. Clashes are refused.',
  lms: 'Assign homework, share study material, set quizzes and grade what students submit.',
  fees: 'Set fee structures, generate monthly challans, collect payments and print receipts.',
  staff: 'Add teachers and staff. Teachers get a sign-in, listed under Settings, Users.',
  payroll: 'Run the monthly payroll, approve it, pay it and print payslips.',
  accounting: 'Cash and bank balances, vendors, expenses and the ledger of every transaction.',
  petty_cash: 'Record small day-to-day expenses and follow the running balance.',
  library: 'Catalog books, issue them to students or staff and track returns and fines.',
  transport: 'Add bus routes with their stops and drivers, then assign students to them.',
  inventory: 'Track stock and assets, record movements and raise purchase orders.',
  communications: 'Post announcements and send SMS alerts to parents and staff.',
  audit_approvals: 'Approve or reject waiting requests and review who changed what.',
  reports: 'Open financial, attendance, payroll and defaulter summaries, and export them.',
  settings: 'School details, rules, users and their roles. Start by adding your users.',
};

/** First login, any role: walks through each module the person can open. */
export const ModuleTour: React.FC<{ modules: Array<{ id: ModuleId; label: string }> }> = ({ modules }) => {
  const { bootstrap, setActiveModule, setSelectedStudentId } = useErp();
  // shortcut: remembered per browser, so another device shows it once more; store on the profile if that matters.
  const key = `tc-tour:${bootstrap!.user.profileId}`;
  const [step, setStep] = useState(() => localStorage.getItem(key) === 'done' ? -1 : Number(localStorage.getItem(key)) || 0);
  const current = step >= 0 ? modules[step] : undefined;

  useEffect(() => {
    if (!current) return;
    setSelectedStudentId(null);
    setActiveModule(current.id);
    window.scrollTo(0, 0);
    // Only a change of step moves the page: the person stays free to click elsewhere meanwhile.
  }, [current?.id]);

  if (!current) return null;

  const go = (next: number) => {
    const done = next >= modules.length;
    localStorage.setItem(key, done ? 'done' : String(next));
    setStep(done ? -1 : next);
  };
  const last = step === modules.length - 1;

  // Not a blocking dialog, so the module can be tried while its step is open.
  return (
    <aside aria-label="Setup guide" className="fixed bottom-4 right-4 left-4 sm:left-auto sm:w-96 z-40 bg-white border border-slate-200 rounded-lg shadow-xl p-4 space-y-3 no-print">
      <div aria-live="polite" className="space-y-1">
        <p className="text-[11px] text-slate-500">Guide · step {step + 1} of {modules.length}</p>
        <h2 className="text-sm font-semibold text-slate-900">{current.label}</h2>
        <p className="text-xs text-slate-600">{GUIDE[current.id]}</p>
      </div>
      <div className="flex items-center justify-between gap-2 text-xs">
        <button type="button" onClick={() => go(modules.length)} className="text-slate-500 cursor-pointer">Skip all</button>
        <div className="flex gap-2">
          {step > 0 && <button type="button" onClick={() => go(step - 1)} className="px-3 py-1.5 border border-slate-200 rounded font-medium cursor-pointer">Back</button>}
          {!last && <button type="button" onClick={() => go(step + 1)} className="px-3 py-1.5 border border-slate-200 rounded font-medium cursor-pointer">Skip step</button>}
          <button type="button" onClick={() => go(step + 1)} className="px-3 py-1.5 bg-indigo-800 text-white font-semibold rounded cursor-pointer">{last ? 'Finish' : 'Next'}</button>
        </div>
      </div>
    </aside>
  );
};
