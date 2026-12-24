// The rules for staff check-in: what a day's times mean, and how far from school a phone is.
export type Hours = { schoolStartTime: string; schoolEndTime: string; lateGraceMinutes?: number; halfDayAfterMinutes?: number };
export type Point = { latitude: number; longitude: number };

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Status from the check-in time, and the check-out time once there is one. Times are "HH:MM" in Pakistan. */
export function dayStatus(hours: Hours, checkIn: string, checkOut?: string) {
  const start = minutes(hours.schoolStartTime);
  const end = minutes(hours.schoolEndTime);
  const after = Math.max(0, minutes(checkIn) - start);
  const late = after > (hours.lateGraceMinutes ?? 15);
  const short = checkOut !== undefined && minutes(checkOut) - minutes(checkIn) < (end - start) / 2;
  const status = short || (late && after >= (hours.halfDayAfterMinutes ?? 120)) ? 'half_day' : late ? 'late' : 'present';
  return { status, lateMinutes: late ? after : 0, leftEarly: checkOut !== undefined && minutes(checkOut) < end };
}

/** A day nobody recorded. Absent only once the school day is over. */
export function historyStatus(d: { date: string; today: string; now: string; endTime: string; working: boolean }) {
  if (!d.working) return 'off';
  return d.date < d.today || d.now > d.endTime ? 'absent' : 'pending';
}

export function distanceMetres(a: Point, b: Point) {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2
    + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}
