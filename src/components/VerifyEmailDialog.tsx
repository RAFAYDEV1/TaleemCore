import React, { useCallback, useEffect, useState } from 'react';
import { MailCheck } from 'lucide-react';
import { logOut, refreshEmailVerified, resendVerificationEmail } from '../lib/firebase';

export const VerifyEmailDialog: React.FC<{ email: string | null; onContinue: () => void }> = ({ email, onContinue }) => {
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0); // seconds until another resend is allowed

  useEffect(() => {
    if (!wait) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const check = useCallback(
    async (silent = false) => {
      setBusy(true);
      try {
        if (await refreshEmailVerified()) onContinue();
        else if (!silent) setMsg('Not verified yet. Open the link in the email, then try again.');
      } catch (e: any) {
        if (!silent) setMsg(e?.message || 'Could not check verification.');
      } finally {
        setBusy(false);
      }
    },
    [onContinue],
  );

  // Coming back to this tab after clicking the email link continues without a button press.
  useEffect(() => {
    const onFocus = () => check(true);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [check]);

  const resend = async () => {
    try {
      await resendVerificationEmail();
      setWait(60);
      setMsg('Sent. Check your inbox and spam folder.');
    } catch (e: any) {
      setMsg(e?.code === 'auth/too-many-requests' ? 'Too many attempts. Wait a few minutes and try again.' : e?.message || 'Could not send the email.');
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="verify-title" className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/50 flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white rounded-xl shadow-xl p-7 text-center">
        <div className="mx-auto w-14 h-14 rounded-full bg-indigo-50 text-indigo-800 flex items-center justify-center">
          <MailCheck className="w-7 h-7" aria-hidden="true" />
        </div>
        <h2 id="verify-title" className="mt-4 text-lg font-bold text-slate-900">Check your inbox</h2>
        <p className="mt-2 text-sm text-slate-600">We sent a verification link to</p>
        <p className="text-sm font-semibold text-slate-900 break-all">{email}</p>
        <p className="mt-2 text-xs text-slate-500">Open it, then come back here. Not there? Look in your spam folder.</p>
        <p aria-live="polite" className="mt-3 min-h-4 text-xs text-indigo-800">{msg}</p>
        <button onClick={() => check()} disabled={busy} className="mt-2 w-full py-2.5 bg-indigo-800 hover:bg-indigo-900 disabled:opacity-60 text-white text-sm font-semibold rounded-md cursor-pointer">
          {busy ? 'Checking...' : "I've verified, continue"}
        </button>
        <button onClick={resend} disabled={wait > 0} className="mt-2 w-full py-2.5 border border-slate-300 hover:bg-slate-50 disabled:opacity-60 text-slate-800 text-sm font-semibold rounded-md cursor-pointer">
          {wait > 0 ? `Resend in ${wait}s` : 'Resend email'}
        </button>
        <button onClick={() => logOut()} className="mt-4 text-xs text-slate-500 hover:underline cursor-pointer">
          Use a different account
        </button>
      </div>
    </div>
  );
};
