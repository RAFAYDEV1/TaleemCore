import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Receipt, CreditCard, Plus, Printer, Trash2, FilePlus2, CheckSquare, Clock, Smartphone, Building2, Search, CheckCircle2 } from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { PageHeader, StatusLabel, Modal, PrintSheetModal, KpiCard } from '../components/UiPrimitives';
import { FeeCatalogEditor } from '../components/FeeCatalogEditor';
import { GatewayCheckoutModal, type GatewayChallanTarget, type PakistaniGatewayProvider } from '../components/GatewayCheckoutModal';
import { formatPKR, formatDateShort } from '../lib/formatters';
import { useFormState } from '../lib/useFormState';
import { todayPK, monthStartPK } from '../lib/today';

interface ExtraFeeItem {
  description: string;
  amount: string;
}

const TYPE_PREFIX = { monthly: 'CH', exam: 'EX', admission: 'AD', custom: 'CU' };

/** Remounts on a campus or year change, so no class, section or structure of the old one survives. */
export const FeesModule: React.FC = () => {
  const { activeCampusId, activeAcademicYearId } = useErp();
  return <FeesScreen key={`${activeCampusId}|${activeAcademicYearId}`} />;
};

const FeesScreen: React.FC = () => {
  const { apiFetch, activeCampusId, bootstrap, can, notify } = useErp();
  const [catalogDraft, setCatalogDraft] = useState<{ categories: any[]; discounts: any[] } | null>(null);
  const [data, setData] = useState<any>(null);
  const [gatewayData, setGatewayData] = useState<any>(null);
  const [tab, setTab] = useState<'challans' | 'generator' | 'gateways' | 'payments' | 'structures' | 'defaulters' | 'late_fees'>('challans');
  const [filterStatus, setFilterStatus] = useState('all');

  const [lateAsOfDate, setLateAsOfDate] = useState(() => todayPK());
  const [latePreview, setLatePreview] = useState<any>(null);
  const [latePolicyForm, setLatePolicyForm] = useState({
    lateFeeGraceDays: 5,
    lateFeeType: 'fixed' as 'fixed' | 'percentage',
    lateFeeValue: 500,
    autoApplyLateFee: false,
  });
  const [savingLatePolicy, setSavingLatePolicy] = useState(false);
  const [applyingLateFees, setApplyingLateFees] = useState(false);

  const [payTarget, setPayTarget] = useState<any | null>(null);
  // One key per opened dialog, so a double click is recorded once.
  const payKey = useMemo(() => crypto.randomUUID(), [payTarget]);
  const [checkoutTarget, setCheckoutTarget] = useState<GatewayChallanTarget | null>(null);
  const [checkoutProvider, setCheckoutProvider] = useState<PakistaniGatewayProvider>('jazzcash');
  const [oneBillQuery, setOneBillQuery] = useState('');
  const [oneBillResult, setOneBillResult] = useState<any | null>(null);
  const [inquiringOneBill, setInquiringOneBill] = useState(false);
  const [togglingProvider, setTogglingProvider] = useState<string | null>(null);
  const [printChallans, setPrintChallans] = useState<any[]>([]);
  const [printReceipt, setPrintReceipt] = useState<any | null>(null);
  const [structModalOpen, setStructModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [genForm, setGenForm, resetGenForm] = useFormState({
    challanType: 'monthly' as 'monthly' | 'exam' | 'admission' | 'custom',
    targetMode: 'campus' as 'campus' | 'class' | 'section' | 'student',
    feeStructureId: '',
    classId: '',
    sectionId: '',
    studentId: '',
    billingMonth: monthStartPK(),
    dueDate: todayPK(10),
    includeTransportFee: true,
    carryForwardArrears: false,
    skipAlreadyBilled: true,
    paymentInstructions: '',
  });
  const [extraItems, setExtraItems] = useState<ExtraFeeItem[]>([]);
  const [lastGenerated, setLastGenerated] = useState<any[]>([]);
  const [generating, setGenerating] = useState(false);

  const [payForm, setPayForm, resetPayForm] = useFormState({ amount: '', paymentMethod: 'cash', accountId: '', notes: '' });

  const [structForm, setStructForm] = useState({
    name: '',
    classId: '',
    billingFrequency: 'monthly',
    items: [
      { categoryId: 'cat-tuition', categoryName: 'Monthly Tuition Fee', amount: '12500' },
      { categoryId: 'cat-comp', categoryName: 'Computer & Science Lab', amount: '1500' },
    ],
  });

  const campusClasses = (bootstrap?.classes || []).filter((c) => c.campusId === activeCampusId);
  const campusSections = (bootstrap?.sections || []).filter((s) => s.campusId === activeCampusId);
  const classMap = Object.fromEntries(campusClasses.map((c) => [c.id, c.name]));
  const sectionMap = Object.fromEntries(campusSections.map((s) => [s.id, s.name]));

  const loadLatePreview = useCallback(
    async (dateStr: string) => {
      try {
        const res = await apiFetch(`/api/fees/late-fee/preview?asOfDate=${encodeURIComponent(dateStr)}`);
        setLatePreview(res);
        if (res.policy) {
          setLatePolicyForm({
            lateFeeGraceDays: Number(res.policy.lateFeeGraceDays ?? 5),
            lateFeeType: res.policy.lateFeeType === 'percentage' ? 'percentage' : 'fixed',
            lateFeeValue: Number(res.policy.lateFeeValue ?? 500),
            autoApplyLateFee: Boolean(res.policy.autoApplyLateFee),
          });
        }
      } catch (err: any) {
        notify(err.message, 'error');
      }
    },
    [apiFetch, notify],
  );

  const loadGatewayStatus = useCallback(async () => {
    try {
      const gw = await apiFetch('/api/fees/gateways/status');
      setGatewayData(gw);
    } catch {
      // Optional secondary refresh
    }
  }, [apiFetch]);

  const handleReversePayment = async (p: any) => {
    const reason = window.prompt(`Reverse receipt ${p.receiptNumber} (${formatPKR(p.amount)})? The challan becomes owed again. Give the reason:`)?.trim();
    if (!reason) return;
    try {
      await apiFetch(`/api/fees/payments/${p.id}/reverse`, { method: 'POST', body: JSON.stringify({ reason }) });
      notify('Payment reversed.');
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const load = useCallback(async () => {
    try {
      const [res, gw] = await Promise.all([
        apiFetch('/api/fees/overview'),
        apiFetch('/api/fees/gateways/status').catch(() => null),
      ]);
      setData(res);
      if (gw) setGatewayData(gw);
      setGenForm((prev) => ({
        ...prev,
        feeStructureId: prev.feeStructureId || res.structures?.[0]?.id || '',
        paymentInstructions: prev.paymentInstructions || res.defaultChallanInstructions || '',
      }));
    } catch (err: any) {
      notify(err.message, 'error');
    }
  }, [apiFetch, notify]);

  useEffect(() => {
    load();
  }, [load, activeCampusId]);

  useEffect(() => {
    if (tab === 'late_fees') {
      loadLatePreview(lateAsOfDate);
    } else if (tab === 'gateways') {
      loadGatewayStatus();
    }
  }, [tab, lateAsOfDate, activeCampusId, loadLatePreview, loadGatewayStatus]);

  // Live preview of matching students and computed fee amounts for the Challan Generator
  const previewRows = useMemo(() => {
    if (!data) return [];
    const studentsList: any[] = data.eligibleStudents || [];
    const selectedStructure =
      genForm.challanType === 'custom'
        ? null
        : (data.structures || []).find((s: any) => s.id === genForm.feeStructureId) || null;

    const effectiveClassId =
      genForm.targetMode === 'class' ? genForm.classId || selectedStructure?.classId || '' : '';

    const matched = studentsList.filter((stu) => {
      if (genForm.targetMode === 'student') return stu.studentId === genForm.studentId;
      if (genForm.targetMode === 'section') return stu.sectionId === genForm.sectionId;
      if (genForm.targetMode === 'class') return effectiveClassId ? stu.classId === effectiveClassId : true;
      return true;
    });

    const baseAmt = selectedStructure
      ? selectedStructure.items.reduce((s: number, it: any) => s + Number(it.amount || 0), 0)
      : 0;
    const extraAmt = extraItems.reduce((s, it) => s + Math.max(0, Number(it.amount || 0)), 0);

    const billedSet = new Set(
      (data.invoices || [])
        .filter(
          (inv: any) =>
            inv.billingMonth.slice(0, 7) === genForm.billingMonth.slice(0, 7) &&
            inv.invoiceNumber.startsWith(`${TYPE_PREFIX[genForm.challanType]}-`),
        )
        .map((inv: any) => inv.studentId),
    );

    const discounts: any[] = data.discounts || [];

    return matched.map((stu) => {
      const transport = genForm.includeTransportFee ? Number(stu.transportFee || 0) : 0;
      const discountable = baseAmt + extraAmt + transport;
      let concession = 0;
      if (genForm.challanType === 'monthly' || selectedStructure) {
        for (const cid of stu.concessionIds || []) {
          const disc = discounts.find((d) => d.id === cid && d.isActive);
          if (!disc) continue;
          concession +=
            disc.calcType === 'percentage' ? Math.round((discountable * disc.value) / 100) : disc.value;
        }
      }
      concession = Math.min(discountable, concession);
      const arrears = genForm.carryForwardArrears ? Number(stu.outstandingArrears || 0) : 0;
      const netPayable = Math.max(0, discountable + arrears - concession);
      const alreadyBilled = billedSet.has(stu.studentId);
      const willSkip = genForm.skipAlreadyBilled && alreadyBilled;

      return {
        ...stu,
        baseAmt,
        extraAmt,
        transport,
        concession,
        arrears,
        netPayable,
        alreadyBilled,
        willSkip,
      };
    });
  }, [data, genForm, extraItems]);

  const previewSummary = useMemo(() => {
    const activeRows = previewRows.filter((r) => !r.willSkip);
    return {
      totalMatched: previewRows.length,
      toGenerateCount: activeRows.length,
      skippedCount: previewRows.length - activeRows.length,
      totalPayable: activeRows.reduce((s, r) => s + r.netPayable, 0),
    };
  }, [previewRows]);

  const handleGenerateChallans = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenerating(true);
    try {
      const res = await apiFetch('/api/fees/challans/generate', {
        method: 'POST',
        body: JSON.stringify({
          ...genForm,
          feeStructureId: genForm.challanType === 'custom' ? null : genForm.feeStructureId || null,
          extraItems: extraItems
            .filter((i) => i.description.trim() && Number(i.amount) > 0)
            .map((i) => ({ description: i.description.trim(), amount: Number(i.amount) })),
        }),
      });
      setLastGenerated(res.invoices || []);
      notify(
        `Generated ${res.generated} fee challan${res.generated === 1 ? '' : 's'}${
          res.skipped > 0 ? ` (${res.skipped} already billed skipped)` : ''
        }.${res.smsSkipped > 0 ? ` ${res.smsSkipped} SMS were NOT sent: too many for one go.` : ''}`,
      );
      // Reset first: load() then picks the default fee structure again.
      resetGenForm();
      setExtraItems([]);
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleCreateStructure = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/fees/structures', {
        method: 'POST',
        body: JSON.stringify({
          name: structForm.name,
          classId: structForm.classId || null,
          billingFrequency: structForm.billingFrequency,
          items: structForm.items
            .filter((it) => it.categoryName.trim() && Number(it.amount) > 0)
            .map((it) => ({
              categoryId: it.categoryId,
              categoryName: it.categoryName.trim(),
              amount: Number(it.amount),
            })),
        }),
      });
      notify('Fee structure created.');
      setStructModalOpen(false);
      setStructForm({
        name: '',
        classId: '',
        billingFrequency: 'monthly',
        items: [
          { categoryId: 'cat-tuition', categoryName: 'Monthly Tuition Fee', amount: '12500' },
          { categoryId: 'cat-comp', categoryName: 'Computer & Science Lab', amount: '1500' },
        ],
      });
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleVoidChallan = async (inv: any) => {
    setSaving(true);
    try {
      await apiFetch(`/api/fees/challans/${inv.id}`, { method: 'DELETE' });
      notify(`Removed unpaid challan ${inv.invoiceNumber}.`);
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCollectPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    setSaving(true);
    try {
      const res = await apiFetch(`/api/fees/challans/${payTarget.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({
          ...payForm,
          idempotencyKey: payKey,
        }),
      });
      notify(`Receipt ${res.payment.receiptNumber} recorded!`);
      setPayTarget(null);
      await load();
      resetPayForm();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const openOnlineCheckout = (challan: GatewayChallanTarget, provider: PakistaniGatewayProvider = 'jazzcash') => {
    setCheckoutProvider(provider);
    setCheckoutTarget(challan);
  };

  const handleToggleGateway = async (providerId: 'jazzcash' | 'easypaisa' | '1bill', nextEnabled: boolean) => {
    setTogglingProvider(providerId);
    try {
      const payload =
        providerId === 'jazzcash'
          ? { jazzcashEnabled: nextEnabled }
          : providerId === 'easypaisa'
            ? { easypaisaEnabled: nextEnabled }
            : { oneBillEnabled: nextEnabled };
      await apiFetch('/api/fees/gateways/config', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      notify(`${providerId === '1bill' ? '1-Bill / 1Link' : providerId.toUpperCase()} ${nextEnabled ? 'enabled' : 'disabled'}.`);
      await load();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setTogglingProvider(null);
    }
  };

  const handleOneBillInquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!oneBillQuery.trim()) return;
    setInquiringOneBill(true);
    setOneBillResult(null);
    try {
      const res = await apiFetch('/api/fees/gateway/1bill-inquiry', {
        method: 'POST',
        body: JSON.stringify({ consumerId: oneBillQuery.trim() }),
      });
      setOneBillResult(res.inquiry);
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setInquiringOneBill(false);
    }
  };

  const handleSaveLatePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingLatePolicy(true);
    try {
      await apiFetch('/api/fees/late-fee/policy', {
        method: 'PATCH',
        body: JSON.stringify({
          lateFeeGraceDays: Number(latePolicyForm.lateFeeGraceDays),
          lateFeeType: latePolicyForm.lateFeeType,
          lateFeeValue: Number(latePolicyForm.lateFeeValue),
          autoApplyLateFee: latePolicyForm.autoApplyLateFee,
        }),
      });
      notify('Late fee surcharge policy saved.');
      await loadLatePreview(lateAsOfDate);
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSavingLatePolicy(false);
    }
  };

  const handleApplyLateFees = async () => {
    setApplyingLateFees(true);
    try {
      const res = await apiFetch('/api/fees/late-fee/apply', {
        method: 'POST',
        body: JSON.stringify({ asOfDate: lateAsOfDate }),
      });
      if (res.appliedCount > 0) {
        notify(`Applied surcharges to ${res.appliedCount} overdue challan(s) totaling ${formatPKR(res.totalSurcharge)} and dispatched Fee Notifications.${res.smsSkipped > 0 ? ` ${res.smsSkipped} SMS were NOT sent: too many for one go.` : ''}`);
      } else {
        notify('No eligible overdue challans found for the selected as-of date.', 'info');
      }
      await load();
      await loadLatePreview(lateAsOfDate);
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setApplyingLateFees(false);
    }
  };

  if (!data) return <div className="text-sm text-slate-500">Loading fee ledger...</div>;

  // The server settles an online payment only where a gateway is live.
  const payOnline = Boolean(data.onlinePaymentsLive);
  const depositAccounts = data.accounts.filter((a: any) => a.accountType !== 'petty_cash');
  const totalBilled = data.invoices.reduce((s: number, i: any) => s + Number(i.totalAmount), 0);
  const totalCollected = data.invoices.reduce((s: number, i: any) => s + Number(i.paidAmount), 0);
  const defaulters = data.invoices.filter((i: any) => i.status === 'overdue' || i.status === 'unpaid' || i.status === 'partial');
  const filteredInvoices = data.invoices.filter((i: any) => (filterStatus === 'all' ? true : i.status === filterStatus));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fee Management & Challan Generator"
        subtitle="Pakistani 3-copy bank challan generator, concessions, transport billing, and counter/bank receipts"
        actions={
          can('fees.manage') && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => setStructModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-md cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> New Fee Structure
              </button>
              <button
                onClick={() => setTab('generator')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-800 hover:bg-indigo-900 text-white text-xs font-semibold rounded-md cursor-pointer"
              >
                <FilePlus2 className="w-4 h-4" /> Open Challan Generator
              </button>
            </div>
          )
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard label="Total Billed" value={formatPKR(totalBilled)} />
        <KpiCard label="Total Collected" value={formatPKR(totalCollected)} />
        <KpiCard label="Outstanding Receivables" value={formatPKR(Math.max(0, totalBilled - totalCollected))} />
        <KpiCard label="Open / Defaulter Challans" value={defaulters.length} />
      </div>

      <div className="flex flex-wrap gap-1 border-b border-slate-200">
        {[
          { id: 'challans', label: `Fee Challans (${data.invoices.length})` },
          ...(can('fees.manage') ? [{ id: 'generator', label: 'Challan Generator' }] : []),
          { id: 'gateways', label: 'Online Gateways (JazzCash / Easypaisa / 1-Bill)' },
          { id: 'payments', label: `Receipts & Payments (${data.payments.length})` },
          { id: 'defaulters', label: `Defaulters (${defaulters.length})` },
          { id: 'late_fees', label: 'Late Fee Automation' },
          { id: 'structures', label: 'Fee Structures & Concessions' },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id as any)}
            className={`px-4 py-2 text-xs font-medium border-b-2 cursor-pointer whitespace-nowrap ${
              tab === t.id ? 'border-indigo-800 text-indigo-900 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'generator' && can('fees.manage') && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          {/* Generator Configuration Form */}
          <form onSubmit={handleGenerateChallans} className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4 text-xs">
            <div className="border-b border-slate-100 pb-3">
              <h3 className="text-sm font-semibold text-slate-900">Configure Fee Challan Batch</h3>
              <p className="text-slate-500 mt-0.5">Generate single-student, section, class, or campus-wide challans with live concession &amp; transport calculation.</p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Challan Type</label>
                <select
                  value={genForm.challanType}
                  onChange={(e) => {
                    const nextType = e.target.value as any;
                    setGenForm({
                      ...genForm,
                      challanType: nextType,
                      skipAlreadyBilled: nextType === 'monthly',
                    });
                  }}
                  className="w-full border border-slate-200 rounded px-2.5 py-2 bg-white"
                >
                  <option value="monthly">Monthly Tuition Challan</option>
                  <option value="exam">Examination Fund Challan</option>
                  <option value="admission">Admission / Registration</option>
                  <option value="custom">Custom Supplementary</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Recipient Scope</label>
                <select
                  value={genForm.targetMode}
                  onChange={(e) => setGenForm({ ...genForm, targetMode: e.target.value as any })}
                  className="w-full border border-slate-200 rounded px-2.5 py-2 bg-white"
                >
                  <option value="campus">Whole Campus</option>
                  <option value="class">Specific Class</option>
                  <option value="section">Specific Section</option>
                  <option value="student">Single Student</option>
                </select>
              </div>
            </div>

            {genForm.targetMode === 'class' && (
              <div>
                <label className="block font-medium text-slate-700 mb-1">Target Class</label>
                <select
                  value={genForm.classId}
                  onChange={(e) => setGenForm({ ...genForm, classId: e.target.value })}
                  className="w-full border border-slate-200 rounded px-2.5 py-2 bg-white"
                >
                  <option value="">Use Structure Default / All Classes</option>
                  {campusClasses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {genForm.targetMode === 'section' && (
              <div>
                <label className="block font-medium text-slate-700 mb-1">Target Section *</label>
                <select
                  required
                  value={genForm.sectionId}
                  onChange={(e) => setGenForm({ ...genForm, sectionId: e.target.value })}
                  className="w-full border border-slate-200 rounded px-2.5 py-2 bg-white"
                >
                  <option value="">Select section...</option>
                  {campusSections.map((s) => (
                    <option key={s.id} value={s.id}>
                      {classMap[s.classId]} — {s.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {genForm.targetMode === 'student' && (
              <div>
                <label className="block font-medium text-slate-700 mb-1">Select Student *</label>
                <select
                  required
                  value={genForm.studentId}
                  onChange={(e) => setGenForm({ ...genForm, studentId: e.target.value })}
                  className="w-full border border-slate-200 rounded px-2.5 py-2 bg-white"
                >
                  <option value="">Choose student...</option>
                  {(data.eligibleStudents || []).map((stu: any) => (
                    <option key={stu.studentId} value={stu.studentId}>
                      {stu.fullName} ({stu.admissionNumber}) — {classMap[stu.classId]}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {genForm.challanType !== 'custom' && (
              <div>
                <label className="block font-medium text-slate-700 mb-1">Base Fee Structure</label>
                <select
                  value={genForm.feeStructureId}
                  onChange={(e) => setGenForm({ ...genForm, feeStructureId: e.target.value })}
                  className="w-full border border-slate-200 rounded px-2.5 py-2 bg-white"
                >
                  <option value="">None (Custom items only)</option>
                  {(data.structures || []).map((st: any) => (
                    <option key={st.id} value={st.id}>
                      {st.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Billing Month</label>
                <input
                  type="date"
                  required
                  value={genForm.billingMonth}
                  onChange={(e) => setGenForm({ ...genForm, billingMonth: e.target.value })}
                  className="w-full border border-slate-200 rounded px-2.5 py-2 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Due Date</label>
                <input
                  type="date"
                  required
                  value={genForm.dueDate}
                  onChange={(e) => setGenForm({ ...genForm, dueDate: e.target.value })}
                  className="w-full border border-slate-200 rounded px-2.5 py-2 font-mono"
                />
              </div>
            </div>

            {/* Extra / Custom Line Items */}
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between">
                <label className="font-medium text-slate-700">Additional / Custom Line Items</label>
                <button
                  type="button"
                  onClick={() => setExtraItems((prev) => [...prev, { description: '', amount: '' }])}
                  className="text-indigo-700 hover:underline font-medium cursor-pointer"
                >
                  + Add Charge
                </button>
              </div>
              {extraItems.map((item, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    type="text"
                    placeholder="e.g. Exam Paper Fund"
                    value={item.description}
                    onChange={(e) =>
                      setExtraItems((prev) => prev.map((x, i) => (i === idx ? { ...x, description: e.target.value } : x)))
                    }
                    className="flex-1 border border-slate-200 rounded px-2.5 py-1.5"
                  />
                  <input
                    type="number"
                    placeholder="PKR"
                    min="0"
                    value={item.amount}
                    onChange={(e) =>
                      setExtraItems((prev) => prev.map((x, i) => (i === idx ? { ...x, amount: e.target.value } : x)))
                    }
                    className="w-24 border border-slate-200 rounded px-2.5 py-1.5 font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setExtraItems((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-1.5 text-slate-400 hover:text-rose-700 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            {/* Billing Options */}
            <div className="p-3 bg-slate-50 border border-slate-200 rounded space-y-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={genForm.includeTransportFee}
                  onChange={(e) => setGenForm({ ...genForm, includeTransportFee: e.target.checked })}
                />
                <span>Include assigned student bus/transport fee automatically</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={genForm.carryForwardArrears}
                  onChange={(e) => setGenForm({ ...genForm, carryForwardArrears: e.target.checked })}
                />
                <span>Include previous unpaid challan arrears on new challan</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={genForm.skipAlreadyBilled}
                  onChange={(e) => setGenForm({ ...genForm, skipAlreadyBilled: e.target.checked })}
                />
                <span>Skip students already billed for this billing month</span>
              </label>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Bank &amp; Payment Instructions</label>
              <textarea
                rows={2}
                value={genForm.paymentInstructions}
                onChange={(e) => setGenForm({ ...genForm, paymentInstructions: e.target.value })}
                className="w-full border border-slate-200 rounded px-2.5 py-1.5"
              />
            </div>

            <button
              type="submit"
              disabled={generating || previewSummary.toGenerateCount === 0}
              className="w-full py-2.5 bg-indigo-800 hover:bg-indigo-900 disabled:opacity-50 text-white font-semibold rounded-md cursor-pointer"
            >
              {generating
                ? 'Generating Challans...'
                : `Generate ${previewSummary.toGenerateCount} Challan${previewSummary.toGenerateCount === 1 ? '' : 's'} (${formatPKR(previewSummary.totalPayable)})`}
            </button>
          </form>

          {/* Live Calculation Preview & Generated Batch Output */}
          <div className="xl:col-span-7 space-y-4">
            {lastGenerated.length > 0 && (
              <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2 text-emerald-900">
                  <CheckSquare className="w-4 h-4 text-emerald-700" />
                  <span>
                    <strong>{lastGenerated.length}</strong> new fee challan{lastGenerated.length === 1 ? '' : 's'} generated and saved to PostgreSQL ledger.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setPrintChallans(lastGenerated)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-800 text-white font-semibold rounded cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" /> Bulk Print Generated ({lastGenerated.length})
                </button>
              </div>
            )}

            <div className="bg-white border border-slate-200 rounded-lg">
              <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Live Generation Preview</h3>
                  <p className="text-xs text-slate-500">
                    Will generate <strong className="font-mono">{previewSummary.toGenerateCount}</strong> challans ·{' '}
                    <strong className="font-mono">{previewSummary.skippedCount}</strong> skipped · Net Total{' '}
                    <strong className="font-mono text-indigo-900">{formatPKR(previewSummary.totalPayable)}</strong>
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto max-h-[480px] overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2.5 px-3">Student</th>
                      <th className="py-2.5 px-3">Class / Sec</th>
                      <th className="py-2.5 px-3 text-right">Base + Extra</th>
                      <th className="py-2.5 px-3 text-right">Transport</th>
                      <th className="py-2.5 px-3 text-right">Concession</th>
                      <th className="py-2.5 px-3 text-right">Arrears</th>
                      <th className="py-2.5 px-3 text-right">Net Payable</th>
                      <th className="py-2.5 px-3">Batch Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {previewRows.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-8 text-center text-slate-500">
                          No active students match the selected recipient scope.
                        </td>
                      </tr>
                    ) : (
                      previewRows.map((row) => (
                        <tr key={row.studentId} className={row.willSkip ? 'bg-slate-50/70 opacity-60' : 'hover:bg-slate-50/60'}>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-slate-900">{row.fullName}</div>
                            <div className="font-mono text-[11px] text-slate-400">{row.admissionNumber}</div>
                          </td>
                          <td className="py-2.5 px-3 text-slate-600">
                            {classMap[row.classId] || '—'} {sectionMap[row.sectionId] ? `· ${sectionMap[row.sectionId]}` : ''}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            {formatPKR(row.baseAmt + row.extraAmt)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                            {row.transport > 0 ? formatPKR(row.transport) : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">
                            {row.concession > 0 ? `-${formatPKR(row.concession)}` : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700">
                            {row.arrears > 0 ? formatPKR(row.arrears) : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                            {formatPKR(row.netPayable)}
                          </td>
                          <td className="py-2.5 px-3">
                            {row.willSkip ? (
                              <span className="inline-block px-2 py-0.5 text-[11px] font-medium rounded bg-slate-200 text-slate-700">
                                Already Billed
                              </span>
                            ) : (
                              <span className="inline-block px-2 py-0.5 text-[11px] font-medium rounded bg-indigo-50 text-indigo-800 border border-indigo-200">
                                Will Generate
                              </span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {(tab === 'challans' || tab === 'defaulters') && (
        <div className="bg-white border border-slate-200 rounded-lg">
          {tab === 'challans' && (
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {['all', 'unpaid', 'partial', 'overdue', 'paid', 'void'].map((st) => (
                  <button
                    key={st}
                    onClick={() => setFilterStatus(st)}
                    className={`px-3 py-1 text-xs font-medium rounded border cursor-pointer ${
                      filterStatus === st ? 'bg-indigo-800 text-white border-indigo-800' : 'bg-white text-slate-600 border-slate-200'
                    }`}
                  >
                    {st.toUpperCase()}
                  </button>
                ))}
              </div>
              {filteredInvoices.length > 0 && (
                <button
                  onClick={() => setPrintChallans(filteredInvoices.slice(0, 15))}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" /> Bulk Print View ({Math.min(15, filteredInvoices.length)})
                </button>
              )}
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="py-3 px-4">Challan #</th>
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4">Month / Due</th>
                  <th className="py-3 px-4">Total</th>
                  <th className="py-3 px-4">Paid</th>
                  <th className="py-3 px-4">Balance</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(tab === 'defaulters' ? defaulters : filteredInvoices).map((inv: any) => {
                  const bal = Math.max(0, Number(inv.totalAmount) - Number(inv.paidAmount));
                  return (
                    <tr key={inv.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-mono font-semibold text-indigo-900">{inv.invoiceNumber}</div>
                        {inv.oneBillNumber && (
                          <div className="font-mono text-[10px] text-slate-400">1-Bill: {inv.oneBillNumber}</div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold">{inv.studentName}</div>
                        <div className="font-mono text-slate-400">{inv.admissionNumber}</div>
                      </td>
                      <td className="py-3 px-4 font-mono">
                        <div>{inv.billingMonth.slice(0, 7)}</div>
                        <div className="text-slate-400">Due {formatDateShort(inv.dueDate)}</div>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums">{formatPKR(inv.totalAmount)}</td>
                      <td className="py-3 px-4 font-mono tabular-nums text-emerald-700">{formatPKR(inv.paidAmount)}</td>
                      <td className="py-3 px-4 font-mono tabular-nums font-semibold">{formatPKR(bal)}</td>
                      <td className="py-3 px-4"><StatusLabel status={inv.status} /></td>
                      <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                        <button onClick={() => setPrintChallans([inv])} className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-200 rounded hover:bg-slate-50 cursor-pointer">
                          <Printer className="w-3.5 h-3.5" /> Challan
                        </button>
                        {bal > 0 && payOnline && (
                          <button
                            onClick={() => openOnlineCheckout(inv, 'jazzcash')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 border border-emerald-200 bg-emerald-50 text-emerald-800 font-semibold rounded hover:bg-emerald-100 cursor-pointer"
                          >
                            <Smartphone className="w-3.5 h-3.5" /> Pay Online
                          </button>
                        )}
                        {bal > 0 && can('fees.collect') && (
                          <button
                            onClick={() => {
                              setPayTarget(inv);
                              setPayForm({ amount: String(bal), paymentMethod: 'cash', accountId: depositAccounts[0]?.id || '', notes: '' });
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-indigo-800 text-white font-semibold rounded hover:bg-indigo-900 cursor-pointer"
                          >
                            <CreditCard className="w-3.5 h-3.5" /> Collect
                          </button>
                        )}
                        {Number(inv.paidAmount) === 0 && inv.status !== 'void' && can('fees.manage') && (
                          <button
                            disabled={saving}
                            onClick={() => handleVoidChallan(inv)}
                            title="Void unpaid challan"
                            className="inline-flex items-center p-1.5 border border-slate-200 text-slate-400 hover:text-rose-700 hover:border-rose-200 disabled:opacity-50 rounded cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'gateways' && (
        <div className="space-y-6 text-xs">
          {!payOnline && (
            <div className="p-3.5 bg-amber-50 border border-amber-200 rounded text-amber-900">
              Online payments are not connected for this school yet. Record JazzCash, Easypaisa and bank payments with &ldquo;Collect&rdquo; on the challan.
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              label="Online Gateway Collections"
              value={formatPKR(gatewayData?.summary?.totalOnlineCollected ?? 0)}
              hint={`${gatewayData?.summary?.verifiedCount ?? 0} verified online txn(s)`}
            />
            <KpiCard
              label="JazzCash Volume"
              value={formatPKR(gatewayData?.summary?.jazzcashTotal ?? 0)}
              hint="MWallet & Debit/Credit Card"
            />
            <KpiCard
              label="Easypaisa Volume"
              value={formatPKR(gatewayData?.summary?.easypaisaTotal ?? 0)}
              hint="Easypaisa Mobile Account"
            />
            <KpiCard
              label="1-Bill / 1Link Volume"
              value={formatPKR(gatewayData?.summary?.oneBillTotal ?? 0)}
              hint="Bank Apps & Raast Settlement"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {(gatewayData?.providers || [
              { id: 'jazzcash', name: 'JazzCash', subtitle: 'Mobile Account (MWallet) & Debit/Credit Card', enabled: true, settlementTarget: 'JazzCash Merchant Wallet' },
              { id: 'easypaisa', name: 'Easypaisa', subtitle: 'Easypaisa Mobile Account (MA) & OTC Token', enabled: true, settlementTarget: 'Easypaisa Merchant Wallet' },
              { id: '1bill', name: '1-Bill / 1Link', subtitle: '20-Digit Consumer ID via Any Pakistani Bank App or Raast', enabled: true, settlementTarget: '1-Bill / 1Link Collection Account' },
            ]).map((prov: any) => {
              const live = payOnline || prov.liveLinked;
              return (
              <div key={prov.id} className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 font-semibold text-sm text-slate-900">
                      {prov.id === '1bill' ? <Building2 className="w-4 h-4 text-indigo-700" /> : <Smartphone className="w-4 h-4 text-emerald-700" />}
                      {prov.name}
                    </div>
                    <p className="text-slate-500 mt-0.5">{prov.subtitle}</p>
                  </div>
                  <span className={`font-mono text-[10px] font-semibold px-2 py-0.5 rounded border whitespace-nowrap ${live && prov.enabled ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'}`}>
                    {!live ? 'NOT CONNECTED' : prov.enabled ? 'ACTIVE' : 'DISABLED'}
                  </span>
                </div>
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500">Ledger: <strong className="text-slate-700">{prov.settlementTarget}</strong></span>
                  {live && can('fees.manage') && (
                    <button
                      type="button"
                      disabled={togglingProvider === prov.id}
                      onClick={() => handleToggleGateway(prov.id, !prov.enabled)}
                      className="px-2.5 py-1 border border-slate-200 rounded font-medium hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                    >
                      {togglingProvider === prov.id ? 'Saving...' : prov.enabled ? 'Disable' : 'Enable'}
                    </button>
                  )}
                </div>
              </div>
              );
            })}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                  <Search className="w-4 h-4 text-indigo-700" /> 1-Bill / 1Link Consumer ID Bill Inquiry
                </h3>
                <p className="text-slate-500 mt-0.5">
                  Look up any 20-digit 1-Bill Consumer ID or Challan Number{payOnline ? ' and settle it via JazzCash, Easypaisa, or 1-Bill' : ''}.
                </p>
              </div>
              <form onSubmit={handleOneBillInquiry} className="flex gap-2">
                <input
                  type="text"
                  value={oneBillQuery}
                  onChange={(e) => setOneBillQuery(e.target.value)}
                  placeholder="Enter 20-digit 1-Bill ID or Challan #"
                  className="flex-1 border border-slate-200 rounded px-3 py-2 font-mono"
                />
                <button
                  type="submit"
                  disabled={inquiringOneBill}
                  className="px-3.5 py-2 bg-indigo-800 hover:bg-indigo-900 text-white font-semibold rounded cursor-pointer whitespace-nowrap"
                >
                  {inquiringOneBill ? 'Checking...' : 'Bill Inquiry'}
                </button>
              </form>
              {data.invoices.length > 0 && !oneBillResult && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded space-y-1.5">
                  <div className="text-[11px] font-medium text-slate-600">Quick-test with an open campus challan:</div>
                  <div className="flex flex-wrap gap-1.5">
                    {data.invoices.slice(0, 3).map((inv: any) => (
                      <button
                        key={inv.id}
                        type="button"
                        onClick={() => setOneBillQuery(inv.oneBillNumber || inv.invoiceNumber)}
                        className="px-2 py-1 bg-white border border-slate-200 rounded font-mono text-[11px] hover:bg-indigo-50 cursor-pointer"
                      >
                        {inv.invoiceNumber}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {oneBillResult && (
                <div className="p-4 bg-indigo-50/50 border border-indigo-200 rounded-md space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-bold text-indigo-950">{oneBillResult.consumerId || oneBillResult.invoiceNumber}</span>
                    <span className={`font-mono text-[10px] font-bold px-2 py-0.5 rounded border ${oneBillResult.billStatusCode === 'P' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-amber-50 text-amber-800 border-amber-200'}`}>
                      1LINK STATUS: {oneBillResult.billStatusCode === 'P' ? 'PAID (P)' : 'UNPAID (U)'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div><span className="text-slate-500">Student:</span> <strong>{oneBillResult.studentName}</strong></div>
                    <div><span className="text-slate-500">Challan:</span> <strong className="font-mono">{oneBillResult.invoiceNumber}</strong></div>
                    <div><span className="text-slate-500">Due Date:</span> <strong className="font-mono">{formatDateShort(oneBillResult.dueDate)}</strong></div>
                    <div><span className="text-slate-500">Payable:</span> <strong className="font-mono text-indigo-900">{formatPKR(oneBillResult.payableAmount)}</strong></div>
                  </div>
                  {oneBillResult.payableAmount > 0 && payOnline && (
                    <button
                      type="button"
                      onClick={() =>
                        openOnlineCheckout(
                          {
                            id: oneBillResult.invoiceId,
                            invoiceNumber: oneBillResult.invoiceNumber,
                            oneBillNumber: oneBillResult.consumerId,
                            studentName: oneBillResult.studentName,
                            admissionNumber: oneBillResult.admissionNumber,
                            dueDate: oneBillResult.dueDate,
                            totalAmount: oneBillResult.totalAmount,
                            paidAmount: oneBillResult.paidAmount,
                          },
                          '1bill',
                        )
                      }
                      className="w-full py-2 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded cursor-pointer"
                    >
                      Settle {formatPKR(oneBillResult.payableAmount)} via 1-Bill / Gateway
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-x-auto">
              <div className="p-4 border-b border-slate-200 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Online Gateway Transactions</h3>
                <span className="font-mono text-[11px] text-slate-500">
                  {gatewayData?.transactions?.length ?? 0} recent attempts
                </span>
              </div>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="py-2.5 px-4">Gateway Ref</th>
                    <th className="py-2.5 px-4">Student / Challan</th>
                    <th className="py-2.5 px-4">Channel</th>
                    <th className="py-2.5 px-4 text-right">Amount</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Receipt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {!(gatewayData?.transactions?.length > 0) ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        No JazzCash, Easypaisa, or 1-Bill transactions recorded yet.{payOnline ? ' Click “Pay Online” on any unpaid challan to process an online fee payment.' : ''}
                      </td>
                    </tr>
                  ) : (
                    gatewayData.transactions.map((tx: any) => (
                      <tr key={tx.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4">
                          <div className="font-mono font-semibold text-indigo-900">{tx.paymentReference}</div>
                          {tx.externalReference && <div className="font-mono text-[10px] text-slate-400">{tx.externalReference}</div>}
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-slate-900">{tx.studentName}</div>
                          <div className="font-mono text-[11px] text-slate-400">{tx.invoiceNumber}</div>
                        </td>
                        <td className="py-2.5 px-4 font-mono uppercase text-[11px]">
                          {tx.gatewayProvider === '1bill' ? '1-BILL' : tx.paymentMethod}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">{formatPKR(tx.amount)}</td>
                        <td className="py-2.5 px-4"><StatusLabel status={tx.status} /></td>
                        <td className="py-2.5 px-4 text-right">
                          {tx.status === 'verified' ? (
                            <button
                              type="button"
                              onClick={() => setPrintReceipt(tx)}
                              className="inline-flex items-center gap-1 px-2 py-1 border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                            >
                              <Receipt className="w-3 h-3" /> {tx.receiptNumber}
                            </button>
                          ) : (
                            <span className="font-mono text-[11px] text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'payments' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <th className="py-3 px-4">Receipt #</th><th className="py-3 px-4">Student</th><th className="py-3 px-4">Method</th><th className="py-3 px-4">Amount</th><th className="py-3 px-4">Date</th><th className="py-3 px-4">Status</th><th className="py-3 px-4 text-right">Print</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.payments.map((p: any) => (
                <tr key={p.id}>
                  <td className="py-3 px-4 font-mono font-semibold text-indigo-900">{p.receiptNumber}</td>
                  <td className="py-3 px-4 font-medium">{p.studentName} <span className="font-mono text-slate-400">({p.admissionNumber})</span></td>
                  <td className="py-3 px-4 uppercase font-mono">{p.gatewayProvider === '1bill' ? '1-BILL / 1LINK' : p.paymentMethod.replace('_', ' ')}</td>
                  <td className="py-3 px-4 font-mono font-semibold text-emerald-700">{formatPKR(p.amount)}</td>
                  <td className="py-3 px-4 font-mono">{formatDateShort(p.paymentDate)}</td>
                  <td className="py-3 px-4"><StatusLabel status={p.status} /></td>
                  <td className="py-3 px-4 text-right">
                    {p.status === 'verified' && (
                      <button onClick={() => setPrintReceipt(p)} className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-200 rounded cursor-pointer">
                        <Receipt className="w-3.5 h-3.5" /> Receipt
                      </button>
                    )}
                    {p.status === 'verified' && can('fees.manage') && (
                      <button onClick={() => handleReversePayment(p)} className="ml-2 px-2.5 py-1 border border-rose-200 text-rose-800 rounded cursor-pointer">
                        Reverse
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'late_fees' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 text-xs">
          <form onSubmit={handleSaveLatePolicy} className="xl:col-span-4 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="border-b border-slate-100 pb-3">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-indigo-700" /> Late Fee Surcharge Policy
              </h3>
              <p className="text-slate-500 mt-0.5">
                Configure grace days after due date, fixed or percentage fine calculation, and automatic fee alert dispatch.
              </p>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Grace Period (Days after Due Date)</label>
              <input
                type="number"
                min={0}
                max={60}
                value={latePolicyForm.lateFeeGraceDays}
                onChange={(e) => setLatePolicyForm({ ...latePolicyForm, lateFeeGraceDays: Number(e.target.value) })}
                disabled={!can('fees.manage')}
                className="w-full border border-slate-200 rounded px-3 py-2 font-mono"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Surcharge Type</label>
                <select
                  value={latePolicyForm.lateFeeType}
                  onChange={(e) => setLatePolicyForm({ ...latePolicyForm, lateFeeType: e.target.value as 'fixed' | 'percentage' })}
                  disabled={!can('fees.manage')}
                  className="w-full border border-slate-200 rounded px-2.5 py-2 bg-white"
                >
                  <option value="fixed">Fixed PKR Fine</option>
                  <option value="percentage">% of Balance</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {latePolicyForm.lateFeeType === 'percentage' ? 'Percentage (%)' : 'Amount (PKR)'}
                </label>
                <input
                  type="number"
                  min={0}
                  value={latePolicyForm.lateFeeValue}
                  onChange={(e) => setLatePolicyForm({ ...latePolicyForm, lateFeeValue: Number(e.target.value) })}
                  disabled={!can('fees.manage')}
                  className="w-full border border-slate-200 rounded px-3 py-2 font-mono"
                />
              </div>
            </div>

            <label className="flex items-start gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded cursor-pointer">
              <input
                type="checkbox"
                checked={latePolicyForm.autoApplyLateFee}
                onChange={(e) => setLatePolicyForm({ ...latePolicyForm, autoApplyLateFee: e.target.checked })}
                disabled={!can('fees.manage')}
                className="mt-0.5"
              />
              <span>
                <strong className="block text-slate-900">Auto-Apply on Fee Ledger Load</strong>
                <span className="text-slate-500">Automatically append late fee surcharges &amp; send Fee Notifications whenever open challans pass due date + grace days.</span>
              </span>
            </label>

            {can('fees.manage') && (
              <button
                type="submit"
                disabled={savingLatePolicy}
                className="w-full py-2 bg-indigo-800 hover:bg-indigo-900 disabled:opacity-50 text-white font-semibold rounded cursor-pointer"
              >
                {savingLatePolicy ? 'Saving Policy...' : 'Save Late Fee Policy'}
              </button>
            )}
          </form>

          <div className="xl:col-span-8 bg-white border border-slate-200 rounded-lg">
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Overdue Challans Surcharge Preview</h3>
                <p className="text-xs text-slate-500">
                  Evaluates unpaid/partial challans past due date + <span className="font-mono">{latePreview?.policy?.lateFeeGraceDays ?? latePolicyForm.lateFeeGraceDays}</span> grace days without an existing fine.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-slate-500 font-medium">As-Of Date:</label>
                <input
                  type="date"
                  max={todayPK()}
                  value={lateAsOfDate}
                  onChange={(e) => setLateAsOfDate(e.target.value)}
                  className="border border-slate-200 rounded px-2.5 py-1.5 font-mono"
                />
                {can('fees.manage') && (
                  <button
                    type="button"
                    onClick={handleApplyLateFees}
                    disabled={applyingLateFees || lateAsOfDate > todayPK() || !(latePreview?.eligible?.length > 0)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white font-semibold rounded cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    {applyingLateFees
                      ? 'Applying...'
                      : `Apply Late Fee Surcharges (${latePreview?.eligible?.length || 0})`}
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="py-2.5 px-4">Challan #</th>
                    <th className="py-2.5 px-4">Student</th>
                    <th className="py-2.5 px-4">Due Date</th>
                    <th className="py-2.5 px-4 text-right">Days Overdue</th>
                    <th className="py-2.5 px-4 text-right">Current Balance</th>
                    <th className="py-2.5 px-4 text-right">Calculated Fine</th>
                    <th className="py-2.5 px-4 text-right">New Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {!latePreview ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">Checking overdue challans...</td>
                    </tr>
                  ) : latePreview.eligible.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        No overdue challans without a late fine found as of <span className="font-mono">{lateAsOfDate}</span>.
                      </td>
                    </tr>
                  ) : (
                    latePreview.eligible.map((item: any) => (
                      <tr key={item.invoiceId} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-mono font-semibold text-indigo-900">{item.invoiceNumber}</td>
                        <td className="py-2.5 px-4">
                          <div className="font-semibold text-slate-900">{item.studentName}</div>
                          <div className="font-mono text-[11px] text-slate-400">{item.admissionNumber}</div>
                        </td>
                        <td className="py-2.5 px-4 font-mono">{formatDateShort(item.dueDate)}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-rose-700 font-semibold">{item.daysOverdue}d</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">{formatPKR(item.currentBalance)}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-amber-700 font-semibold">+{formatPKR(item.calculatedFine)}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-slate-900">{formatPKR(item.newTotal)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'structures' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Active Campus Fee Structures</h3>
              {can('fees.manage') && (
                <button
                  onClick={() => setStructModalOpen(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-indigo-800 text-white rounded font-medium cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Structure
                </button>
              )}
            </div>
            {data.structures.length === 0 ? (
              <div className="p-4 bg-slate-50 border border-slate-200 rounded text-slate-500">
                No fee structures configured for this campus yet. Click &ldquo;Add Structure&rdquo; to create your first tuition schedule.
              </div>
            ) : (
              data.structures.map((st: any) => (
                <div key={st.id} className="border border-slate-200 rounded p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">{st.name}</span>
                    <span className="font-mono text-[11px] text-slate-500 uppercase">{st.billingFrequency}</span>
                  </div>
                  <div className="mt-2 space-y-1">
                    {st.items.map((it: any, idx: number) => (
                      <div key={idx} className="flex justify-between text-slate-600">
                        <span>{it.categoryName}</span>
                        <span className="font-mono">{formatPKR(it.amount)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Concessions{payOnline ? ' & Pakistan Payment Gateways' : ''}</h3>
              {can('settings.manage') && (
                <button type="button" onClick={() => setCatalogDraft({ categories: data.feeCategories, discounts: data.discounts })} className="text-indigo-800 font-semibold hover:underline cursor-pointer">
                  Manage categories &amp; discounts
                </button>
              )}
            </div>
            <div className="space-y-2">
              {data.discounts.map((d: any) => (
                <div key={d.id} className="flex justify-between p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <span className="font-medium">{d.name}</span>
                  <span className="font-mono font-semibold text-indigo-800">{d.calcType === 'percentage' ? `${d.value}%` : formatPKR(d.value)}</span>
                </div>
              ))}
            </div>
            {payOnline && <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-semibold text-emerald-950">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700" /> JazzCash · Easypaisa · 1-Bill / 1Link Active
                </span>
                <button
                  type="button"
                  onClick={() => setTab('gateways')}
                  className="text-indigo-800 font-semibold hover:underline cursor-pointer whitespace-nowrap"
                >
                  Open Gateways Console
                </button>
              </div>
              <p className="text-emerald-900">
                Every generated fee challan automatically receives a 20-digit 1-Bill Consumer ID and supports instant online collection via JazzCash, Easypaisa, and 1-Bill bank apps.
              </p>
            </div>}
          </div>
        </div>
      )}

      {/* New Fee Structure Modal */}
      <Modal open={structModalOpen} onClose={() => setStructModalOpen(false)} title="Create Campus Fee Structure">
        <form onSubmit={handleCreateStructure} className="space-y-3 text-xs">
          <div>
            <label className="block font-medium mb-1">Structure Name *</label>
            <input
              type="text"
              required
              placeholder="e.g. Grade 9-10 Science Tuition Plan"
              value={structForm.name}
              onChange={(e) => setStructForm({ ...structForm, name: e.target.value })}
              className="w-full border border-slate-200 rounded px-3 py-2"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block font-medium mb-1">Target Class (Optional)</label>
              <select
                value={structForm.classId}
                onChange={(e) => setStructForm({ ...structForm, classId: e.target.value })}
                className="w-full border border-slate-200 rounded px-3 py-2 bg-white"
              >
                <option value="">All Classes</option>
                {campusClasses.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium mb-1">Billing Frequency</label>
              <select
                value={structForm.billingFrequency}
                onChange={(e) => setStructForm({ ...structForm, billingFrequency: e.target.value })}
                className="w-full border border-slate-200 rounded px-3 py-2 bg-white"
              >
                <option value="monthly">Monthly</option>
                <option value="quarterly">Quarterly</option>
                <option value="annual">Annual</option>
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="font-medium">Fee Line Items</label>
              <button
                type="button"
                onClick={() =>
                  setStructForm((prev) => ({
                    ...prev,
                    items: [...prev.items, { categoryId: 'custom', categoryName: '', amount: '' }],
                  }))
                }
                className="text-indigo-700 hover:underline cursor-pointer"
              >
                + Add Item
              </button>
            </div>
            {structForm.items.map((it, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="text"
                  required
                  placeholder="Fee head name"
                  value={it.categoryName}
                  onChange={(e) =>
                    setStructForm((prev) => ({
                      ...prev,
                      items: prev.items.map((x, i) => (i === idx ? { ...x, categoryName: e.target.value } : x)),
                    }))
                  }
                  className="flex-1 border border-slate-200 rounded px-2.5 py-1.5"
                />
                <input
                  type="number"
                  required
                  min="0"
                  placeholder="PKR"
                  value={it.amount}
                  onChange={(e) =>
                    setStructForm((prev) => ({
                      ...prev,
                      items: prev.items.map((x, i) => (i === idx ? { ...x, amount: e.target.value } : x)),
                    }))
                  }
                  className="w-28 border border-slate-200 rounded px-2.5 py-1.5 font-mono"
                />
              </div>
            ))}
          </div>
          <div className="flex justify-end pt-2">
            <button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-800 disabled:opacity-50 text-white font-semibold rounded cursor-pointer">
              Save Fee Structure
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={!!payTarget} onClose={() => setPayTarget(null)} title="Collect Fee Payment">
        {payTarget && (
          <form onSubmit={handleCollectPayment} className="space-y-3 text-xs">
            <div className="p-3 bg-slate-50 border border-slate-200 rounded">
              <div className="font-semibold">{payTarget.studentName} · {payTarget.invoiceNumber}</div>
              <div className="font-mono text-slate-600 mt-0.5">Remaining Balance: {formatPKR(Number(payTarget.totalAmount) - Number(payTarget.paidAmount))}</div>
            </div>
            <div><label className="block font-medium mb-1">Amount (PKR)</label><input type="number" required min="0.01" step="0.01" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2 font-mono" /></div>
            <div>
              <label className="block font-medium mb-1">Payment Method</label>
              <select value={payForm.paymentMethod} onChange={(e) => setPayForm({ ...payForm, paymentMethod: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
                <option value="cash">Cash Counter</option>
                <option value="bank_transfer">Bank Challan Deposit</option>
                <option value="cheque">Cheque</option>
                <option value="jazzcash">JazzCash (Counter Entry)</option>
                <option value="easypaisa">Easypaisa (Counter Entry)</option>
                <option value="bank_gateway">1-Bill / 1Link (Manual Settlement)</option>
              </select>
            </div>
            <div>
              <label className="block font-medium mb-1">Deposit To Account</label>
              <select value={payForm.accountId} onChange={(e) => setPayForm({ ...payForm, accountId: e.target.value })} className="w-full border border-slate-200 rounded px-3 py-2">
                {depositAccounts.map((a: any) => <option key={a.id} value={a.id}>{a.accountName}</option>)}
              </select>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              {payOnline && <button
                type="button"
                onClick={() => {
                  const target = payTarget;
                  setPayTarget(null);
                  openOnlineCheckout(
                    target,
                    payForm.paymentMethod === 'easypaisa'
                      ? 'easypaisa'
                      : payForm.paymentMethod === 'bank_gateway'
                        ? '1bill'
                        : 'jazzcash',
                  );
                }}
                className="inline-flex items-center gap-1 text-emerald-700 font-semibold hover:underline cursor-pointer"
              >
                <Smartphone className="w-3.5 h-3.5" /> Launch JazzCash / Easypaisa / 1-Bill Checkout
              </button>}
              <button type="submit" disabled={saving} className="ml-auto px-4 py-2 bg-indigo-800 disabled:opacity-50 text-white font-semibold rounded cursor-pointer">{saving ? 'Saving...' : 'Confirm Counter Payment'}</button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={!!catalogDraft} onClose={() => setCatalogDraft(null)} title="Fee categories & discounts" wide>
        {catalogDraft && (
          <div className="space-y-4">
            <FeeCatalogEditor categories={catalogDraft.categories} discounts={catalogDraft.discounts} onChange={setCatalogDraft} />
            <button
              type="button"
              onClick={async () => {
                try {
                  await apiFetch('/api/fees/catalog', { method: 'PUT', body: JSON.stringify({ feeCategories: catalogDraft.categories, discounts: catalogDraft.discounts }) });
                  notify('Fee categories and discounts saved.');
                  setCatalogDraft(null);
                  await load();
                } catch (err: any) {
                  notify(err.message, 'error');
                }
              }}
              className="px-4 py-2 bg-indigo-800 text-white text-xs font-semibold rounded cursor-pointer"
            >
              Save
            </button>
          </div>
        )}
      </Modal>

      <GatewayCheckoutModal
        open={!!checkoutTarget}
        onClose={() => setCheckoutTarget(null)}
        challan={checkoutTarget}
        initialProvider={checkoutProvider}
        gatewayFlags={data?.paymentGateways}
        onSuccess={async () => {
          await load();
        }}
      />

      {/* Printable Single or Bulk 3-Copy Pakistani Bank Challans */}
      <PrintSheetModal
        open={printChallans.length > 0}
        onClose={() => setPrintChallans([])}
        title={`Printable Pakistani Fee Challan${printChallans.length > 1 ? `s (${printChallans.length} Students)` : ''} — Bank / School / Student Copy`}
      >
        <div className="space-y-8">
          {printChallans.map((challan) => (
            <div key={challan.id} className="grid grid-cols-1 md:grid-cols-3 gap-4 text-[11px] pb-6 border-b border-dashed border-slate-300 last:border-b-0 break-inside-avoid">
              {['BANK COPY', 'SCHOOL COPY', 'STUDENT COPY'].map((copyLabel) => (
                <div key={copyLabel} className="border border-slate-400 p-3 space-y-2">
                  <div className="text-center border-b border-slate-300 pb-2">
                    <div className="font-bold text-xs text-slate-900">{bootstrap?.organization?.name}</div>
                    <div className="font-semibold text-indigo-900">{copyLabel}</div>
                    <div className="font-mono text-[10px]">Challan # {challan.invoiceNumber}</div>
                    {challan.oneBillNumber && (
                      <div className="font-mono text-[10px] font-semibold text-slate-700 mt-0.5">
                        1-Bill / 1Link ID: {challan.oneBillNumber}
                      </div>
                    )}
                  </div>
                  <div className="space-y-1">
                    <div><span className="text-slate-500">Student:</span> <strong>{challan.studentName}</strong></div>
                    <div><span className="text-slate-500">Adm #:</span> <span className="font-mono">{challan.admissionNumber}</span></div>
                    <div><span className="text-slate-500">Month:</span> <span className="font-mono">{challan.billingMonth.slice(0, 7)}</span></div>
                    <div><span className="text-slate-500">Due Date:</span> <strong className="font-mono">{formatDateShort(challan.dueDate)}</strong></div>
                  </div>
                  <table className="w-full border-t border-b border-slate-300 my-2">
                    <tbody>
                      {(challan.items || []).map((it: any, idx: number) => (
                        <tr key={idx}>
                          <td className="py-1">{it.description}</td>
                          <td className="py-1 text-right font-mono">{formatPKR(it.amount)}</td>
                        </tr>
                      ))}
                      {Number(challan.discountAmount) > 0 && (
                        <tr className="text-emerald-800">
                          <td className="py-1">Concession</td>
                          <td className="py-1 text-right font-mono">-{formatPKR(challan.discountAmount)}</td>
                        </tr>
                      )}
                      <tr className="border-t border-slate-300 font-bold">
                        <td className="py-1.5">Payable Total</td>
                        <td className="py-1.5 text-right font-mono">{formatPKR(challan.totalAmount)}</td>
                      </tr>
                    </tbody>
                  </table>
                  <p className="text-[10px] text-slate-500">{challan.paymentInstructions}</p>
                </div>
              ))}
            </div>
          ))}
        </div>
      </PrintSheetModal>

      {/* Printable Official Receipt */}
      <PrintSheetModal open={!!printReceipt} onClose={() => setPrintReceipt(null)} title="Official Fee Payment Receipt">
        {printReceipt && (
          <div className="max-w-md mx-auto border border-slate-300 p-6 space-y-4 text-xs">
            <div className="text-center border-b border-slate-200 pb-3">
              <div className="text-base font-bold">{bootstrap?.organization?.name}</div>
              <div className="text-slate-500">OFFICIAL FEE RECEIPT</div>
            </div>
            <div className="space-y-2">
              <div className="flex justify-between"><span className="text-slate-500">Receipt No:</span><strong className="font-mono">{printReceipt.receiptNumber}</strong></div>
              <div className="flex justify-between"><span className="text-slate-500">Student:</span><strong>{printReceipt.studentName} ({printReceipt.admissionNumber})</strong></div>
              <div className="flex justify-between"><span className="text-slate-500">Payment Method:</span><span className="uppercase font-mono">{printReceipt.paymentMethod}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Payment Date:</span><span className="font-mono">{formatDateShort(printReceipt.paymentDate)}</span></div>
              <div className="flex justify-between text-sm font-bold border-t border-slate-200 pt-2"><span>Amount Received:</span><span className="font-mono text-emerald-800">{formatPKR(printReceipt.amount)}</span></div>
            </div>
          </div>
        )}
      </PrintSheetModal>
    </div>
  );
};
