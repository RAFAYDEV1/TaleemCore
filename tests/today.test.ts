import test from 'node:test';
import assert from 'node:assert/strict';
import { todayPK, timePK } from '../src/lib/today.ts';

test('dates and times are Pakistan time, not UTC', () => {
  const real = Date.now;
  const RealDate = Date;
  // 20:30 UTC on 31 Dec is 01:30 on 1 Jan in Pakistan.
  const at = RealDate.UTC(2026, 11, 31, 20, 30);
  globalThis.Date = class extends RealDate {
    constructor(v?: number) { super(v ?? at); }
    static now() { return at; }
  } as DateConstructor;
  try {
    assert.equal(todayPK(), '2027-01-01');
    assert.equal(todayPK(-1), '2026-12-31');
    assert.equal(timePK(), '01:30');
  } finally {
    globalThis.Date = RealDate;
    Date.now = real;
  }
});
