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

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2027-01-05" (or a timestamp) as "5 Jan 2027". Uses the date as written, so time zones cannot move it. */
export function formatDate(value: unknown) {
  if (!value) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  return match ? `${Number(match[3])} ${MONTHS[Number(match[2]) - 1]} ${match[1]}` : String(value);
}

export function formatTime(ms: number) {
  const d = new Date(ms);
  return `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'am' : 'pm'}`;
}

export const toIsoDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const fromIsoDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
};

export const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
