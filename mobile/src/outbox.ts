import { ApiError } from './api.ts';

export type OutboxItem = { key: string; uid: string; body: unknown; campusId?: string };
type Storage = { getItem(k: string): Promise<string | null>; setItem(k: string, v: string): Promise<void> };
const STORE = 'outbox.v1';

type Register = { date: string; entries: { studentId: string }[] };

/** A later save of the same register changes those students and keeps the earlier, still unsent ones. */
export function mergeRegister(queued: unknown, next: unknown): Register {
  const before = queued as Register;
  const after = next as Register;
  const byStudent = new Map([...before.entries, ...after.entries].map((e) => [e.studentId, e]));
  return { ...after, entries: [...byStudent.values()] };
}

/** Queued writes that are safe to repeat: one entry per key. */
export function createOutbox(storage: Storage, send: (item: OutboxItem) => Promise<unknown>) {
  // All reads and writes of the stored list go through one chain so flushes and adds cannot interleave.
  let chain: Promise<unknown> = Promise.resolve();
  const locked = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = chain.then(fn, fn);
    chain = next.catch(() => {});
    return next;
  };
  const read = async (): Promise<OutboxItem[]> => JSON.parse((await storage.getItem(STORE)) || '[]');
  const write = (items: OutboxItem[]) => storage.setItem(STORE, JSON.stringify(items));
  const same = (a: OutboxItem, b: OutboxItem) => a.key === b.key && a.uid === b.uid;

  return {
    add: (item: OutboxItem, merge?: (queued: unknown, next: unknown) => unknown) =>
      locked(async () => {
        const items = await read();
        const queued = items.find((i) => same(i, item));
        const body = queued && merge ? merge(queued.body, item.body) : item.body;
        await write([...items.filter((i) => !same(i, item)), { ...item, body }]);
      }),
    /** The body still waiting to be sent for this key, if any. */
    queued: async (uid: string, key: string) => (await read()).find((i) => i.uid === uid && i.key === key)?.body,
    flush: (uid: string) =>
      locked(async () => {
        const rejected: string[] = [];
        for (const item of (await read()).filter((i) => i.uid === uid)) {
          try {
            await send(item);
          } catch (err) {
            // A 4xx will never succeed, so drop it and tell the user. Anything else: keep and retry later.
            const permanent = err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 401 && err.status !== 429 && err.code !== 'PASSWORD_CHANGE_REQUIRED';
            if (!permanent) break;
            rejected.push((err as ApiError).message);
          }
          await write((await read()).filter((i) => !same(i, item)));
        }
        return { pending: (await read()).filter((i) => i.uid === uid).length, rejected };
      }),
  };
}
