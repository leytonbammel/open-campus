import { browser } from 'wxt/browser';
import { getSelfId } from './self';

const PREFIX = 'apiCache:';
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

interface CacheEntry {
  at: number;
  data: unknown;
}

function isEntry(value: unknown): value is CacheEntry {
  if (typeof value !== 'object' || value === null || !('data' in value)) return false;
  const { at } = value as { at?: unknown };
  return typeof at === 'number' && Number.isFinite(at);
}

/**
 * Returns `load()`'s result, cached in local storage per origin, Canvas user and `name`
 * for `ttlMs`. When the current user cannot be determined, or storage cannot be read, the result
 * comes straight from `load()`; a failed write is ignored.
 */
export async function cached<T>(
  name: string,
  ttlMs: number,
  load: () => Promise<T>,
  now: () => number = Date.now,
  options?: { bypassCache?: boolean },
): Promise<T> {
  let userId: string;
  try {
    userId = await getSelfId();
  } catch {
    return load();
  }

  const key = `${PREFIX}${location.origin}|${userId}|${name}`;
  if (!options?.bypassCache) {
    let entry: unknown;
    try {
      entry = (await browser.storage.local.get(key))[key];
    } catch {
      return load();
    }
    const time = now();
    if (isEntry(entry) && entry.at <= time && time - entry.at < ttlMs) return entry.data as T;
  }

  const data = await load();
  try {
    await browser.storage.local.set({ [key]: { at: now(), data } satisfies CacheEntry });
  } catch {
    // Storage unavailable (e.g. extension context invalidated): the data is still good.
  }
  return data;
}

/** Deletes API cache entries older than 24 hours or malformed. Other storage keys are untouched. */
export async function pruneCache(now: number = Date.now()): Promise<void> {
  const all = await browser.storage.local.get(null);
  const stale = Object.entries(all)
    .filter(([key, value]) => {
      if (!key.startsWith(PREFIX)) return false;
      return !isEntry(value) || value.at > now || now - value.at > MAX_AGE_MS;
    })
    .map(([key]) => key);
  if (stale.length > 0) await browser.storage.local.remove(stale);
}
