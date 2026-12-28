import React, { useState, useEffect, useCallback } from 'react';
import { useFormState } from '../lib/useFormState';
import { useErp } from '../context/ErpContext';
import { Modal } from './UiPrimitives';

interface Props {
  campuses: { id: string; name: string }[];
  roles: { code: string; name: string }[];
}

export const UsersAccess: React.FC<Props> = ({ campuses, roles }) => {
  const { apiFetch, notify, bootstrap } = useErp();
  const [famClass, setFamClass] = useState('');
  const [famSection, setFamSection] = useState('');
  const [users, setUsers] = useState<any[] | null>(null);
  const [records, setRecords] = useState<Record<string, { id: string; name: string; profileIds: string[] }[]>>({ parent: [], student: [], staff: [] });
  const [form, setForm, resetForm] = useFormState({ fullName: '', email: '', roleCode: 'teacher', campusIds: campuses.length === 1 ? [campuses[0].id as string] : [] });
  const [removing, setRemoving] = useState<any | null>(null);
  // Students and parents with a school record are listed by class and section below, not here.
  const linkedIds = new Set([...records.student, ...records.parent].flatMap((r) => r.profileIds));
  const staffUsers = users?.filter((u) => !((u.roleCode === 'student' || u.roleCode === 'parent') && linkedIds.has(u.id)));
  const classSections = (bootstrap?.sections || []).filter((s: any) => s.classId === famClass);
  const familyRows = famSection ? records.student.filter((r: any) => r.sectionId === famSection) : [];
  const userOf = (profileId?: string) => users?.find((u) => u.id === profileId);
  const printSlips = () => {
    const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
    const slip = (who: string, u: any) =>
      u ? `<p><b>${who} sign-in</b><br>Email: ${esc(u.email)}<br>Temporary password: ${u.temporaryPassword ? esc(u.temporaryPassword) : '(already changed)'}</p>` : '';
    const slips = familyRows
      .map((r: any) => {
        const parentRec = records.parent.find((p) => p.id === r.id);
        return `<div style="border:1px solid #000;padding:8px;margin:6px;width:46%;display:inline-block;vertical-align:top;break-inside:avoid;font:12px sans-serif"><b>${esc(r.name)}</b>${slip('Student', userOf(r.profileIds[0]))}${slip('Parent', userOf(parentRec?.profileIds[0]))}<small>Sign in at the school app, then choose your own password.</small></div>`;
      })
      .join('');
    const w = window.open('', '_blank');
    if (!w) return notify('Allow pop-ups to print the slips.', 'error');
    w.document.write(`<title>Login slips</title>${slips}`);
    w.document.close();
    w.print();
  };
  const sameParent = async (studentId: string, fromStudentId: string) => {
    try {
      await apiFetch(`/api/settings/students/${studentId}/parent-login`, { method: 'PUT', body: JSON.stringify({ fromStudentId }) });
      notify('Parent sign-ins merged.');
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };
  const resetPassword = async (u: any) => {
    if (!window.confirm(`Reset the password for ${u.fullName}? They must sign in with a new temporary password and choose their own.`)) return;
    try {
      await apiFetch(`/api/settings/users/${u.id}/reset-password`, { method: 'POST' });
      notify('Password reset. Copy the new temporary password from the list.');
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };
  const createMissing = async () => {
    try {
      const res = await apiFetch('/api/students/provision-logins', { method: 'POST', body: JSON.stringify({ sectionId: famSection }) });
      notify(res.checked === 0 ? 'Every student here already has sign-ins.' : res.failed ? `${res.failed} could not be created. Try again.` : 'Missing logins created.', res.failed ? 'error' : 'success');
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };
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

  const remove = async () => {
    const u = removing;
    setRemoving(null);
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

  const campusCell = (u: any) => {
    const mine = campuses.map((c) => c.id).filter((id) => u.campusAccessIds?.includes(id));
    return campuses.map((c) => {
      const checked = mine.includes(c.id);
      return (
        <label key={c.id} className="flex items-center gap-1.5 whitespace-nowrap">
          <input
            type="checkbox"
            checked={checked}
            disabled={checked && mine.length === 1 && u.roleCode !== 'school_admin'} // every other role needs a campus
            onChange={() => patch(u.id, { campusIds: checked ? mine.filter((id) => id !== c.id) : [...mine, c.id] })}
          />
          {c.name}
        </label>
      );
    });
  };

  const invite = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch('/api/settings/users', { method: 'POST', body: JSON.stringify(form) });
      if (res.loginError) notify('User added, but no temporary password could be made. Ask them to use "Create Account".', 'error');
      else if (res.hasTemporaryPassword) notify('User added. Copy their temporary password from the list.');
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

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <table className="w-full text-left">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <th className="py-2.5 px-4">Name</th><th className="py-2.5 px-4">Email</th><th className="py-2.5 px-4">Role</th><th className="py-2.5 px-4">Campuses</th><th className="py-2.5 px-4">School record</th><th className="py-2.5 px-4">Status</th><th className="py-2.5 px-4" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {!users && <tr><td className="py-3 px-4 text-slate-500" colSpan={7}>Loading…</td></tr>}
            {staffUsers?.map((u) => (
              <tr key={u.id}>
                <td className="py-2.5 px-4 font-semibold">{u.fullName}</td>
                <td className="py-2.5 px-4 font-mono text-slate-600">
                  {u.email}
                  {u.temporaryPassword && (
                    <div className="mt-1 font-sans">
                      <span aria-hidden="true" className="mr-2 tracking-widest">••••••••</span>
                      <button
                        type="button"
                        onClick={() => navigator.clipboard.writeText(u.temporaryPassword).then(() => notify('Temporary password copied.'), () => notify('Could not copy the password.', 'error'))}
                        className="text-indigo-800 font-medium cursor-pointer"
                      >
                        Copy temporary password
                      </button>
                    </div>
                  )}
                </td>
                <td className="py-2.5 px-4">
                  <select value={u.roleCode || ''} onChange={(e) => patch(u.id, { roleCode: e.target.value })} className="border border-slate-200 rounded px-2 py-1">
                    {!u.roleCode && <option value="">(none)</option>}
                    {assignable.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}
                  </select>
                </td>
                <td className="py-2.5 px-4">{campusCell(u)}</td>
                <td className="py-2.5 px-4">{linkCell(u)}</td>
                <td className="py-2.5 px-4">{!u.isActive ? 'Deactivated' : u.hasLoggedIn ? 'Active' : 'Invited'}</td>
                <td className="py-2.5 px-4 text-right whitespace-nowrap">
                  {u.hasLoggedIn && <button onClick={() => resetPassword(u)} className="mr-3 text-indigo-800 font-medium cursor-pointer">Reset password</button>}
                  <button onClick={() => patch(u.id, { isActive: !u.isActive })} className="text-indigo-800 font-medium cursor-pointer">
                    {u.isActive ? 'Deactivate' : 'Reactivate'}
                  </button>
                  <button onClick={() => setRemoving(u)} className="ml-3 text-rose-700 font-medium cursor-pointer">Delete</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900">Students &amp; parents</h3>
        <p className="text-slate-500">Their sign-ins are made when a student is enrolled. Pick a class and section to see them.</p>
        <div className="flex flex-wrap gap-3">
          <select aria-label="Class" value={famClass} onChange={(e) => { setFamClass(e.target.value); setFamSection(''); }} className="border border-slate-200 rounded px-3 py-2">
            <option value="">Choose class…</option>
            {(bootstrap?.classes || []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select aria-label="Section" value={famSection} disabled={!famClass} onChange={(e) => setFamSection(e.target.value)} className="border border-slate-200 rounded px-3 py-2">
            <option value="">Choose section…</option>
            {classSections.map((sec: any) => <option key={sec.id} value={sec.id}>{sec.name}</option>)}
          </select>
        </div>
        {famSection && (
          <div className="flex gap-3">
            <button type="button" onClick={createMissing} className="px-3 py-1.5 border border-slate-200 rounded font-medium cursor-pointer">Create missing logins</button>
            <button type="button" onClick={printSlips} disabled={familyRows.length === 0} className="px-3 py-1.5 bg-indigo-800 disabled:opacity-50 text-white rounded font-medium cursor-pointer">Print login slips</button>
          </div>
        )}
        {famSection && (
          <table className="w-full text-left">
            <thead><tr className="border-b border-slate-200 bg-slate-50 text-slate-500"><th className="py-2 px-3">Student</th><th className="py-2 px-3">Student sign-in</th><th className="py-2 px-3">Parent sign-in</th><th className="py-2 px-3">Same parent as</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {familyRows.length === 0 && <tr><td colSpan={4} className="py-3 px-3 text-slate-500">No students in this section.</td></tr>}
              {familyRows.map((r: any) => {
                const parentRec = records.parent.find((p) => p.id === r.id);
                return (
                  <tr key={r.id}>
                    <td className="py-2 px-3 font-semibold">{r.name}</td>
                    {[userOf(r.profileIds[0]), userOf(parentRec?.profileIds[0])].map((u, i) => (
                      <td key={i} className="py-2 px-3 font-mono text-slate-600">
                        {u ? u.email : <span className="font-sans text-slate-400">No sign-in</span>}
                        {u?.temporaryPassword && (
                          <button type="button" onClick={() => navigator.clipboard.writeText(u.temporaryPassword).then(() => notify('Temporary password copied.'), () => notify('Could not copy the password.', 'error'))} className="block font-sans text-indigo-800 font-medium cursor-pointer">
                            Copy temporary password
                          </button>
                        )}
                        {u?.hasLoggedIn && <button type="button" onClick={() => resetPassword(u)} className="block font-sans text-indigo-800 font-medium cursor-pointer">Reset password</button>}
                      </td>
                    ))}
                    <td className="py-2 px-3">
                      <select aria-label={`Same parent as, for ${r.name}`} value="" onChange={(e) => e.target.value && sameParent(r.id, e.target.value)} className="border border-slate-200 rounded px-2 py-1 max-w-40">
                        <option value="">Choose a sibling…</option>
                        {familyRows.filter((o: any) => o.id !== r.id).map((o: any) => <option key={o.id} value={o.id}>{o.name}</option>)}
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <Modal open={!!removing} onClose={() => setRemoving(null)} title="Delete user">
        <div className="space-y-4 text-sm">
          <p>
            Delete <strong>{removing?.fullName}</strong> ({removing?.email})? They lose access to your school. This cannot be undone.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" autoFocus onClick={() => setRemoving(null)} className="px-4 py-2 border border-slate-200 rounded font-medium cursor-pointer">Cancel</button>
            <button type="button" onClick={remove} className="px-4 py-2 bg-rose-700 text-white font-semibold rounded cursor-pointer">Delete</button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
