import React, { useState, useEffect } from 'react';
import { Smartphone, Building2, ShieldCheck, CheckCircle2, Copy, Check, XCircle, ArrowRight, Lock } from 'lucide-react';
import { Modal } from './UiPrimitives';
import { useErp } from '../context/ErpContext';
import { formatPKR, formatDateShort } from '../lib/formatters';

export type PakistaniGatewayProvider = 'jazzcash' | 'easypaisa' | '1bill';

export interface GatewayChallanTarget {
  id: string;
  invoiceNumber: string;
  oneBillNumber?: string;
  studentName?: string;
  admissionNumber?: string;
  billingMonth?: string;
  dueDate?: string;
  totalAmount: number | string;
  paidAmount: number | string;
}

interface GatewayCheckoutModalProps {
  open: boolean;
  onClose: () => void;
  challan: GatewayChallanTarget | null;
  initialProvider?: PakistaniGatewayProvider;
  gatewayFlags?: {
    jazzcashEnabled?: boolean;
    easypaisaEnabled?: boolean;
    oneBillEnabled?: boolean;
  };
  allowPartial?: boolean;
  onSuccess: (payment: any) => void | Promise<void>;
}

const BANK_APPS_1BILL = [
  'Meezan Bank Mobile App',
  'HBL Mobile / Konnect',
  'Bank Alfalah Alfa',
  'UBL Digital App',
  'MCB Live',
  'SadaPay / NayaPay / Raast',
];

