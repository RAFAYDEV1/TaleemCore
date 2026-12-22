// Loaded before every test file: tests get their own database, never the one in .env.
import 'dotenv/config';
import { Client } from 'pg';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

const name = process.env.TEST_DB_NAME || 'taleemcore_test';
process.env.DATABASE_URL = '';
process.env.SQL_DB_NAME = name;
// firebase-admin then accepts unsigned tokens, so tests can sign in as anyone without a network call.
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';

const admin = new Client({
  host: process.env.SQL_HOST,
  user: process.env.SQL_ADMIN_USER,
  password: process.env.SQL_ADMIN_PASSWORD,
  database: 'postgres',
});
await admin.connect();
const { rowCount } = await admin.query('select 1 from pg_database where datname = $1', [name]);
if (!rowCount) await admin.query(`create database "${name.replace(/"/g, '')}"`);
await admin.end();

const { db, pool } = await import('../src/db/index.ts');
pool.options.allowExitOnIdle = true;
await migrate(db, { migrationsFolder: 'drizzle' });
const { ensureDemoSchoolSeeded } = await import('../src/server/seed.ts');
const { profiles } = await import('../src/db/schema.ts');
await db
  .insert(profiles)
  .values({ organizationId: await ensureDemoSchoolSeeded(), fullName: 'Suite Admin', email: 'suite-admin@test.invalid' })
  .onConflictDoNothing();
