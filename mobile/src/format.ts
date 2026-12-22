export type Tone = 'ok' | 'danger' | 'warn' | 'neutral';

export function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  return (words[0][0] + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase();
}

const TONES: Record<string, Tone> = {
  paid: 'ok', present: 'ok', approved: 'ok', returned: 'ok',
  absent: 'danger', overdue: 'danger', rejected: 'danger',
  late: 'warn', leave: 'warn', pending: 'warn', partial: 'warn', unpaid: 'warn', issued: 'warn',
};
export const statusTone = (status: unknown): Tone => TONES[String(status).toLowerCase()] ?? 'neutral';

export function todayPeriods<T extends { dayOfWeek: number; periodCode: unknown }>(rows: T[], now = new Date()): T[] {
  return rows
    .filter((r) => r.dayOfWeek === now.getDay())
    .sort((a, b) => String(a.periodCode).localeCompare(String(b.periodCode), undefined, { numeric: true }));
}
