import 'dotenv/config';
import path from 'path';
import express from 'express';
import compression from 'compression';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import crypto from 'node:crypto';
import { createServer as createViteServer } from 'vite';
import { requireAuth } from './src/middleware/auth.ts';
import { resolveUserContext } from './src/server/rbac.ts';
import { ensureDemoSchoolSeeded } from './src/server/seed.ts';
import { sessionDashboardRouter } from './src/server/routes/session-dashboard.ts';
import { admissionsStudentsRouter } from './src/server/routes/admissions-students.ts';
import { academicsAttendanceTimetableRouter } from './src/server/routes/academics-attendance-timetable.ts';
import { examsLmsRouter } from './src/server/routes/exams-lms.ts';
import { feesAccountingPayrollRouter } from './src/server/routes/fees-accounting-payroll.ts';
import { operationsPortalsSettingsRouter } from './src/server/routes/operations-portals-settings.ts';
import { usersAccessRouter } from './src/server/routes/users-access.ts';
import { mobilePortalRouter } from './src/server/routes/mobile-portal.ts';

const PORT = Number(process.env.PORT ?? 3000);

async function startServer() {
  // Seed the demo school once at boot instead of on the first request.
  await ensureDemoSchoolSeeded().catch((err) => console.error('Demo seed failed:', err));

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
  app.use('/api', rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: true, legacyHeaders: false }));
  // Small JSON bodies everywhere; only the base64 file-upload route may send up to 15 MB.
  app.use('/api/lms/materials', express.json({ limit: '15mb' }));
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'taleemcore-erp' });
  });

  // Protected ERP API Router
  const api = express.Router();
  api.use(requireAuth);
  api.use(resolveUserContext);

  api.use(sessionDashboardRouter);
  api.use(admissionsStudentsRouter);
  api.use(academicsAttendanceTimetableRouter);
  api.use(examsLmsRouter);
  api.use(feesAccountingPayrollRouter);
  api.use(operationsPortalsSettingsRouter);
  api.use(mobilePortalRouter);
  api.use(usersAccessRouter);

  app.use('/api', api);

  // Global sanitized JSON error boundary for API routes
  app.use('/api', (err: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error(`[${(req as any).id}] ${req.method} ${req.originalUrl}`, err);
    res.status(500).json({ error: 'An unexpected server error occurred. Please try again.', requestId: (req as any).id });
  });

  // `npm run serve` (--prod) serves the built bundle: far faster first load than the Vite dev server.
  const prod = process.env.NODE_ENV === 'production' || process.argv.includes('--prod');
  if (!prod) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use('/assets', express.static(path.join(distDir, 'assets'), { immutable: true, maxAge: '1y' }));
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TaleemCore ERP listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start TaleemCore ERP server:', err);
  process.exit(1);
});
