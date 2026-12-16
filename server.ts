import 'dotenv/config';
import path from 'path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { createApp } from './src/server/app.ts';
import { ensureDemoSchoolSeeded } from './src/server/seed.ts';

const PORT = Number(process.env.PORT ?? 3000);

async function startServer() {
  // Seed the demo school once at boot instead of on the first request.
  await ensureDemoSchoolSeeded().catch((err) => console.error('Demo seed failed:', err));

  const app = createApp();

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
