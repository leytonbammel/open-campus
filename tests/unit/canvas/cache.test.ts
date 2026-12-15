import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';

type CacheModule = typeof import('../../../src/lib/canvas/cache');
let cached: CacheModule['cached'];
let pruneCache: CacheModule['pruneCache'];
let invalidateCached: CacheModule['invalidateCached'];

const DAY = 24 * 60 * 60 * 1000;

/** Simulates a new page load: fresh modules, so the current user is looked up again. */
async function pageLoad() {
  vi.resetModules();
  ({ cached, pruneCache, invalidateCached } = await import('../../../src/lib/canvas/cache'));
}

/** Makes /api/v1/users/self answer with `id` (or fail with `status`). */
function signedInAs(id: string | null, status = 200) {
  const body = id === null ? '{"errors":[]}' : JSON.stringify({ id: Number(id) });
  const fetchMock = vi.fn(async () => new Response(body, { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const keyFor = (id: string, name: string) => `apiCache:${location.origin}|${id}|${name}`;

beforeEach(async () => {
  fakeBrowser.reset();
  sessionStorage.clear();
  await pageLoad();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('cached', () => {
  test('cache is per user and origin', async () => {
    signedInAs('1');
    await cached('cards', 60_000, async () => 'user1-data');
    await pageLoad();
    signedInAs('2');
    expect(await cached('cards', 60_000, async () => 'user2-data')).toBe('user2-data');
  });

  test("never serves user A's entry after the session switches to user B", async () => {
    await fakeBrowser.storage.local.set({ [keyFor('1', 'grades')]: { at: 0, data: 'A-grades' } });
    // Leftover memo from the old spec must have no effect.
    sessionStorage.setItem('oc:self', JSON.stringify({ origin: location.origin, id: '1' }));
    signedInAs('2');
    const load = vi.fn(async () => 'B-grades');

    expect(await cached('grades', 60_000, load, () => 1)).toBe('B-grades');
    expect(load).toHaveBeenCalledTimes(1);
    expect(await fakeBrowser.storage.local.get(null)).toEqual({
      [keyFor('1', 'grades')]: { at: 0, data: 'A-grades' },
      [keyFor('2', 'grades')]: { at: 1, data: 'B-grades' },
    });
  });

  test('stores under apiCache:origin|user|name', async () => {
    signedInAs('1');
    await cached('cards', 60_000, async () => ({ a: 1 }), () => 5);
    expect(await fakeBrowser.storage.local.get(keyFor('1', 'cards'))).toEqual({
      [keyFor('1', 'cards')]: { at: 5, data: { a: 1 } },
    });
  });

  test("never serves another school's entry for the same user id", async () => {
    await fakeBrowser.storage.local.set({
      ['apiCache:https://other.instructure.com|1|cards']: { at: 0, data: 'other-school' },
    });
    signedInAs('1');
    expect(await cached('cards', 60_000, async () => 'this-school', () => 1)).toBe('this-school');
  });

  test('cache respects ttl', async () => {
    signedInAs('1');
    const load = vi.fn(async () => 'A');
    expect(await cached('cards', 60_000, load, () => 0)).toBe('A');
    expect(await cached('cards', 60_000, async () => 'B', () => 59_999)).toBe('A');
    expect(await cached('cards', 60_000, async () => 'B', () => 60_001)).toBe('B');
    expect(load).toHaveBeenCalledTimes(1);
  });

  test('a failed load stores nothing and propagates', async () => {
    signedInAs('1');
    await expect(
      cached('cards', 60_000, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await fakeBrowser.storage.local.get(null)).toEqual({});
  });

  test('an entry with a future timestamp is treated as missing', async () => {
    signedInAs('1');
    await fakeBrowser.storage.local.set({ [keyFor('1', 'cards')]: { at: 10_000, data: 'future' } });
    expect(await cached('cards', 60_000, async () => 'fresh', () => 0)).toBe('fresh');
  });

  test.each([
    ['a string', 'junk'],
    ['no data field', { at: 0 }],
    ['a non-numeric at', { at: '0', data: 'x' }],
    ['null', null],
  ])('an entry with %s is treated as missing', async (_label, value) => {
    signedInAs('1');
    await fakeBrowser.storage.local.set({ [keyFor('1', 'cards')]: value });
    expect(await cached('cards', 60_000, async () => 'fresh', () => 1)).toBe('fresh');
  });

  test('when the current user is unknown it bypasses the cache entirely', async () => {
    signedInAs(null, 401);
    await fakeBrowser.storage.local.set({
      [keyFor('1', 'cards')]: { at: 0, data: 'someone-else' },
    });
    const before = await fakeBrowser.storage.local.get(null);

    expect(await cached('cards', 60_000, async () => 'live', () => 1)).toBe('live');
    expect(await fakeBrowser.storage.local.get(null)).toEqual(before);

    await expect(
      cached('cards', 60_000, async () => {
        throw new Error('logged out');
      }),
    ).rejects.toThrow('logged out');
  });

  test('a storage read failure falls back to load() and never serves stored data', async () => {
    signedInAs('1');
    await fakeBrowser.storage.local.set({ [keyFor('1', 'cards')]: { at: 0, data: 'stored' } });
    vi.spyOn(fakeBrowser.storage.local, 'get').mockRejectedValue(
      new Error('Extension context invalidated.'),
    );
    const load = vi.fn(async () => 'live');

    expect(await cached('cards', 60_000, load, () => 1)).toBe('live');
    expect(load).toHaveBeenCalledTimes(1);
  });

  test('a storage write failure is ignored and the loaded data is returned', async () => {
    signedInAs('1');
    vi.spyOn(fakeBrowser.storage.local, 'set').mockRejectedValue(
      new Error('Extension context invalidated.'),
    );
    expect(await cached('cards', 60_000, async () => 'live', () => 1)).toBe('live');
  });

  test('bypassCache skips reading storage, calls load directly, and writes fresh result to cache', async () => {
    signedInAs('1');
    await fakeBrowser.storage.local.set({ [keyFor('1', 'cards')]: { at: 0, data: 'stale' } });
    const getSpy = vi.spyOn(fakeBrowser.storage.local, 'get');
    const load = vi.fn(async () => 'fresh');

    expect(
      await cached('cards', 60_000, load, () => 10, { bypassCache: true }),
    ).toBe('fresh');
    expect(getSpy).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledTimes(1);
    expect(await fakeBrowser.storage.local.get(keyFor('1', 'cards'))).toEqual({
      [keyFor('1', 'cards')]: { at: 10, data: 'fresh' },
    });
  });
});

describe('pruneCache', () => {
  test('removes stale and malformed entries, keeps fresh ones and other keys', async () => {
    const now = 10 * DAY;
    await fakeBrowser.storage.local.set({
      [keyFor('1', 'old')]: { at: now - DAY - 1, data: 1 },
      [keyFor('1', 'edge')]: { at: now - DAY, data: 1 },
      [keyFor('1', 'fresh')]: { at: now - 1000, data: 1 },
      [keyFor('1', 'junk')]: 'junk',
      [keyFor('1', 'future')]: { at: now + DAY, data: 1 },
      themeCache: { at: 0 },
      other: 'keep',
    });
    await pruneCache(now);
    expect(Object.keys(await fakeBrowser.storage.local.get(null)).sort()).toEqual(
      [keyFor('1', 'edge'), keyFor('1', 'fresh'), 'other', 'themeCache'].sort(),
    );
  });
});

describe('invalidateCached', () => {
  test('removes only entries for current origin and user matching namePrefixes', async () => {
    signedInAs('1');
    await fakeBrowser.storage.local.set({
      [keyFor('1', 'planner:2026-12-01:2026-12-20')]: { at: 100, data: [] },
      [keyFor('1', 'missing:101,102')]: { at: 100, data: [] },
      [keyFor('1', 'active_courses')]: { at: 100, data: [] },
      [keyFor('2', 'planner:2026-12-01:2026-12-20')]: { at: 100, data: [] },
      'apiCache:https://other.instructure.com|1|planner:2026-12-01:2026-12-20': { at: 100, data: [] },
      themeCache: { at: 100 },
    });

    await invalidateCached(['planner:', 'missing:']);

    expect(Object.keys(await fakeBrowser.storage.local.get(null)).sort()).toEqual(
      [
        keyFor('1', 'active_courses'),
        keyFor('2', 'planner:2026-12-01:2026-12-20'),
        'apiCache:https://other.instructure.com|1|planner:2026-12-01:2026-12-20',
        'themeCache',
      ].sort(),
    );
  });

  test('does nothing when current user cannot be determined', async () => {
    signedInAs(null, 401);
    await fakeBrowser.storage.local.set({
      [keyFor('1', 'planner:2026-12-01')]: { at: 100, data: [] },
    });

    await invalidateCached(['planner:']);

    expect(Object.keys(await fakeBrowser.storage.local.get(null))).toEqual([
      keyFor('1', 'planner:2026-12-01'),
    ]);
  });

  test('caches and invalidates per explicit origin', async () => {
    const SCHOOL = 'https://school.instructure.com';
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toBe(`${SCHOOL}/api/v1/users/self`);
      return new Response('{"id":9}');
    });
    vi.stubGlobal('fetch', fetchMock);

    expect(
      await cached('courses', 60_000, async () => ['CS101'], () => 100, {
        origin: SCHOOL,
        credentials: 'include',
      }),
    ).toEqual(['CS101']);

    const expectedKey = `apiCache:${SCHOOL}|9|courses`;
    expect(await fakeBrowser.storage.local.get(expectedKey)).toEqual({
      [expectedKey]: { at: 100, data: ['CS101'] },
    });

    await invalidateCached(['courses'], { origin: SCHOOL, credentials: 'include' });
    expect(await fakeBrowser.storage.local.get(expectedKey)).toEqual({});
  });
});
