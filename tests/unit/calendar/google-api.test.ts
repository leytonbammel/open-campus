import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  GoogleApiError,
  GoogleUnauthorizedError,
  MAX_BACKOFF_WAIT_MS,
  createCalendar,
  deleteCalendar,
  deleteEvent,
  fetchAccountEmail,
  getCalendar,
  getEvent,
  insertEvent,
  listEventsInWindow,
  runWithConcurrency,
  updateEvent,
} from '../../../src/lib/calendar/google-api';
import type { GoogleEventBody } from '../../../src/lib/calendar/mapper';

const TOKEN = 'ya29.secret-access-token';
const BASE = 'https://www.googleapis.com/calendar/v3';
const CAL_ID = 'abc123@group.calendar.google.com';
const CAL_PATH = `${BASE}/calendars/${encodeURIComponent(CAL_ID)}`;
const EVENT_ID = 'a0b1c2d3e4';

const BODY: GoogleEventBody = {
  summary: 'BIO 101: Lab report',
  description: 'Open in Canvas: https://school.instructure.com/courses/1/assignments/2',
  start: { dateTime: '2026-12-10T23:59:00.000Z' },
  end: { dateTime: '2026-12-11T00:29:00.000Z' },
  reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 60 }] },
  source: { title: 'Canvas', url: 'https://school.instructure.com/courses/1/assignments/2' },
  extendedProperties: {
    private: {
      ocOrigin: 'https://school.instructure.com',
      ocUserId: '42',
      ocItemType: 'assignment',
      ocItemId: '2',
    },
  },
};

type Reply = { status: number; body?: unknown; headers?: Record<string, string> };

