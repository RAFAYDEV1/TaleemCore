import type { invoices, organizations } from '../db/schema.ts';
import { todayPK } from '../lib/today.ts';
import { deriveOneBillConsumerId, resolveGatewayFlags } from './paymentGateways.ts';

type Invoice = typeof invoices.$inferSelect;
type Org = Pick<typeof organizations.$inferSelect, 'isDemo' | 'settings'> | undefined;

/** What is owed now. The stored status only changes on a payment or a fine, so "overdue" is worked out from the due date. */
export function invoiceStatus(inv: Pick<Invoice, 'status' | 'totalAmount' | 'paidAmount' | 'dueDate'>): string {
  if (inv.status === 'void') return 'void';
  if (Number(inv.totalAmount) - Number(inv.paidAmount) <= 0.01) return 'paid';
  if (inv.dueDate < todayPK()) return 'overdue';
  return Number(inv.paidAmount) > 0 ? 'partial' : 'unpaid';
}

/** No payment provider reports back to this server yet, so an online payment can only be settled in the demo school. */
export const onlinePaymentsLive = (org: Org) => Boolean(org?.isDemo);

/** An invoice as shown to people. The 1-Bill number is left out where paying to it would go nowhere. */
export function invoiceView(org: Org) {
  const flags = resolveGatewayFlags(org?.settings?.paymentGateways);
  const oneBill = flags.oneBillEnabled && (onlinePaymentsLive(org) || flags.liveSecretsLinked.oneBill);
  return <T extends Invoice>(inv: T) => ({
    ...inv,
    status: invoiceStatus(inv),
    oneBillNumber: oneBill ? deriveOneBillConsumerId(inv.invoiceNumber, inv.id) : null,
  });
}
