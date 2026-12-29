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

/** Monday to Saturday of the school week, and which of them is today. On Sunday, the coming week. */
export function weekDays(now = new Date()) {
  const today = now.getDay() || 1;
  const monday = now.getDate() - now.getDay() + 1;
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((label, i) => ({
    day: i + 1, label, date: new Date(now.getFullYear(), now.getMonth(), monday + i).getDate(),
  }));
  return { days, today };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2027-01-05" as "5 Jan 2027", exactly as written. A UTC timestamp shows its date in Pakistan (UTC+5, no DST). */
export function formatDate(value: unknown) {
  if (!value) return '—';
  const written = String(value);
  const local = /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(written) ? new Date(Date.parse(written) + 5 * 3_600_000).toISOString() : written;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(local);
  return match ? `${Number(match[3])} ${tr(MONTHS[Number(match[2]) - 1])} ${match[1]}` : written;
}

export function formatTime(ms: number) {
  const d = new Date(ms);
  return `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? tr('am') : tr('pm')}`;
}

export const toIsoDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const fromIsoDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
};

export const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());import { tr } from './i18n.ts';

