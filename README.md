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
data. To sign in as a first user on a demo machine, set `ALLOW_DEMO_SIGNUP="true"`.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP port (default 3000) |
| `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME` | Postgres connection used by the app |
| `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD` | Postgres login used by `drizzle-kit` (push / migrate) |
| `ALLOW_DEMO_SIGNUP` | `true` lets any verified Google user self-register into the **demo** school. Keep `false` elsewhere |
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
