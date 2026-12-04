import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { clearSelfIfLoginPage, getSelfId } from '../../../src/lib/canvas/self';

function stubSelf(body: string, status = 200) {
  const fetchMock = vi.fn(async () => new Response(body, { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('getSelfId', () => {
  test('fetches /api/v1/users/self, stores origin and id, returns a string', async () => {
    const fetchMock = stubSelf('{"id":42,"name":"Student"}');
    expect(await getSelfId()).toBe('42');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock.mock.calls[0] as unknown[])[0]).toBe(`${location.origin}/api/v1/users/self`);
    expect(JSON.parse(sessionStorage.getItem('oc:self')!)).toEqual({
      origin: location.origin,
      id: '42',
    });
  });

  test('reuses the stored id for the same origin', async () => {
    sessionStorage.setItem('oc:self', JSON.stringify({ origin: location.origin, id: '7' }));
    const fetchMock = stubSelf('{"id":99}');
    expect(await getSelfId()).toBe('7');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test.each([
    ['another origin', JSON.stringify({ origin: 'https://other.instructure.com', id: '7' })],
    ['an empty id', JSON.stringify({ origin: location.origin, id: '' })],
    ['a numeric id', JSON.stringify({ origin: location.origin, id: 7 })],
    ['corrupt JSON', '{not json'],
    ['an empty object', '{}'],
    ['null', 'null'],
  ])('refetches when the stored value has %s', async (_label, stored) => {
    sessionStorage.setItem('oc:self', stored);
    const fetchMock = stubSelf('{"id":99}');
    expect(await getSelfId()).toBe('99');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('concurrent callers share one request', async () => {
    const fetchMock = stubSelf('{"id":5}');
    expect(await Promise.all([getSelfId(), getSelfId(), getSelfId()])).toEqual(['5', '5', '5']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('a failed request rejects, stores nothing, and the next call retries', async () => {
    stubSelf('{"errors":[]}', 401);
    await expect(getSelfId()).rejects.toMatchObject({ status: 401 });
    expect(sessionStorage.getItem('oc:self')).toBeNull();

    const fetchMock = stubSelf('{"id":3}');
    expect(await getSelfId()).toBe('3');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test.each(['{}', '{"id":""}', '{"id":null}', '[]'])(
    'rejects a response without a usable id: %s',
    async (body) => {
      stubSelf(body);
      await expect(getSelfId()).rejects.toThrow();
      expect(sessionStorage.getItem('oc:self')).toBeNull();
    },
  );
});

describe('clearSelfIfLoginPage', () => {
  test('login page clears self', () => {
    sessionStorage.setItem('oc:self', '{}');
    clearSelfIfLoginPage(new URL('https://x/login/canvas'));
    expect(sessionStorage.getItem('oc:self')).toBeNull();
  });

  test('other pages keep self', () => {
    sessionStorage.setItem('oc:self', '{}');
    clearSelfIfLoginPage(new URL('https://x/courses/1'));
    expect(sessionStorage.getItem('oc:self')).toBe('{}');
  });
});
