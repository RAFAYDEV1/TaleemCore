import React, { useState } from 'react';
import {
  LayoutDashboard,
  Users,
  UserPlus,
  BookOpen,
  CalendarCheck,
  FileSpreadsheet,
  CreditCard,
  Briefcase,
  Clock,
  Home,
  GraduationCap,
  Laptop,
  Wallet,
  Landmark,
  Library,
  Bus,
  Package,
  Megaphone,
  BarChart3,
  Settings,
  Bell,
  Search,
  LogOut,
  Menu,
  X,
  Building2,
  ShieldCheck,
  Mail,
  Lock,
  User,
  ClipboardCheck,
  UserCheck,
  Receipt,
} from 'lucide-react';
import { useErp, type ModuleId } from '../context/ErpContext';
import { ModuleTour } from './ModuleTour';
import { signInWithGoogle, signInWithEmail, signUpWithEmail, resetPassword, logOut, enterDemo, isDemoGuest } from '../lib/firebase';
import { ROLE_LABELS } from '../lib/formatters';

interface NavItem {
  id: ModuleId;
  label: string;
  permission: string;
  anyPermissions?: string[];
  icon: React.ComponentType<{ className?: string }>;
  group: 'Core' | 'Academics' | 'Finance & HR' | 'Operations' | 'Portals' | 'System';
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', permission: 'dashboard.view', icon: LayoutDashboard, group: 'Core' },
  { id: 'parent_portal', label: 'Parent Portal', permission: 'parent_portal.view', icon: Home, group: 'Portals' },
  { id: 'student_portal', label: 'Student Portal', permission: 'student_portal.view', icon: GraduationCap, group: 'Portals' },
  { id: 'teacher_portal', label: 'Teacher Portal', permission: 'academics.view', icon: UserCheck, group: 'Portals' },
  { id: 'admissions', label: 'Admissions', permission: 'admissions.view', icon: UserPlus, group: 'Core' },
  { id: 'students', label: 'Students', permission: 'students.view', icon: Users, group: 'Core' },
  { id: 'academics', label: 'Academics', permission: 'academics.view', icon: BookOpen, group: 'Academics' },
  { id: 'attendance', label: 'Attendance', permission: 'attendance.view', icon: CalendarCheck, group: 'Academics' },
  { id: 'examinations', label: 'Examinations', permission: 'exams.view', icon: FileSpreadsheet, group: 'Academics' },
  { id: 'timetable', label: 'Timetable', permission: 'timetable.view', icon: Clock, group: 'Academics' },
  { id: 'lms', label: 'LMS & Homework', permission: 'lms.view', icon: Laptop, group: 'Academics' },
  { id: 'fees', label: 'Fees & Challans', permission: 'fees.view', icon: CreditCard, group: 'Finance & HR' },
  { id: 'staff', label: 'Teachers & Staff', permission: 'staff.view', icon: Briefcase, group: 'Finance & HR' },
  { id: 'payroll', label: 'HR & Payroll', permission: 'payroll.view', icon: Wallet, group: 'Finance & HR' },
  { id: 'accounting', label: 'Accounting', permission: 'accounting.view', icon: Landmark, group: 'Finance & HR' },
  { id: 'petty_cash', label: 'Petty Cash & Expenses', permission: 'accounting.view', icon: Receipt, group: 'Finance & HR' },
  { id: 'library', label: 'Library', permission: 'library.view', icon: Library, group: 'Operations' },
  { id: 'transport', label: 'Transport', permission: 'transport.view', icon: Bus, group: 'Operations' },
  { id: 'inventory', label: 'Inventory', permission: 'inventory.view', icon: Package, group: 'Operations' },
  { id: 'communications', label: 'Comms & Mobile Hub', permission: 'communications.view', icon: Megaphone, group: 'System' },
  {
    id: 'audit_approvals',
    label: 'Audit & Approvals',
    permission: 'settings.view',
    anyPermissions: ['settings.view', 'attendance.approve', 'accounting.manage', 'admissions.manage'],
    icon: ClipboardCheck,
    group: 'System',
  },
  { id: 'reports', label: 'Reports & Exports', permission: 'reports.view', icon: BarChart3, group: 'System' },
  { id: 'settings', label: 'Settings & RBAC', permission: 'settings.view', icon: Settings, group: 'System' },
];

