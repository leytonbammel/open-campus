import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { cached, pruneCache } from '../../../src/lib/canvas/cache';

const DAY = 24 * 60 * 60 * 1000;

function setSelf(id: string, origin = location.origin) {
  sessionStorage.setItem('oc:self', JSON.stringify({ origin, id }));
}

const keyFor = (id: string, name: string) => `apiCache:${location.origin}|${id}|${name}`;

beforeEach(() => {
  fakeBrowser.reset();
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('cached', () => {
  test('cache is per user and origin', async () => {
    sessionStorage.setItem('oc:self', JSON.stringify({ origin: location.origin, id: '1' }));
    await cached('cards', 60_000, async () => 'user1-data');
    sessionStorage.setItem('oc:self', JSON.stringify({ origin: location.origin, id: '2' }));
    expect(await cached('cards', 60_000, async () => 'user2-data')).toBe('user2-data');
  });

  test('stores under apiCache:origin|user|name', async () => {
    setSelf('1');
    await cached('cards', 60_000, async () => ({ a: 1 }), () => 5);
    expect(await fakeBrowser.storage.local.get(keyFor('1', 'cards'))).toEqual({
      [keyFor('1', 'cards')]: { at: 5, data: { a: 1 } },
    });
  });

  test('never serves another school\'s entry for the same user id', async () => {
    await fakeBrowser.storage.local.set({
      ['apiCache:https://other.instructure.com|1|cards']: { at: 0, data: 'other-school' },
    });
    setSelf('1');
    expect(await cached('cards', 60_000, async () => 'this-school', () => 1)).toBe('this-school');
  });

  test('cache respects ttl', async () => {
    setSelf('1');
    const load = vi.fn(async () => 'A');
    expect(await cached('cards', 60_000, load, () => 0)).toBe('A');
    expect(await cached('cards', 60_000, async () => 'B', () => 59_999)).toBe('A');
    expect(await cached('cards', 60_000, async () => 'B', () => 60_001)).toBe('B');
    expect(load).toHaveBeenCalledTimes(1);
  });

  test('a failed load stores nothing and propagates', async () => {
    setSelf('1');
    await expect(
      cached('cards', 60_000, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await fakeBrowser.storage.local.get(null)).toEqual({});
  });

  test('an entry with a future timestamp is treated as missing', async () => {
    setSelf('1');
    await fakeBrowser.storage.local.set({ [keyFor('1', 'cards')]: { at: 10_000, data: 'future' } });
    expect(await cached('cards', 60_000, async () => 'fresh', () => 0)).toBe('fresh');
  });

  test.each([
    ['a string', 'junk'],
    ['no data field', { at: 0 }],
    ['a non-numeric at', { at: '0', data: 'x' }],
    ['null', null],
  ])('an entry with %s is treated as missing', async (_label, value) => {
    setSelf('1');
    await fakeBrowser.storage.local.set({ [keyFor('1', 'cards')]: value });
    expect(await cached('cards', 60_000, async () => 'fresh', () => 1)).toBe('fresh');
  });

  test('when the current user is unknown it bypasses the cache entirely', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"errors":[]}', { status: 401 })));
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
