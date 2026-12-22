import React, { lazy, Suspense } from 'react';
import { ErpProvider, useErp } from './context/ErpContext';
import { AppShell, AuthScreen } from './components/AppShell';
import { logOut, refreshEmailVerified, resendVerificationEmail } from './lib/firebase';
import { SchoolSetup } from './components/SchoolSetup';
import { ToastContainer } from './components/UiPrimitives';
const DashboardModule = lazy(() => import('./modules/DashboardModule').then((m) => ({ default: m.DashboardModule })));
const AdmissionsModule = lazy(() => import('./modules/AdmissionsModule').then((m) => ({ default: m.AdmissionsModule })));
const StudentsModule = lazy(() => import('./modules/StudentsModule').then((m) => ({ default: m.StudentsModule })));
const AcademicsModule = lazy(() => import('./modules/AcademicsModule').then((m) => ({ default: m.AcademicsModule })));
const AttendanceModule = lazy(() => import('./modules/AttendanceModule').then((m) => ({ default: m.AttendanceModule })));
const ExaminationsModule = lazy(() => import('./modules/ExaminationsModule').then((m) => ({ default: m.ExaminationsModule })));
const FeesModule = lazy(() => import('./modules/FeesModule').then((m) => ({ default: m.FeesModule })));
const TimetableModule = lazy(() => import('./modules/FinanceHrTimetableModule').then((m) => ({ default: m.TimetableModule })));
const StaffModule = lazy(() => import('./modules/FinanceHrTimetableModule').then((m) => ({ default: m.StaffModule })));
const PayrollModule = lazy(() => import('./modules/FinanceHrTimetableModule').then((m) => ({ default: m.PayrollModule })));
const AccountingModule = lazy(() => import('./modules/FinanceHrTimetableModule').then((m) => ({ default: m.AccountingModule })));
const LmsModule = lazy(() => import('./modules/LmsOperationsModule').then((m) => ({ default: m.LmsModule })));
const LibraryModule = lazy(() => import('./modules/LmsOperationsModule').then((m) => ({ default: m.LibraryModule })));
const TransportModule = lazy(() => import('./modules/LmsOperationsModule').then((m) => ({ default: m.TransportModule })));
const InventoryModule = lazy(() => import('./modules/LmsOperationsModule').then((m) => ({ default: m.InventoryModule })));
const ParentPortalModule = lazy(() => import('./modules/PortalsCommsSettingsModule').then((m) => ({ default: m.ParentPortalModule })));
const StudentPortalModule = lazy(() => import('./modules/PortalsCommsSettingsModule').then((m) => ({ default: m.StudentPortalModule })));
const TeacherPortalModule = lazy(() => import('./modules/PortalsCommsSettingsModule').then((m) => ({ default: m.TeacherPortalModule })));
const CommunicationsModule = lazy(() => import('./modules/PortalsCommsSettingsModule').then((m) => ({ default: m.CommunicationsModule })));
const ReportsModule = lazy(() => import('./modules/PortalsCommsSettingsModule').then((m) => ({ default: m.ReportsModule })));
const SettingsModule = lazy(() => import('./modules/PortalsCommsSettingsModule').then((m) => ({ default: m.SettingsModule })));
const AuditApprovalModule = lazy(() => import('./modules/AuditApprovalModule').then((m) => ({ default: m.AuditApprovalModule })));
const PettyCashExpensesModule = lazy(() => import('./modules/PettyCashExpensesModule').then((m) => ({ default: m.PettyCashExpensesModule })));

