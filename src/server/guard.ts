import type { Response, Router } from 'express';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Thrown inside a handler (or its transaction) to stop with a message for the user. */
export class Refused extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Ends a handler's catch block: a refusal or a broken unique index gets its own message, anything else is logged and hidden. */
export function sendError(res: Response, err: unknown, label: string, message: string, duplicate?: string): void {
  if (err instanceof Refused) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  if (duplicate && pgCode(err) === '23505') {
    res.status(409).json({ error: duplicate });
    return;
  }
  console.error(`${label}:`, err);
  res.status(500).json({ error: message });
}

/** Postgres error code; drizzle wraps the driver's error. */
export const pgCode = (err: any): string | undefined => (err?.cause ?? err)?.code;

/** A malformed id cannot match a row, so it is "not found" instead of a database error. */
export function checkIds(router: Router, ...names: string[]): void {
  for (const name of names) {
    router.param(name, (_req, res, next, value) => {
      if (UUID.test(value)) next();
      else res.status(404).json({ error: 'Not found.' });
    });
  }
}

/** A calendar date as YYYY-MM-DD, or null when missing or impossible (2026-02-30). */
export function isoDate(value: unknown): string | null {
  const s = String(value ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : null;
}
