import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, authFetch, signUpWithEmail } from '../lib/firebase';

export type ModuleId =
  | 'dashboard'
  | 'students'
  | 'admissions'
  | 'academics'
  | 'attendance'
  | 'examinations'
  | 'fees'
  | 'staff'
  | 'timetable'
  | 'parent_portal'
  | 'student_portal'
  | 'teacher_portal'
  | 'lms'
  | 'payroll'
  | 'accounting'
  | 'petty_cash'
  | 'library'
  | 'transport'
  | 'inventory'
  | 'communications'
  | 'reports'
  | 'audit_approvals'
  | 'settings';

export interface BootstrapData {
  user: {
    profileId: string;
    email: string;
    fullName: string;
    avatarUrl: string | null;
    effectiveRole: string;
    permissions: string[];
    orgWideAccess: boolean;
    activeCampusId: string;
    activeAcademicYearId: string;
    linkedEmployeeId: string | null;
    linkedStudentId: string | null;
    linkedStudentIds: string[];
  };
  organization: any;
  campuses: any[];
  academicYears: any[];
  classes: any[];
  sections: any[];
  subjects: any[];
  roles: any[];
  notifications: any[];
}

interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
}

interface ErpContextValue {
  firebaseUser: User | null;
  authReady: boolean;
  loading: boolean;
  error: string | null;
  bootstrap: BootstrapData | null;
  activeCampusId: string;
  activeAcademicYearId: string;
  activeModule: ModuleId;
  setActiveModule: (m: ModuleId) => void;
  selectedStudentId: string | null;
  setSelectedStudentId: (id: string | null) => void;
  apiFetch: <T = any>(path: string, init?: RequestInit) => Promise<T>;
  refreshBootstrap: () => Promise<void>;
  switchCampus: (campusId: string) => Promise<void>;
  switchAcademicYear: (yearId: string) => void;
  switchDemoRole: (roleCode: string) => Promise<void>;
  can: (permission: string) => boolean;
  notify: (message: string, type?: 'success' | 'error' | 'info') => void;
  toasts: ToastItem[];
  dismissToast: (id: string) => void;
  registerAccount: (payload: {
    fullName: string;
    email: string;
    password: string;
    phone?: string;
    workspaceMode: 'demo' | 'new_school';
    demoRole?: string;
    schoolName?: string;
    campusName?: string;
    city?: string;
  }) => Promise<void>;
}

const ErpContext = createContext<ErpContextValue | null>(null);

