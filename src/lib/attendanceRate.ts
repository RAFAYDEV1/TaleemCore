// One rule for every attendance percentage: late counts as attended, a half day as half.
export const attendedDays = (records: Array<{ status?: string }>) =>
  records.reduce((n, r) => n + (r.status === 'present' || r.status === 'late' ? 1 : r.status === 'half_day' ? 0.5 : 0), 0);

/** Percentage to one decimal, or null when nothing was recorded. */
export const attendanceRate = (attended: number, total: number) => (total > 0 ? Number(((attended / total) * 100).toFixed(1)) : null);
