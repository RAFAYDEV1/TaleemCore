import React, { useState, useEffect, useCallback } from 'react';
import { useFormState } from '../lib/useFormState';
import { useErp } from '../context/ErpContext';

interface Props {
  campuses: { id: string; name: string }[];
  roles: { code: string; name: string }[];
}

export const UsersAccess: React.FC<Props> = ({ campuses, roles }) => {
  const { apiFetch, notify } = useErp();
  const [users, setUsers] = useState<any[] | null>(null);
  const [records, setRecords] = useState<Record<string, { id: string; name: string; profileIds: string[] }[]>>({ parent: [], student: [], staff: [] });
  const [form, setForm, resetForm] = useFormState({ fullName: '', email: '', roleCode: 'teacher', campusIds: [] as string[] });
  // Shown once: the password is not stored anywhere we can read it back.
  const [added, setAdded] = useState<{ email: string; password: string } | null>(null);
  const assignable = roles.filter((r) => r.code !== 'super_admin');

  const load = useCallback(async () => {
    try {
      const data = await apiFetch('/api/settings/users');
      setUsers(data.users);
      setRecords(data.records);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  }, [apiFetch, notify]);
  useEffect(() => {
    load();
  }, [load]);

  const patch = async (id: string, body: object) => {
    try {
      await apiFetch(`/api/settings/users/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const link = async (id: string, recordId: string) => {
    try {
      await apiFetch(`/api/settings/users/${id}/record`, { method: 'PUT', body: JSON.stringify({ recordId }) });
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const remove = async (u: any) => {
    if (!window.confirm(`Delete ${u.fullName} (${u.email})? They lose access to your school. This cannot be undone.`)) return;
    try {
      await apiFetch(`/api/settings/users/${u.id}`, { method: 'DELETE' });
      notify('User deleted.');
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const linkCell = (u: any) => {
    const kind = u.roleCode === 'parent' || u.roleCode === 'student' ? u.roleCode : 'staff';
    const list = records[kind] ?? [];
    const mine = list.filter((r) => r.profileIds.includes(u.id));
    return (
      <>
        {mine.length > 0 && <div className="font-semibold">{mine.map((r) => r.name).join(', ')}</div>}
        <select
          aria-label={`Linked record for ${u.fullName}`}
          value=""
          onChange={(e) => link(u.id, e.target.value === 'none' ? '' : e.target.value)}
          className="border border-slate-200 rounded px-2 py-1 max-w-56"
        >
          <option value="">{kind === 'parent' ? 'Add a child…' : kind === 'student' ? 'Link student…' : 'Link staff…'}</option>
          {mine.length > 0 && <option value="none">Unlink</option>}
          {list.filter((r) => r.profileIds.length === 0).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </>
    );
  };

  const invite = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch('/api/settings/users', { method: 'POST', body: JSON.stringify(form) });
      setAdded(res.temporaryPassword ? { email: form.email.trim().toLowerCase(), password: res.temporaryPassword } : null);
      if (res.loginError) notify('User added, but no temporary password could be made. Ask them to use "Create Account".', 'error');
      else if (res.temporaryPassword) notify('User added. Give them the temporary password shown.');
      else notify('User added. They sign in with their own password, Google, or "Create Account".');
      resetForm();
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const toggleCampus = (id: string) =>
    setForm((f) => ({ ...f, campusIds: f.campusIds.includes(id) ? f.campusIds.filter((c) => c !== id) : [...f.campusIds, id] }));

  return (
    <div className="space-y-4 text-xs">
      <form onSubmit={invite} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900">Add a user</h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <input required placeholder="Full name" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} className="border border-slate-200 rounded px-3 py-2" />
          <input required type="email" placeholder="Email (used to sign in)" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="border border-slate-200 rounded px-3 py-2" />
          <select value={form.roleCode} onChange={(e) => setForm({ ...form, roleCode: e.target.value })} className="border border-slate-200 rounded px-3 py-2">
            {assignable.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}
          </select>
        </div>
        <div className="flex flex-wrap gap-3">
          {campuses.map((c) => (
            <label key={c.id} className="inline-flex items-center gap-1.5">
              <input type="checkbox" checked={form.campusIds.includes(c.id)} onChange={() => toggleCampus(c.id)} /> {c.name}
            </label>
          ))}
        </div>
        <button type="submit" className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded cursor-pointer">Add user</button>
      </form>

      {added && (
        <div role="status" className="bg-amber-50 border border-amber-200 rounded-lg p-4 space-y-2">
          <p className="font-semibold text-slate-900">Temporary password. Copy it now, it will not be shown again.</p>
          <p className="font-mono break-all">{added.email} / {added.password}</p>
          <p className="text-slate-600">At their first sign in they verify their email, then choose a new password.</p>
          <div className="flex gap-3">
            <button type="button" onClick={() => navigator.clipboard.writeText(`Sign in at ${window.location.origin}\nEmail: ${added.email}\nTemporary password: ${added.password}`).then(() => notify('Copied.'), () => notify('Could not copy. Select the text instead.', 'error'))} className="text-indigo-800 font-medium cursor-pointer">Copy invitation</button>
            <button type="button" onClick={() => setAdded(null)} className="text-slate-500 cursor-pointer">Dismiss</button>
          </div>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <table className="w-full text-left">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <th className="py-2.5 px-4">Name</th><th className="py-2.5 px-4">Email</th><th className="py-2.5 px-4">Role</th><th className="py-2.5 px-4">School record</th><th className="py-2.5 px-4">Status</th><th className="py-2.5 px-4" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {!users && <tr><td className="py-3 px-4 text-slate-500" colSpan={6}>Loading…</td></tr>}
            {users?.map((u) => (
              <tr key={u.id}>
                <td className="py-2.5 px-4 font-semibold">{u.fullName}</td>
                <td className="py-2.5 px-4 font-mono text-slate-600">{u.email}</td>
                <td className="py-2.5 px-4">
                  <select value={u.roleCode || ''} onChange={(e) => patch(u.id, { roleCode: e.target.value })} className="border border-slate-200 rounded px-2 py-1">
                    {!u.roleCode && <option value="">(none)</option>}
                    {assignable.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}
                  </select>
                </td>
                <td className="py-2.5 px-4">{linkCell(u)}</td>
                <td className="py-2.5 px-4">{!u.isActive ? 'Deactivated' : u.hasLoggedIn ? 'Active' : 'Invited'}</td>
                <td className="py-2.5 px-4 text-right whitespace-nowrap">
                  <button onClick={() => patch(u.id, { isActive: !u.isActive })} className="text-indigo-800 font-medium cursor-pointer">
                    {u.isActive ? 'Deactivate' : 'Reactivate'}
                  </button>
                  <button onClick={() => remove(u)} className="ml-3 text-rose-700 font-medium cursor-pointer">Delete</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