const VerifyEmailCard: React.FC<{ email: string | null; onContinue: () => void }> = ({ email, onContinue }) => {
  const [msg, setMsg] = React.useState('');
  const check = async () => {
    try {
      if (await refreshEmailVerified()) onContinue();
      else setMsg('Firebase still shows this email as unverified. Open the link from the email, then try again.');
    } catch (e: any) {
      setMsg(e?.message || 'Could not check verification.');
    }
  };
  const resend = async () => {
    try {
      await resendVerificationEmail();
      setMsg('Verification email sent. Check your inbox and spam folder.');
    } catch (e: any) {
      setMsg(e?.code === 'auth/too-many-requests' ? 'Too many attempts. Wait a few minutes and try again.' : e?.message || 'Could not send the email.');
    }
  };
  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-lg p-6 max-w-md space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Verify your email</h2>
        <p className="text-xs text-slate-600">
          We sent a verification link to <b>{email}</b>. Open it, then come back and press Continue.
        </p>
        {msg && <p className="text-xs text-indigo-800">{msg}</p>}
        <div className="flex gap-2 flex-wrap">
          <button onClick={check} className="px-4 py-2 bg-indigo-800 text-white text-xs font-semibold rounded cursor-pointer">I've verified, continue</button>
          <button onClick={resend} className="px-4 py-2 border border-slate-300 text-xs font-semibold rounded cursor-pointer">Resend email</button>
          <button onClick={() => logOut()} className="px-4 py-2 text-xs text-slate-500 cursor-pointer">Sign out</button>
        </div>
      </div>
    </div>
  );
};

const ErpWorkspace: React.FC = () => {
  const { authReady, firebaseUser, loading, error, bootstrap, activeModule, refreshBootstrap } = useErp();
  const [creatingSchool, setCreatingSchool] = React.useState(false);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-500">
        Initializing authentication...
      </div>
    );
  }

  if (!firebaseUser) {
    return <AuthScreen />;
  }

  if (creatingSchool) {
    return <SchoolSetup onCancel={() => setCreatingSchool(false)} />;
  }

  if (!bootstrap && !error) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="bg-white border border-slate-200 rounded-lg p-6 text-center max-w-sm">
          <div className="text-sm font-semibold text-slate-900">Loading your school</div>
          <p className="text-xs text-slate-500 mt-1">Preparing multi-campus workspace and permissions...</p>
        </div>
      </div>
    );
  }

  if (error && !bootstrap && /verify your email/i.test(error)) {
    return <VerifyEmailCard email={firebaseUser.email} onContinue={() => refreshBootstrap()} />;
  }

  if (error && !bootstrap && /no school is linked/i.test(error)) {
    return <SchoolSetup />;
  }

  if (error && !bootstrap) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="bg-white border border-rose-200 rounded-lg p-6 max-w-md space-y-3">
          <h2 className="text-base font-semibold text-rose-900">Workspace Initialization Error</h2>
          <p className="text-xs text-slate-600">{error}</p>
          <button
            onClick={() => refreshBootstrap()}
            className="px-4 py-2 bg-indigo-800 text-white text-xs font-semibold rounded cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  const renderActiveModule = () => {
    switch (activeModule) {
      case 'dashboard':
        return <DashboardModule />;
      case 'admissions':
        return <AdmissionsModule />;
      case 'students':
        return <StudentsModule />;
      case 'academics':
        return <AcademicsModule />;
      case 'attendance':
        return <AttendanceModule />;
      case 'examinations':
        return <ExaminationsModule />;
      case 'fees':
        return <FeesModule />;
      case 'timetable':
        return <TimetableModule />;
      case 'staff':
        return <StaffModule />;
      case 'payroll':
        return <PayrollModule />;
      case 'accounting':
        return <AccountingModule />;
      case 'petty_cash':
        return <PettyCashExpensesModule />;
      case 'lms':
        return <LmsModule />;
      case 'library':
        return <LibraryModule />;
      case 'transport':
        return <TransportModule />;
      case 'inventory':
        return <InventoryModule />;
      case 'parent_portal':
        return <ParentPortalModule />;
      case 'student_portal':
        return <StudentPortalModule />;
      case 'teacher_portal':
        return <TeacherPortalModule />;
      case 'communications':
        return <CommunicationsModule />;
      case 'audit_approvals':
        return <AuditApprovalModule />;
      case 'reports':
        return <ReportsModule />;
      case 'settings':
        return <SettingsModule />;
      default:
        return <DashboardModule />;
    }
  };

  return (
    <AppShell onCreateSchool={() => setCreatingSchool(true)}>
      <Suspense fallback={<div className="p-8 text-sm text-slate-500">Loading…</div>}>{renderActiveModule()}</Suspense>
      <ToastContainer />
    </AppShell>
  );
};

export default function App() {
  return (
    <ErpProvider>
      <ErpWorkspace />
    </ErpProvider>
  );
}
