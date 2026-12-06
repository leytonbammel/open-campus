import type { GoogleEventBody } from './mapper';
import type { ExistingGoogleEvent } from './reconcile';

// Google Calendar REST client for the background service worker. Every call takes the access
// token from the caller (google-auth's getValidAccessToken) and sends it only in the
// Authorization header: the token is never logged and never put in an error message.
// calendarList.list is deliberately absent: it returns 403 under calendar.app.created.

const API_BASE = 'https://www.googleapis.com/calendar/v3';
const USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';
/** Largest page Google allows for events.list. */
const EVENTS_PAGE_SIZE = '2500';
/** Most events.list pages read for one window; real calendars need one. Past it the list fails. */
const MAX_EVENT_PAGES = 20;
const MAX_RETRIES = 5;
const BASE_BACKOFF_MS = 500;
const MAX_JITTER_MS = 250;
const DEFAULT_CONCURRENCY = 4;
const RATE_LIMIT_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded']);

/** Longest single wait before a retry; a longer required wait aborts the request. */
export const MAX_BACKOFF_WAIT_MS = 10_000;

export class GoogleApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly reason: string,
    message: string,
  ) {
    super(message);
    this.name = 'GoogleApiError';
  }
}

/** HTTP 401: the token was rejected. The caller can renew it once and start over. */
export class GoogleUnauthorizedError extends GoogleApiError {
  constructor(reason: string, message: string) {
    super(401, reason, message);
    this.name = 'GoogleUnauthorizedError';
  }
}

export interface GoogleCalendar {
  id: string;
  summary: string;
  description?: string;
  timeZone?: string;
}

