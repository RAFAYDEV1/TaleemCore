import test from 'node:test';
import assert from 'node:assert/strict';
import { visibleNotificationsFor } from '../src/server/notifications.ts';

test('a family never sees another family fee notice or a staff notice', () => {
  const n = (recipientLabel: string | null, eventCode = 'X', recipientProfileId: string | null = null) => ({ recipientLabel, eventCode, recipientProfileId });
  const rows = [n('All parents'), n('Ali (CGS-26-0001)'), n('Sara (CGS-26-0002)'), n(null, 'APPROVAL_DECISION'), n(null, 'X', 'someone-else')];
  assert.deepEqual(visibleNotificationsFor({ effectiveRole: 'parent', profileId: 'me' }, rows, ['CGS-26-0001']), rows.slice(0, 2));
  // Office staff see the school's notices, but not one sent to a single other person.
  assert.deepEqual(visibleNotificationsFor({ effectiveRole: 'accountant', profileId: 'me' }, rows, []), rows.slice(0, 4));
});

test('a notice for parents only is not shown to students, and the other way round', () => {
  const rows = ['parent', 'student', 'student, parent', 'staff', 'office'].map((recipientLabel) => ({ recipientLabel, eventCode: 'ANNOUNCEMENT', recipientProfileId: null }));
  const seen = (effectiveRole: string) => visibleNotificationsFor({ effectiveRole, profileId: 'me' }, rows, []).map((r) => r.recipientLabel);
  assert.deepEqual(seen('parent'), ['parent', 'student, parent']);
  assert.deepEqual(seen('student'), ['student', 'student, parent']);
  assert.deepEqual(seen('teacher'), ['staff']);
});
