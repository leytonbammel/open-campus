const STORAGE_LOCK_NAME = 'oc-storage';

// Fallback for contexts without the Web Locks API: one promise chain per lock name, so callers of
// the same name run one at a time (within this module instance) and distinct names never block
// each other.
const chains = new Map<string, Promise<unknown>>();

/**
 * Runs `fn` while holding the Web Lock `name`, shared across the extension's pages and its service
 * worker. Locks are not reentrant: code inside `fn` must never request the same name again.
 *
 * Lock order (outer → inner): `oc-calendar-sync` (`CALENDAR_SYNC_LOCK`, held for a whole calendar
 * sync) → `oc-storage` (`withStorageLock`, held for one storage read-modify-write). A sync may call
 * locked storage functions; code holding `oc-storage` must never request `oc-calendar-sync`.
 */
export function withNamedLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks;
  if (locks) return locks.request(name, () => fn());
  const run = (chains.get(name) ?? Promise.resolve()).then(() => fn());
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  chains.set(name, tail);
  void tail.then(() => {
    if (chains.get(name) === tail) chains.delete(name);
  });
  return run;
}

/**
 * Runs `fn` while holding the storage write lock. Every read-modify-write of extension storage goes
 * through here. The lock is not reentrant: code already inside `fn` must call unlocked variants,
 * never another locked function.
 */
export function withStorageLock<T>(fn: () => Promise<T>): Promise<T> {
  return withNamedLock(STORAGE_LOCK_NAME, fn);
}