function jsonResponse({ status, body, headers }: Reply): Response {
  const text = body === undefined ? null : JSON.stringify(body);
  return new Response(status === 204 ? null : text, {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function googleError(status: number, reason: string, headers?: Record<string, string>): Reply {
  return {
    status,
    headers,
    body: { error: { code: status, message: `Google says ${reason}`, errors: [{ reason, domain: 'global' }] } },
  };
}

let fetchMock: ReturnType<typeof vi.fn>;

/** Queues replies in order; each fetch call takes the next one. */
function replyWith(...replies: Reply[]): void {
  for (const reply of replies) fetchMock.mockImplementationOnce(async () => jsonResponse(reply));
}

function call(i: number): { url: URL; init: RequestInit } {
  const [url, init] = fetchMock.mock.calls[i] as [string, RequestInit];
  return { url: new URL(url), init };
}

function headerOf(init: RequestInit, name: string): string | null {
  return new Headers(init.headers).get(name);
}

const noSleep = { sleep: vi.fn(async () => {}), random: () => 0 };

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  noSleep.sleep.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('events', () => {
  test('getEvent returns ExistingGoogleEvent on 200 and null on 404 and 410', async () => {
    const event = { id: EVENT_ID, status: 'confirmed', summary: 'BIO 101: Lab report' };
    replyWith({ status: 200, body: event }, googleError(404, 'notFound'), googleError(410, 'deleted'));

    await expect(getEvent(TOKEN, CAL_ID, EVENT_ID, noSleep)).resolves.toEqual(event);
    await expect(getEvent(TOKEN, CAL_ID, 'missing1', noSleep)).resolves.toBeNull();
    await expect(getEvent(TOKEN, CAL_ID, 'gone1', noSleep)).resolves.toBeNull();

    const first = call(0);
    expect(first.url.toString()).toBe(`${CAL_PATH}/events/${EVENT_ID}`);
    expect(first.init.method).toBe('GET');
    expect(headerOf(first.init, 'Authorization')).toBe(`Bearer ${TOKEN}`);
    expect(call(1).url.pathname).toBe(`/calendar/v3/calendars/${encodeURIComponent(CAL_ID)}/events/missing1`);
  });

  test('insertEvent POSTs the body with the client-set id and surfaces 409 as GoogleApiError(409, "duplicate")', async () => {
    replyWith({ status: 200, body: { id: EVENT_ID, status: 'confirmed' } }, googleError(409, 'duplicate'));

    await expect(insertEvent(TOKEN, CAL_ID, EVENT_ID, BODY, noSleep)).resolves.toBeUndefined();
    const { url, init } = call(0);
    expect(url.toString()).toBe(`${CAL_PATH}/events`);
    expect(init.method).toBe('POST');
    expect(headerOf(init, 'Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toEqual({ ...BODY, id: EVENT_ID });

    const err = await insertEvent(TOKEN, CAL_ID, EVENT_ID, BODY, noSleep).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GoogleApiError);
    expect(err).toMatchObject({ status: 409, reason: 'duplicate' });
    // Conflicts are left to the caller: no follow-up GET or PUT here.
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('updateEvent sends PUT with the full body and status: "confirmed" (supports un-cancelling)', async () => {
    replyWith({ status: 200, body: { id: EVENT_ID, status: 'confirmed' } });

    await expect(updateEvent(TOKEN, CAL_ID, EVENT_ID, BODY, noSleep)).resolves.toBeUndefined();
    const { url, init } = call(0);
    expect(url.toString()).toBe(`${CAL_PATH}/events/${EVENT_ID}`);
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body as string)).toEqual({ ...BODY, status: 'confirmed' });
  });

  test('deleteEvent and deleteCalendar treat 404 and 410 as success and throw on other errors', async () => {
    replyWith(
      { status: 204 },
      googleError(404, 'notFound'),
      googleError(410, 'deleted'),
      { status: 204 },
      googleError(404, 'notFound'),
      googleError(410, 'deleted'),
      googleError(400, 'badRequest'),
    );

    await expect(deleteEvent(TOKEN, CAL_ID, EVENT_ID, noSleep)).resolves.toBeUndefined();
    await expect(deleteEvent(TOKEN, CAL_ID, EVENT_ID, noSleep)).resolves.toBeUndefined();
    await expect(deleteEvent(TOKEN, CAL_ID, EVENT_ID, noSleep)).resolves.toBeUndefined();
    await expect(deleteCalendar(TOKEN, CAL_ID, noSleep)).resolves.toBeUndefined();
    await expect(deleteCalendar(TOKEN, CAL_ID, noSleep)).resolves.toBeUndefined();
    await expect(deleteCalendar(TOKEN, CAL_ID, noSleep)).resolves.toBeUndefined();
    await expect(deleteEvent(TOKEN, CAL_ID, EVENT_ID, noSleep)).rejects.toMatchObject({
      status: 400,
      reason: 'badRequest',
    });

    expect(call(0).init.method).toBe('DELETE');
    expect(call(0).url.toString()).toBe(`${CAL_PATH}/events/${EVENT_ID}`);
    expect(call(3).init.method).toBe('DELETE');
    expect(call(3).url.toString()).toBe(CAL_PATH);
  });

  test('listEventsInWindow passes showDeleted=true, singleEvents=true, timeMin, timeMax and follows nextPageToken', async () => {
    const cancelled = { id: 'evt2', status: 'cancelled' };
    replyWith(
      { status: 200, body: { items: [{ id: 'evt1', status: 'confirmed' }, cancelled], nextPageToken: 'page-2' } },
      { status: 200, body: { items: [{ id: 'evt3', status: 'confirmed' }] } },
    );
    const timeMin = '2026-12-05T06:00:00.000Z';
    const timeMax = '2027-02-06T06:00:00.000Z';

    const events = await listEventsInWindow(TOKEN, CAL_ID, timeMin, timeMax, noSleep);

    expect(events.map((e) => e.id)).toEqual(['evt1', 'evt2', 'evt3']);
    expect(events[1]).toEqual(cancelled);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const first = call(0).url;
    expect(`${first.origin}${first.pathname}`).toBe(`${CAL_PATH}/events`);
    expect(first.searchParams.get('showDeleted')).toBe('true');
    expect(first.searchParams.get('singleEvents')).toBe('true');
    expect(first.searchParams.get('timeMin')).toBe(timeMin);
    expect(first.searchParams.get('timeMax')).toBe(timeMax);
    expect(first.searchParams.has('pageToken')).toBe(false);
    const second = call(1).url;
    expect(second.searchParams.get('pageToken')).toBe('page-2');
    expect(second.searchParams.get('showDeleted')).toBe('true');
    expect(second.searchParams.get('timeMin')).toBe(timeMin);
  });

  test('listEventsInWindow reads at most 20 pages and throws past that instead of returning a partial list', async () => {
    fetchMock.mockImplementation(async () =>
      jsonResponse({ status: 200, body: { items: [{ id: 'evt', status: 'confirmed' }], nextPageToken: 'again' } }),
    );
    const err = await listEventsInWindow(TOKEN, CAL_ID, 'a', 'b', noSleep).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GoogleApiError);
    expect(String((err as Error).message)).not.toContain(TOKEN);
    expect(fetchMock).toHaveBeenCalledTimes(20);
  });

  test('listEventsInWindow returns all events when the last page is exactly the 20th', async () => {
    for (let page = 1; page <= 20; page++) {
      replyWith({
        status: 200,
        body: { items: [{ id: `evt${page}` }], ...(page < 20 ? { nextPageToken: `p${page + 1}` } : {}) },
      });
    }
    const events = await listEventsInWindow(TOKEN, CAL_ID, 'a', 'b', noSleep);
    expect(events).toHaveLength(20);
  });

  test('listEventsInWindow throws GoogleApiError with status 404 when the calendar is gone', async () => {
    replyWith(googleError(404, 'notFound'));

    const err = await listEventsInWindow(TOKEN, CAL_ID, 'a', 'b', noSleep).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GoogleApiError);
    expect(err).toMatchObject({ status: 404, reason: 'notFound' });
  });
});

describe('calendars', () => {
  test('getCalendar returns the calendar on 200, null on 404 and 410, and throws GoogleUnauthorizedError on 401', async () => {
    const calendar = { id: CAL_ID, summary: 'Canvas', description: 'Created by open-canvas', timeZone: 'America/Chicago', etag: '"x"' };
    replyWith(
      { status: 200, body: calendar },
      googleError(404, 'notFound'),
      googleError(410, 'deleted'),
      googleError(401, 'authError'),
    );

    await expect(getCalendar(TOKEN, CAL_ID, noSleep)).resolves.toEqual({
      id: CAL_ID,
      summary: 'Canvas',
      description: 'Created by open-canvas',
      timeZone: 'America/Chicago',
    });
    await expect(getCalendar(TOKEN, CAL_ID, noSleep)).resolves.toBeNull();
    await expect(getCalendar(TOKEN, CAL_ID, noSleep)).resolves.toBeNull();
    const err = await getCalendar(TOKEN, CAL_ID, noSleep).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GoogleUnauthorizedError);
    expect(err).toBeInstanceOf(GoogleApiError);
    expect(err).toMatchObject({ status: 401, reason: 'authError' });
    expect(call(0).url.toString()).toBe(CAL_PATH);
    expect(call(0).init.method).toBe('GET');
  });

  test('createCalendar POSTs summary, description and timeZone and returns the created calendar', async () => {
    replyWith({
      status: 200,
      body: { id: CAL_ID, summary: 'Canvas', description: 'Created by open-canvas', timeZone: 'America/Chicago' },
    });

    await expect(
      createCalendar(TOKEN, 'Canvas', 'Created by open-canvas', 'America/Chicago', noSleep),
    ).resolves.toEqual({ id: CAL_ID, summary: 'Canvas', description: 'Created by open-canvas', timeZone: 'America/Chicago' });
    const { url, init } = call(0);
    expect(url.toString()).toBe(`${BASE}/calendars`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      summary: 'Canvas',
      description: 'Created by open-canvas',
      timeZone: 'America/Chicago',
    });
  });

  test('createCalendar never retries a 5xx (POST /calendars is not idempotent) but still retries rate limits', async () => {
    replyWith(googleError(503, 'backendError'));
    const sleep = vi.fn(async (_ms: number) => {});
    const err = await createCalendar(TOKEN, 'Canvas', 'Created by open-canvas', 'UTC', { sleep, random: () => 0 }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(GoogleApiError);
    expect(err).toMatchObject({ status: 503, reason: 'backendError' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();

    fetchMock.mockClear();
    replyWith(
      googleError(429, 'rateLimitExceeded'),
      googleError(403, 'userRateLimitExceeded'),
      { status: 200, body: { id: CAL_ID, summary: 'Canvas' } },
    );
    await expect(
      createCalendar(TOKEN, 'Canvas', 'Created by open-canvas', 'UTC', { sleep, random: () => 0 }),
    ).resolves.toMatchObject({ id: CAL_ID });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  test('never calls calendarList (403 under calendar.app.created)', async () => {
    replyWith(googleError(404, 'notFound'), { status: 200, body: { id: CAL_ID, summary: 'Canvas' } });
    await getCalendar(TOKEN, CAL_ID, noSleep);
    await createCalendar(TOKEN, 'Canvas', 'Created by open-canvas', 'UTC', noSleep);
    for (const [url] of fetchMock.mock.calls as [string][]) expect(url).not.toContain('calendarList');
  });
});

describe('retries and errors', () => {
  test('retries with exponential backoff on 429, 5xx and 403 rateLimitExceeded/userRateLimitExceeded, respecting Retry-After <= 10s', async () => {
    replyWith(
      googleError(429, 'rateLimitExceeded'),
      googleError(403, 'rateLimitExceeded'),
      googleError(403, 'userRateLimitExceeded', { 'Retry-After': '7' }),
      googleError(503, 'backendError'),
      { status: 200, body: { id: EVENT_ID, status: 'confirmed' } },
    );
    const sleep = vi.fn(async (_ms: number) => {});

    await expect(getEvent(TOKEN, CAL_ID, EVENT_ID, { sleep, random: () => 0.5 })).resolves.toMatchObject({ id: EVENT_ID });

    // 500 * 2 ** attempt + 0.5 * 250 jitter; the Retry-After of 7 s beats attempt 2's 2125 ms.
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([625, 1125, 7000, 4125]);
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  test('gives up after 5 retries and throws the last error', async () => {
    for (let i = 0; i < 6; i++) replyWith(googleError(500, 'backendError'));
    const sleep = vi.fn(async (_ms: number) => {});

    const err = await deleteEvent(TOKEN, CAL_ID, EVENT_ID, { sleep, random: () => 0 }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(GoogleApiError);
    expect(err).toMatchObject({ status: 500, reason: 'backendError' });
    expect(fetchMock).toHaveBeenCalledTimes(6);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([500, 1000, 2000, 4000, 8000]);
  });

  test('aborts immediately without sleeping when Retry-After or the wait exceeds MAX_BACKOFF_WAIT_MS', async () => {
    expect(MAX_BACKOFF_WAIT_MS).toBe(10_000);
    replyWith(googleError(429, 'rateLimitExceeded', { 'Retry-After': '11' }));
    const sleep = vi.fn(async (_ms: number) => {});

    const err = await getEvent(TOKEN, CAL_ID, EVENT_ID, { sleep, random: () => 0 }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(GoogleApiError);
    expect(err).toMatchObject({ status: 429, reason: 'rate-limit-abort' });
    expect(sleep).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('aborts on an HTTP-date Retry-After further than 10s away', async () => {
    const later = new Date(Date.now() + 60_000).toUTCString();
    replyWith(googleError(503, 'backendError', { 'Retry-After': later }));
    const sleep = vi.fn(async (_ms: number) => {});

    await expect(getEvent(TOKEN, CAL_ID, EVENT_ID, { sleep, random: () => 0 })).rejects.toMatchObject({
      status: 503,
      reason: 'rate-limit-abort',
    });
    expect(sleep).not.toHaveBeenCalled();
  });

  test('does not retry 401 or a non-rate-limit 403', async () => {
    replyWith(googleError(401, 'authError'), googleError(403, 'insufficientPermissions'));
    const sleep = vi.fn(async (_ms: number) => {});

    const unauthorized = await getEvent(TOKEN, CAL_ID, EVENT_ID, { sleep }).catch((e: unknown) => e);
    expect(unauthorized).toBeInstanceOf(GoogleUnauthorizedError);
    expect(unauthorized).toMatchObject({ status: 401 });

    const forbidden = await getEvent(TOKEN, CAL_ID, EVENT_ID, { sleep }).catch((e: unknown) => e);
    expect(forbidden).toBeInstanceOf(GoogleApiError);
    expect(forbidden).not.toBeInstanceOf(GoogleUnauthorizedError);
    expect(forbidden).toMatchObject({ status: 403, reason: 'insufficientPermissions' });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleep).not.toHaveBeenCalled();
  });

  test('a network failure becomes GoogleApiError(0, "network-error") without retrying', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    const err = await getEvent(TOKEN, CAL_ID, EVENT_ID, noSleep).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GoogleApiError);
    expect(err).toMatchObject({ status: 0, reason: 'network-error' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('error messages never contain the bearer token', async () => {
    // Even if Google echoed the token back, it must not reach the error.
    replyWith(
      { status: 400, body: { error: { code: 400, message: `bad ${TOKEN}`, errors: [{ reason: 'badRequest' }] } } },
      googleError(401, 'authError'),
      googleError(429, 'rateLimitExceeded', { 'Retry-After': '60' }),
    );
    fetchMock.mockRejectedValueOnce(new TypeError(`Failed to fetch ${TOKEN}`));

    const errors = [
      await insertEvent(TOKEN, CAL_ID, EVENT_ID, BODY, noSleep).catch((e: unknown) => e),
      await getCalendar(TOKEN, CAL_ID, noSleep).catch((e: unknown) => e),
      await getEvent(TOKEN, CAL_ID, EVENT_ID, noSleep).catch((e: unknown) => e),
      await getEvent(TOKEN, CAL_ID, EVENT_ID, noSleep).catch((e: unknown) => e),
    ];
    for (const err of errors) {
      expect(err).toBeInstanceOf(GoogleApiError);
      expect((err as Error).message).not.toContain(TOKEN);
      expect(String(err)).not.toContain(TOKEN);
      expect(JSON.stringify(err)).not.toContain(TOKEN);
    }
  });
});

describe('fetchAccountEmail', () => {
  test('reads email from https://www.googleapis.com/oauth2/v3/userinfo and returns null if absent', async () => {
    replyWith(
      { status: 200, body: { sub: '1', email: 'student@gmail.com', email_verified: true } },
      { status: 200, body: { sub: '1' } },
      { status: 200, body: { sub: '1', email: '' } },
    );

    await expect(fetchAccountEmail(TOKEN, noSleep)).resolves.toBe('student@gmail.com');
    await expect(fetchAccountEmail(TOKEN, noSleep)).resolves.toBeNull();
    await expect(fetchAccountEmail(TOKEN, noSleep)).resolves.toBeNull();
    const { url, init } = call(0);
    expect(url.toString()).toBe('https://www.googleapis.com/oauth2/v3/userinfo');
    expect(init.method).toBe('GET');
    expect(headerOf(init, 'Authorization')).toBe(`Bearer ${TOKEN}`);
  });

  test('throws GoogleUnauthorizedError on 401', async () => {
    replyWith(googleError(401, 'authError'));
    await expect(fetchAccountEmail(TOKEN, noSleep)).rejects.toBeInstanceOf(GoogleUnauthorizedError);
  });
});

describe('runWithConcurrency', () => {
  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }
  const flush = () => new Promise((r) => setTimeout(r, 0));

  test('returns results in task order and caps concurrent tasks at limit (default 4)', async () => {
    let running = 0;
    let peak = 0;
    const tasks = Array.from({ length: 10 }, (_, i) => async () => {
      running++;
      peak = Math.max(peak, running);
      await flush();
      running--;
      return i * 10;
    });

    await expect(runWithConcurrency(tasks)).resolves.toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80, 90]);
    expect(peak).toBe(4);

    peak = 0;
    await runWithConcurrency(tasks, 2);
    expect(peak).toBe(2);
  });

  test('resolves to [] for no tasks', async () => {
    await expect(runWithConcurrency([])).resolves.toEqual([]);
  });

  test('stops launching queued tasks on first error, waits for in-flight tasks to finish, and rejects with the first error', async () => {
    const gates = Array.from({ length: 3 }, () => deferred<string>());
    const started: number[] = [];
    const finished: number[] = [];
    const tasks = [0, 1, 2, 3, 4].map((i) => async () => {
      started.push(i);
      const value = await (gates[i]?.promise ?? Promise.resolve(`t${i}`));
      finished.push(i);
      return value;
    });

    let settled = false;
    const run = runWithConcurrency(tasks, 3).finally(() => {
      settled = true;
    });
    const outcome = run.catch((e: unknown) => e);
    await flush();
    expect(started).toEqual([0, 1, 2]);

    const firstError = new GoogleApiError(500, 'backendError', 'first');
    gates[1]!.reject(firstError);
    await flush();
    // No new task starts after the failure, and the run waits for the in-flight ones.
    expect(started).toEqual([0, 1, 2]);
    expect(settled).toBe(false);

    gates[2]!.reject(new GoogleApiError(500, 'backendError', 'second'));
    await flush();
    expect(settled).toBe(false);

    gates[0]!.resolve('t0');
    await expect(outcome).resolves.toBe(firstError);
    expect(started).toEqual([0, 1, 2]);
    expect(finished).toEqual([0]);
  });
});
