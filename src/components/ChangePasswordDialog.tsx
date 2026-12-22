import React, { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { updatePassword } from 'firebase/auth';
import { auth, logOut } from '../lib/firebase';

export const ChangePasswordDialog: React.FC<{ onDone: () => Promise<void> }> = ({ onDone }) => {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirm) return setMsg('The two passwords do not match.');
    setBusy(true);
    setMsg('');
    try {
      await updatePassword(auth.currentUser!, password);
      await auth.currentUser!.getIdToken(true);
      await onDone();
    } catch (err: any) {
      setMsg(err?.code === 'auth/requires-recent-login' ? 'Please sign out, sign in again, then change it.' : err?.message || 'Could not change the password.');
    } finally {
      setBusy(false);
    }
  };

  const field = 'w-full border border-slate-200 rounded-md px-3 py-2 text-sm';
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="password-title" className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/50 flex items-center justify-center p-4">
      <form onSubmit={save} className="w-full max-w-sm bg-white rounded-xl shadow-xl p-7 space-y-3">
        <div className="mx-auto w-14 h-14 rounded-full bg-indigo-50 text-indigo-800 flex items-center justify-center">
          <KeyRound className="w-7 h-7" aria-hidden="true" />
        </div>
        <h2 id="password-title" className="text-lg font-bold text-slate-900 text-center">Choose your password</h2>
        <p className="text-xs text-slate-500 text-center">You signed in with a temporary password. Set your own to continue.</p>
        <label className="block text-xs font-medium">New password
          <input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={field} />
        </label>
        <label className="block text-xs font-medium">Repeat it
          <input type="password" required minLength={8} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={field} />
        </label>
        <p aria-live="polite" className="min-h-4 text-xs text-rose-700">{msg}</p>
        <button type="submit" disabled={busy} className="w-full py-2.5 bg-indigo-800 hover:bg-indigo-900 disabled:opacity-60 text-white text-sm font-semibold rounded-md cursor-pointer">
          {busy ? 'Saving...' : 'Save password'}
        </button>
        <button type="button" onClick={logOut} className="w-full text-xs text-slate-500 cursor-pointer">Sign out</button>
      </form>
    </div>
  );
};
