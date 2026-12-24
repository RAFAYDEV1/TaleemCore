import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, createApi } from '../src/api.ts';
import { createOutbox, mergeRegister } from '../src/outbox.ts';
import { can, checksIn, roleGroup, versionLessThan } from '../src/rules.ts';

const response = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

test('api attaches the bearer token and campus header', async () => {
  let seen: any;
  const api = createApi({
    baseUrl: 'http://x', getToken: async () => 'tok', onUnauthorized: () => {},
    fetch: (async (url: string, init: any) => { seen = { url, init }; return response(200, { ok: 1 }); }) as any,
  });
  await api('/a', { method: 'POST', body: { n: 1 }, campusId: 'c1' });
  assert.equal(seen.url, 'http://x/api/a');
  assert.equal(seen.init.headers.Authorization, 'Bearer tok');
  assert.equal(seen.init.headers['x-campus-id'], 'c1');
  assert.equal(seen.init.body, '{"n":1}');
});

test('a 401 signs out exactly once and errors carry the request id', async () => {
  let signOuts = 0;
  const api = createApi({
    baseUrl: 'http://x', getToken: async () => 't', onUnauthorized: () => { signOuts++; },
    fetch: (async () => response(401, { error: 'nope' }, { 'X-Request-Id': 'abc' })) as any,
  });
  const results = await Promise.allSettled([api('/a'), api('/b')]);
  assert.equal(signOuts, 1);
  const err = (results[0] as PromiseRejectedResult).reason as ApiError;
  assert.equal(err.status, 401);
  assert.equal(err.message, 'nope');
  assert.equal(err.requestId, 'abc');
});

function memory() {
  const m = new Map<string, string>();
  return { getItem: async (k: string) => m.get(k) ?? null, setItem: async (k: string, v: string) => { m.set(k, v); } };
}

test('outbox keeps the latest version of a register and replays in order after reconnect', async () => {
  const sent: any[] = [];
  let online = false;
  const box = createOutbox(memory(), async (item) => {
    if (!online) throw new TypeError('Network request failed');
    sent.push(item.body);
  });
  await box.add({ key: 's1|d', uid: 'u', body: 'v1' });
  await box.add({ key: 's2|d', uid: 'u', body: 'other' });
  await box.add({ key: 's1|d', uid: 'u', body: 'v2' });
  assert.deepEqual(await box.flush('u'), { pending: 2, rejected: [] });
  online = true;
  assert.deepEqual(await box.flush('u'), { pending: 0, rejected: [] });
  await box.flush('u');
  assert.deepEqual(sent, ['other', 'v2']);
});

test('outbox drops a write the server rejects and never sends another user\'s queue', async () => {
  const sent: string[] = [];
  const box = createOutbox(memory(), async (item) => {
    if (item.body === 'bad') throw new ApiError(403, 'Forbidden');
    sent.push(item.body as string);
  });
  await box.add({ key: 'a', uid: 'someone-else', body: 'theirs' });
  await box.add({ key: 'b', uid: 'u', body: 'bad' });
  await box.add({ key: 'c', uid: 'u', body: 'good' });
  assert.deepEqual(await box.flush('u'), { pending: 0, rejected: ['Forbidden'] });
  assert.deepEqual(sent, ['good']);
});

test('outbox keeps a write that is only blocked until the password is changed', async () => {
  const box = createOutbox(memory(), async () => { throw new ApiError(403, 'Change your password', undefined, 'PASSWORD_CHANGE_REQUIRED'); });
  await box.add({ key: 'a', uid: 'u', body: 1 });
  assert.deepEqual(await box.flush('u'), { pending: 1, rejected: [] });
});

test('concurrent flushes do not send an item twice', async () => {
  let sends = 0;
  const box = createOutbox(memory(), async () => { sends++; await new Promise((r) => setTimeout(r, 10)); });
  await box.add({ key: 'a', uid: 'u', body: 1 });
  await Promise.all([box.flush('u'), box.flush('u')]);
  assert.equal(sends, 1);
});

test('permissions, role groups and version gate', () => {
  assert.equal(can(['*'], 'fees.view'), true);
  assert.equal(can(['fees.*'], 'fees.view'), true);
  assert.equal(can(['accounting.manage'], 'attendance.approve'), false);
  assert.equal(roleGroup('principal'), 'admin');
  assert.equal(roleGroup('parent'), 'parent');
  assert.equal(roleGroup('librarian'), 'staff');
  assert.equal(roleGroup('visitor'), null);
  assert.deepEqual(['teacher', 'principal', 'librarian', 'school_admin', 'campus_admin', 'parent'].map(checksIn), [true, true, true, false, false, false]);
  assert.equal(versionLessThan('1.0.0', '1.2'), true);
  assert.equal(versionLessThan('1.10.0', '1.9.0'), false);
  assert.equal(versionLessThan('2.0.0', '2.0.0'), false);
});

test('a second offline save of a register keeps the earlier marks', async () => {
  const sent: any[] = [];
  const box = createOutbox(memory(), async (item) => { sent.push(item.body); });
  const save = (entries: { studentId: string; status: string }[]) =>
    box.add({ key: 's|d', uid: 'u', body: { date: 'd', entries } }, mergeRegister);
  await save([{ studentId: '1', status: 'absent' }, { studentId: '2', status: 'present' }]);
  await save([{ studentId: '2', status: 'late' }]);
  const queued = (await box.queued('u', 's|d')) as any;
  assert.deepEqual(queued.entries.map((e: any) => [e.studentId, e.status]), [['1', 'absent'], ['2', 'late']]);
  await box.flush('u');
  assert.equal(sent[0].entries.length, 2);
  assert.equal(await box.queued('u', 's|d'), undefined);
});
