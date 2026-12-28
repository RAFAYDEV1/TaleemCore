import assert from 'node:assert/strict';
import test from 'node:test';
import { attendanceRate, attendedDays } from '../src/lib/attendanceRate.ts';
import { computeAttendanceSummaryFromLogs } from '../src/lib/reportCardPdf.ts';

test('a half day counts as half everywhere', () => {
  const days = [{ status: 'present' }, { status: 'late' }, { status: 'half_day' }, { status: 'absent' }];
  assert.equal(attendedDays(days), 2.5);
  assert.equal(attendanceRate(attendedDays(days), days.length), 62.5);
  assert.equal(computeAttendanceSummaryFromLogs(days).attendanceRate, 62.5);
  assert.equal(attendanceRate(0, 0), null);
});
