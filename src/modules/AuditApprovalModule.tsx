import React, { useState, useEffect, useCallback } from 'react';
import { CheckCircle2, XCircle, ShieldCheck, Search, Download, Eye, FileDiff } from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { PageHeader, StatusLabel, Modal, KpiCard } from '../components/UiPrimitives';
import { formatPKR, formatDateShort, downloadCsv } from '../lib/formatters';

interface ApprovalItem {
  id: string;
  queueType: 'leave' | 'correction' | 'expense' | 'admission';
  title: string;
  subtitle: string;
  details: string;
  amount: number | null;
  status: string;
  reviewNotes: string | null;
  createdAt: string;
  requiredPermission: string;
}

export const AuditApprovalModule: React.FC = () => {
  const { apiFetch, activeCampusId, can, notify } = useErp();
  const [tab, setTab] = useState<'approvals' | 'audit'>('approvals');

  const [approvalData, setApprovalData] = useState<{ counts: any; items: ApprovalItem[] } | null>(null);
  const [queueFilter, setQueueFilter] = useState<'pending' | 'all' | 'leave' | 'correction' | 'expense' | 'admission'>('pending');
  const [decisionTarget, setDecisionTarget] = useState<{ item: ApprovalItem; decision: 'approved' | 'rejected' } | null>(null);
  const [decisionNotes, setDecisionNotes] = useState('');
  const [submittingDecision, setSubmittingDecision] = useState(false);

  const [auditData, setAuditData] = useState<{ total: number; modules: string[]; logs: any[] } | null>(null);
  const [auditModule, setAuditModule] = useState('all');
  const [auditSearch, setAuditSearch] = useState('');
  const [diffLog, setDiffLog] = useState<any | null>(null);

  const loadApprovals = useCallback(async () => {
    try {
      const res = await apiFetch('/api/governance/approvals');
      setApprovalData(res);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  }, [apiFetch, notify]);

  const loadAudit = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (auditModule !== 'all') params.set('module', auditModule);
      if (auditSearch.trim()) params.set('search', auditSearch.trim());
      const res = await apiFetch(`/api/governance/audit-logs?${params.toString()}`);
      setAuditData(res);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  }, [apiFetch, auditModule, auditSearch, notify]);

  useEffect(() => {
    loadApprovals();
    loadAudit();
  }, [loadApprovals, loadAudit, activeCampusId]);

  const handleConfirmDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decisionTarget) return;
    setSubmittingDecision(true);
    try {
      await apiFetch('/api/governance/approvals/action', {
        method: 'POST',
        body: JSON.stringify({
          queueType: decisionTarget.item.queueType,
          id: decisionTarget.item.id,
          decision: decisionTarget.decision,
          notes: decisionNotes,
        }),
      });
      notify(
        `${decisionTarget.item.queueType.toUpperCase()} ${decisionTarget.decision === 'approved' ? 'approved' : 'rejected'} and recorded in immutable audit trail.`,
      );
      setDecisionTarget(null);
      setDecisionNotes('');
      await Promise.all([loadApprovals(), loadAudit()]);
    } catch (err: any) {
      notify(err.message, 'error');
      if (err.status === 409) {
        // Someone else decided it first.
        setDecisionTarget(null);
        await loadApprovals();
      }
    } finally {
      setSubmittingDecision(false);
    }
  };

  const isPendingItem = (it: ApprovalItem) =>
    it.queueType === 'admission'
      ? it.status === 'new' || it.status === 'under_review' || it.status === 'documents_required'
      : it.status === 'pending';

  const visibleApprovals = (approvalData?.items || []).filter((it) => {
    if (queueFilter === 'pending') return isPendingItem(it);
    if (queueFilter === 'all') return true;
    return it.queueType === queueFilter;
  });

  const handleExportAuditCsv = () => {
    if (!auditData?.logs?.length) return;
    downloadCsv(
      'taleemcore-audit-trail.csv',
      ['Timestamp', 'Actor', 'Action', 'Module', 'Table', 'Record ID'],
      auditData.logs.map((l) => [
        new Date(l.createdAt).toISOString(),
        l.actorName || 'System',
        l.action,
        l.module,
        l.tableName,
        l.recordId || '',
      ]),
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit Log & Approval Center"
        subtitle="Unified institutional governance queues for leaves, corrections, expenses, and admissions with tamper-evident audit diffs"
        actions={
          tab === 'audit' && auditData?.logs?.length ? (
            <button
              onClick={handleExportAuditCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-800 hover:bg-indigo-900 text-white text-xs font-semibold rounded-md cursor-pointer"
            >
              <Download className="w-4 h-4" /> Export Audit CSV
            </button>
          ) : null
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="Total Pending Approvals"
          value={approvalData?.counts?.totalPending ?? 0}
          hint="Across all campus queues"
        />
        <KpiCard
          label="Leaves & Corrections"
          value={(approvalData?.counts?.leavesPending ?? 0) + (approvalData?.counts?.correctionsPending ?? 0)}
          hint={`${approvalData?.counts?.leavesPending ?? 0} leaves · ${approvalData?.counts?.correctionsPending ?? 0} corrections`}
        />
        <KpiCard
          label="Expenses & Admissions"
          value={(approvalData?.counts?.expensesPending ?? 0) + (approvalData?.counts?.admissionsPending ?? 0)}
          hint={`${approvalData?.counts?.expensesPending ?? 0} vouchers · ${approvalData?.counts?.admissionsPending ?? 0} admissions`}
        />
        <KpiCard
          label="Audited Events Loaded"
          value={auditData?.total ?? 0}
          hint="PostgreSQL immutable ledger"
        />
      </div>

      <div className="flex gap-1 border-b border-slate-200">
        {[
          { id: 'approvals', label: `Approval Center (${approvalData?.counts?.totalPending ?? 0} pending)` },
          { id: 'audit', label: `Immutable Audit Trail (${auditData?.total ?? 0})` },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id as any)}
            className={`px-4 py-2 text-xs font-medium border-b-2 cursor-pointer ${
              tab === t.id
                ? 'border-indigo-800 text-indigo-900 font-semibold'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'approvals' && (
        <div className="bg-white border border-slate-200 rounded-lg">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {[
                { id: 'pending', label: 'Pending Action' },
                { id: 'all', label: 'All History' },
                { id: 'leave', label: 'Leaves' },
                { id: 'correction', label: 'Attendance / Marks Corrections' },
                { id: 'expense', label: 'Expenses' },
                { id: 'admission', label: 'Admissions' },
              ].map((f) => (
                <button
                  key={f.id}
                  onClick={() => setQueueFilter(f.id as any)}
                  className={`px-3 py-1 text-xs font-medium rounded border cursor-pointer ${
                    queueFilter === f.id
                      ? 'bg-indigo-800 text-white border-indigo-800'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="py-3 px-4">Queue</th>
                  <th className="py-3 px-4">Request &amp; Context</th>
                  <th className="py-3 px-4">Reason / Notes</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-4">Submitted</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {!approvalData ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      Loading approval queues...
                    </td>
                  </tr>
                ) : visibleApprovals.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      No approval items match the current filter.
                    </td>
                  </tr>
                ) : (
                  visibleApprovals.map((item) => {
                    const pending = isPendingItem(item);
                    const allowed = can(item.requiredPermission);
                    return (
                      <tr key={`${item.queueType}-${item.id}`} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4">
                          <span className="inline-block px-2 py-0.5 text-[11px] font-mono uppercase font-semibold rounded bg-slate-100 text-slate-700 border border-slate-200">
                            {item.queueType}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">{item.title}</div>
                          <div className="text-slate-500 font-mono text-[11px] mt-0.5">{item.subtitle}</div>
                        </td>
                        <td className="py-3 px-4 text-slate-600 max-w-xs">
                          <div className="line-clamp-2">{item.details}</div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          {item.amount && item.amount > 0 ? formatPKR(item.amount) : '—'}
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-500 whitespace-nowrap">
                          {formatDateShort(item.createdAt)}
                        </td>
                        <td className="py-3 px-4">
                          <StatusLabel status={item.status} />
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
                          {pending && allowed ? (
                            <>
                              <button
                                onClick={() => {
                                  setDecisionTarget({ item, decision: 'approved' });
                                  setDecisionNotes('');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                              </button>
                              <button
                                onClick={() => {
                                  setDecisionTarget({ item, decision: 'rejected' });
                                  setDecisionNotes('');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-rose-300 text-rose-700 hover:bg-rose-50 font-semibold rounded cursor-pointer"
                              >
                                <XCircle className="w-3.5 h-3.5" /> Reject
                              </button>
                            </>
                          ) : (
                            <span className="text-[11px] text-slate-400 font-mono">
                              {pending ? 'View Only' : 'Processed'}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <div className="bg-white border border-slate-200 rounded-lg">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                <input
                  type="text"
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder="Search action, actor, table, ID..."
                  className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-md w-64"
                />
              </div>
              <select
                value={auditModule}
                onChange={(e) => setAuditModule(e.target.value)}
                className="text-xs border border-slate-200 rounded-md px-2.5 py-1.5 bg-white"
              >
                <option value="all">All Modules</option>
                {(auditData?.modules || []).map((mod) => (
                  <option key={mod} value={mod}>
                    {mod}
                  </option>
                ))}
              </select>
            </div>
            <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
              <ShieldCheck className="w-3.5 h-3.5 text-indigo-700" />
              Append-only compliance ledger
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Actor</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Module</th>
                  <th className="py-3 px-4">Target Table</th>
                  <th className="py-3 px-4 text-right">Payload Diff</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {!auditData ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      Loading audit logs...
                    </td>
                  </tr>
                ) : auditData.logs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No audit records match your search criteria.
                    </td>
                  </tr>
                ) : (
                  auditData.logs.map((log) => {
                    const hasDiff = Boolean(log.previousValues || log.newValues);
                    return (
                      <tr key={log.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                          {new Date(log.createdAt).toLocaleString()}
                        </td>
                        <td className="py-2.5 px-4 font-semibold text-slate-900">
                          {log.actorName || 'System'}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-indigo-900">{log.action}</td>
                        <td className="py-2.5 px-4 capitalize">{log.module}</td>
                        <td className="py-2.5 px-4 font-mono text-slate-500">
                          {log.tableName}
                          {log.recordId ? ` (${String(log.recordId).slice(0, 8)})` : ''}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          {hasDiff ? (
                            <button
                              onClick={() => setDiffLog(log)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-200 rounded hover:bg-slate-50 text-slate-700 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" /> Inspect Diff
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-400 font-mono">Metadata only</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Decision Confirmation Modal */}
      <Modal
        open={!!decisionTarget}
        onClose={() => setDecisionTarget(null)}
        title={
          decisionTarget
            ? `${decisionTarget.decision === 'approved' ? 'Approve' : 'Reject'} ${decisionTarget.item.queueType.toUpperCase()} Request`
            : 'Confirm Decision'
        }
      >
        {decisionTarget && (
          <form onSubmit={handleConfirmDecision} className="space-y-4 text-xs">
            <div className="p-3 bg-slate-50 border border-slate-200 rounded space-y-1">
              <div className="font-semibold text-slate-900">{decisionTarget.item.title}</div>
              <div className="font-mono text-slate-500">{decisionTarget.item.subtitle}</div>
              <div className="text-slate-600 pt-1">{decisionTarget.item.details}</div>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Governance Remarks (Optional)</label>
              <textarea
                rows={3}
                value={decisionNotes}
                onChange={(e) => setDecisionNotes(e.target.value)}
                placeholder="Enter review reason or approval reference..."
                className="w-full border border-slate-200 rounded px-3 py-2"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDecisionTarget(null)}
                className="px-3.5 py-2 border border-slate-200 rounded text-slate-600 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingDecision}
                className={`px-4 py-2 text-white font-semibold rounded cursor-pointer ${
                  decisionTarget.decision === 'approved'
                    ? 'bg-emerald-700 hover:bg-emerald-800'
                    : 'bg-rose-700 hover:bg-rose-800'
                }`}
              >
                {submittingDecision
                  ? 'Saving...'
                  : decisionTarget.decision === 'approved'
                    ? 'Confirm Approval'
                    : 'Confirm Rejection'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Before / After Audit Diff Modal */}
      <Modal
        open={!!diffLog}
        onClose={() => setDiffLog(null)}
        title="Audit Event Before / After Snapshot"
      >
        {diffLog && (
          <div className="space-y-4 text-xs">
            <div className="p-3 bg-slate-50 border border-slate-200 rounded space-y-1">
              <div className="flex justify-between">
                <span className="font-mono font-semibold text-indigo-900">{diffLog.action}</span>
                <span className="font-mono text-slate-500">{new Date(diffLog.createdAt).toLocaleString()}</span>
              </div>
              <div className="text-slate-600">
                Actor: <strong>{diffLog.actorName || 'System'}</strong> · Table:{' '}
                <span className="font-mono">{diffLog.tableName}</span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <div className="flex items-center gap-1 font-semibold text-slate-700 mb-1">
                  <FileDiff className="w-3.5 h-3.5 text-rose-700" /> Previous Values
                </div>
                <pre className="p-3 bg-slate-900 text-slate-100 rounded text-[11px] font-mono overflow-x-auto max-h-60">
                  {diffLog.previousValues ? JSON.stringify(diffLog.previousValues, null, 2) : 'null (new record)'}
                </pre>
              </div>
              <div>
                <div className="flex items-center gap-1 font-semibold text-slate-700 mb-1">
                  <FileDiff className="w-3.5 h-3.5 text-emerald-700" /> New Values
                </div>
                <pre className="p-3 bg-slate-900 text-emerald-200 rounded text-[11px] font-mono overflow-x-auto max-h-60">
                  {diffLog.newValues ? JSON.stringify(diffLog.newValues, null, 2) : 'null'}
                </pre>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