export const ErpProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [activeCampusId, setActiveCampusId] = useState('');
  const [activeAcademicYearId, setActiveAcademicYearId] = useState('');
  const [activeModule, setActiveModule] = useState<ModuleId>('dashboard');
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const skipAutoBootstrapRef = useRef(false);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback(
    (message: string, type: 'success' | 'error' | 'info' = 'success') => {
      const id = `${Date.now()}-${Math.random()}`;
      setToasts((prev) => [...prev, { id, type, message }]);
      setTimeout(() => dismissToast(id), 4500);
    },
    [dismissToast],
  );

  const apiFetch = useCallback(
    async <T = any,>(path: string, init: RequestInit = {}): Promise<T> => {
      const headers = new Headers(init.headers);
      if (activeCampusId) headers.set('x-campus-id', activeCampusId);
      if (activeAcademicYearId) headers.set('x-academic-year-id', activeAcademicYearId);
      const res = await authFetch(path, { ...init, headers });
      const contentType = res.headers.get('content-type') || '';
      if (!res.ok) {
        let msg = `Request failed (${res.status})`;
        if (contentType.includes('application/json')) {
          const data = await res.json();
          if (data?.error) msg = data.error;
        }
        throw new Error(msg);
      }
      if (contentType.includes('application/json')) {
        return res.json();
      }
      return (await res.text()) as unknown as T;
    },
    [activeCampusId, activeAcademicYearId],
  );

  const loadBootstrap = useCallback(async () => {
    if (!auth.currentUser) return;
    setLoading(true);
    setError(null);
    try {
      const headers = new Headers();
      if (activeCampusId) headers.set('x-campus-id', activeCampusId);
      if (activeAcademicYearId) headers.set('x-academic-year-id', activeAcademicYearId);
      const res = await authFetch('/api/session/bootstrap', { headers });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'Failed to initialize school workspace.');
      }
      const data: BootstrapData = await res.json();
      setBootstrap(data);
      setActiveCampusId((prev) =>
        prev && data.campuses.some((c) => c.id === prev) ? prev : data.user.activeCampusId,
      );
      setActiveAcademicYearId((prev) =>
        prev && data.academicYears.some((y) => y.id === prev) ? prev : data.user.activeAcademicYearId,
      );

      if (data.user.effectiveRole === 'parent') {
        setActiveModule('parent_portal');
      } else if (data.user.effectiveRole === 'student') {
        setActiveModule('student_portal');
      } else if (data.user.effectiveRole === 'teacher') {
        setActiveModule('teacher_portal');
      } else if (activeModule === 'parent_portal' || activeModule === 'student_portal' || activeModule === 'teacher_portal') {
        setActiveModule('dashboard');
      }
    } catch (err: any) {
      setError(err.message || 'Unable to connect to school workspace.');
    } finally {
      setLoading(false);
    }
  }, [activeCampusId, activeAcademicYearId, activeModule]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setFirebaseUser(u);
      setAuthReady(true);
      if (!u) {
        setBootstrap(null);
        setActiveCampusId('');
        setActiveAcademicYearId('');
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (firebaseUser && !skipAutoBootstrapRef.current) {
      loadBootstrap();
    }
  }, [firebaseUser]);

  const registerAccount = useCallback(
    async (payload: {
      fullName: string;
      email: string;
      password: string;
      phone?: string;
      workspaceMode: 'demo' | 'new_school';
      demoRole?: string;
      schoolName?: string;
      campusName?: string;
      city?: string;
    }) => {
      skipAutoBootstrapRef.current = true;
      try {
        await signUpWithEmail(payload.fullName, payload.email, payload.password);
        const regRes = await authFetch('/api/session/register', {
          method: 'POST',
          body: JSON.stringify({
            fullName: payload.fullName,
            phone: payload.phone,
            workspaceMode: payload.workspaceMode,
            demoRole: payload.demoRole,
            schoolName: payload.schoolName,
            campusName: payload.campusName,
            city: payload.city,
          }),
        });
        if (!regRes.ok) {
          const errBody = await regRes.json().catch(() => ({}));
          throw new Error(errBody.error || 'Account created, but workspace setup failed.');
        }
        await loadBootstrap();
      } finally {
        skipAutoBootstrapRef.current = false;
      }
    },
    [loadBootstrap],
  );

  const switchCampus = useCallback(
    async (campusId: string) => {
      setActiveCampusId(campusId);
      try {
        await authFetch('/api/session/switch-campus', {
          method: 'POST',
          body: JSON.stringify({ campusId }),
        });
        await loadBootstrap();
        notify('Switched active campus.', 'info');
      } catch (err: any) {
        notify(err.message, 'error');
      }
    },
    [loadBootstrap, notify],
  );

  const switchAcademicYear = useCallback((yearId: string) => {
    setActiveAcademicYearId(yearId);
  }, []);

  const switchDemoRole = useCallback(
    async (roleCode: string) => {
      try {
        const res = await authFetch('/api/session/switch-demo-role', {
          method: 'POST',
          body: JSON.stringify({ roleCode }),
        });
        if (!res.ok) {
          const b = await res.json().catch(() => ({}));
          throw new Error(b.error || 'Role switch failed');
        }
        const headers = new Headers();
        if (activeCampusId) headers.set('x-campus-id', activeCampusId);
        const bootRes = await authFetch('/api/session/bootstrap', { headers });
        const data: BootstrapData = await bootRes.json();
        setBootstrap(data);
        if (roleCode === 'parent') setActiveModule('parent_portal');
        else if (roleCode === 'student') setActiveModule('student_portal');
        else if (roleCode === 'teacher') setActiveModule('teacher_portal');
        else setActiveModule('dashboard');
        notify(`Switched demo view to ${roleCode.replace('_', ' ')}`, 'info');
      } catch (err: any) {
        notify(err.message, 'error');
      }
    },
    [activeCampusId, notify],
  );

  const can = useCallback(
    (permission: string): boolean => {
      const perms = bootstrap?.user.permissions || [];
      if (perms.includes('*')) return true;
      if (perms.includes(permission)) return true;
      const [mod] = permission.split('.');
      return perms.includes(`${mod}.*`);
    },
    [bootstrap],
  );

  return (
    <ErpContext.Provider
      value={{
        firebaseUser,
        authReady,
        loading,
        error,
        bootstrap,
        activeCampusId,
        activeAcademicYearId,
        activeModule,
        setActiveModule,
        selectedStudentId,
        setSelectedStudentId,
        apiFetch,
        refreshBootstrap: loadBootstrap,
        switchCampus,
        switchAcademicYear,
        switchDemoRole,
        can,
        notify,
        toasts,
        dismissToast,
        registerAccount,
      }}
    >
      {children}
    </ErpContext.Provider>
  );
};

export function useErp(): ErpContextValue {
  const ctx = useContext(ErpContext);
  if (!ctx) throw new Error('useErp must be used inside ErpProvider');
  return ctx;
}
