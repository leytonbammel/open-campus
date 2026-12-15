import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

type SelfModule = typeof import('../../../src/lib/canvas/self');
let self: SelfModule;

function stubSelf(body: string, status = 200) {
  const fetchMock = vi.fn(async (_url: string) => new Response(body, { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(async () => {
  // A fresh module is a fresh page load: nothing is remembered.
  vi.resetModules();
  sessionStorage.clear();
  self = await import('../../../src/lib/canvas/self');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('getSelfId', () => {
  test('fetches /api/v1/users/self and returns the id as a string', async () => {
    const fetchMock = stubSelf('{"id":42,"name":"Student"}');
    expect(await self.getSelfId()).toBe('42');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe(`${location.origin}/api/v1/users/self`);
  });

  test('remembers the id for the rest of the page load', async () => {
    const fetchMock = stubSelf('{"id":7}');
    expect(await self.getSelfId()).toBe('7');
    stubSelf('{"id":99}');
    expect(await self.getSelfId()).toBe('7');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('uses no web storage', async () => {
    sessionStorage.setItem('oc:self', JSON.stringify({ origin: location.origin, id: '1' }));
    stubSelf('{"id":2}');
    expect(await self.getSelfId()).toBe('2');
    expect(sessionStorage.getItem('oc:self')).toBe(
      JSON.stringify({ origin: location.origin, id: '1' }),
    );
    expect(sessionStorage).toHaveLength(1);
  });

  test('a new page load fetches the current user again', async () => {
    stubSelf('{"id":1}');
    expect(await self.getSelfId()).toBe('1');

    vi.resetModules();
    const reloaded: SelfModule = await import('../../../src/lib/canvas/self');
    const fetchMock = stubSelf('{"id":2}');
    expect(await reloaded.getSelfId()).toBe('2');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('concurrent callers share one request', async () => {
    const fetchMock = stubSelf('{"id":5}');
    expect(await Promise.all([self.getSelfId(), self.getSelfId(), self.getSelfId()])).toEqual([
      '5',
      '5',
      '5',
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('a failed request is not remembered and the next call retries', async () => {
    stubSelf('{"errors":[]}', 401);
    await expect(self.getSelfId()).rejects.toMatchObject({ status: 401 });

    const fetchMock = stubSelf('{"id":3}');
    expect(await self.getSelfId()).toBe('3');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test.each(['{}', '{"id":""}', '{"id":null}', '[]'])(
    'rejects a response without a usable id: %s',
    async (body) => {
      stubSelf(body);
      await expect(self.getSelfId()).rejects.toThrow();
      const fetchMock = stubSelf('{"id":8}');
      expect(await self.getSelfId()).toBe('8');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  test('caches self id independently per explicit origin', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      expect(init?.credentials).toBe('include');
      if (url.startsWith('https://a.instructure.com/')) return new Response('{"id":11}');
      if (url.startsWith('https://b.instructure.com/')) return new Response('{"id":22}');
      throw new Error(`unexpected ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    expect(await self.getSelfId({ origin: 'https://a.instructure.com', credentials: 'include' })).toBe('11');
    expect(await self.getSelfId({ origin: 'https://b.instructure.com', credentials: 'include' })).toBe('22');
    expect(await self.getSelfId({ origin: 'https://a.instructure.com', credentials: 'include' })).toBe('11');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
