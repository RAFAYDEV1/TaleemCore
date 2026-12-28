import assert from 'node:assert/strict';
import test from 'node:test';
import { initials, statusTone, todayPeriods } from '../src/format.ts';

test('initials come from the first and last name', () => {
  assert.equal(initials('Ali Raza Khan'), 'AK');
  assert.equal(initials('  sara '), 'S');
  assert.equal(initials(''), '?');
});

test('statuses get a meaning colour', () => {
  assert.equal(statusTone('paid'), 'ok');
  assert.equal(statusTone('Absent'), 'danger');
  assert.equal(statusTone('partial'), 'warn');
  assert.equal(statusTone('something else'), 'neutral');
});

test("today's periods are filtered by day and sorted numerically", () => {
  const rows = [{ dayOfWeek: 2, periodCode: 'P10' }, { dayOfWeek: 2, periodCode: 'P2' }, { dayOfWeek: 3, periodCode: 'P1' }];
  assert.deepEqual(todayPeriods(rows, new Date(2026, 11, 22)).map((r) => r.periodCode), ['P2', 'P10']);
});
