import express from 'express';
import compression from 'compression';
import helmet from 'helmet';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import crypto from 'node:crypto';
import { requireAuth } from '../middleware/auth.ts';
import { resolveUserContext, resolveDemoGuest } from './rbac.ts';
import { requireOwnIds } from './ownIds.ts';
import { sessionDashboardRouter } from './routes/session-dashboard.ts';
import { admissionsStudentsRouter } from './routes/admissions-students.ts';
import { academicsAttendanceTimetableRouter } from './routes/academics-attendance-timetable.ts';
import { examsLmsRouter } from './routes/exams-lms.ts';
import { feesAccountingPayrollRouter } from './routes/fees-accounting-payroll.ts';
import { operationsPortalsSettingsRouter } from './routes/operations-portals-settings.ts';
import { usersAccessRouter } from './routes/users-access.ts';
import { onboard } from './routes/onboarding.ts';
import { mobilePortalRouter } from './routes/mobile-portal.ts';
import { staffCheckinRouter } from './routes/staff-checkin.ts';
import { dispatchPendingPushes } from './push.ts';
import { daily } from './routes/cron.ts';
import { sendFeeReminders } from './feeReminders.ts';


/** The API only (no Vite, no listen): shared by the local server and the Vercel serverless function. */
export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(compression());
  // CSP and COOP are off: the Vite dev server and Firebase's Google sign-in popup need them relaxed.
  app.use(helmet({ contentSecurityPolicy: false, crossOriginOpenerPolicy: false, crossOriginEmbedderPolicy: false }));
  app.use((req, res, next) => {
    (req as any).id = crypto.randomUUID().slice(0, 8);
    res.setHeader('X-Request-Id', (req as any).id);
    next();
  });
  // A whole school shares one network address, so this only stops floods; the per-person limit is below.
  app.use('/api', rateLimit({ windowMs: 60_000, limit: 3000, standardHeaders: true, legacyHeaders: false }));
  // Small JSON bodies everywhere; only the base64 file-upload route may send up to 15 MB.
  app.use('/api/lms/materials', express.json({ limit: '15mb' }));
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'taleemcore-erp' });
  });

  app.post('/api/session/onboard', requireAuth, onboard);
  app.get('/api/cron/daily', daily);

  // Protected ERP API Router
  const api = express.Router();
  api.use((req, res, next) =>
    !req.headers.authorization && req.headers['x-demo-guest']
      ? resolveDemoGuest(req, res, next)
      : requireAuth(req, res, () => resolveUserContext(req, res, next)),
  );

  api.use(rateLimit({
    windowMs: 60_000,
    limit: 600,
    standardHeaders: true,
    legacyHeaders: false,
    // Demo visitors share one profile, so they are told apart by address.
    keyGenerator: (req: any) => (req.headers.authorization ? req.ctx.profileId : ipKeyGenerator(req.ip)),
  }));
  api.use(requireOwnIds);
  // Any write may have created notifications; push them once the response is out.
  // shortcut: on serverless (Vercel) work after the response can be frozen until the next request; move to a queue or cron if pushes lag.
  api.use((req, res, next) => {
    if (req.method !== 'GET') res.on('finish', () => { void dispatchPendingPushes(); void sendFeeReminders(); });
    next();
  });

  api.use(sessionDashboardRouter);
  api.use(admissionsStudentsRouter);
  api.use(academicsAttendanceTimetableRouter);
  api.use(examsLmsRouter);
  api.use(feesAccountingPayrollRouter);
  api.use(operationsPortalsSettingsRouter);
  api.use(mobilePortalRouter);
  api.use(staffCheckinRouter);
  api.use(usersAccessRouter);

  app.use('/api', api);

  // Global sanitized JSON error boundary for API routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });
  app.use('/api', (err: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const id = (req as any).id;
    // Body-parser problems (bad JSON, body too large) are the client's fault, not a server crash.
    const status = err?.status >= 400 && err?.status < 500 ? err.status : 500;
    if (status === 500) console.error(`[${id}] ${req.method} ${req.originalUrl}`, err);
    res.status(status).json({
      error: status === 500 ? 'An unexpected server error occurred. Please try again.' : 'Invalid request.',
      requestId: id,
    });
  });


  return app;
}
