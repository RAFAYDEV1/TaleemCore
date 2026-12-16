import test from 'node:test';
import assert from 'node:assert/strict';
import { signCheckoutSession, verifyCheckoutSession } from '../src/server/paymentGateways.ts';

const base = { paymentId: 'p1', paymentReference: 'r1', invoiceId: 'i1', organizationId: 'o1', provider: 'jazzcash' as const, amount: '100' };

test('checkout token round-trips', () => {
  assert.equal(verifyCheckoutSession(signCheckoutSession(base))?.paymentId, 'p1');
});
test('tampered or wrong-provider token is rejected', () => {
  const t = signCheckoutSession(base);
  const [body, sig] = t.split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), amount: '1' })).toString('base64url');
  assert.equal(verifyCheckoutSession(`${forged}.${sig}`), null);
  assert.equal(verifyCheckoutSession(t, 'easypaisa'), null);
});
test('expired token is rejected', () => {
  assert.equal(verifyCheckoutSession(signCheckoutSession(base, -10)), null);
});
