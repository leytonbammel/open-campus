import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { CanvasApiError } from '../../../src/lib/canvas/api';
import { canvasSend, readCsrfToken, setPlannerComplete } from '../../../src/lib/canvas/write';

function setCsrfCookie(value: string): void {
  document.cookie = `_csrf_token=${value}; path=/`;
}

function clearCsrfCookie(): void {
  document.cookie = '_csrf_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
}

beforeEach(() => {
  clearCsrfCookie();
});

afterEach(() => {
  clearCsrfCookie();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('readCsrfToken', () => {
  test('extracts and URL-decodes _csrf_token from cookie string', () => {
    expect(readCsrfToken('foo=1; _csrf_token=abc%2Bdef%2F123%3D; bar=2')).toBe('abc+def/123=');
  });

  test('returns null when _csrf_token is absent, empty, or malformed', () => {
    expect(readCsrfToken('session=xyz')).toBeNull();
    expect(readCsrfToken('_csrf_token=')).toBeNull();
    expect(readCsrfToken('_csrf_token=%E0%A4%A')).toBeNull();
  });
});

describe('canvasSend', () => {
  test('throws CanvasApiError(0, "no-csrf") when _csrf_token cookie is absent', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      canvasSend('POST', '/api/v1/planner/overrides', { marked_complete: true }),
    ).rejects.toEqual(expect.objectContaining({ status: 0, message: 'no-csrf' }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('refuses cross-origin and non-API paths without calling fetch', async () => {
    setCsrfCookie('tok123');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      canvasSend('POST', 'https://evil.example/api/v1/planner/overrides', {}),
    ).rejects.toEqual(expect.objectContaining({ status: 0, message: 'cross-origin' }));
    await expect(canvasSend('POST', '/courses/101', {})).rejects.toEqual(
      expect.objectContaining({ status: 0, message: 'cross-origin' }),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('sends POST/PUT with JSON headers, X-Requested-With, X-CSRF-Token, same-origin credentials, and strips while(1);', async () => {
    setCsrfCookie('my%2Btoken%3D');
    const fetchMock = vi.fn(
      async () => new Response('while(1);{"id":42,"marked_complete":true}', { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await canvasSend<{ id: number }>('POST', '/api/v1/planner/overrides', {
      plannable_type: 'assignment',
      plannable_id: '5001',
      marked_complete: true,
    });

    expect(res).toEqual({ id: 42, marked_complete: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${location.origin}/api/v1/planner/overrides`);
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('same-origin');
    expect(init.headers).toEqual({
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      'X-CSRF-Token': 'my+token=',
    });
    expect(init.body).toBe(
      JSON.stringify({ plannable_type: 'assignment', plannable_id: '5001', marked_complete: true }),
    );
  });

  test('does not retry failed writes and never includes response body in CanvasApiError message', async () => {
    setCsrfCookie('tok');
    const secretBody = '{"error":"Student Jane Doe grade 94.2%"}';
    const fetchMock = vi.fn(async () => new Response(secretBody, { status: 403 }));
    vi.stubGlobal('fetch', fetchMock);

    let caught: unknown;
    try {
      await canvasSend('PUT', '/api/v1/planner/overrides/91', { marked_complete: true });
    } catch (err) {
      caught = err;
    }

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(caught).toBeInstanceOf(CanvasApiError);
    expect((caught as CanvasApiError).status).toBe(403);
    expect((caught as CanvasApiError).message).toBe('http-403');
    expect((caught as CanvasApiError).message).not.toContain('Jane Doe');
  });
});

describe('setPlannerComplete', () => {
  test('sends POST /api/v1/planner/overrides when overrideId is null and returns new overrideId', async () => {
    setCsrfCookie('tok');
    const fetchMock = vi.fn(async () => new Response('{"id":777}', { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);

    const res = await setPlannerComplete(
      { plannableType: 'assignment', id: '5001', overrideId: null },
      true,
    );

    expect(res).toEqual({ overrideId: '777' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${location.origin}/api/v1/planner/overrides`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      plannable_type: 'assignment',
      plannable_id: '5001',
      marked_complete: true,
    });
  });

  test('sends PUT /api/v1/planner/overrides/:id when overrideId is present and returns overrideId', async () => {
    setCsrfCookie('tok');
    const fetchMock = vi.fn(async () => new Response('{"id":"91"}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const res = await setPlannerComplete(
      { plannableType: 'quiz', id: '5003', overrideId: '91' },
      false,
    );

    expect(res).toEqual({ overrideId: '91' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${location.origin}/api/v1/planner/overrides/91`);
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body as string)).toEqual({ marked_complete: false });
  });

  test('throws invalid-override when response omits id', async () => {
    setCsrfCookie('tok');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));

    await expect(
      setPlannerComplete({ plannableType: 'assignment', id: '5001', overrideId: null }, true),
    ).rejects.toEqual(expect.objectContaining({ status: 0, message: 'invalid-override' }));
  });
});