export const GatewayCheckoutModal: React.FC<GatewayCheckoutModalProps> = ({
  open,
  onClose,
  challan,
  initialProvider = 'jazzcash',
  gatewayFlags,
  allowPartial = true,
  onSuccess,
}) => {
  const { apiFetch, notify } = useErp();

  const jazzEnabled = gatewayFlags?.jazzcashEnabled ?? true;
  const easyEnabled = gatewayFlags?.easypaisaEnabled ?? true;
  const oneBillEnabled = gatewayFlags?.oneBillEnabled ?? true;

  const [provider, setProvider] = useState<PakistaniGatewayProvider>(initialProvider);
  const [channelMode, setChannelMode] = useState<'wallet' | 'card' | '1link_app'>('wallet');
  const [mobileNumber, setMobileNumber] = useState('03001234567');
  const [amount, setAmount] = useState('');
  const [mpinOrOtp, setMpinOrOtp] = useState('1234');
  const [selectedBankApp, setSelectedBankApp] = useState(BANK_APPS_1BILL[0]);
  const [step, setStep] = useState<'select' | 'authorize' | 'receipt'>('select');
  const [checkout, setCheckout] = useState<any>(null);
  const [receipt, setReceipt] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [copiedId, setCopiedId] = useState(false);

  const remaining = challan ? Math.max(0, Number(challan.totalAmount) - Number(challan.paidAmount)) : 0;

  useEffect(() => {
    if (!open || !challan) return;
    const defaultProv: PakistaniGatewayProvider =
      initialProvider === 'jazzcash' && jazzEnabled
        ? 'jazzcash'
        : initialProvider === 'easypaisa' && easyEnabled
          ? 'easypaisa'
          : initialProvider === '1bill' && oneBillEnabled
            ? '1bill'
            : jazzEnabled
              ? 'jazzcash'
              : easyEnabled
                ? 'easypaisa'
                : '1bill';
    setProvider(defaultProv);
    setChannelMode(defaultProv === '1bill' ? '1link_app' : 'wallet');
    setAmount(String(remaining));
    setMpinOrOtp('1234');
    setStep('select');
    setCheckout(null);
    setReceipt(null);
    setCopiedId(false);
  }, [open, challan, initialProvider, jazzEnabled, easyEnabled, oneBillEnabled, remaining]);

  if (!challan) return null;

  const handleCopyOneBill = (value: string) => {
    if (!value) return;
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 1800);
  };

  const handleSelectProvider = (next: PakistaniGatewayProvider) => {
    setProvider(next);
    setChannelMode(next === '1bill' ? '1link_app' : 'wallet');
  };

  const handleInitiate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiFetch('/api/fees/gateway/initiate', {
        method: 'POST',
        body: JSON.stringify({
          provider,
          invoiceId: challan.id,
          channelMode,
          mobileNumber: provider === '1bill' || channelMode === 'card' ? undefined : mobileNumber,
          amount: Number(amount || remaining),
        }),
      });
      setCheckout(res.checkout);
      setStep('authorize');
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAuthorize = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkout?.checkoutToken) return;
    setBusy(true);
    try {
      const res = await apiFetch('/api/fees/gateway/confirm', {
        method: 'POST',
        body: JSON.stringify({
          checkoutToken: checkout.checkoutToken,
          mpinOrOtp: provider === '1bill' || channelMode === 'card' ? undefined : mpinOrOtp,
          payerChannelNote:
            provider === '1bill'
              ? `Paid via ${selectedBankApp} (1-Bill)`
              : channelMode === 'card'
                ? 'Authorized via Debit/Credit Card'
                : `Wallet ${checkout.mobileNumber || mobileNumber}`,
        }),
      });
      setReceipt(res.payment);
      setStep('receipt');
      notify(`Online fee payment verified! Receipt ${res.payment.receiptNumber}`);
      await onSuccess(res.payment);
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelPending = async () => {
    setBusy(true);
    if (checkout?.checkoutToken) {
      try {
        await apiFetch('/api/fees/gateway/fail', {
          method: 'POST',
          body: JSON.stringify({
            checkoutToken: checkout.checkoutToken,
            reason: 'Cancelled by user at checkout authorization',
          }),
        });
      } catch {
        // Ignore cleanup failure
      }
    }
    setBusy(false);
    onClose();
  };

  return (
    <Modal
      open={open}
      // Closing mid-request would cancel a payment that is being settled.
      onClose={busy ? () => {} : step === 'authorize' ? handleCancelPending : onClose}
      title="Pakistani Online Fee Checkout — JazzCash · Easypaisa · 1-Bill"
      wide
    >
      <div className="space-y-4 text-xs">
        {/* Challan Summary Banner */}
        <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-semibold text-slate-900">
              {challan.studentName || 'Student Challan'}
              {challan.admissionNumber ? <span className="font-mono text-slate-500"> · {challan.admissionNumber}</span> : null}
            </div>
            <div className="font-mono text-[11px] text-slate-600 mt-0.5">
              Challan #{challan.invoiceNumber}
              {challan.dueDate ? ` · Due ${formatDateShort(challan.dueDate)}` : ''}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">Remaining Payable</div>
            <div className="text-base font-mono font-bold tabular-nums text-indigo-900">{formatPKR(remaining)}</div>
          </div>
        </div>

        {/* 1-Bill Consumer ID Bar */}
        {(challan.oneBillNumber || checkout?.oneBillConsumerId) && (
          <div className="p-3 bg-indigo-50/70 border border-indigo-200 rounded-md flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-indigo-800">
                1-Bill / 1Link Consumer Number
              </div>
              <div className="font-mono font-bold text-sm tracking-wide text-slate-900 mt-0.5">
                {checkout?.oneBillConsumerId || challan.oneBillNumber}
              </div>
            </div>
            <button
              type="button"
              onClick={() => handleCopyOneBill(checkout?.oneBillConsumerId || challan.oneBillNumber || '')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white border border-indigo-200 text-indigo-900 font-semibold rounded hover:bg-indigo-50 cursor-pointer whitespace-nowrap"
            >
              {copiedId ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedId ? 'Copied ID' : 'Copy 1-Bill ID'}
            </button>
          </div>
        )}

        {step === 'select' && (
          <form onSubmit={handleInitiate} className="space-y-4">
            <div>
              <label className="block font-semibold text-slate-700 mb-1.5">Select Payment Gateway</label>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={!jazzEnabled}
                  onClick={() => handleSelectProvider('jazzcash')}
                  className={`p-3 rounded-md border text-left transition-colors cursor-pointer disabled:opacity-40 ${
                    provider === 'jazzcash'
                      ? 'border-rose-700 bg-rose-50/70 text-rose-950'
                      : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-bold whitespace-nowrap">
                    <Smartphone className="w-4 h-4 text-rose-700" /> JazzCash
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">MWallet / Card</div>
                </button>

                <button
                  type="button"
                  disabled={!easyEnabled}
                  onClick={() => handleSelectProvider('easypaisa')}
                  className={`p-3 rounded-md border text-left transition-colors cursor-pointer disabled:opacity-40 ${
                    provider === 'easypaisa'
                      ? 'border-emerald-700 bg-emerald-50/70 text-emerald-950'
                      : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-bold whitespace-nowrap">
                    <Smartphone className="w-4 h-4 text-emerald-700" /> Easypaisa
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">Mobile Account</div>
                </button>

                <button
                  type="button"
                  disabled={!oneBillEnabled}
                  onClick={() => handleSelectProvider('1bill')}
                  className={`p-3 rounded-md border text-left transition-colors cursor-pointer disabled:opacity-40 ${
                    provider === '1bill'
                      ? 'border-indigo-700 bg-indigo-50/70 text-indigo-950'
                      : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-bold whitespace-nowrap">
                    <Building2 className="w-4 h-4 text-indigo-700" /> 1-Bill / 1Link
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">All Bank Apps</div>
                </button>
              </div>
            </div>

            {provider !== '1bill' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Checkout Channel</label>
                  <select
                    value={channelMode}
                    onChange={(e) => setChannelMode(e.target.value as any)}
                    className="w-full border border-slate-200 rounded px-3 py-2 bg-white"
                  >
                    <option value="wallet">{provider === 'jazzcash' ? 'JazzCash Mobile Wallet (MWallet)' : 'Easypaisa Mobile Account (MA)'}</option>
                    <option value="card">Debit / Credit Card (Visa / Mastercard / PayPak)</option>
                  </select>
                </div>
                {channelMode === 'wallet' && (
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      {provider === 'jazzcash' ? 'JazzCash Mobile (03xx)' : 'Easypaisa Mobile (03xx)'} *
                    </label>
                    <input
                      type="text"
                      required
                      value={mobileNumber}
                      onChange={(e) => setMobileNumber(e.target.value)}
                      placeholder="03001234567"
                      className="w-full border border-slate-200 rounded px-3 py-2 font-mono"
                    />
                  </div>
                )}
              </div>
            )}

            {provider === '1bill' && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded space-y-2">
                <div className="font-semibold text-slate-800">Pay via any Pakistani Bank App / Raast (1-Bill Invoice)</div>
                <p className="text-slate-600">
                  Open your banking app (Meezan, HBL, Alfalah, UBL, MCB, SadaPay, NayaPay), select <strong>Bill Payment → 1-Bill Invoice</strong>, enter the 20-digit Consumer ID above, and confirm payment below.
                </p>
              </div>
            )}

            <div>
              <label className="block font-medium text-slate-700 mb-1">Payable Amount (PKR)</label>
              <input
                type="number"
                required
                min={1}
                max={remaining}
                step="any"
                readOnly={!allowPartial}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full border border-slate-200 rounded px-3 py-2 font-mono font-semibold bg-white read-only:bg-slate-50"
              />
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                <Lock className="w-3.5 h-3.5 text-slate-400" /> HMAC-SHA256 Signed Checkout
              </span>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-800 hover:bg-indigo-900 disabled:opacity-50 text-white font-semibold rounded cursor-pointer whitespace-nowrap"
              >
                {busy ? 'Creating Session...' : 'Proceed to Gateway Authorization'}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </form>
        )}

        {step === 'authorize' && checkout && (
          <form onSubmit={handleAuthorize} className="space-y-4">
            <div className="p-4 bg-white border border-slate-200 rounded-md space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-indigo-700" /> {checkout.providerLabel}
                </span>
                <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                  AWAITING CONFIRMATION
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 text-[11px]">
                <div>
                  <span className="text-slate-500 block">Transaction Ref</span>
                  <span className="font-mono font-semibold text-slate-900">{checkout.paymentReference}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Amount</span>
                  <span className="font-mono font-bold text-indigo-900">{formatPKR(checkout.amount)}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Integrity Hash</span>
                  <span className="font-mono text-slate-600">{checkout.secureHashPreview}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Gateway Mode</span>
                  <span className="font-mono text-slate-600">
                    {checkout.liveSecretsLinked ? 'Live Merchant API' : 'Built-in Instant Settlement'}
                  </span>
                </div>
              </div>
            </div>

            {provider !== '1bill' && channelMode === 'wallet' && (
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Enter 4–6 Digit {provider === 'jazzcash' ? 'JazzCash MPIN' : 'Easypaisa OTP / PIN'} ({checkout.mobileNumber})
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  required
                  minLength={4}
                  maxLength={6}
                  value={mpinOrOtp}
                  onChange={(e) => setMpinOrOtp(e.target.value.replace(/\D+/g, ''))}
                  placeholder="4-digit MPIN"
                  className="w-full border border-slate-200 rounded px-3 py-2 font-mono tracking-widest"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Wallet prompt sent to <span className="font-mono">{checkout.mobileNumber}</span>. Confirm with MPIN (default sandbox PIN: <span className="font-mono">1234</span>).
                </p>
              </div>
            )}

            {provider === '1bill' && (
              <div>
                <label className="block font-medium text-slate-700 mb-1">Confirm Paying Bank / App Channel</label>
                <select
                  value={selectedBankApp}
                  onChange={(e) => setSelectedBankApp(e.target.value)}
                  className="w-full border border-slate-200 rounded px-3 py-2 bg-white"
                >
                  {BANK_APPS_1BILL.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={busy}
                onClick={handleCancelPending}
                className="inline-flex items-center gap-1 px-3 py-2 border border-rose-200 text-rose-700 hover:bg-rose-50 rounded font-medium cursor-pointer whitespace-nowrap"
              >
                <XCircle className="w-3.5 h-3.5" /> Cancel Payment
              </button>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-semibold rounded cursor-pointer whitespace-nowrap"
              >
                <CheckCircle2 className="w-4 h-4" />
                {busy ? 'Verifying & Settling...' : `Authorize & Pay ${formatPKR(checkout.amount)}`}
              </button>
            </div>
          </form>
        )}

        {step === 'receipt' && receipt && (
          <div className="space-y-4">
            <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-md space-y-3">
              <div className="flex items-center gap-2 text-emerald-900 font-bold text-sm">
                <CheckCircle2 className="w-5 h-5 text-emerald-700" /> Payment Verified &amp; Settled
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs bg-white p-3 rounded border border-emerald-100">
                <div>
                  <span className="text-slate-500 block">Official Receipt #</span>
                  <span className="font-mono font-bold text-slate-900">{receipt.receiptNumber}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Amount Credited</span>
                  <span className="font-mono font-bold text-emerald-800">{formatPKR(receipt.amount)}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Gateway Reference</span>
                  <span className="font-mono text-slate-800">{receipt.externalReference || receipt.paymentReference}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Method</span>
                  <span className="font-mono uppercase text-slate-800">
                    {receipt.gatewayProvider === '1bill' ? '1-BILL / 1LINK' : receipt.paymentMethod}
                  </span>
                </div>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 bg-indigo-800 hover:bg-indigo-900 text-white font-semibold rounded cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
