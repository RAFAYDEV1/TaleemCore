# TaleemCore ERP

Multi-campus school management system for Pakistani schools: admissions, students, attendance, exams, fees and
challans, payroll, accounting, LMS, parent/student/teacher portals, and an audit trail.

**Stack:** React 19 + Vite + Tailwind 4 (frontend) · Express + `tsx` (API) · PostgreSQL via Drizzle ORM ·
Firebase Authentication (Google and email/password) · jsPDF (report cards, ID cards, ledgers).

## Run locally

Prerequisites: Node.js 20+, Docker (for Postgres), and a Firebase project.

1. **Install** (the flag avoids an optional `esbuild` peer-dependency conflict):
   ```
   npm install --legacy-peer-deps
   ```
2. **Start Postgres:**
   ```
   docker run -d --name taleemcore-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=taleemcore -p 5432:5432 -v taleemcore-pgdata:/var/lib/postgresql/data postgres:16
   ```
3. **Configure:** copy `.env.example` to `.env` and fill it in (see the table below). For local Postgres use
   `SQL_HOST=localhost`, user and password `postgres`, `SQL_DB_NAME=taleemcore`.
4. **Firebase:** create a project, enable the Google and Email/Password sign-in methods, add a Web app, and put its
   config in `firebase-applet-config.json`. `localhost` is an authorized domain by default.
5. **Create the tables:**
   ```
   npx drizzle-kit push --config src/db/drizzle.config.ts
   ```
6. **Run:**
   - `npm run dev`: Vite dev server with hot reload (slower first load).
   - `npm run serve`: builds the app and serves it compressed and cached (fast; use this to judge speed).

Open http://localhost:3000 (or the `PORT` you set). On first start the server seeds a **demo school** with sample
data. A new, verified user is asked to create their own school; set `ALLOW_DEMO_SIGNUP="true"` to also offer the demo.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP port (default 3000) |
| `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME` | Postgres connection used by the app |
| `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD` | Postgres login used by `drizzle-kit` (push / migrate) |
| `ALLOW_DEMO_SIGNUP` | `true` lets a verified user with no school choose the **demo** school. Creating an own school is always open |
| `GATEWAY_SIGNING_SECRET` | Signs checkout sessions. **Required in production** |
| `JAZZCASH_*`, `EASYPAISA_*`, `ONEBILL_*` | Live payment gateway keys (see `src/server/paymentGateways.ts`) |

## Access model

- Roles (11): super admin, school admin, campus admin, principal, accountant, teacher, HR manager, parent, student and
  more. Permissions are checked per route in `src/server/rbac.ts`; school admins can also scope users to campuses.
- **No open signup outside the demo.** A school admin adds people under **Settings → Users & Access**; the person then
  signs in with that same email (it must be verified; email sign-ups are sent a verification mail automatically).
- Every write that matters is recorded in the audit log (Settings → Audit Logs).

## Payments

Online payment confirmation currently works **only in demo schools**: there is no provider callback yet, so confirming
from the payer's own browser would be unsafe for real money. Cash and bank payments are recorded normally. Real
JazzCash / Easypaisa / 1Bill support needs a signed server-to-server callback (not built yet).

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server (API + Vite middleware) |
| `npm run serve` | Production build, then serve it |
| `npm test` | Tests (need the local Postgres running and the demo school seeded; DB tests skip otherwise) |
| `npm run lint` | Type-check (`tsc --noEmit`) |
| `npm run db:generate` | Generate a SQL migration from `src/db/schema.ts` into `drizzle/` |
| `npm run db:migrate` | Apply migrations (for fresh databases; local DBs built with `push` already have the tables) |

## Layout

- `server.ts`: Express app (security headers, rate limit, request ids, static/Vite)
- `src/server/`: RBAC, audit log, seed, SMS, payment gateway helpers, `routes/` (one file per area)
- `src/db/`: Drizzle schema and connection
- `src/modules/`: one React screen per ERP module, each lazy-loaded
- `src/components/`, `src/context/`, `src/lib/`: shared UI, app state, Firebase client, PDF exports
- `tests/`: Node test runner tests

## Deploy on Vercel

The repo includes `vercel.json`, `api/index.js` and `scripts/build-api.mjs`. The build (`npm run build:vercel`) builds the
React app into `dist/` and bundles the Express API into `server-dist/app.mjs`, which `api/index.js` serves as one
serverless function.

1. Create a hosted Postgres database (Neon, Supabase, ...) and create the tables once from your machine:
   `DATABASE_URL="postgres://..." npx drizzle-kit push --config src/db/drizzle.config.ts`
2. Import the GitHub repo in Vercel. The settings come from `vercel.json`; leave the framework as "Other".
3. Set these environment variables in Vercel: `DATABASE_URL`, `GATEWAY_SIGNING_SECRET` (a long random string) and, only
   for a demo site, `ALLOW_DEMO_SIGNUP=true`. Add your Vercel domain to Firebase → Authentication → Authorized domains.
4. On Supabase use the **pooler** connection string (the direct host is IPv6-only, which Vercel cannot reach). Use session
   mode (port 5432) for the first request, which seeds the demo school with a Postgres advisory lock.

Limits on Vercel: file uploads in LMS materials are disabled (serverless disks are read-only and request bodies are capped
at 4.5 MB), so paste links instead; the rate limiter counts per function instance, not globally.
