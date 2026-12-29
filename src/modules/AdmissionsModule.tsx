import React, { useState, useEffect, useCallback } from 'react';
import { useFormState } from '../lib/useFormState';
import { UserPlus, CheckCircle, ArrowRightCircle } from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { PageHeader, StatusLabel, Modal, KpiCard } from '../components/UiPrimitives';
import { BFORM_INPUT, capitalizeWords, cleanPhone, formatBForm, PHONE_INPUT } from '../lib/schoolForm';
import { formatDateShort, formatPKR } from '../lib/formatters';

const AdmissionsScreen: React.FC = () => {
  const { apiFetch, activeCampusId, bootstrap, can, notify, setActiveModule, setSelectedStudentId } = useErp();
  const [applications, setApplications] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterStatus, setFilterStatus] = useState('all');
  const [addOpen, setAddOpen] = useState(false);
  const [enrollTarget, setEnrollTarget] = useState<any | null>(null);
  const [enrollSectionId, setEnrollSectionId] = useState('');
  const [saving, setSaving] = useState(false);

  const campusClasses = (bootstrap?.classes || []).filter((c) => c.campusId === activeCampusId);
  const campusSections = (bootstrap?.sections || []).filter((s) => s.campusId === activeCampusId);

  const [form, setForm, resetForm] = useFormState({
    stage: 'application',
    firstName: '',
    lastName: '',
    gender: 'male',
    dateOfBirth: '2015-05-01',
    bFormNumber: '',
    previousSchool: '',
    targetClassId: campusClasses[0]?.id || '',
    fatherName: '',
    guardianPhone: '',
    guardianCnic: '',
    address: '',
    city: 'Lahore',
    admissionFeeAmount: '15000',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/admissions');
      setApplications(res.applications || []);
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, notify]);

  useEffect(() => {
    load();
  }, [load, activeCampusId]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/admissions', {
        method: 'POST',
        body: JSON.stringify({ ...form, targetClassId: form.targetClassId || campusClasses[0]?.id }),
      });
      notify('Admission record saved.');
      setAddOpen(false);
      resetForm();
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusUpdate = async (id: string, status: string, admissionFeePaid?: boolean) => {
    setSaving(true);
    try {
      await apiFetch(`/api/admissions/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, ...(typeof admissionFeePaid === 'boolean' ? { admissionFeePaid } : {}) }),
      });
      notify(admissionFeePaid ? 'Admission fee marked as paid.' : `Application marked as ${status.replace('_', ' ')}.`);
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enrollTarget || !enrollSectionId) return;
    setSaving(true);
    try {
      const res = await apiFetch(`/api/admissions/${enrollTarget.id}/convert`, {
        method: 'POST',
        body: JSON.stringify({ sectionId: enrollSectionId }),
      });
      notify(`Enrolled as ${res.student.admissionNumber}!`);
      if (res.failed) notify(`${res.failed} sign-in(s) could not be created. Open Settings, Users, Students & parents and press "Create missing logins".`, 'error');
      setEnrollTarget(null);
      await load();
      setSelectedStudentId(res.student.id);
      setActiveModule('students');
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const filtered = applications.filter((a) => (filterStatus === 'all' ? true : a.status === filterStatus));
  const classMap = Object.fromEntries((bootstrap?.classes || []).map((c) => [c.id, c.name]));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Admissions & Inquiry Pipeline"
        subtitle="Manage admission inquiries, document verification, and 1-click student enrollment"
        actions={
          can('admissions.manage') && (
            <button
              onClick={() => setAddOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2 bg-indigo-800 text-white text-xs font-semibold rounded-md hover:bg-indigo-900 cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              New Inquiry / Application
            </button>
          )
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <KpiCard label="Total Pipeline" value={applications.length} />
        <KpiCard label="New Inquiries" value={applications.filter((a) => a.status === 'new').length} />
        <KpiCard label="Under Review" value={applications.filter((a) => a.status === 'under_review' || a.status === 'documents_required').length} />
        <KpiCard label="Approved" value={applications.filter((a) => a.status === 'approved').length} />
        <KpiCard label="Enrolled" value={applications.filter((a) => a.status === 'enrolled').length} />
      </div>

      <div className="bg-white border border-slate-200 rounded-lg">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {['all', 'new', 'under_review', 'documents_required', 'approved', 'enrolled', 'rejected'].map((st) => (
              <button
                key={st}
                onClick={() => setFilterStatus(st)}
                className={`px-3 py-1.5 text-xs font-medium rounded border cursor-pointer ${
                  filterStatus === st
                    ? 'bg-indigo-800 text-white border-indigo-800'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {st.replace('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 uppercase tracking-wider">
                <th className="py-3 px-4 font-semibold">App No</th>
                <th className="py-3 px-4 font-semibold">Applicant</th>
                <th className="py-3 px-4 font-semibold">Target Class</th>
                <th className="py-3 px-4 font-semibold">Guardian &amp; Contact</th>
                <th className="py-3 px-4 font-semibold">Admission Fee</th>
                <th className="py-3 px-4 font-semibold">Status</th>
                <th className="py-3 px-4 font-semibold text-right">Workflow Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    Loading admissions...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    No applications match the selected filter.
                  </td>
                </tr>
              ) : (
                filtered.map((app) => (
                  <tr key={app.id} className="hover:bg-slate-50/60">
                    <td className="py-3 px-4 font-mono font-semibold text-slate-900">
                      <div>{app.applicationNo}</div>
                      <div className="text-[11px] text-slate-400 font-sans capitalize">{app.stage}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">
                        {app.firstName} {app.lastName}
                      </div>
                      <div className="text-slate-500">
                        DOB: {formatDateShort(app.dateOfBirth)} · {app.bFormNumber || 'B-Form Pending'}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-800">{classMap[app.targetClassId] || '—'}</td>
                    <td className="py-3 px-4">
                      <div className="text-slate-800 font-medium">{app.fatherName}</div>
                      <div className="font-mono text-slate-500">{app.guardianPhone}</div>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums">
                      <div>{formatPKR(app.admissionFeeAmount)}</div>
                      <div className={app.admissionFeePaid ? 'text-emerald-700' : 'text-amber-700'}>
                        {app.admissionFeePaid ? 'Paid' : 'Unpaid'}
                      </div>
                      {can('admissions.manage') && !app.admissionFeePaid && app.status !== 'enrolled' && app.status !== 'rejected' && (
                        <button
                          onClick={() => handleStatusUpdate(app.id, app.status, true)}
                          disabled={saving}
                          className="font-sans text-indigo-800 hover:underline cursor-pointer disabled:opacity-60"
                        >
                          Mark paid
                        </button>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <StatusLabel status={app.status} />
                    </td>
                    <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                      {can('admissions.manage') && app.status !== 'enrolled' && (
                        <>
                          {app.status !== 'approved' && (
                            <button
                              onClick={() => handleStatusUpdate(app.id, 'approved')}
                              disabled={saving}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-emerald-50 text-emerald-800 border border-emerald-200 rounded hover:bg-emerald-100 cursor-pointer disabled:opacity-60"
                            >
                              <CheckCircle className="w-3.5 h-3.5" />
                              Approve
                            </button>
                          )}
                          {app.status === 'approved' && (
                            <button
                              onClick={() => {
                                setEnrollTarget(app);
                                const matching = campusSections.filter((s) => s.classId === app.targetClassId);
                                setEnrollSectionId(matching[0]?.id || campusSections[0]?.id || '');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-indigo-800 text-white rounded hover:bg-indigo-900 cursor-pointer"
                            >
                              <ArrowRightCircle className="w-3.5 h-3.5" />
                              Enroll Student
                            </button>
                          )}
                          {app.status !== 'rejected' && (
                            <button
                              onClick={() => handleStatusUpdate(app.id, 'rejected')}
                              disabled={saving}
                              className="px-2 py-1 text-xs text-rose-700 hover:bg-rose-50 rounded cursor-pointer disabled:opacity-60"
                            >
                              Reject
                            </button>
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Register Admission Inquiry / Application" wide>
        <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Stage</label>
            <select
              value={form.stage}
              onChange={(e) => setForm({ ...form, stage: e.target.value })}
              className="w-full border border-slate-200 rounded px-3 py-2"
            >
              <option value="application">Formal Application</option>
              <option value="inquiry">Walk-in / Phone Inquiry</option>
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Target Class</label>
            <select
              value={form.targetClassId}
              onChange={(e) => setForm({ ...form, targetClassId: e.target.value })}
              className="w-full border border-slate-200 rounded px-3 py-2"
              required
            >
              {campusClasses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">First Name *</label>
            <input
              required
              value={form.firstName}
              onChange={(e) => setForm({ ...form, firstName: capitalizeWords(e.target.value) })}
              className="w-full border border-slate-200 rounded px-3 py-2"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Last Name *</label>
            <input
              required
              value={form.lastName}
              onChange={(e) => setForm({ ...form, lastName: capitalizeWords(e.target.value) })}
              className="w-full border border-slate-200 rounded px-3 py-2"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Gender</label>
            <select
              value={form.gender}
              onChange={(e) => setForm({ ...form, gender: e.target.value })}
              className="w-full border border-slate-200 rounded px-3 py-2"
            >
              <option value="male">Male</option>
              <option value="female">Female</option>
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Date of Birth</label>
            <input
              type="date"
              value={form.dateOfBirth}
              onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
              className="w-full border border-slate-200 rounded px-3 py-2"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Father / Guardian Name *</label>
            <input
              required
              value={form.fatherName}
              onChange={(e) => setForm({ ...form, fatherName: capitalizeWords(e.target.value) })}
              className="w-full border border-slate-200 rounded px-3 py-2"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Guardian Mobile *</label>
            <input
              required
              {...PHONE_INPUT} value={form.guardianPhone}
              onChange={(e) => setForm({ ...form, guardianPhone: cleanPhone(e.target.value) })}
              className="w-full border border-slate-200 rounded px-3 py-2"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Student B-Form</label>
            <input
              {...BFORM_INPUT} value={form.bFormNumber}
              onChange={(e) => setForm({ ...form, bFormNumber: formatBForm(e.target.value) })}
              className="w-full border border-slate-200 rounded px-3 py-2"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Previous School</label>
            <input
              value={form.previousSchool}
              onChange={(e) => setForm({ ...form, previousSchool: e.target.value })}
              className="w-full border border-slate-200 rounded px-3 py-2"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block font-medium text-slate-700 mb-1">Home Address</label>
            <input
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className="w-full border border-slate-200 rounded px-3 py-2"
            />
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAddOpen(false)} className="px-4 py-2 border border-slate-200 rounded">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded hover:bg-indigo-900 disabled:opacity-60">
              Save Application
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={!!enrollTarget} onClose={() => setEnrollTarget(null)} title="Enroll Approved Applicant">
        {enrollTarget && (
          <form onSubmit={handleEnroll} className="space-y-4 text-xs">
            <div className="p-3 bg-slate-50 border border-slate-200 rounded">
              <div className="font-semibold text-slate-900">
                {enrollTarget.firstName} {enrollTarget.lastName}
              </div>
              <div className="text-slate-600 mt-0.5">
                Application {enrollTarget.applicationNo} · Target: {classMap[enrollTarget.targetClassId]}
              </div>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Assign Section *</label>
              <select
                value={enrollSectionId}
                onChange={(e) => setEnrollSectionId(e.target.value)}
                className="w-full border border-slate-200 rounded px-3 py-2"
                required
              >
                {campusSections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {classMap[s.classId]} — {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEnrollTarget(null)} className="px-4 py-2 border border-slate-200 rounded">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-800 text-white font-semibold rounded disabled:opacity-60">
                Confirm &amp; Generate Admission No
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};

/** A new campus or academic year starts the screen afresh, so no form keeps a class or section of the old one. */
export const AdmissionsModule: React.FC = () => {
  const { activeCampusId, activeAcademicYearId } = useErp();
  return <AdmissionsScreen key={`${activeCampusId}|${activeAcademicYearId}`} />;
};
