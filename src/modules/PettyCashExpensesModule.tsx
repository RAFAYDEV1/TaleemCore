import React, { useState, useEffect, useCallback } from 'react';
import {
  Plus,
  Download,
  FileDown,
  Wallet,
  CheckCircle2,
  XCircle,
  Banknote,
  Search,
  ArrowUpRight,
} from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { PageHeader, StatusLabel, Modal, KpiCard, EmptyState } from '../components/UiPrimitives';
import { formatPKR, formatDateShort, downloadCsv } from '../lib/formatters';
import { exportDailyLedgerPdf, exportExpenseVoucherPdf } from '../lib/dailyLedgerPdf';

const EXPENSE_CATEGORIES = [
  'Stationery & Printing',
  'Tea & Staff Hospitality',
  'Conveyance & Fuel',
  'Cleaning & Janitorial',
  'Plumbing & Electrical Repairs',
  'Utilities & Generator Fuel',
  'Lab & Academic Supplies',
  'IT & Smartboard Maintenance',
  'Campus Events & Co-Curricular',
  'Campus Operations',
];

export const PettyCashExpensesModule: React.FC = () => {
  const { apiFetch, activeCampusId, bootstrap, can, notify } = useErp();

  const [tab, setTab] = useState<'vouchers' | 'imprest' | 'ledger'>('vouchers');
  const [overview, setOverview] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  // Filters for vouchers
  const [typeFilter, setTypeFilter] = useState<'all' | 'petty_cash' | 'operational'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'paid' | 'rejected'>('all');
  const [search, setSearch] = useState('');

  // New voucher modal
  const [createOpen, setCreateOpen] = useState(false);
  const [submittingVoucher, setSubmittingVoucher] = useState(false);
  const [voucherForm, setVoucherForm] = useState({
    voucherType: 'petty_cash' as 'petty_cash' | 'operational',
    title: '',
    category: 'Stationery & Printing',
    amount: '',
    expenseDate: new Date().toISOString().slice(0, 10),
    payeeName: '',
    receiptRef: '',
    vendorId: '',
    accountId: '',
    description: '',
  });

  // Decision / Disbursement modal
  const [decisionModal, setDecisionModal] = useState<{
    voucher: any;
    decision: 'approved' | 'rejected' | 'paid';
  } | null>(null);
  const [decisionAccountId, setDecisionAccountId] = useState('');
  const [decisionNotes, setDecisionNotes] = useState('');
  const [processingDecision, setProcessingDecision] = useState(false);

  // Replenishment modal
  const [replenishOpen, setReplenishOpen] = useState(false);
  const [replenishForm, setReplenishForm] = useState({
    amount: '',
    sourceAccountId: '',
    remarks: 'Monthly petty cash imprest top-up',
  });
  const [replenishing, setReplenishing] = useState(false);

  // Daily Ledger state
  const todayIso = new Date().toISOString().slice(0, 10);
  const [ledgerStart, setLedgerStart] = useState(todayIso);
  const [ledgerEnd, setLedgerEnd] = useState(todayIso);
  const [ledgerAccountId, setLedgerAccountId] = useState('all');
  const [ledgerData, setLedgerData] = useState<any>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);

  const schoolName = bootstrap?.organization?.name || 'TaleemCore School';
  const activeCampusName =
    bootstrap?.campuses.find((c) => c.id === activeCampusId)?.name || 'Active Campus';

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/accounting/petty-cash/overview');
      setOverview(res);
      setReplenishForm((prev) => ({
        ...prev,
        sourceAccountId: prev.sourceAccountId || res.fundingAccounts?.[0]?.id || 'external_cash_deposit',
      }));
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, notify]);

  const loadDailyLedger = useCallback(async () => {
    setLedgerLoading(true);
    try {
      const params = new URLSearchParams({
        startDate: ledgerStart,
        endDate: ledgerEnd,
        accountId: ledgerAccountId,
      });
      const res = await apiFetch(`/api/accounting/daily-ledger?${params.toString()}`);
      setLedgerData(res);
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setLedgerLoading(false);
    }
  }, [apiFetch, ledgerStart, ledgerEnd, ledgerAccountId, notify]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, activeCampusId]);

  useEffect(() => {
    loadDailyLedger();
  }, [loadDailyLedger, activeCampusId]);

  const handleCreateVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingVoucher(true);
    try {
      const res = await apiFetch('/api/accounting/petty-cash/vouchers', {
        method: 'POST',
        body: JSON.stringify(voucherForm),
      });
      notify(`Voucher ${res.voucher?.voucherNumber || ''} submitted for approval.`);
      setCreateOpen(false);
      setVoucherForm({
        voucherType: 'petty_cash',
        title: '',
        category: 'Stationery & Printing',
        amount: '',
        expenseDate: new Date().toISOString().slice(0, 10),
        payeeName: '',
        receiptRef: '',
        vendorId: '',
        accountId: '',
        description: '',
      });
      await Promise.all([loadOverview(), loadDailyLedger()]);
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSubmittingVoucher(false);
    }
  };

  const openDecision = (voucher: any, decision: 'approved' | 'rejected' | 'paid') => {
    const defaultAcc =
      voucher.voucherType === 'petty_cash'
        ? overview?.pettyCashAccount?.id || voucher.accountId || ''
        : voucher.accountId ||
          overview?.fundingAccounts?.find((a: any) => a.campusId === activeCampusId)?.id ||
          overview?.fundingAccounts?.[0]?.id ||
          '';
    setDecisionAccountId(defaultAcc);
    setDecisionNotes('');
    setDecisionModal({ voucher, decision });
  };

  const handleConfirmDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decisionModal) return;
    setProcessingDecision(true);
    try {
      const res = await apiFetch(
        `/api/accounting/petty-cash/vouchers/${decisionModal.voucher.id}/decision`,
        {
          method: 'POST',
          body: JSON.stringify({
            decision: decisionModal.decision,
            accountId: decisionAccountId || undefined,
            notes: decisionNotes,
          }),
        },
      );
      notify(
        `Voucher ${res.voucherNumber} ${
          decisionModal.decision === 'paid'
            ? 'disbursed & posted to ledger'
            : decisionModal.decision === 'approved'
              ? 'approved for payout'
              : 'rejected'
        }.`,
      );
      setDecisionModal(null);
      await Promise.all([loadOverview(), loadDailyLedger()]);
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setProcessingDecision(false);
    }
  };

  const handleReplenish = async (e: React.FormEvent) => {
    e.preventDefault();
    setReplenishing(true);
    try {
      const res = await apiFetch('/api/accounting/petty-cash/replenish', {
        method: 'POST',
        body: JSON.stringify(replenishForm),
      });
      notify(`Petty cash replenished (${res.referenceNo}). New balance: ${formatPKR(res.newBalance)}`);
      setReplenishOpen(false);
      setReplenishForm((prev) => ({ ...prev, amount: '' }));
      await Promise.all([loadOverview(), loadDailyLedger()]);
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setReplenishing(false);
    }
  };

  const applyDatePreset = (preset: 'today' | 'yesterday' | 'week' | 'month') => {
    const now = new Date();
    const toIso = (d: Date) => d.toISOString().slice(0, 10);
    if (preset === 'today') {
      const d = toIso(now);
      setLedgerStart(d);
      setLedgerEnd(d);
    } else if (preset === 'yesterday') {
      const y = new Date(now);
      y.setUTCDate(y.getUTCDate() - 1);
      const d = toIso(y);
      setLedgerStart(d);
      setLedgerEnd(d);
    } else if (preset === 'week') {
      const w = new Date(now);
      w.setUTCDate(w.getUTCDate() - 6);
      setLedgerStart(toIso(w));
      setLedgerEnd(toIso(now));
    } else {
      setLedgerStart(`${toIso(now).slice(0, 7)}-01`);
      setLedgerEnd(toIso(now));
    }
  };

  const handleExportDailyCsv = () => {
    if (!ledgerData) return;
    const rows = (ledgerData.entries || []).map((e: any) => [
      String(e.txnDate).slice(0, 10),
      e.referenceNo,
      e.txnType,
      e.category,
      e.description,
      e.accountName,
      Number(e.credit || 0).toFixed(2),
      Number(e.debit || 0).toFixed(2),
      Number(e.runningBalance || 0).toFixed(2),
    ]);
    rows.push([
      ledgerEnd,
      'SUMMARY',
      'closing_balance',
      `Opening: ${Number(ledgerData.summary.openingBalance).toFixed(2)}`,
      `Credits: ${Number(ledgerData.summary.totalCredits).toFixed(2)} | Debits: ${Number(ledgerData.summary.totalDebits).toFixed(2)}`,
      activeCampusName,
      Number(ledgerData.summary.totalCredits).toFixed(2),
      Number(ledgerData.summary.totalDebits).toFixed(2),
      Number(ledgerData.summary.closingBalance).toFixed(2),
    ]);

    downloadCsv(
      `daily-ledger-${activeCampusName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${ledgerStart}.csv`,
      ['Date', 'Reference / Voucher', 'Txn Type', 'Category', 'Description', 'Account', 'Inflow (PKR)', 'Outflow (PKR)', 'Running Balance (PKR)'],
      rows,
    );
    notify('Daily ledger CSV exported.');
  };

  const handleExportDailyPdf = () => {
    if (!ledgerData) return;
    const selectedAccountLabel =
      ledgerAccountId === 'all'
        ? 'All Campus Accounts'
        : overview?.campusAccounts?.find((a: any) => a.id === ledgerAccountId)?.accountName || 'Campus Account';

    exportDailyLedgerPdf({
      schoolName,
      campusName: activeCampusName,
      preparedBy: bootstrap?.user?.fullName || 'Campus Accountant',
      startDate: ledgerStart,
      endDate: ledgerEnd,
      accountLabel: selectedAccountLabel,
      summary: ledgerData.summary,
      entries: ledgerData.entries || [],
      categoryBreakdown: ledgerData.categoryBreakdown || [],
    });
    notify('Daily ledger PDF exported.');
  };

  const filteredVouchers = (overview?.vouchers || []).filter((v: any) => {
    if (typeFilter !== 'all' && v.voucherType !== typeFilter) return false;
    if (statusFilter !== 'all' && v.status !== statusFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      const hay = `${v.voucherNumber} ${v.title} ${v.category} ${v.payeeName || ''} ${v.receiptRef || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (loading && !overview) {
    return <div className="text-sm text-slate-500">Loading campus petty cash &amp; operational expenses...</div>;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Petty Cash & Operational Expenses"
        subtitle={`Active Campus: ${activeCampusName} · Petty cash imprest, operational vouchers, approvals & daily ledger export`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {can('accounting.manage') && (
              <>
                <button
                  onClick={() => setReplenishOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 text-slate-800 hover:bg-slate-50 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap"
                >
                  <Wallet className="w-3.5 h-3.5 text-indigo-700" />
                  Replenish Petty Cash
                </button>
                <button
                  onClick={() => setCreateOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-800 hover:bg-indigo-900 text-white text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  New Expense Voucher
                </button>
              </>
            )}
          </div>
        }
      />

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="Campus Petty Cash Fund"
          value={formatPKR(overview?.summary?.pettyCashBalance ?? 0)}
          hint={overview?.pettyCashAccount?.accountName || 'Campus Imprest'}
          icon={<Wallet className="w-4 h-4" />}
        />
        <KpiCard
          label="Pending Approvals"
          value={overview?.summary?.pendingCount ?? 0}
          hint={`${formatPKR(overview?.summary?.pendingAmount ?? 0)} awaiting review`}
          icon={<Banknote className="w-4 h-4" />}
        />
        <KpiCard
          label="Approved Awaiting Payout"
          value={overview?.summary?.approvedAwaitingDisbursementCount ?? 0}
          hint={`${formatPKR(overview?.summary?.approvedAwaitingDisbursementAmount ?? 0)} ready to disburse`}
          icon={<CheckCircle2 className="w-4 h-4" />}
        />
        <KpiCard
          label="MTD Campus Spend"
          value={formatPKR(
            (overview?.summary?.mtdPettyCashSpend ?? 0) + (overview?.summary?.mtdOperationalSpend ?? 0),
          )}
          hint={`Petty ${formatPKR(overview?.summary?.mtdPettyCashSpend ?? 0)} · Ops ${formatPKR(overview?.summary?.mtdOperationalSpend ?? 0)}`}
          icon={<ArrowUpRight className="w-4 h-4" />}
        />
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-slate-200">
        {[
          { id: 'vouchers', label: `Vouchers & Approvals (${overview?.vouchers?.length ?? 0})` },
          { id: 'imprest', label: `Petty Cash Imprest (${overview?.replenishments?.length ?? 0})` },
          { id: 'ledger', label: 'Daily Ledger & Export' },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id as any)}
            className={`px-4 py-2 text-xs font-medium border-b-2 cursor-pointer whitespace-nowrap ${
              tab === t.id
                ? 'border-indigo-800 text-indigo-900 font-semibold'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: VOUCHERS & APPROVALS */}
      {tab === 'vouchers' && (
        <div className="bg-white border border-slate-200 rounded-lg">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-60">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search voucher #, payee, title..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-md"
                />
              </div>

              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md text-xs">
                {[
                  { id: 'all', label: 'All Types' },
                  { id: 'petty_cash', label: 'Petty Cash' },
                  { id: 'operational', label: 'Operational' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    onClick={() => setTypeFilter(opt.id as any)}
                    className={`px-2.5 py-1 rounded cursor-pointer font-medium whitespace-nowrap ${
                      typeFilter === opt.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1 text-xs">
              {(['all', 'pending', 'approved', 'paid', 'rejected'] as const).map((st) => (
                <button
                  key={st}
                  onClick={() => setStatusFilter(st)}
                  className={`px-2.5 py-1 rounded border cursor-pointer capitalize whitespace-nowrap ${
                    statusFilter === st
                      ? 'bg-indigo-800 text-white border-indigo-800 font-semibold'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="py-3 px-4 font-semibold">Voucher # &amp; Date</th>
                  <th className="py-3 px-4 font-semibold">Particulars &amp; Payee</th>
                  <th className="py-3 px-4 font-semibold">Category &amp; Account</th>
                  <th className="py-3 px-4 font-semibold text-right">Amount</th>
                  <th className="py-3 px-4 font-semibold">Status</th>
                  <th className="py-3 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredVouchers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No expense vouchers match the active campus filter.
                    </td>
                  </tr>
                ) : (
                  filteredVouchers.map((v: any) => (
                    <tr key={v.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono font-semibold text-indigo-900">{v.voucherNumber}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                          {formatDateShort(v.expenseDate)} · {v.voucherType === 'petty_cash' ? 'Petty Cash' : 'Operational'}
                        </div>
                      </td>
                      <td className="py-3 px-4 max-w-sm">
                        <div className="font-semibold text-slate-900">{v.title}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {v.payeeName ? `Payee: ${v.payeeName}` : 'Counter / Vendor'}
                          {v.receiptRef ? ` · Receipt: ${v.receiptRef}` : ''}
                        </div>
                        {v.reviewNotes && (
                          <div className="text-[11px] text-slate-600 mt-0.5">Note: {v.reviewNotes}</div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="text-slate-800 font-medium">{v.category}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {v.accountName || 'Account pending'}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                        {formatPKR(v.amount)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <StatusLabel status={v.status} />
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {v.status === 'pending' && can('accounting.manage') && (
                            <>
                              <button
                                onClick={() => openDecision(v, 'approved')}
                                className="px-2 py-1 text-[11px] font-medium bg-indigo-50 text-indigo-800 border border-indigo-200 rounded hover:bg-indigo-100 cursor-pointer"
                              >
                                Approve
                              </button>
                              <button
                                onClick={() => openDecision(v, 'paid')}
                                className="px-2 py-1 text-[11px] font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800 cursor-pointer"
                              >
                                Pay
                              </button>
                              <button
                                onClick={() => openDecision(v, 'rejected')}
                                className="px-2 py-1 text-[11px] font-medium bg-rose-50 text-rose-800 border border-rose-200 rounded hover:bg-rose-100 cursor-pointer"
                              >
                                Reject
                              </button>
                            </>
                          )}
                          {v.status === 'approved' && can('accounting.manage') && (
                            <>
                              <button
                                onClick={() => openDecision(v, 'paid')}
                                className="px-2.5 py-1 text-[11px] font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800 cursor-pointer"
                              >
                                Disburse
                              </button>
                              <button
                                onClick={() => openDecision(v, 'rejected')}
                                className="px-2 py-1 text-[11px] font-medium bg-rose-50 text-rose-800 border border-rose-200 rounded hover:bg-rose-100 cursor-pointer"
                              >
                                Reject
                              </button>
                            </>
                          )}
                          <button
                            onClick={() =>
                              exportExpenseVoucherPdf({
                                schoolName,
                                campusName: activeCampusName,
                                voucherNumber: v.voucherNumber,
                                voucherType: v.voucherType,
                                status: v.status,
                                expenseDate: String(v.expenseDate).slice(0, 10),
                                category: v.category,
                                title: v.title,
                                payeeName: v.payeeName,
                                receiptRef: v.receiptRef,
                                description: v.cleanNotes,
                                accountName: v.accountName,
                                amount: Number(v.amount),
                                createdByName: v.createdByName,
                                approvedByName: v.approvedByName,
                                reviewNotes: v.reviewNotes,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-white border border-slate-200 text-slate-700 rounded hover:bg-slate-50 cursor-pointer"
                          >
                            <FileDown className="w-3 h-3 text-indigo-700" />
                            PDF
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: PETTY CASH IMPREST & REPLENISHMENT */}
      {tab === 'imprest' && (
        <div className="space-y-6 text-xs">
          <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-slate-500 uppercase tracking-wider font-semibold text-[11px]">
                Active Campus Petty Cash Account
              </div>
              <div className="text-lg font-bold text-slate-900 mt-0.5">
                {overview?.pettyCashAccount?.accountName}
              </div>
              <div className="text-slate-500 mt-0.5">
                Campus-isolated cash drawer for low-value daily operational vouchers and urgent reimbursements
              </div>
            </div>
            <div className="flex items-center gap-4">
              <div className="text-right">
                <div className="text-[11px] text-slate-500">Available Imprest Balance</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-indigo-900">
                  {formatPKR(overview?.pettyCashAccount?.currentBalance ?? 0)}
                </div>
              </div>
              {can('accounting.manage') && (
                <button
                  onClick={() => setReplenishOpen(true)}
                  className="px-3.5 py-2 bg-indigo-800 hover:bg-indigo-900 text-white font-semibold rounded-md cursor-pointer whitespace-nowrap"
                >
                  Replenish Fund
                </button>
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Petty Cash Replenishment History</h3>
                <p className="text-slate-500">Transfers from campus bank/cash counters into petty cash imprest</p>
              </div>
            </div>
            {!overview?.replenishments?.length ? (
              <div className="p-8 text-center text-slate-500">
                No petty cash replenishments recorded yet for {activeCampusName}.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-4">Reference #</th>
                    <th className="py-2.5 px-4">Narration</th>
                    <th className="py-2.5 px-4 text-right">Amount Credited</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {overview.replenishments.map((r: any) => (
                    <tr key={r.id}>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500">
                        {formatDateShort(r.txnDate)}
                      </td>
                      <td className="py-2.5 px-4 font-mono font-semibold text-indigo-900">{r.referenceNo}</td>
                      <td className="py-2.5 px-4 text-slate-700">{r.description}</td>
                      <td className="py-2.5 px-4 text-right font-mono font-bold text-emerald-700 tabular-nums">
                        +{formatPKR(r.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: DAILY LEDGER & EXPORT */}
      {tab === 'ledger' && (
        <div className="space-y-6 text-xs">
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">From Date</label>
                <input
                  type="date"
                  value={ledgerStart}
                  onChange={(e) => setLedgerStart(e.target.value)}
                  className="border border-slate-200 rounded px-2.5 py-1.5 font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">To Date</label>
                <input
                  type="date"
                  value={ledgerEnd}
                  onChange={(e) => setLedgerEnd(e.target.value)}
                  className="border border-slate-200 rounded px-2.5 py-1.5 font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Campus Account</label>
                <select
                  value={ledgerAccountId}
                  onChange={(e) => setLedgerAccountId(e.target.value)}
                  className="border border-slate-200 rounded px-2.5 py-1.5 bg-white"
                >
                  <option value="all">All Campus Accounts</option>
                  {(overview?.campusAccounts || []).map((a: any) => (
                    <option key={a.id} value={a.id}>
                      {a.accountName} ({a.accountType.replace('_', ' ')})
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-1">
                {[
                  { id: 'today', label: 'Today' },
                  { id: 'yesterday', label: 'Yesterday' },
                  { id: 'week', label: '7 Days' },
                  { id: 'month', label: 'This Month' },
                ].map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyDatePreset(p.id as any)}
                    className="px-2.5 py-1.5 border border-slate-200 rounded bg-slate-50 hover:bg-slate-100 text-slate-700 font-medium cursor-pointer whitespace-nowrap"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={handleExportDailyCsv}
                disabled={!ledgerData}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 font-semibold rounded-md cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Export Daily CSV
              </button>
              <button
                onClick={handleExportDailyPdf}
                disabled={!ledgerData}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-indigo-800 hover:bg-indigo-900 text-white font-semibold rounded-md cursor-pointer whitespace-nowrap"
              >
                <FileDown className="w-3.5 h-3.5" />
                Export Daily Ledger PDF
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              label="Opening Balance"
              value={formatPKR(ledgerData?.summary?.openingBalance ?? 0)}
              hint={`As of ${ledgerStart}`}
            />
            <KpiCard
              label="Total Inflows / Replenishments"
              value={formatPKR(ledgerData?.summary?.totalCredits ?? 0)}
              hint="Cash receipts & top-ups"
            />
            <KpiCard
              label="Total Disbursements"
              value={formatPKR(ledgerData?.summary?.totalDebits ?? 0)}
              hint={`${ledgerData?.summary?.entryCount ?? 0} ledger entries`}
            />
            <KpiCard
              label="Closing Balance"
              value={formatPKR(ledgerData?.summary?.closingBalance ?? 0)}
              hint={`As of ${ledgerEnd}`}
            />
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Daily Cash &amp; Expense Register ({activeCampusName})
                </h3>
                <p className="text-slate-500">
                  Chronological running-balance register reconciled with campus accounts
                </p>
              </div>
            </div>

            {ledgerLoading ? (
              <div className="p-8 text-center text-slate-500">Loading daily ledger...</div>
            ) : !ledgerData?.entries?.length ? (
              <div className="p-6">
                <EmptyState
                  title="No posted ledger transactions for this date range"
                  description="Switch to a wider range (like This Month) or disburse pending vouchers to record cash movements."
                  action={
                    <button
                      onClick={() => applyDatePreset('month')}
                      className="px-3.5 py-1.5 bg-indigo-800 text-white text-xs font-semibold rounded cursor-pointer"
                    >
                      View This Month
                    </button>
                  }
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                      <th className="py-2.5 px-4">Date</th>
                      <th className="py-2.5 px-4">Ref / Voucher #</th>
                      <th className="py-2.5 px-4">Description &amp; Category</th>
                      <th className="py-2.5 px-4">Account</th>
                      <th className="py-2.5 px-4 text-right">Inflow</th>
                      <th className="py-2.5 px-4 text-right">Outflow</th>
                      <th className="py-2.5 px-4 text-right">Running Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {ledgerData.entries.map((entry: any) => (
                      <tr key={entry.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                          {formatDateShort(entry.txnDate)}
                        </td>
                        <td className="py-2.5 px-4 font-mono font-semibold text-indigo-900 whitespace-nowrap">
                          {entry.referenceNo}
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-slate-900">{entry.description}</div>
                          <div className="text-[11px] text-slate-500">{entry.category}</div>
                        </td>
                        <td className="py-2.5 px-4 text-slate-700">{entry.accountName}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700 font-semibold whitespace-nowrap">
                          {entry.credit > 0 ? `+${formatPKR(entry.credit)}` : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-rose-700 font-semibold whitespace-nowrap">
                          {entry.debit > 0 ? `-${formatPKR(entry.debit)}` : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                          {formatPKR(entry.runningBalance)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {ledgerData?.unpostedVouchers?.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-4">
              <div className="font-semibold text-amber-950">
                Unposted Vouchers in Selected Date Range ({ledgerData.unpostedVouchers.length})
              </div>
              <p className="text-amber-800 mt-0.5">
                Pending or approved vouchers dated {ledgerStart} to {ledgerEnd} appear below and will enter the cash ledger once disbursed.
              </p>
              <div className="mt-2.5 divide-y divide-amber-200/70">
                {ledgerData.unpostedVouchers.map((uv: any) => (
                  <div key={uv.id} className="py-1.5 flex items-center justify-between gap-2">
                    <span>
                      <span className="font-mono font-semibold">{uv.voucherNumber}</span> · {uv.title}
                    </span>
                    <span className="font-mono font-semibold tabular-nums">
                      {formatPKR(uv.amount)} · {uv.status.toUpperCase()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* CREATE VOUCHER MODAL */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title={`Submit Expense Voucher (${activeCampusName})`} wide>
        <form onSubmit={handleCreateVoucher} className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-2">
            {[
              { id: 'petty_cash', title: 'Petty Cash Voucher', desc: 'Paid from Campus Petty Cash Imprest' },
              { id: 'operational', title: 'Operational Expense Voucher', desc: 'Paid via Campus Bank / Fee Counter' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setVoucherForm({ ...voucherForm, voucherType: opt.id as any })}
                className={`text-left p-3 rounded border cursor-pointer ${
                  voucherForm.voucherType === opt.id
                    ? 'border-indigo-700 bg-indigo-50/70'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="font-semibold text-slate-900">{opt.title}</div>
                <div className="text-[11px] text-slate-500 mt-0.5">{opt.desc}</div>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block font-medium mb-1">Voucher Particulars / Title *</label>
              <input
                required
                placeholder="e.g. Exam Answer Sheets & Whiteboard Markers"
                value={voucherForm.title}
                onChange={(e) => setVoucherForm({ ...voucherForm, title: e.target.value })}
                className="w-full border border-slate-200 rounded px-3 py-2"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Expense Category *</label>
              <select
                value={voucherForm.category}
                onChange={(e) => setVoucherForm({ ...voucherForm, category: e.target.value })}
                className="w-full border border-slate-200 rounded px-3 py-2 bg-white"
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-medium mb-1">Amount (PKR) *</label>
              <input
                required
                type="number"
                min="1"
                step="0.01"
                placeholder="2500"
                value={voucherForm.amount}
                onChange={(e) => setVoucherForm({ ...voucherForm, amount: e.target.value })}
                className="w-full border border-slate-200 rounded px-3 py-2 font-mono"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Expense Date *</label>
              <input
                required
                type="date"
                value={voucherForm.expenseDate}
                onChange={(e) => setVoucherForm({ ...voucherForm, expenseDate: e.target.value })}
                className="w-full border border-slate-200 rounded px-3 py-2 font-mono"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Payee / Staff / Collector Name</label>
              <input
                placeholder="e.g. Tariq Mahmood (Admin Officer)"
                value={voucherForm.payeeName}
                onChange={(e) => setVoucherForm({ ...voucherForm, payeeName: e.target.value })}
                className="w-full border border-slate-200 rounded px-3 py-2"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Bill / Cash Memo / Receipt Ref</label>
              <input
                placeholder="e.g. MEMO-4082"
                value={voucherForm.receiptRef}
                onChange={(e) => setVoucherForm({ ...voucherForm, receiptRef: e.target.value })}
                className="w-full border border-slate-200 rounded px-3 py-2 font-mono"
              />
            </div>

            {voucherForm.voucherType === 'operational' && (
              <div>
                <label className="block font-medium mb-1">Vendor (Optional)</label>
                <select
                  value={voucherForm.vendorId}
                  onChange={(e) => setVoucherForm({ ...voucherForm, vendorId: e.target.value })}
                  className="w-full border border-slate-200 rounded px-3 py-2 bg-white"
                >
                  <option value="">Direct / Walk-in Vendor</option>
                  {(overview?.vendors || []).map((v: any) => (
                    <option key={v.id} value={v.id}>{v.name}</option>
                  ))}
                </select>
              </div>
            )}

            <div className="sm:col-span-2">
              <label className="block font-medium mb-1">Detailed Remarks / Justification</label>
              <textarea
                rows={2}
                placeholder="Supporting justification for principal / bursar approval..."
                value={voucherForm.description}
                onChange={(e) => setVoucherForm({ ...voucherForm, description: e.target.value })}
                className="w-full border border-slate-200 rounded px-3 py-2"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="px-4 py-2 border border-slate-200 rounded cursor-pointer">
              Cancel
            </button>
            <button
              type="submit"
              disabled={submittingVoucher}
              className="px-4 py-2 bg-indigo-800 hover:bg-indigo-900 disabled:opacity-50 text-white font-semibold rounded cursor-pointer"
            >
              {submittingVoucher ? 'Submitting...' : 'Submit for Approval'}
            </button>
          </div>
        </form>
      </Modal>

      {/* VOUCHER APPROVAL / DISBURSEMENT MODAL */}
      <Modal
        open={Boolean(decisionModal)}
        onClose={() => setDecisionModal(null)}
        title={
          decisionModal?.decision === 'paid'
            ? `Disburse Voucher ${decisionModal.voucher.voucherNumber}`
            : decisionModal?.decision === 'approved'
              ? `Approve Voucher ${decisionModal.voucher.voucherNumber}`
              : `Reject Voucher ${decisionModal?.voucher?.voucherNumber || ''}`
        }
      >
        {decisionModal && (
          <form onSubmit={handleConfirmDecision} className="space-y-4 text-xs">
            <div className="p-3 bg-slate-50 border border-slate-200 rounded space-y-1">
              <div className="font-semibold text-slate-900">{decisionModal.voucher.title}</div>
              <div className="text-slate-600">
                {decisionModal.voucher.category} · Amount:{' '}
                <strong className="font-mono">{formatPKR(decisionModal.voucher.amount)}</strong>
              </div>
            </div>

            {decisionModal.decision === 'paid' && (
              <div>
                <label className="block font-medium mb-1">Disbursement Account *</label>
                <select
                  required
                  value={decisionAccountId}
                  onChange={(e) => setDecisionAccountId(e.target.value)}
                  className="w-full border border-slate-200 rounded px-3 py-2 bg-white"
                >
                  <option value="">Select cash or bank account...</option>
                  {(overview?.campusAccounts || []).map((a: any) => (
                    <option key={a.id} value={a.id}>
                      {a.accountName} ({formatPKR(a.currentBalance)})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block font-medium mb-1">Approval / Audit Note</label>
              <textarea
                rows={2}
                placeholder="Optional note stored in the immutable audit trail..."
                value={decisionNotes}
                onChange={(e) => setDecisionNotes(e.target.value)}
                className="w-full border border-slate-200 rounded px-3 py-2"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDecisionModal(null)} className="px-4 py-2 border border-slate-200 rounded cursor-pointer">
                Cancel
              </button>
              <button
                type="submit"
                disabled={processingDecision}
                className={`px-4 py-2 text-white font-semibold rounded cursor-pointer inline-flex items-center gap-1.5 ${
                  decisionModal.decision === 'rejected'
                    ? 'bg-rose-700 hover:bg-rose-800'
                    : decisionModal.decision === 'paid'
                      ? 'bg-emerald-700 hover:bg-emerald-800'
                      : 'bg-indigo-800 hover:bg-indigo-900'
                }`}
              >
                {decisionModal.decision === 'rejected' ? (
                  <XCircle className="w-3.5 h-3.5" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                {processingDecision
                  ? 'Processing...'
                  : decisionModal.decision === 'paid'
                    ? 'Confirm Disbursement'
                    : decisionModal.decision === 'approved'
                      ? 'Approve Voucher'
                      : 'Reject Voucher'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* REPLENISH PETTY CASH MODAL */}
      <Modal open={replenishOpen} onClose={() => setReplenishOpen(false)} title={`Replenish Petty Cash (${activeCampusName})`}>
        <form onSubmit={handleReplenish} className="space-y-4 text-xs">
          <div>
            <label className="block font-medium mb-1">Funding Source</label>
            <select
              value={replenishForm.sourceAccountId}
              onChange={(e) => setReplenishForm({ ...replenishForm, sourceAccountId: e.target.value })}
              className="w-full border border-slate-200 rounded px-3 py-2 bg-white"
            >
              {(overview?.fundingAccounts || []).map((a: any) => (
                <option key={a.id} value={a.id}>
                  {a.accountName} (Balance: {formatPKR(a.currentBalance)})
                </option>
              ))}
              <option value="external_cash_deposit">External / Head Office Cash Injection</option>
            </select>
          </div>

          <div>
            <label className="block font-medium mb-1">Top-Up Amount (PKR) *</label>
            <input
              required
              type="number"
              min="1"
              step="0.01"
              placeholder="25000"
              value={replenishForm.amount}
              onChange={(e) => setReplenishForm({ ...replenishForm, amount: e.target.value })}
              className="w-full border border-slate-200 rounded px-3 py-2 font-mono"
            />
          </div>

          <div>
            <label className="block font-medium mb-1">Remarks</label>
            <input
              value={replenishForm.remarks}
              onChange={(e) => setReplenishForm({ ...replenishForm, remarks: e.target.value })}
              className="w-full border border-slate-200 rounded px-3 py-2"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setReplenishOpen(false)} className="px-4 py-2 border border-slate-200 rounded cursor-pointer">
              Cancel
            </button>
            <button
              type="submit"
              disabled={replenishing}
              className="px-4 py-2 bg-indigo-800 hover:bg-indigo-900 disabled:opacity-50 text-white font-semibold rounded cursor-pointer"
            >
              {replenishing ? 'Transferring...' : 'Replenish Petty Cash'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
