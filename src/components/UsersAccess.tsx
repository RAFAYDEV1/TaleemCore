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
  const [form, setForm, resetForm] = useFormState({ fullName: '', email: '', roleCode: 'teacher', campusIds: [] as string[] });
  const assignable = roles.filter((r) => r.code !== 'super_admin');

  const load = useCallback(async () => {
    try {
      setUsers((await apiFetch('/api/settings/users')).users);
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

  const invite = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/settings/users', { method: 'POST', body: JSON.stringify(form) });
      notify('User added. They can now sign in with this email (it must be verified).');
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

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <table className="w-full text-left">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <th className="py-2.5 px-4">Name</th><th className="py-2.5 px-4">Email</th><th className="py-2.5 px-4">Role</th><th className="py-2.5 px-4">Status</th><th className="py-2.5 px-4" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {!users && <tr><td className="py-3 px-4 text-slate-500" colSpan={5}>Loading…</td></tr>}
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
                <td className="py-2.5 px-4">{!u.isActive ? 'Deactivated' : u.hasLoggedIn ? 'Active' : 'Invited'}</td>
                <td className="py-2.5 px-4 text-right">
                  <button onClick={() => patch(u.id, { isActive: !u.isActive })} className="text-indigo-800 font-medium cursor-pointer">
                    {u.isActive ? 'Deactivate' : 'Reactivate'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
