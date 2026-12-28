import { type AnyColumn, sql } from 'drizzle-orm';

/** attendedDays() from lib/attendanceRate, summed by the database. */
export const attendedSql = (status: AnyColumn) =>
  sql<number>`coalesce(sum(case when ${status} in ('present', 'late') then 1 when ${status} = 'half_day' then 0.5 else 0 end), 0)::float`;
