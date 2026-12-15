import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

type ApiModule = typeof import('../../../src/lib/canvas/api');
let api: ApiModule;

interface FakeResponse {
  status?: number;
  body?: string;
  headers?: Record<string, string>;
}

function stubFetch(responses: FakeResponse[]) {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
    const next = responses.shift();
    if (!next) throw new Error('unexpected fetch');
    return new Response(next.body ?? '[]', {
      status: next.status ?? 200,
      headers: next.headers,
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(async () => {
  // Fresh module each test so the module-level rate-limit state never leaks between tests.
  vi.resetModules();
  api = await import('../../../src/lib/canvas/api');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('parseLinkNext', () => {
  test('parseLinkNext', () =>
    expect(
      api.parseLinkNext(
        '<https://x/api/v1/a?page=2>; rel="next", <https://x/api/v1/a?page=9>; rel="last"',
      ),
    ).toBe('https://x/api/v1/a?page=2'));

  test('returns null when there is no next link', () => {
    expect(api.parseLinkNext(null)).toBeNull();
    expect(api.parseLinkNext('')).toBeNull();
    expect(
      api.parseLinkNext(
        '<https://x/api/v1/a?page=1>; rel="first", <https://x/api/v1/a?page=9>; rel="last"',
      ),
    ).toBeNull();
  });

  test('finds next when it is not the first link', () => {
    expect(
      api.parseLinkNext(
        '<https://x/api/v1/a?page=1>; rel="current",<https://x/api/v1/a?page=3>; rel="next"',
      ),
    ).toBe('https://x/api/v1/a?page=3');
  });
});

describe('canvasFetch', () => {
  test('strips while(1);', async () => {
    stubFetch([{ body: 'while(1);[1]' }]);
    expect((await api.canvasFetch('/api/v1/a')).data).toEqual([1]);
  });

  test('requests same-origin with credentials and JSON accept header', async () => {
    const fetchMock = stubFetch([{ body: '{"a":1}' }]);
    await api.canvasFetch('/api/v1/users/self');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${location.origin}/api/v1/users/self`);
    expect(init?.credentials).toBe('same-origin');
    expect(new Headers(init?.headers).get('Accept')).toBe('application/json');
  });

  test('returns the next link from the Link header', async () => {
    const next = `${location.origin}/api/v1/a?page=2`;
    stubFetch([{ body: '[1]', headers: { Link: `<${next}>; rel="next"` } }]);
    expect(await api.canvasFetch('/api/v1/a')).toEqual({ data: [1], next });
  });

  test('accepts a full URL on the same origin', async () => {
    const fetchMock = stubFetch([{ body: '[2]' }]);
    await api.canvasFetch(`${location.origin}/api/v1/a?page=2`);
    expect(fetchMock.mock.calls[0]![0]).toBe(`${location.origin}/api/v1/a?page=2`);
  });

  test.each([
    'https://evil.example/api/v1/a',
    '//evil.example/api/v1/a',
    '/courses/1',
    'api/v1/a',
    'javascript:alert(1)',
  ])('refuses %s without fetching', async (path) => {
    const fetchMock = stubFetch([{ body: '[]' }]);
    await expect(api.canvasFetch(path)).rejects.toMatchObject({
      name: 'CanvasApiError',
      status: 0,
      message: 'cross-origin',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('throws CanvasApiError immediately on other non-2xx without exposing the body', async () => {
    const fetchMock = stubFetch([{ status: 401, body: '{"secret":"grade 97"}' }]);
    const error = await api.canvasFetch('/api/v1/a').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(api.CanvasApiError);
    expect((error as InstanceType<ApiModule['CanvasApiError']>).status).toBe(401);
    expect((error as Error).message).not.toContain('grade 97');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('a 403 that is not a rate limit is not retried', async () => {
    const fetchMock = stubFetch([{ status: 403, body: 'unauthorized' }]);
    await expect(api.canvasFetch('/api/v1/a')).rejects.toMatchObject({ status: 403 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('retries rate-limit 403 then gives up', async () => {
    vi.useFakeTimers();
    const limited = { status: 403, body: '403 Forbidden (Rate Limit Exceeded)' };
    const fetchMock = stubFetch([limited, limited, limited, limited]);
    const result = api.canvasFetch('/api/v1/a').catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(1999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(10_000);
    const error = await result;
    expect(error).toBeInstanceOf(api.CanvasApiError);
    expect((error as InstanceType<ApiModule['CanvasApiError']>).status).toBe(403);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  test('a rate-limit retry that succeeds returns the data', async () => {
    vi.useFakeTimers();
    stubFetch([{ status: 403, body: 'Rate Limit Exceeded' }, { body: '[7]' }]);
    const result = api.canvasFetch('/api/v1/a');
    await vi.advanceTimersByTimeAsync(2000);
    expect((await result).data).toEqual([7]);
  });

  test('slows down when remaining is low', async () => {
    vi.useFakeTimers();
    const fetchMock = stubFetch([
      { body: '[1]', headers: { 'X-Rate-Limit-Remaining': '10.5' } },
      { body: '[2]', headers: { 'X-Rate-Limit-Remaining': '700' } },
      { body: '[3]' },
    ]);
    await api.canvasFetch('/api/v1/a');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const second = api.canvasFetch('/api/v1/b');
    await vi.advanceTimersByTimeAsync(999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((await second).data).toEqual([2]);

    // Remaining recovered, so the third request goes out without waiting.
    const third = api.canvasFetch('/api/v1/c');
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect((await third).data).toEqual([3]);
  });

  test('invalid JSON throws CanvasApiError', async () => {
    stubFetch([{ body: '<html>oops</html>' }]);
    await expect(api.canvasFetch('/api/v1/a')).rejects.toBeInstanceOf(api.CanvasApiError);
  });
});

describe('canvasGetAll', () => {
  const page = (n: number) => `${location.origin}/api/v1/a?page=${n}`;

  test('follows pagination up to maxPages', async () => {
    const fetchMock = stubFetch([
      { body: '[1,2]', headers: { Link: `<${page(2)}>; rel="next"` } },
      { body: '[3]', headers: { Link: `<${page(3)}>; rel="next"` } },
      { body: '[4]' },
    ]);
    expect(await api.canvasGetAll<number>('/api/v1/a', 2)).toEqual([1, 2, 3]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]![0]).toBe(page(2));
  });

  test('stops when there is no next link', async () => {
    const fetchMock = stubFetch([
      { body: '[1]', headers: { Link: `<${page(2)}>; rel="next"` } },
      { body: '[2]' },
    ]);
    expect(await api.canvasGetAll<number>('/api/v1/a')).toEqual([1, 2]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('defaults to at most 10 pages', async () => {
    const responses: FakeResponse[] = [];
    for (let i = 1; i <= 12; i++) {
      responses.push({ body: `[${i}]`, headers: { Link: `<${page(i + 1)}>; rel="next"` } });
    }
    const fetchMock = stubFetch(responses);
    expect(await api.canvasGetAll<number>('/api/v1/a')).toHaveLength(10);
    expect(fetchMock).toHaveBeenCalledTimes(10);
  });

  test('refuses a cross-origin next link', async () => {
    const fetchMock = stubFetch([
      { body: '[1]', headers: { Link: '<https://evil.example/api/v1/a?page=2>; rel="next"' } },
      { body: '[2]' },
    ]);
    await expect(api.canvasGetAll('/api/v1/a')).rejects.toMatchObject({ message: 'cross-origin' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

test('canvasGetAll rejects a page that is not a list', async () => {
  stubFetch([{ body: '{"id":1}' }]);
  await expect(api.canvasGetAll('/api/v1/a')).rejects.toBeInstanceOf(api.CanvasApiError);
});

describe('canvasGetAllComplete', () => {
  const page = (n: number) => `${location.origin}/api/v1/a?page=${n}`;

  test('reports complete:false when page cap is hit with next link remaining, and complete:true otherwise', async () => {
    const cappedFetch = stubFetch([
      { body: '[1]', headers: { Link: `<${page(2)}>; rel="next"` } },
      { body: '[2]', headers: { Link: `<${page(3)}>; rel="next"` } },
      { body: '[3]' },
    ]);
    expect(await api.canvasGetAllComplete<number>('/api/v1/a', 2)).toEqual({
      items: [1, 2],
      complete: false,
    });
    expect(cappedFetch).toHaveBeenCalledTimes(2);

    const completeFetch = stubFetch([
      { body: '[1]', headers: { Link: `<${page(2)}>; rel="next"` } },
      { body: '[2]' },
    ]);
    expect(await api.canvasGetAllComplete<number>('/api/v1/a', 2)).toEqual({
      items: [1, 2],
      complete: true,
    });
    expect(completeFetch).toHaveBeenCalledTimes(2);
  });

  test('reports complete:false when maxPages is 0 without fetching', async () => {
    const fetchMock = stubFetch([{ body: '[1]' }]);
    expect(await api.canvasGetAllComplete<number>('/api/v1/a', 0)).toEqual({
      items: [],
      complete: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('rejects a page that is not a list', async () => {
    stubFetch([{ body: '{"id":1}' }]);
    await expect(api.canvasGetAllComplete('/api/v1/a')).rejects.toBeInstanceOf(api.CanvasApiError);
  });

  test('rejects when page 2 returns HTTP 500 instead of returning partial items', async () => {
    const fetchMock = stubFetch([
      { body: '[1]', headers: { Link: `<${page(2)}>; rel="next"` } },
      { status: 500, body: 'server error' },
    ]);
    await expect(api.canvasGetAllComplete<number>('/api/v1/a')).rejects.toMatchObject({
      name: 'CanvasApiError',
      status: 500,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('reports complete:false when rel="next" link is an empty string', async () => {
    const fetchMock = stubFetch([
      { body: '[1]', headers: { Link: '<>; rel="next"' } },
    ]);
    expect(await api.canvasGetAllComplete<number>('/api/v1/a')).toEqual({
      items: [1],
      complete: false,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('origin-parametric requests', () => {
  const SCHOOL = 'https://school.instructure.com';

  test('fetches against an explicit https origin with credentials: include and GET method', async () => {
    const fetchMock = stubFetch([{ body: '[{"id":1}]' }]);
    const res = await api.canvasFetch('/api/v1/courses', { origin: SCHOOL, credentials: 'include' });
    expect(res.data).toEqual([{ id: 1 }]);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${SCHOOL}/api/v1/courses`);
    expect(init?.method).toBe('GET');
    expect(init?.credentials).toBe('include');
  });

  test.each([
    'http://school.instructure.com',
    'https://school.instructure.com/extra',
    'https://user:pass@school.instructure.com',
    'not-a-url',
  ])('refuses invalid explicit origin %s without fetching', async (badOrigin) => {
    const fetchMock = stubFetch([{ body: '[]' }]);
    await expect(
      api.canvasFetch('/api/v1/courses', { origin: badOrigin, credentials: 'include' }),
    ).rejects.toMatchObject({ name: 'CanvasApiError', status: 0, message: 'cross-origin' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('follows pagination on the explicit origin and refuses cross-origin next links', async () => {
    const fetchMock = stubFetch([
      { body: '[1]', headers: { Link: `<${SCHOOL}/api/v1/a?page=2>; rel="next"` } },
      { body: '[2]', headers: { Link: '<https://other.instructure.com/api/v1/a?page=3>; rel="next"' } },
    ]);
    await expect(
      api.canvasGetAll('/api/v1/a', 5, { origin: SCHOOL, credentials: 'include' }),
    ).rejects.toMatchObject({ message: 'cross-origin' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]![0]).toBe(`${SCHOOL}/api/v1/a`);
    expect(fetchMock.mock.calls[1]![0]).toBe(`${SCHOOL}/api/v1/a?page=2`);
  });
});
