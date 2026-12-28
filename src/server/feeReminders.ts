import { and, eq, gte, lte, ne, like } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { invoices, notifications, organizations } from '../db/schema.ts';
import { todayPK } from '../lib/today.ts';
import { familyNotices } from './approvals.ts';
import { dispatchPendingPushes } from './push.ts';

let lastRun = 0;

/**
 * Tells families a challan is due within two days, once per challan. Runs at most every 6 hours, piggybacking on API traffic.
 * shortcut: no scheduler, so a day with no traffic sends nothing; move to a cron job if that matters.
 */
export async function sendFeeReminders(): Promise<void> {
  if (Date.now() - lastRun < 6 * 3_600_000) return;
  lastRun = Date.now();
  try {
    const due = await db
      .select({ inv: invoices })
      .from(invoices)
      .innerJoin(organizations, eq(organizations.id, invoices.organizationId))
      .where(and(eq(organizations.isDemo, false), ne(invoices.status, 'void'), ne(invoices.status, 'paid'), gte(invoices.dueDate, todayPK()), lte(invoices.dueDate, todayPK(2))));
    for (const { inv } of due) {
      const owed = Number(inv.totalAmount) - Number(inv.paidAmount);
      if (owed <= 0.01) continue;
      const [sent] = await db
        .select({ id: notifications.id })
        .from(notifications)
        .where(and(eq(notifications.organizationId, inv.organizationId), eq(notifications.eventCode, 'FEE_REMINDER'), like(notifications.message, `%${inv.invoiceNumber}%`)))
        .limit(1);
      if (sent) continue;
      await familyNotices(db, [inv.studentId], () => ({
        eventCode: 'FEE_REMINDER',
        title: 'Fee due soon',
        message: `Challan ${inv.invoiceNumber}: PKR ${owed.toLocaleString('en-PK')} is due on ${inv.dueDate}.`,
      }));
    }
    if (due.length) await dispatchPendingPushes();
  } catch (err) {
    console.error('Fee reminders failed:', err);
  }
}