export interface GoogleApiOptions {
  sleep?: (ms: number) => Promise<void>;
  /** Returns a number in [0, 1), for backoff jitter. */
  random?: () => number;
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

interface SendOptions extends GoogleApiOptions {
  /**
   * False for a request that is not idempotent: a 5xx may come after Google applied it, so it is
   * not retried. Rate limits (429, rate-limit 403) mean "not processed" and are still retried.
   */
  retryServerErrors?: boolean;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Google's error reason (e.g. "notFound", "rateLimitExceeded"), or '' when the body has none. */
async function readReason(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as {
      error?: { status?: unknown; errors?: Array<{ reason?: unknown }> };
    };
    const reason = data.error?.errors?.[0]?.reason ?? data.error?.status;
    return typeof reason === 'string' ? reason : '';
  } catch {
    return '';
  }
}

/** Retry-After in ms (delta-seconds or HTTP-date), or 0 when absent or unreadable. */
function retryAfterMs(response: Response): number {
  const value = response.headers.get('Retry-After')?.trim();
  if (!value) return 0;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : 0;
}

function isRetryable(status: number, reason: string, retryServerErrors: boolean): boolean {
  return (
    status === 429 || (retryServerErrors && status >= 500) || (status === 403 && RATE_LIMIT_REASONS.has(reason))
  );
}

/**
 * Sends one API request, retrying rate limits and (unless `retryServerErrors` is false) server
 * errors with exponential backoff.
 * Resolves with the successful response; any other outcome throws GoogleApiError, whose
 * message names only the method, path and status (never the token or Google's text).
 */
async function send(
  token: string,
  method: Method,
  url: string,
  opts: SendOptions | undefined,
  body?: unknown,
): Promise<Response> {
  const sleep = opts?.sleep ?? defaultSleep;
  const retryServerErrors = opts?.retryServerErrors ?? true;
  const random = opts?.random ?? Math.random;
  const where = `${method} ${new URL(url).pathname}`;
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const init: RequestInit = {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  };

  for (let attempt = 0; ; attempt++) {
    let response: Response;
    try {
      response = await fetch(url, init);
    } catch {
      throw new GoogleApiError(0, 'network-error', `Google API ${where} failed: network error`);
    }
    if (response.ok) return response;

    const { status } = response;
    const reason = await readReason(response);
    const failure = `Google API ${where} failed with HTTP ${status}${reason ? ` (${reason})` : ''}`;
    if (status === 401) throw new GoogleUnauthorizedError(reason, failure);
    if (!isRetryable(status, reason, retryServerErrors) || attempt >= MAX_RETRIES) {
      throw new GoogleApiError(status, reason, failure);
    }

    const backoff = BASE_BACKOFF_MS * 2 ** attempt + Math.floor(random() * MAX_JITTER_MS);
    const wait = Math.max(retryAfterMs(response), backoff);
    if (wait > MAX_BACKOFF_WAIT_MS) {
      throw new GoogleApiError(
        status,
        'rate-limit-abort',
        `${failure}; Google asked to wait ${wait} ms, longer than ${MAX_BACKOFF_WAIT_MS} ms`,
      );
    }
    await sleep(wait);
  }
}

async function sendJson<T>(
  token: string,
  method: Method,
  url: string,
  opts: SendOptions | undefined,
  body?: unknown,
): Promise<T> {
  return (await (await send(token, method, url, opts, body)).json()) as T;
}

/** Runs a request whose 404 or 410 means "already gone"; then resolves with `gone`. */
async function unlessGone<T, G>(request: Promise<T>, gone: G): Promise<T | G> {
  try {
    return await request;
  } catch (err) {
    if (err instanceof GoogleApiError && (err.status === 404 || err.status === 410)) return gone;
    throw err;
  }
}

const calendarUrl = (calendarId: string) => `${API_BASE}/calendars/${encodeURIComponent(calendarId)}`;
const eventsUrl = (calendarId: string) => `${calendarUrl(calendarId)}/events`;
const eventUrl = (calendarId: string, id: string) => `${eventsUrl(calendarId)}/${encodeURIComponent(id)}`;

function toCalendar(data: GoogleCalendar): GoogleCalendar {
  const calendar: GoogleCalendar = { id: data.id, summary: data.summary };
  if (data.description !== undefined) calendar.description = data.description;
  if (data.timeZone !== undefined) calendar.timeZone = data.timeZone;
  return calendar;
}

/** The calendar, or null when it no longer exists (404 or 410). */
export async function getCalendar(
  token: string,
  calendarId: string,
  opts?: GoogleApiOptions,
): Promise<GoogleCalendar | null> {
  const data = await unlessGone(sendJson<GoogleCalendar>(token, 'GET', calendarUrl(calendarId), opts), null);
  return data && toCalendar(data);
}

/**
 * Creates a calendar. A 5xx is not retried: Google may have created the calendar anyway, and a
 * retry would leave a second "Canvas" calendar the extension can't find again.
 */
export async function createCalendar(
  token: string,
  summary: string,
  description: string,
  timeZone: string,
  opts?: GoogleApiOptions,
): Promise<GoogleCalendar> {
  const sendOpts: SendOptions = { ...opts, retryServerErrors: false };
  const data = await sendJson<GoogleCalendar>(token, 'POST', `${API_BASE}/calendars`, sendOpts, {
    summary,
    description,
    timeZone,
  });
  return toCalendar(data);
}

/** Deletes the calendar; one that is already gone (404 or 410) counts as deleted. */
export async function deleteCalendar(
  token: string,
  calendarId: string,
  opts?: GoogleApiOptions,
): Promise<void> {
  await unlessGone(send(token, 'DELETE', calendarUrl(calendarId), opts), null);
}

/**
 * Every event in the window, cancelled ones included (`showDeleted=true`), across all pages.
 * Throws GoogleApiError with status 404 when the calendar itself is gone, and throws rather than
 * return a partial list when there are more than MAX_EVENT_PAGES pages.
 */
export async function listEventsInWindow(
  token: string,
  calendarId: string,
  timeMinIso: string,
  timeMaxIso: string,
  opts?: GoogleApiOptions,
): Promise<ExistingGoogleEvent[]> {
  const events: ExistingGoogleEvent[] = [];
  let pageToken: string | undefined;
  let pages = 0;
  do {
    if (pages++ >= MAX_EVENT_PAGES) {
      throw new GoogleApiError(0, 'too-many-pages', `Google API events list has more than ${MAX_EVENT_PAGES} pages`);
    }
    const url = new URL(eventsUrl(calendarId));
    url.searchParams.set('showDeleted', 'true');
    url.searchParams.set('singleEvents', 'true');
    url.searchParams.set('timeMin', timeMinIso);
    url.searchParams.set('timeMax', timeMaxIso);
    url.searchParams.set('maxResults', EVENTS_PAGE_SIZE);
    if (pageToken) url.searchParams.set('pageToken', pageToken);

    const page = await sendJson<{ items?: ExistingGoogleEvent[]; nextPageToken?: string }>(
      token,
      'GET',
      url.toString(),
      opts,
    );
    for (const item of page.items ?? []) {
      if (typeof item?.id === 'string') events.push(item);
    }
    pageToken = page.nextPageToken || undefined;
  } while (pageToken);
  return events;
}

/** The event (cancelled ones included), or null when Google no longer has it (404 or 410). */
export async function getEvent(
  token: string,
  calendarId: string,
  id: string,
  opts?: GoogleApiOptions,
): Promise<ExistingGoogleEvent | null> {
  return unlessGone(sendJson<ExistingGoogleEvent>(token, 'GET', eventUrl(calendarId, id), opts), null);
}

/**
 * Inserts the event under its client-set id. An existing event with that id (cancelled ones
 * included) makes Google answer 409, thrown as GoogleApiError(409, 'duplicate'); deciding
 * what to do then is the caller's job.
 */
export async function insertEvent(
  token: string,
  calendarId: string,
  id: string,
  body: GoogleEventBody,
  opts?: GoogleApiOptions,
): Promise<void> {
  await send(token, 'POST', eventsUrl(calendarId), opts, { ...body, id });
}

/** Replaces the event with a full PUT. `status: 'confirmed'` also un-cancels a cancelled event. */
export async function updateEvent(
  token: string,
  calendarId: string,
  id: string,
  body: GoogleEventBody,
  opts?: GoogleApiOptions,
): Promise<void> {
  await send(token, 'PUT', eventUrl(calendarId, id), opts, { ...body, status: 'confirmed' });
}

/** Deletes (cancels) the event; one that is already gone (404 or 410) counts as deleted. */
export async function deleteEvent(
  token: string,
  calendarId: string,
  id: string,
  opts?: GoogleApiOptions,
): Promise<void> {
  await unlessGone(send(token, 'DELETE', eventUrl(calendarId, id), opts), null);
}

/** The signed-in account's email (needs the `email` scope), or null when Google gives none. */
export async function fetchAccountEmail(token: string, opts?: GoogleApiOptions): Promise<string | null> {
  const data = await sendJson<{ email?: unknown }>(token, 'GET', USERINFO_URL, opts);
  return typeof data.email === 'string' && data.email ? data.email : null;
}

/**
 * Runs the tasks with at most `limit` in flight and resolves with their results in task order.
 * After the first failure no further task is started; the call waits for the tasks already
 * running to settle, then rejects with that first error.
 */
export async function runWithConcurrency<T>(
  tasks: readonly (() => Promise<T>)[],
  limit: number = DEFAULT_CONCURRENCY,
): Promise<T[]> {
  const results = new Array<T>(tasks.length);
  let next = 0;
  let failed = false;
  let firstError: unknown;

  const worker = async (): Promise<void> => {
    while (!failed && next < tasks.length) {
      const index = next++;
      try {
        results[index] = await tasks[index]!();
      } catch (err) {
        if (!failed) {
          failed = true;
          firstError = err;
        }
      }
    }
  };

  const cap = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : DEFAULT_CONCURRENCY;
  const workerCount = Math.min(cap, tasks.length);
  await Promise.all(Array.from({ length: workerCount }, worker));
  if (failed) throw firstError;
  return results;
}
