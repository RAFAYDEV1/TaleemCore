import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guideSteps } from '../src/guideSteps.ts';

const ALL = ['index', 'attendance', 'fees', 'academics', 'classes', 'approvals', 'logs', 'inbox'];

test('every role gets one step for each tab it can open, then the profile', () => {
  for (const [role, tabs] of [
    ['student', ['index', 'attendance', 'fees', 'academics', 'inbox']],
    ['parent', ['index', 'attendance', 'fees', 'academics', 'inbox']],
    ['teacher', ['index', 'attendance', 'classes', 'inbox']],
    ['admin', ['index', 'approvals', 'logs', 'inbox']],
    ['staff', ['index', 'attendance', 'inbox']],
  ] as const) {
    const steps = guideSteps(role, [...tabs]);
    assert.deepEqual(steps.map((s) => s.tab), [...tabs, 'index'], role);
    for (const s of steps) assert.ok(s.title && s.text && s.todo.length, `${role} ${s.tab}`);
  }
});

test('no tab is left without a guide', () => {
  assert.equal(guideSteps('admin', ALL).length, ALL.length + 1);
});
