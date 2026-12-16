import { db } from '../db/index.ts';
import { auditLogs } from '../db/schema.ts';

export interface AuditEntry {
  organizationId?: string | null;
  campusId?: string | null;
  actorUserId?: string | null;
  actorName?: string | null;
  action: string;
  module: string;
  tableName: string;
  recordId?: string | null;
  previousValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
}

export async function writeAuditLog(entry: AuditEntry): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      organizationId: entry.organizationId ?? null,
      campusId: entry.campusId ?? null,
      actorUserId: entry.actorUserId ?? null,
      actorName: entry.actorName ?? 'System',
      action: entry.action,
      module: entry.module,
      tableName: entry.tableName,
      recordId: entry.recordId ?? null,
      previousValues: entry.previousValues ?? null,
      newValues: entry.newValues ?? null,
    });
  } catch (err) {
    console.error('Audit log write failed:', err);
  }
}

export function sanitizeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  const trimmed = str.replace(/\r?\n/g, ' ');
  const needsPrefix = /^[=+\-@\t\r]/.test(trimmed);
  const safe = needsPrefix ? `'${trimmed}` : trimmed;
  return `"${safe.replace(/"/g, '""')}"`;
}
