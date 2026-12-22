import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, authFetch, isDemoGuest } from '../lib/firebase';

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
    mustChangePassword?: boolean;
  };
  organization: any;
  campuses: any[];
  academicYears: any[];
  classes: any[];
  sections: any[];
  subjects: any[];
  roles: any[];
  notifications: any[];
  unreadCount?: number;
}

const landingModule = (role: string): ModuleId =>
  role === 'parent' || role === 'student' || role === 'teacher' ? `${role}_portal` : 'dashboard';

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
  const loadedRole = useRef<string | null>(null);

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
        throw Object.assign(new Error(msg), { status: res.status });
      }
      if (contentType.includes('application/json')) {
        return res.json();
      }
      return (await res.text()) as unknown as T;
    },
    [activeCampusId, activeAcademicYearId],
  );

  const loadBootstrap = useCallback(async () => {
    if (!auth.currentUser && !isDemoGuest()) return;
    setLoading(true);
    setError(null);
    try {
      const headers = new Headers();
      if (activeCampusId) headers.set('x-campus-id', activeCampusId);
      if (activeAcademicYearId) headers.set('x-academic-year-id', activeAcademicYearId);
      let res = await authFetch('/api/session/bootstrap', { headers });
      // The remembered campus may no longer be allowed: let the server pick one.
      if (res.status === 403 && activeCampusId) res = await authFetch('/api/session/bootstrap');
      if (!auth.currentUser && !isDemoGuest()) return; // signed out while loading
      if (!res.ok) {
        if (res.status === 403) {
          // Access was taken away: leave the workspace instead of keeping old data on screen.
          setBootstrap(null);
          loadedRole.current = null;
        }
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

      // A refresh must not move the user off the screen they are on.
      if (loadedRole.current !== data.user.effectiveRole) {
        loadedRole.current = data.user.effectiveRole;
        setActiveModule(landingModule(data.user.effectiveRole));
      }
    } catch (err: any) {
      setError(err.message || 'Unable to connect to school workspace.');
    } finally {
      setLoading(false);
    }
  }, [activeCampusId, activeAcademicYearId]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setFirebaseUser(u);
      setAuthReady(true);
      if (!u) {
        setBootstrap(null);
        setActiveCampusId('');
        setActiveAcademicYearId('');
        setActiveModule('dashboard');
        setSelectedStudentId(null);
        loadedRole.current = null;
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (authReady && (firebaseUser || isDemoGuest())) {
      loadBootstrap();
    }
  }, [authReady, firebaseUser]);

  // Pick up changes made by other users or in the mobile app when this tab is opened again.
  useEffect(() => {
    if (!bootstrap) return;
    window.addEventListener('focus', loadBootstrap);
    return () => window.removeEventListener('focus', loadBootstrap);
  }, [bootstrap, loadBootstrap]);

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
        loadedRole.current = data.user.effectiveRole;
        setActiveModule(landingModule(roleCode));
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
