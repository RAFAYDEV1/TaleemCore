import React, { useState } from 'react';
import { authFetch, logOut } from '../lib/firebase';
import { capitalizeWords, cleanPhone, PHONE_PATTERN } from '../lib/schoolForm';

/** Dialog for a verified user with no school yet, and for demo accounts that want their own. */
export const SchoolSetup: React.FC<{ onCancel?: () => void }> = ({ onCancel }) => {
  const [form, setForm] = useState({ schoolName: '', campusName: 'Main Campus', city: 'Lahore', phone: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await authFetch('/api/session/onboard', { method: 'POST', body: JSON.stringify(form) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Setup failed.');
      window.location.reload(); // campus and year ids from the old school must not survive
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  };

  const field = (key: keyof typeof form, label: string, required = false) => (
    <label className="block text-xs font-medium text-slate-700">
      {label}
      <input
        value={form[key]}
        required={required}
        minLength={required ? 3 : undefined}
        maxLength={key === 'phone' ? undefined : 120}
        {...(key === 'phone' && { type: 'tel', inputMode: 'tel' as const, pattern: PHONE_PATTERN, title: 'For example 03001234567 or +923001234567', placeholder: '03001234567' })}
        onChange={(e) => setForm({ ...form, [key]: (key === 'phone' ? cleanPhone : capitalizeWords)(e.target.value) })}
        className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-md"
      />
    </label>
  );

  return (
    <div role="dialog" aria-modal="true" aria-label="Create your school" className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/50 flex items-center justify-center p-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="w-full max-w-md bg-white border border-slate-200 rounded-lg p-6 shadow-xl space-y-3"
      >
        <h2 className="text-base font-semibold text-slate-900">Create your school</h2>
        <p className="text-xs text-slate-600">You will be its admin. It starts empty and only people you invite can see it.</p>
        {error && <p className="text-xs text-rose-800" role="alert">{error}</p>}
        {field('schoolName', 'School name *', true)}
        {field('campusName', 'Main campus name')}
        {field('city', 'City')}
        {field('phone', 'Phone (optional)')}
        <button disabled={busy} className="w-full py-2.5 bg-indigo-800 disabled:opacity-60 text-white text-sm font-semibold rounded-md cursor-pointer">
          {busy ? 'Setting up...' : 'Create school'}
        </button>
        <button type="button" onClick={() => (onCancel ? onCancel() : logOut())} className="text-xs text-slate-500 cursor-pointer">
          {onCancel ? 'Not now' : 'Sign out'}
        </button>
      </form>
    </div>
  );
};
