import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { guideSteps } from '../src/guideSteps.ts';
import { setLanguage, tr } from '../src/i18n.ts';
import { ur } from '../src/ur.ts';

const files = ['app', 'src'].flatMap((dir) =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !f.includes('.web.')).map((f) => join(dir, f)),
);
const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();

test('every phrase the app translates has Urdu with the same blanks', () => {
  const used = files.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/\btr\(\s*(['"])((?:\\.|(?!\1).)*)\1/g)].map((m) => m[2].replace(/\\(['"])/g, '$1')));
  const guide = (['student', 'parent', 'teacher', 'admin', 'staff'] as const).flatMap((role) =>
    guideSteps(role, ['index', 'attendance', 'fees', 'academics', 'classes', 'approvals', 'logs', 'inbox']).flatMap((s) => [s.title, s.text, ...s.todo]),
  );
  assert.ok(used.length > 150, `only found ${used.length}`);
  assert.deepEqual([...new Set([...used, ...guide])].filter((k) => !ur[k]), []);
  for (const [english, urdu] of Object.entries(ur)) assert.deepEqual(holes(urdu), holes(english), english);
});

test('translates, fills blanks, and falls back to English', () => {
  setLanguage('en');
  assert.equal(tr('Step {n} of {total}', { n: 2, total: 6 }), 'Step 2 of 6');
  setLanguage('ur');
  assert.equal(tr('Sign out'), ur['Sign out']);
  assert.match(tr('Step {n} of {total}', { n: 2, total: 6 }), /2.*6|6.*2/);
  assert.equal(tr('Ali Raza Khan'), 'Ali Raza Khan');
  // The server fills in the numbers before sending.
  const far = tr('You are 250 m from school. Check in from within 100 m.');
  assert.ok(far.includes('250') && far.includes('100') && !far.includes('school'), far);
  setLanguage('en');
});
