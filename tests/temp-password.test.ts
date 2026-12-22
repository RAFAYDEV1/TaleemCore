import test from 'node:test';
import assert from 'node:assert/strict';
import { createLogin, passwordStillTemporary, setIdentityFetch, temporaryPassword } from '../src/server/tempPassword.ts';

const reply = (body: object, ok = true) => setIdentityFetch(async () => new Response(JSON.stringify(body), { status: ok ? 200 : 400 }));

test('temporary passwords differ per user and only new emails get a sign-in', async () => {
  assert.match(temporaryPassword('a'), /^Tc-.{10}$/);
  assert.equal(temporaryPassword('a'), temporaryPassword('a'));
  assert.notEqual(temporaryPassword('a'), temporaryPassword('b'));
  reply({ localId: 'uid-1' });
  assert.equal(await createLogin('a@b.pk', 'x'), 'uid-1');
  reply({ error: { message: 'EMAIL_EXISTS' } }, false);
  assert.equal(await createLogin('a@b.pk', 'x'), null);
});

test('the prompt ends once the password changes', async () => {
  const user = (u: object) => reply({ users: [{ createdAt: '1000000', providerUserInfo: [{ providerId: 'password' }], ...u }] });
  user({ passwordUpdatedAt: 1000000 });
  assert.equal(await passwordStillTemporary('t'), true);
  user({ passwordUpdatedAt: 1999999 });
  assert.equal(await passwordStillTemporary('t'), false);
  user({ providerUserInfo: [{ providerId: 'google.com' }] });
  assert.equal(await passwordStillTemporary('t'), false);
});