const ALL_DEMO_ROLES = [
  'super_admin',
  'school_admin',
  'campus_admin',
  'principal',
  'accountant',
  'teacher',
  'hr_manager',
  'librarian',
  'transport_manager',
  'parent',
  'student',
];

function mapFirebaseAuthError(err: any): string {
  const code = err?.code || '';
  if (code === 'auth/email-already-in-use') {
    return 'An account with this email already exists. Switch to Sign In or use Google Sign-In.';
  }
  if (code === 'auth/weak-password') {
    return 'Password must be at least 6 characters long.';
  }
  if (code === 'auth/invalid-email') {
    return 'Please enter a valid email address.';
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Invalid email or password. Please check your credentials and try again.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Email/password registration is not enabled in Firebase Authentication yet. Please use "Continue with Google" below or enable Email/Password in Firebase Console.';
  }
  if (code === 'auth/popup-closed-by-user') {
    return 'Google sign-in popup was closed before completing authentication.';
  }
  return err?.message || 'Authentication failed. Please try again.';
}

export const AuthScreen: React.FC = () => {
  const [authTab, setAuthTab] = useState<'signin' | 'signup'>('signin');
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authInfo, setAuthInfo] = useState<string | null>(null);

  const [loginForm, setLoginForm] = useState({ email: '', password: '' });
  const [signupForm, setSignupForm] = useState({
    fullName: '',
    email: '',
    password: '',
    confirmPassword: '',
  });

  const handleGoogleLogin = async () => {
    setSigningIn(true);
    setAuthError(null);
    setAuthInfo(null);
    try {
      await signInWithGoogle();
    } catch (err: any) {
      setAuthError(mapFirebaseAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setSigningIn(true);
    setAuthError(null);
    setAuthInfo(null);
    try {
      await signInWithEmail(loginForm.email, loginForm.password);
    } catch (err: any) {
      setAuthError(mapFirebaseAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handlePasswordReset = async () => {
    if (!loginForm.email.trim()) {
      setAuthError('Enter your email address first to receive a password reset link.');
      return;
    }
    setSigningIn(true);
    setAuthError(null);
    setAuthInfo(null);
    try {
      await resetPassword(loginForm.email);
      setAuthInfo(`Password reset link sent to ${loginForm.email.trim()}.`);
    } catch (err: any) {
      setAuthError(mapFirebaseAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleEmailSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthInfo(null);
    if (signupForm.fullName.trim().length < 2) {
      setAuthError('Please enter your full name.');
      return;
    }
    if (signupForm.password.length < 6) {
      setAuthError('Password must be at least 6 characters.');
      return;
    }
    if (signupForm.password !== signupForm.confirmPassword) {
      setAuthError('Passwords do not match.');
      return;
    }
    setSigningIn(true);
    try {
      await signUpWithEmail(signupForm.fullName.trim(), signupForm.email.trim(), signupForm.password);
    } catch (err: any) {
      setAuthError(mapFirebaseAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center p-4 py-8">
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-lg p-7 shadow-sm">
        <div className="flex items-center gap-3 mb-5">
          <div className="w-10 h-10 rounded-lg bg-indigo-800 text-white flex items-center justify-center font-display font-bold text-lg">
            TC
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">TaleemCore ERP</h1>
            <p className="text-xs text-slate-500">Multi-Campus School Operations &amp; Finance Platform</p>
          </div>
        </div>

        {/* Sign In / Sign Up Tabs */}
        <div className="grid grid-cols-2 border border-slate-200 rounded-md p-1 bg-slate-50 mb-5">
          <button
            type="button"
            onClick={() => {
              setAuthTab('signin');
              setAuthError(null);
              setAuthInfo(null);
            }}
            className={`py-2 text-xs font-semibold rounded transition-colors cursor-pointer ${
              authTab === 'signin' ? 'bg-white text-indigo-900 shadow-xs border border-slate-200' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setAuthTab('signup');
              setAuthError(null);
              setAuthInfo(null);
            }}
            className={`py-2 text-xs font-semibold rounded transition-colors cursor-pointer ${
              authTab === 'signup' ? 'bg-white text-indigo-900 shadow-xs border border-slate-200' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Create Account (Sign Up)
          </button>
        </div>

        {authError && (
          <div className="mb-4 p-3 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800 leading-relaxed">
            {authError}
          </div>
        )}
        {authInfo && (
          <div className="mb-4 p-3 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-800">
            {authInfo}
          </div>
        )}

        {authTab === 'signin' ? (
          <form onSubmit={handleEmailSignIn} className="space-y-3.5 text-xs">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Email Address</label>
              <div className="relative">
                <Mail className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="email"
                  required
                  value={loginForm.email}
                  onChange={(e) => setLoginForm({ ...loginForm, email: e.target.value })}
                  placeholder="principal@school.edu.pk"
                  className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-md focus:outline-none focus:border-indigo-700"
                />
              </div>
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-medium text-slate-700">Password</label>
                <button
                  type="button"
                  onClick={handlePasswordReset}
                  className="text-[11px] text-indigo-700 hover:underline cursor-pointer"
                >
                  Forgot password?
                </button>
              </div>
              <div className="relative">
                <Lock className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="password"
                  required
                  value={loginForm.password}
                  onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
                  placeholder="••••••••"
                  className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-md focus:outline-none focus:border-indigo-700"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={signingIn}
              className="w-full py-2.5 bg-indigo-800 hover:bg-indigo-900 disabled:opacity-60 text-white text-sm font-semibold rounded-md transition-colors cursor-pointer"
            >
              {signingIn ? 'Signing In...' : 'Sign In with Email'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleEmailSignUp} className="space-y-3 text-xs">
            <div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Full Name *</label>
                <div className="relative">
                  <User className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    required
                    value={signupForm.fullName}
                    onChange={(e) => setSignupForm({ ...signupForm, fullName: e.target.value })}
                    placeholder="Ayesha Siddiqui"
                    className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-md focus:outline-none focus:border-indigo-700"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Email Address *</label>
              <div className="relative">
                <Mail className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="email"
                  required
                  value={signupForm.email}
                  onChange={(e) => setSignupForm({ ...signupForm, email: e.target.value })}
                  placeholder="admin@yourschool.edu.pk"
                  className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-md focus:outline-none focus:border-indigo-700"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Password *</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={signupForm.password}
                  onChange={(e) => setSignupForm({ ...signupForm, password: e.target.value })}
                  placeholder="Min 6 characters"
                  className="w-full px-3 py-2 border border-slate-200 rounded-md focus:outline-none focus:border-indigo-700"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Confirm Password *</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={signupForm.confirmPassword}
                  onChange={(e) => setSignupForm({ ...signupForm, confirmPassword: e.target.value })}
                  placeholder="Re-enter password"
                  className="w-full px-3 py-2 border border-slate-200 rounded-md focus:outline-none focus:border-indigo-700"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={signingIn}
              className="w-full py-2.5 bg-indigo-800 hover:bg-indigo-900 disabled:opacity-60 text-white text-sm font-semibold rounded-md transition-colors cursor-pointer"
            >
              {signingIn ? 'Creating Account...' : 'Create Account'}
            </button>
          </form>
        )}

        <div className="relative my-5">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-slate-200" />
          </div>
          <div className="relative flex justify-center text-[11px] uppercase">
            <span className="bg-white px-2.5 text-slate-400 font-medium">Or</span>
          </div>
        </div>

        <button
          type="button"
          onClick={handleGoogleLogin}
          disabled={signingIn}
          className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 bg-white hover:bg-slate-50 border border-slate-300 disabled:opacity-60 text-slate-800 text-sm font-semibold rounded-md transition-colors cursor-pointer"
        >
          <ShieldCheck className="w-4 h-4 text-indigo-700" />
          {signingIn ? 'Verifying Credentials...' : 'Continue with Google'}
        </button>

        <button
          type="button"
          onClick={enterDemo}
          className="mt-2.5 w-full py-2.5 border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 text-sm font-semibold rounded-md cursor-pointer"
        >
          View Demo School
        </button>
        <p className="mt-2 text-[11px] text-slate-500 text-center">No account needed. Sample data, read-only.</p>
      </div>
    </div>
  );
};

export const AppShell: React.FC<{ children: React.ReactNode; onCreateSchool: () => void }> = ({ children, onCreateSchool }) => {
  const {
    bootstrap,
    activeCampusId,
    activeAcademicYearId,
    activeModule,
    setActiveModule,
    setSelectedStudentId,
    switchCampus,
    switchAcademicYear,
    switchDemoRole,
    can,
    apiFetch,
    refreshBootstrap,
  } = useErp();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');

  if (!bootstrap) return null;

  const visibleNav = NAV_ITEMS.filter((item) => !(isDemoGuest() && item.group === 'Portals')).filter((item) =>
    item.anyPermissions ? item.anyPermissions.some((p) => can(p)) : can(item.permission),
  );
  const unreadCount = bootstrap.unreadCount ?? (bootstrap.notifications || []).filter((n) => !n.isRead).length;
  const activeCampus = bootstrap.campuses.find((c) => c.id === activeCampusId);

  const handleMarkRead = async (id: string) => {
    await apiFetch(`/api/communications/notifications/${id}/read`, { method: 'PATCH' });
    await refreshBootstrap();
  };

  const handleQuickSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!globalSearch.trim()) return;
    if (can('students.view')) {
      setSelectedStudentId(null);
      setActiveModule('students');
    }
  };

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-white border-r border-slate-200 flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 no-print ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-14 px-4 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded bg-indigo-800 text-white flex items-center justify-center font-display font-bold text-sm shrink-0">
              TC
            </div>
            <div className="truncate">
              <div className="text-sm font-bold text-slate-900 truncate">
                {bootstrap.organization?.name || 'TaleemCore ERP'}
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                {activeCampus?.name || 'School Operations'}
              </div>
            </div>
          </div>
          <button onClick={() => setMobileMenuOpen(false)} className="lg:hidden p-1 text-slate-500">
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-5">
          {(['Portals', 'Core', 'Academics', 'Finance & HR', 'Operations', 'System'] as const).map((grp) => {
            const grpItems = visibleNav.filter((i) => i.group === grp);
            if (grpItems.length === 0) return null;
            return (
              <div key={grp}>
                <div className="px-2.5 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  {grp}
                </div>
                <div className="space-y-0.5">
                  {grpItems.map((item) => {
                    const Icon = item.icon;
                    const active = activeModule === item.id;
                    return (
                      <button
                        key={item.id}
                        onClick={() => {
                          setSelectedStudentId(null);
                          setActiveModule(item.id);
                          setMobileMenuOpen(false);
                          window.scrollTo(0, 0);
                        }}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-sm font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-indigo-50 text-indigo-900 font-semibold'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-indigo-800' : 'text-slate-400'}`} />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 bg-slate-50/70">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 truncate">{bootstrap.user.fullName}</div>
              <div className="text-[11px] text-slate-500 truncate">
                {ROLE_LABELS[bootstrap.user.effectiveRole] || bootstrap.user.effectiveRole}
              </div>
            </div>
            <button
              onClick={() => logOut()}
              title="Sign Out"
              className="p-1.5 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Topbar */}
        <header className="h-14 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-3 shrink-0 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:bg-slate-100 rounded"
            >
              <Menu className="w-5 h-5" />
            </button>

            <form onSubmit={handleQuickSearch} className="hidden md:flex items-center relative w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5" />
              <input
                type="text"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder="Jump to student directory..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:border-indigo-600"
              />
            </form>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {/* Campus Selector */}
            <div className="flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-slate-400 hidden sm:block" />
              <select
                value={activeCampusId}
                onChange={(e) => switchCampus(e.target.value)}
                className="text-xs font-medium bg-white border border-slate-200 rounded-md px-2.5 py-1.5 text-slate-800 focus:outline-none focus:border-indigo-600"
                aria-label="Active Campus"
              >
                {bootstrap.campuses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Academic Year Selector */}
            <select
              value={activeAcademicYearId}
              onChange={(e) => switchAcademicYear(e.target.value)}
              className="text-xs font-medium bg-white border border-slate-200 rounded-md px-2.5 py-1.5 text-slate-800 font-mono tabular-nums focus:outline-none focus:border-indigo-600"
              aria-label="Academic Year"
            >
              {bootstrap.academicYears.map((y) => (
                <option key={y.id} value={y.id}>
                  AY {y.name} {y.isArchived ? '(Archived)' : ''}
                </option>
              ))}
            </select>

            {bootstrap.organization?.isDemo && (
              <button onClick={isDemoGuest() ? () => logOut() : onCreateSchool} className="text-xs font-semibold bg-indigo-800 text-white rounded-md px-3 py-1.5 cursor-pointer whitespace-nowrap">
                {isDemoGuest() ? 'Exit demo' : 'Create your school'}
              </button>
            )}

            {/* Demo Role Switcher (signed-in demo accounts only; guests are read-only) */}
            {bootstrap.organization?.isDemo && !isDemoGuest() && (
              <div className="hidden xl:flex items-center gap-1.5 pl-2 border-l border-slate-200">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-indigo-800">Demo Role:</span>
                <select
                  value={bootstrap.user.effectiveRole}
                  onChange={(e) => switchDemoRole(e.target.value)}
                  className="text-xs font-semibold bg-indigo-50 border border-indigo-200 text-indigo-900 rounded-md px-2 py-1.5 focus:outline-none"
                >
                  {ALL_DEMO_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r] || r}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Notifications */}
            <div className="relative">
              <button
                onClick={() => setNotifOpen((o) => !o)}
                className="relative p-2 text-slate-600 hover:bg-slate-100 rounded-md cursor-pointer"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute top-1 right-1 w-2 h-2 bg-rose-600 rounded-sm" />
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-white border border-slate-200 rounded-lg shadow-lg z-50">
                  <div className="px-3.5 py-2.5 border-b border-slate-100 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900">School Alerts ({unreadCount} unread)</span>
                    <button onClick={() => setNotifOpen(false)} className="text-xs text-slate-400 hover:text-slate-700">
                      Close
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                    {(bootstrap.notifications || []).map((n) => (
                      <div key={n.id} className={`p-3 text-xs ${n.isRead ? 'bg-white' : 'bg-indigo-50/40'}`}>
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-semibold text-slate-900">{n.title}</span>
                          {!n.isRead && (
                            <button
                              onClick={() => handleMarkRead(n.id)}
                              className="text-[11px] text-indigo-700 hover:underline shrink-0"
                            >
                              Mark read
                            </button>
                          )}
                        </div>
                        <p className="text-slate-600 mt-1">{n.message}</p>
                        <div className="text-[10px] text-slate-400 mt-1 font-mono">
                          {n.channel.toUpperCase()} · {n.deliveryStatus}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Mobile/Tablet Demo Role Bar */}
        {bootstrap.organization?.isDemo && !isDemoGuest() && (
          <div className="xl:hidden bg-indigo-50/70 border-b border-indigo-200 px-4 py-2 flex items-center justify-between gap-2 no-print">
            <span className="text-xs font-semibold text-indigo-900">Demo Sandbox Role View</span>
            <select
              value={bootstrap.user.effectiveRole}
              onChange={(e) => switchDemoRole(e.target.value)}
              className="text-xs font-semibold bg-white border border-indigo-200 text-indigo-900 rounded px-2 py-1"
            >
              {ALL_DEMO_ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r] || r}
                </option>
              ))}
            </select>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">{children}</main>
        {!isDemoGuest() && !bootstrap.organization?.isDemo && <ModuleTour modules={visibleNav} />}
      </div>
    </div>
  );
};
