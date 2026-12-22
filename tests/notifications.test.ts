import test from 'node:test';
import assert from 'node:assert/strict';
import { visibleNotificationsFor } from '../src/server/notifications.ts';

test('a family never sees another family fee notice or a staff notice', () => {
  const n = (recipientLabel: string | null, eventCode = 'X', recipientProfileId: string | null = null) => ({ recipientLabel, eventCode, recipientProfileId });
  const rows = [n('All parents'), n('Ali (CGS-26-0001)'), n('Sara (CGS-26-0002)'), n(null, 'APPROVAL_DECISION'), n(null, 'X', 'someone-else')];
  assert.deepEqual(visibleNotificationsFor({ effectiveRole: 'parent', profileId: 'me' }, rows, ['CGS-26-0001']), rows.slice(0, 2));
  assert.equal(visibleNotificationsFor({ effectiveRole: 'accountant', profileId: 'me' }, rows, []).length, 5);
});
