const LOCK_NAME = 'oc-storage';

// Fallback for contexts without the Web Locks API: serializes callers within this module instance.
let chain: Promise<unknown> = Promise.resolve();

/**
 * Runs `fn` while holding the storage write lock. Every read-modify-write of extension storage goes
 * through here. Web Locks are shared across the extension's pages and its service worker. The lock is
 * not reentrant: code already inside `fn` must call unlocked variants, never another locked function.
 */
export function withStorageLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks;
  if (locks) return locks.request(LOCK_NAME, () => fn());
  const run = chain.then(() => fn());
  chain = run.catch(() => undefined);
  return run;
}
