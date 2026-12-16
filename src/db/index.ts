import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export const createPool = () => {
  if (!global._postgresPool) {
    const url = process.env['DATABASE_URL'];
    // Hosted Postgres (Neon, Supabase, RDS...) needs TLS. Serverless instances are many and short-lived,
    // so each keeps a tiny pool to avoid exhausting the database's connection limit.
    const ssl = process.env['SQL_SSL'] === 'true' || (url && /sslmode=(?!disable)/.test(url)) ? { rejectUnauthorized: false } : undefined;
    const max = process.env['VERCEL'] ? 3 : 15;
    global._postgresPool = new Pool(
      url
        ? { connectionString: url.replace(/([?&])sslmode=[^&]*&?/, '$1').replace(/[?&]$/, ''), ssl, max, connectionTimeoutMillis: 15000 }
        : {
            host: process.env['SQL_HOST'],
            user: process.env['SQL_USER'],
            password: process.env['SQL_PASSWORD'],
            database: process.env['SQL_DB_NAME'],
            ssl,
            max,
            connectionTimeoutMillis: 15000,
          },
    );

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

export const pool = createPool();
export const db = drizzle(pool, { schema });
