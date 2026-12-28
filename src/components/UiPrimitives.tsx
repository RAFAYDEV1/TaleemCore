import React from 'react';
import { X, AlertCircle, CheckCircle2, Info, Printer } from 'lucide-react';
import { useErp } from '../context/ErpContext';

export const StatusLabel: React.FC<{ status: string }> = ({ status }) => {
  const s = status.toLowerCase();
  let cls = 'text-slate-600 bg-slate-100 border-slate-200';
  if (['active', 'paid', 'approved', 'present', 'published', 'verified', 'disbursed', 'completed', 'delivered'].includes(s)) {
    cls = 'text-emerald-800 bg-emerald-50 border-emerald-200';
  } else if (['partial', 'pending', 'under_review', 'marks_entry', 'late', 'in_progress', 'issued', 'pending_configuration', 'pending_gateway_confirmation'].includes(s)) {
    cls = 'text-amber-800 bg-amber-50 border-amber-200';
  } else if (['overdue', 'absent', 'rejected', 'withdrawn', 'failed', 'unpaid', 'left', 'reversed'].includes(s)) {
    cls = 'text-rose-800 bg-rose-50 border-rose-200';
  } else if (['new', 'draft', 'scheduled', 'enrolled', 'promoted', 'dispatched', 'sandbox_dispatched'].includes(s)) {
    cls = 'text-indigo-800 bg-indigo-50 border-indigo-200';
  }
  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-xs font-medium border rounded ${cls}`}>
      {status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
    </span>
  );
};

export const PageHeader: React.FC<{
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}> = ({ title, subtitle, actions }) => (
  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-200 mb-6 no-print">
    <div>
      <h1 className="text-xl sm:text-2xl font-bold text-slate-900">{title}</h1>
      {subtitle && <p className="text-sm text-slate-500 mt-0.5">{subtitle}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </div>
);

export const KpiCard: React.FC<{
  label: string;
  value: string | number;
  hint?: string;
  icon?: React.ReactNode;
}> = ({ label, value, hint, icon }) => (
  <div className="bg-white border border-slate-200 rounded-lg p-4">
    <div className="flex items-start justify-between gap-2">
      <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">{label}</span>
      {icon && <span className="text-indigo-700">{icon}</span>}
    </div>
    <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums font-mono">{value}</div>
    {hint && <div className="mt-1 text-xs text-slate-500">{hint}</div>}
  </div>
);

export const EmptyState: React.FC<{
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ title, description, action }) => (
  <div className="bg-white border border-slate-200 rounded-lg p-10 text-center">
    <p className="text-base font-semibold text-slate-900">{title}</p>
    <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">{description}</p>
    {action && <div className="mt-4">{action}</div>}
  </div>
);

export const Modal: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  wide?: boolean;
}> = ({ open, onClose, title, children, wide }) => {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 overflow-y-auto no-print">
      <div className={`bg-white border border-slate-200 rounded-lg w-full ${wide ? 'max-w-3xl' : 'max-w-lg'} shadow-xl my-8`}>
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
          <h3 className="text-base font-semibold text-slate-900">{title}</h3>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700 rounded">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 max-h-[80vh] overflow-y-auto">{children}</div>
      </div>
    </div>
  );
};

export const PrintSheetModal: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  extraActions?: React.ReactNode;
  children: React.ReactNode;
}> = ({ open, onClose, title, extraActions, children }) => {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-3xl shadow-2xl my-6 print-only-sheet">
        <div className="flex items-center justify-between px-5 py-3 border-b border-slate-200 no-print">
          <h3 className="text-base font-semibold text-slate-900">{title}</h3>
          <div className="flex items-center gap-2">
            {extraActions}
            <button
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-indigo-800 text-white rounded hover:bg-indigo-900 cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Document
            </button>
            <button onClick={onClose} className="p-1 text-slate-500 hover:text-slate-800 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="p-6">{children}</div>
      </div>
    </div>
  );
};

export const ToastContainer: React.FC = () => {
  const { toasts, dismissToast } = useErp();
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 max-w-sm no-print">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`flex items-start gap-2.5 px-4 py-3 rounded-lg border shadow-md bg-white text-sm ${
            t.type === 'error'
              ? 'border-rose-300 text-rose-900'
              : t.type === 'info'
                ? 'border-indigo-300 text-indigo-900'
                : 'border-emerald-300 text-emerald-900'
          }`}
        >
          {t.type === 'error' ? (
            <AlertCircle className="w-4 h-4 mt-0.5 text-rose-600 shrink-0" />
          ) : t.type === 'info' ? (
            <Info className="w-4 h-4 mt-0.5 text-indigo-600 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 mt-0.5 text-emerald-600 shrink-0" />
          )}
          <span className="flex-1">{t.message}</span>
          <button onClick={() => dismissToast(t.id)} className="text-slate-400 hover:text-slate-700">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};
