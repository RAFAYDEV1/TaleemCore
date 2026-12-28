// Jobs Vercel runs on a schedule (vercel.json). Vercel sends CRON_SECRET as the bearer token.
import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { campuses, organizations } from '../../db/schema.ts';
import { writeAuditLog } from '../audit.ts';
import { dispatchPendingPushes } from '../push.ts';
import { todayPK } from '../../lib/today.ts';
import { applyDueLateFeesForCampus } from './fees-accounting-payroll.ts';

const allowed = (header = '') => {
  const secret = process.env.CRON_SECRET;
  const given = Buffer.from(header);
  const wanted = Buffer.from(`Bearer ${secret}`);
  return !!secret && given.length === wanted.length && crypto.timingSafeEqual(given, wanted);
};

/** Late fees for every school that turned on automatic fines, then any pushes still waiting. */
export async function daily(req: Request, res: Response) {
  if (!allowed(req.headers.authorization)) {
    res.status(401).json({ error: 'Not allowed.' });
    return;
  }
  const schools = await db.select({ id: organizations.id }).from(organizations).where(sql`${organizations.settings}->>'autoApplyLateFee' = 'true'`);
  let applied = 0;
  let failed = 0;
  for (const school of schools) {
    for (const campus of await db.select({ id: campuses.id }).from(campuses).where(sql`${campuses.organizationId} = ${school.id}`)) {
      // One campus failing must not stop the fines for every school after it.
      try {
        const done = await applyDueLateFeesForCampus({ organizationId: school.id, campusId: campus.id, actorUserId: '', actorName: 'Daily job', asOfDate: todayPK() });
        applied += done.appliedCount;
        if (done.appliedCount) {
          await writeAuditLog({
            organizationId: school.id, campusId: campus.id, actorName: 'Daily job', action: 'AUTO_APPLY_LATE_FEE_SURCHARGES',
            module: 'fees', tableName: 'invoices', newValues: { appliedCount: done.appliedCount, totalSurcharge: done.totalSurcharge },
          });
        }
      } catch (err) {
        failed++;
        console.error('Daily late fee error:', campus.id, err);
      }
    }
  }
  await dispatchPendingPushes();
  res.status(failed ? 500 : 200).json({ applied, failed });
}
