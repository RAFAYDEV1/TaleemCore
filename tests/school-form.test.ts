import test from 'node:test';
import assert from 'node:assert/strict';
import { BFORM_PATTERN, capitalizeWords, cleanPhone, formatBForm, isPhone } from '../src/lib/schoolForm.ts';

test('school form: capitals and phone numbers', () => {
  assert.equal(capitalizeWords('ARK education (main) al-noor'), 'ARK Education (Main) Al-Noor');
  assert.equal(cleanPhone('0321-765 4321'), '03217654321');
  assert.equal(cleanPhone('0'.repeat(30)).length, 11);
  assert.equal(cleanPhone('+92 321 7654321999'), '+923217654321');
  for (const ok of ['03217654321', '0423500000', '+923217654321']) assert.ok(isPhone(ok), ok);
  for (const bad of ['0333333333333333', '12345', '+13217654321']) assert.ok(!isPhone(bad), bad);
});

test('B-Form is 13 digits with dashes', () => {
  assert.equal(formatBForm('3520212345671999'), '35202-1234567-1');
  assert.equal(formatBForm('35202-12'), '35202-12');
  assert.match(formatBForm('3520212345671'), new RegExp(`^${BFORM_PATTERN}$`));
});
