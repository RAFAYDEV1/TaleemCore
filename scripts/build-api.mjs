// Bundles the Express API into one file for Vercel (no TypeScript or path tricks at runtime).
import { build } from 'esbuild';

await build({
  entryPoints: ['src/server/entry.ts'],
  outfile: 'server-dist/app.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  sourcemap: false,
  logLevel: 'info',
  // Lets bundled CommonJS dependencies call require() inside an ES module.
  banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
});
