import React, { useState } from 'react';
import { authFetch, logOut } from '../lib/firebase';

/** Shown to a verified user with no school yet, and to demo users who want their own. */
export const SchoolSetup: React.FC<{ onCancel?: () => void }> = ({ onCancel }) => {
  const [form, setForm] = useState({ schoolName: '', campusName: 'Main Campus', city: 'Lahore', phone: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (mode: 'new_school' | 'demo') => {
    setBusy(true);
    setError('');
    try {
      const res = await authFetch('/api/session/onboard', { method: 'POST', body: JSON.stringify({ mode, ...form }) });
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
        maxLength={120}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-md"
      />
    </label>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit('new_school');
        }}
        className="w-full max-w-md bg-white border border-slate-200 rounded-lg p-6 space-y-3"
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
        <div className="flex justify-between text-xs">
          {onCancel ? (
            <button type="button" onClick={onCancel} className="text-slate-500 cursor-pointer">Back</button>
          ) : (
            <>
              <button type="button" disabled={busy} onClick={() => submit('demo')} className="text-indigo-800 cursor-pointer">
                Explore the demo school instead
              </button>
              <button type="button" onClick={() => logOut()} className="text-slate-500 cursor-pointer">Sign out</button>
            </>
          )}
        </div>
      </form>
    </div>
  );
};
