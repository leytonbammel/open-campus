import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { DELETE_RECORD_RETENTION_MS, SYNC_THROTTLE_MS } from '../../../src/lib/calendar/config';
import { deriveEventId } from '../../../src/lib/calendar/event-id';
import { GoogleApiError, GoogleUnauthorizedError, type GoogleCalendar } from '../../../src/lib/calendar/google-api';
import { GoogleAuthError } from '../../../src/lib/calendar/google-auth';
import {
  addWeeksIso,
  computeSyncWindow,
  eventStartMs,
  mapItemToEventBody,
  type GoogleEventBody,
} from '../../../src/lib/calendar/mapper';
import type { ExistingGoogleEvent } from '../../../src/lib/calendar/reconcile';
import {
  connectCalendar,
  disconnectCalendar,
  hasOpenCanvasTab,
  requestSyncFromOpenCanvasTabs,
  syncSnapshot,
} from '../../../src/lib/calendar/sync-orchestrator';
import type { ActiveCourse, UpcomingItem } from '../../../src/lib/canvas/types';
import type { CanvasSnapshot, SnapshotReply } from '../../../src/lib/messages';
import {
  DEFAULT_CALENDAR_SETTINGS,
  DEFAULT_CALENDAR_STATE,
  courseKey,
  getCalendarState,
  getSyncedCalendarId,
  setSyncedCalendarId,
  sourceKey,
  updateCalendarSettings,
  updateCalendarState,
} from '../../../src/lib/storage/calendar-store';
import { t } from '../../../src/lib/strings';
import { makeUpcomingItem } from '../helpers/upcoming-item';

// ---------------------------------------------------------------------------------------------
// Google auth: a session holding one token. Clearing it makes the next getValidAccessToken
// renew silently (to TOKEN_2), unless `session.renewFails` is set.
// ---------------------------------------------------------------------------------------------
const auth = vi.hoisted(() => ({
  connectGoogle: vi.fn(),
  getValidAccessToken: vi.fn(),
  revokeGoogleToken: vi.fn(),
  clearSessionToken: vi.fn(),
}));
vi.mock('../../../src/lib/calendar/google-auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/lib/calendar/google-auth')>()),
  ...auth,
}));

// Google Calendar REST client: every call is routed to the in-memory FakeGoogle below.
const api = vi.hoisted(() => ({ fake: null as unknown as Record<string, (...args: never[]) => unknown> }));
vi.mock('../../../src/lib/calendar/google-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/lib/calendar/google-api')>();
  const route =
    (name: string) =>
    (...args: never[]) =>
      api.fake[name]!(...args);
  return {
    ...actual,
    getCalendar: route('getCalendar'),
    createCalendar: route('createCalendar'),
    deleteCalendar: route('deleteCalendar'),
    listEventsInWindow: route('listEventsInWindow'),
    getEvent: route('getEvent'),
    insertEvent: route('insertEvent'),
    updateEvent: route('updateEvent'),
    deleteEvent: route('deleteEvent'),
    fetchAccountEmail: route('fetchAccountEmail'),
  };
});

const TOKEN_1 = 'tok-1';
const TOKEN_2 = 'tok-2';
/** A token for some other Google account: our calendar doesn't exist there. */
const OTHER_ACCOUNT_TOKEN = 'tok-other-account';
const EMAIL = 'student@gmail.com';
const CAL_ID = 'canvas-cal@group.calendar.google.com';
const ORIGIN = 'https://school.instructure.com';
const OTHER_ORIGIN = 'https://canvas.school.edu';
const USER = '42';
const COURSE: ActiveCourse = { courseId: '1', name: 'Biology', courseCode: 'BIO 101' };
const NOW = new Date(2026, 11, 7, 10, 0); // Mon 7 Dec 2026, 10:00 local (America/Chicago in tests)
const now = () => NOW;
const LOCAL_TZ = 'America/Chicago';

type StoredEvent = ExistingGoogleEvent & { id: string };
type Hook = (op: string, id: string, token: string) => void | Promise<void>;

const clone = <T>(v: T): T => structuredClone(v);

/** An event as Google stores it: the body sent, plus its id and status. */
function stored(body: GoogleEventBody, id: string, status = 'confirmed'): StoredEvent {
  return { ...clone(body), extendedProperties: { private: { ...body.extendedProperties.private } }, id, status };
}

/** An in-memory Google Calendar with the client's semantics (409 on any existing id, cancel on delete). */
class FakeGoogle {
  email: string | null = EMAIL;
  calendars = new Map<string, GoogleCalendar>();
  events = new Map<string, Map<string, StoredEvent>>();
  validTokens = new Set([TOKEN_1, TOKEN_2, OTHER_ACCOUNT_TOKEN]);
  /** Every call as `op:id`, in call order. */
  log: string[] = [];
  tokensUsed: Array<{ op: string; token: string }> = [];
  lists: Array<{ calendarId: string; timeMin: string; timeMax: string }> = [];
  created: Array<{ summary: string; description: string; timeZone: string }> = [];
  updates: Array<{ id: string; body: GoogleEventBody }> = [];
  hook: Hook = () => {};
  private nextCalendar = 1;

  addCalendar(id: string): void {
    this.calendars.set(id, { id, summary: 'Canvas', description: 'Created by open-canvas', timeZone: LOCAL_TZ });
    this.events.set(id, new Map());
  }

  seed(event: StoredEvent, calendarId = CAL_ID): void {
    this.events.get(calendarId)!.set(event.id, clone(event));
  }

  event(id: string, calendarId = CAL_ID): StoredEvent | undefined {
    return this.events.get(calendarId)?.get(id);
  }

  count(op: string): number {
    return this.log.filter((entry) => entry.startsWith(`${op}:`)).length;
  }

  private async check(op: string, id: string, token: string): Promise<void> {
    this.log.push(`${op}:${id}`);
    this.tokensUsed.push({ op, token });
    await this.hook(op, id, token);
    if (!this.validTokens.has(token)) {
      throw new GoogleUnauthorizedError('authError', `Google API ${op} failed with HTTP 401`);
    }
  }

  private eventsOf(calendarId: string): Map<string, StoredEvent> {
    const events = this.events.get(calendarId);
    if (!events) throw new GoogleApiError(404, 'notFound', 'Google API calendar failed with HTTP 404');
    return events;
  }

  getCalendar = async (token: string, calendarId: string) => {
    await this.check('getCalendar', calendarId, token);
    if (token === OTHER_ACCOUNT_TOKEN) return null;
    return clone(this.calendars.get(calendarId) ?? null);
  };

  createCalendar = async (token: string, summary: string, description: string, timeZone: string) => {
    await this.check('createCalendar', summary, token);
    const id = `new-cal-${this.nextCalendar++}@group.calendar.google.com`;
    this.created.push({ summary, description, timeZone });
    this.calendars.set(id, { id, summary, description, timeZone });
    this.events.set(id, new Map());
    return { id, summary, description, timeZone };
  };

  deleteCalendar = async (token: string, calendarId: string) => {
    await this.check('deleteCalendar', calendarId, token);
    this.calendars.delete(calendarId);
    this.events.delete(calendarId);
  };

  listEventsInWindow = async (token: string, calendarId: string, timeMin: string, timeMax: string) => {
    await this.check('list', calendarId, token);
    this.lists.push({ calendarId, timeMin, timeMax });
    const min = Date.parse(timeMin);
    const max = Date.parse(timeMax);
    return [...this.eventsOf(calendarId).values()]
      .filter((e) => eventStartMs(e.start) < max && eventStartMs(e.end) > min)
      .map(clone);
  };

  getEvent = async (token: string, calendarId: string, id: string) => {
    await this.check('get', id, token);
    return clone(this.eventsOf(calendarId).get(id) ?? null);
  };

  insertEvent = async (token: string, calendarId: string, id: string, body: GoogleEventBody) => {
    await this.check('insert', id, token);
    const events = this.eventsOf(calendarId);
    if (events.has(id)) throw new GoogleApiError(409, 'duplicate', 'Google API insert failed with HTTP 409');
    events.set(id, stored(body, id));
  };

  updateEvent = async (token: string, calendarId: string, id: string, body: GoogleEventBody) => {
    await this.check('update', id, token);
    const events = this.eventsOf(calendarId);
    if (!events.has(id)) throw new GoogleApiError(404, 'notFound', 'Google API update failed with HTTP 404');
    this.updates.push({ id, body: clone(body) });
    events.set(id, stored(body, id));
  };

  deleteEvent = async (token: string, calendarId: string, id: string) => {
    await this.check('delete', id, token);
    const event = this.events.get(calendarId)?.get(id);
    if (event) event.status = 'cancelled';
  };

  fetchAccountEmail = async (token: string) => {
    await this.check('email', '', token);
    return this.email;
  };
}

let fake: FakeGoogle;
const session = { token: TOKEN_1 as string | null, renewFails: false, renewals: 0 };

/** A UTC ISO time for a local wall-clock time in December 2026 (days past 31 roll into January). */
const localIso = (day: number, hour = 23, minute = 59) => new Date(2026, 11, day, hour, minute).toISOString();

function item(id: string, day: number, overrides: Partial<UpcomingItem> = {}): UpcomingItem {
  return makeUpcomingItem({
    id,
    courseId: COURSE.courseId,
    title: `Item ${id}`,
    dueAt: localIso(day),
    url: `${ORIGIN}/courses/1/assignments/${id}`,
    ...overrides,
  });
}

function snapshot(items: UpcomingItem[], overrides: Partial<CanvasSnapshot> = {}, weeks = 4): CanvasSnapshot {
  const { start, end } = computeSyncWindow(NOW, weeks);
  return {
    origin: ORIGIN,
    userId: USER,
    fetchedAt: NOW.getTime(),
    windowStartIso: start.toISOString(),
    windowEndIso: end.toISOString(),
    complete: true,
    courses: [COURSE],
    items,
    ...overrides,
  };
}

async function idOf(it: UpcomingItem, origin = ORIGIN, userId = USER): Promise<string> {
  return deriveEventId(origin, userId, it.plannableType, it.id);
}

function bodyOf(it: UpcomingItem, origin = ORIGIN, userId = USER): GoogleEventBody {
  return mapItemToEventBody({
    item: it,
    course: COURSE,
    origin,
    userId,
    remindersMinutes: DEFAULT_CALENDAR_SETTINGS.remindersMinutes,
  });
}

/** Seeds the Google event this extension would have created for `it`. */
async function seedSynced(it: UpcomingItem, overrides: Partial<StoredEvent> = {}): Promise<string> {
  const id = await idOf(it);
  fake.seed({ ...stored(bodyOf(it), id), ...overrides });
  return id;
}

async function connectState(patch: Partial<typeof DEFAULT_CALENDAR_STATE> = {}): Promise<void> {
  await updateCalendarState({ connected: true, accountEmail: EMAIL, status: 'idle', ...patch });
  await setSyncedCalendarId(EMAIL, CAL_ID);
}

beforeEach(async () => {
  fakeBrowser.reset();
  fake = new FakeGoogle();
  fake.addCalendar(CAL_ID);
  api.fake = fake as unknown as Record<string, (...args: never[]) => unknown>;

  session.token = TOKEN_1;
  session.renewFails = false;
  session.renewals = 0;
  auth.connectGoogle.mockReset().mockImplementation(async () => {
    session.token = TOKEN_1;
    return { accessToken: TOKEN_1, expiresAt: NOW.getTime() + 3_600_000 };
  });
  auth.getValidAccessToken.mockReset().mockImplementation(async () => {
    if (session.token) return session.token;
    session.renewals++;
    if (session.renewFails) throw new GoogleAuthError('reconnect-required', 'Reconnect Google.');
    session.token = TOKEN_2;
    return TOKEN_2;
  });
  auth.clearSessionToken.mockReset().mockImplementation(async () => {
    session.token = null;
  });
  auth.revokeGoogleToken.mockReset().mockImplementation(async () => {
    session.token = null;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (navigator as { locks?: unknown }).locks;
});

// =============================================================================================
describe('connectCalendar', () => {
  test('connectCalendar fetches email, checks getSyncedCalendarId(email) first, creates "Canvas" with Intl.DateTimeFormat().resolvedOptions().timeZone only if no stored id, and saves setSyncedCalendarId(email, id)', async () => {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(LOCAL_TZ);

    // No stored id: create the calendar in the local time zone and remember it.
    await expect(connectCalendar()).resolves.toEqual({ ok: true, email: EMAIL });
    expect(auth.connectGoogle).toHaveBeenCalledTimes(1);
    expect(fake.created).toEqual([{ summary: 'Canvas', description: 'Created by open-canvas', timeZone: LOCAL_TZ }]);
    const createdId = await getSyncedCalendarId(EMAIL);
    expect(createdId).toMatch(/^new-cal-1@/);
    expect(fake.log).toEqual(['email:', 'createCalendar:Canvas']);
    const state = await getCalendarState();
    expect(state).toMatchObject({ connected: true, accountEmail: EMAIL, status: 'idle', lastError: null, notice: null });

    // Stored id that still exists: reuse it, create nothing.
    fake.log = [];
    await setSyncedCalendarId(EMAIL, CAL_ID);
    await expect(connectCalendar()).resolves.toEqual({ ok: true, email: EMAIL });
    expect(fake.log).toEqual(['email:', `getCalendar:${CAL_ID}`]);
    expect(fake.created).toHaveLength(1);
    expect(await getSyncedCalendarId(EMAIL)).toBe(CAL_ID);
    expect((await getCalendarState()).notice).toBeNull();
  });

  test('connectCalendar recreates a stored calendar that is gone and tells the user', async () => {
    await setSyncedCalendarId(EMAIL, 'deleted-cal@group.calendar.google.com');
    await expect(connectCalendar()).resolves.toEqual({ ok: true, email: EMAIL });
    expect(fake.created).toEqual([{ summary: 'Canvas', description: 'Created by open-canvas', timeZone: LOCAL_TZ }]);
    expect(await getSyncedCalendarId(EMAIL)).toMatch(/^new-cal-1@/);
    expect(await getCalendarState()).toMatchObject({ connected: true, notice: 'calendar-recreated' });
  });

  test('connectCalendar fails and stores nothing when Google gives no email', async () => {
    fake.email = null;
    await expect(connectCalendar()).resolves.toEqual({ ok: false, reason: 'error' });
    expect(await getSyncedCalendarId(EMAIL)).toBeNull();
    expect(fake.created).toEqual([]);
    const state = await getCalendarState();
    expect(state).toMatchObject({ connected: false, accountEmail: null, status: 'disconnected' });
    expect(auth.revokeGoogleToken).toHaveBeenCalledWith(TOKEN_1);
    expect(session.token).toBeNull();
  });

  test('connectCalendar persists status="workspace-blocked" when connectGoogle throws workspace-blocked', async () => {
    auth.connectGoogle.mockRejectedValueOnce(new GoogleAuthError('workspace-blocked', 'Your school blocks this app.'));
    await expect(connectCalendar()).resolves.toEqual({ ok: false, reason: 'workspace-blocked' });
    expect(await getCalendarState()).toMatchObject({
      connected: false,
      status: 'workspace-blocked',
      lastError: 'Your school blocks this app.',
    });
    expect(fake.log).toEqual([]);
  });

  test('connectCalendar maps cancelled and failed sign-ins without marking the account connected', async () => {
    auth.connectGoogle.mockRejectedValueOnce(new GoogleAuthError('cancelled', 'Sign-in was cancelled. Hint.'));
    await expect(connectCalendar()).resolves.toEqual({ ok: false, reason: 'cancelled' });
    expect(await getCalendarState()).toMatchObject({
      connected: false,
      status: 'disconnected',
      lastError: 'Sign-in was cancelled. Hint.',
    });

    auth.connectGoogle.mockRejectedValueOnce(new GoogleAuthError('failed', "Couldn't sign in. Hint."));
    await expect(connectCalendar()).resolves.toEqual({ ok: false, reason: 'error' });
    expect((await getCalendarState()).status).toBe('disconnected');
  });

  test('connecting a different account resets the previous account bookkeeping but keeps deletion records', async () => {
    // Deletion records are keyed by calendar id, so the other account's calendar has none.
    const records = { [CAL_ID]: { oldid: NOW.getTime() } };
    await connectState({
      lastSyncAt: 1,
      lastEventCount: 3,
      lastSyncBySource: { [sourceKey(ORIGIN, USER)]: { at: 1, eventCount: 3 } },
      deletedByExtension: records,
    });
    fake.email = 'other@gmail.com';
    await expect(connectCalendar()).resolves.toEqual({ ok: true, email: 'other@gmail.com' });
    expect(await getCalendarState()).toMatchObject({
      connected: true,
      accountEmail: 'other@gmail.com',
      lastSyncAt: null,
      lastEventCount: 0,
      lastSyncBySource: {},
      deletedByExtension: records,
    });
  });
});

describe('connectCalendar cleanup and locking', () => {
  test('a connect that fails after connectGoogle succeeded leaves no session token, and the next sync creates no calendar', async () => {
    await connectState();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    auth.connectGoogle.mockImplementation(async () => {
      session.token = OTHER_ACCOUNT_TOKEN;
      return { accessToken: OTHER_ACCOUNT_TOKEN, expiresAt: NOW.getTime() + 3_600_000 };
    });
    fake.email = 'other@gmail.com';
    fake.hook = (op) => {
      if (op === 'createCalendar') throw new GoogleApiError(500, 'backendError', 'Google API POST failed with HTTP 500');
    };

    await expect(connectCalendar()).resolves.toEqual({ ok: false, reason: 'error' });
    expect(auth.revokeGoogleToken).toHaveBeenCalledWith(OTHER_ACCOUNT_TOKEN);
    expect(session.token).toBeNull();
    expect(await getCalendarState()).toMatchObject({
      connected: true,
      accountEmail: EMAIL,
      lastError: t.calendar.auth.failed,
    });
    expect(await getSyncedCalendarId('other@gmail.com')).toBeNull();

    fake.hook = () => {};
    fake.created = [];
    await expect(syncSnapshot(snapshot([item('a', 9)]), 'manual', now)).resolves.toEqual({ ok: true, eventCount: 1 });
    expect(fake.created).toEqual([]);
    expect(fake.tokensUsed.filter((c) => c.token === OTHER_ACCOUNT_TOKEN).map((c) => c.op)).toEqual([
      'email',
      'createCalendar',
    ]);
    expect(await getSyncedCalendarId(EMAIL)).toBe(CAL_ID);
  });

  test('a failed reconnect to the same account drops the token without revoking the grant', async () => {
    await connectState();
    fake.hook = (op) => {
      if (op === 'getCalendar') throw new GoogleApiError(503, 'backendError', 'Google API GET failed with HTTP 503');
    };
    await expect(connectCalendar()).resolves.toEqual({ ok: false, reason: 'error' });
    expect(auth.clearSessionToken).toHaveBeenCalledTimes(1);
    expect(auth.revokeGoogleToken).not.toHaveBeenCalled();
    expect(session.token).toBeNull();
  });

  test('a failed email lookup revokes the new token', async () => {
    fake.hook = (op) => {
      if (op === 'email') throw new GoogleApiError(0, 'network-error', 'Google API GET failed: network error');
    };
    await expect(connectCalendar()).resolves.toEqual({ ok: false, reason: 'error' });
    expect(auth.revokeGoogleToken).toHaveBeenCalledWith(TOKEN_1);
    expect(await getCalendarState()).toMatchObject({ connected: false, lastError: t.calendar.auth.failed });
  });

  test('the interactive sign-in runs before oc-calendar-sync is taken, so it does not wait for a running sync', async () => {
    await connectState();
    let releaseList: () => void = () => {};
    const listGate = new Promise<void>((resolve) => {
      releaseList = resolve;
    });
    let listStarted: () => void = () => {};
    const listReached = new Promise<void>((resolve) => {
      listStarted = resolve;
    });
    fake.hook = async (op) => {
      if (op !== 'list') return;
      listStarted();
      await listGate;
    };
    const sync = syncSnapshot(snapshot([item('a', 9)]), 'manual', now);
    await listReached;

    const connect = connectCalendar();
    await vi.waitFor(() => expect(auth.connectGoogle).toHaveBeenCalledTimes(1));
    // The rest of connect waits for the sync's lock.
    await new Promise((r) => setTimeout(r, 5));
    expect(fake.count('email')).toBe(0);

    releaseList();
    await expect(sync).resolves.toEqual({ ok: true, eventCount: 1 });
    await expect(connect).resolves.toEqual({ ok: true, email: EMAIL });
    expect(fake.log.indexOf('email:')).toBeGreaterThan(fake.log.indexOf(`list:${CAL_ID}`));
  });
});

// =============================================================================================
describe('disconnectCalendar', () => {
  test('disconnectCalendar(false) revokes token, clears local state, leaves calendarIds[email] intact, and NEVER calls deleteCalendar', async () => {
    await connectState({ lastSyncAt: 5, lastSyncBySource: { [sourceKey(ORIGIN, USER)]: { at: 5, eventCount: 1 } } });
    await expect(disconnectCalendar(false)).resolves.toEqual({ ok: true });

    expect(fake.count('deleteCalendar')).toBe(0);
    expect(fake.calendars.has(CAL_ID)).toBe(true);
    expect(auth.connectGoogle).not.toHaveBeenCalled();
    expect(auth.getValidAccessToken).toHaveBeenCalledWith(EMAIL);
    expect(auth.revokeGoogleToken).toHaveBeenCalledWith(TOKEN_1);
    expect(await getCalendarState()).toEqual(DEFAULT_CALENDAR_STATE);
    expect(await getSyncedCalendarId(EMAIL)).toBe(CAL_ID);
  });

  test('disconnectCalendar(true) renews token silently (never interactively), deletes calendar BEFORE revoking, clears calendarIds[email]', async () => {
    await connectState();
    session.token = null; // expired: needs a silent renewal
    const order: string[] = [];
    fake.hook = (op) => {
      order.push(op);
    };
    auth.revokeGoogleToken.mockImplementation(async (token: string) => {
      order.push(`revoke:${token}`);
    });

    await expect(disconnectCalendar(true)).resolves.toEqual({ ok: true });

    expect(auth.connectGoogle).not.toHaveBeenCalled();
    expect(session.renewals).toBe(1);
    expect(order).toEqual(['deleteCalendar', `revoke:${TOKEN_2}`]);
    expect(fake.calendars.has(CAL_ID)).toBe(false);
    expect(await getSyncedCalendarId(EMAIL)).toBeNull();
    expect(await getCalendarState()).toEqual(DEFAULT_CALENDAR_STATE);
  });

  test('disconnectCalendar(true) still disconnects and sets notice="calendar-delete-failed" when deleteCalendar fails', async () => {
    await connectState();
    fake.hook = (op) => {
      if (op === 'deleteCalendar') throw new GoogleApiError(500, 'backendError', 'Google API failed with HTTP 500');
    };
    await expect(disconnectCalendar(true)).resolves.toEqual({ ok: true });
    expect(auth.revokeGoogleToken).toHaveBeenCalledWith(TOKEN_1);
    expect(await getCalendarState()).toEqual({ ...DEFAULT_CALENDAR_STATE, notice: 'calendar-delete-failed' });
    // The calendar still exists, so its id is kept for a later reconnect.
    expect(await getSyncedCalendarId(EMAIL)).toBe(CAL_ID);
  });

  test('disconnectCalendar(true) with no stored calendar id succeeds without a notice (nothing to delete)', async () => {
    await updateCalendarState({ connected: true, accountEmail: EMAIL, status: 'idle' });
    await expect(disconnectCalendar(true)).resolves.toEqual({ ok: true });
    expect(fake.count('deleteCalendar')).toBe(0);
    expect(auth.revokeGoogleToken).toHaveBeenCalledWith(TOKEN_1);
    expect(await getCalendarState()).toEqual(DEFAULT_CALENDAR_STATE);
  });

  test('disconnectCalendar(true) still disconnects and sets notice="calendar-delete-failed" when silent renewal fails', async () => {
    await connectState();
    session.token = null;
    session.renewFails = true;
    await expect(disconnectCalendar(true)).resolves.toEqual({ ok: true });
    expect(auth.connectGoogle).not.toHaveBeenCalled();
    expect(fake.count('deleteCalendar')).toBe(0);
    expect(auth.revokeGoogleToken).toHaveBeenCalledTimes(1);
    expect(await getCalendarState()).toEqual({ ...DEFAULT_CALENDAR_STATE, notice: 'calendar-delete-failed' });
  });
});

// =============================================================================================
describe('syncSnapshot', () => {
  test('inserts events and writes coursesByOrigin, lastSyncBySource, lastSyncAt, lastEventCount and status idle', async () => {
    await connectState();
    const a = item('a1', 9);
    const b = item('q1', 14, { plannableType: 'quiz' });
    const result = await syncSnapshot(snapshot([a, b]), 'manual', now);

    expect(result).toEqual({ ok: true, eventCount: 2 });
    expect(fake.event(await idOf(a))).toMatchObject({ ...bodyOf(a), status: 'confirmed' });
    expect(fake.event(await idOf(b))).toMatchObject({ ...bodyOf(b), status: 'confirmed' });
    expect(await getCalendarState()).toMatchObject({
      status: 'idle',
      syncStartedAt: null,
      lastError: null,
      lastSyncAt: NOW.getTime(),
      lastEventCount: 2,
      lastSyncBySource: { [sourceKey(ORIGIN, USER)]: { at: NOW.getTime(), eventCount: 2 } },
      coursesByOrigin: { [ORIGIN]: [COURSE] },
    });
    expect(auth.connectGoogle).not.toHaveBeenCalled();
  });

  test('syncSnapshot while disconnected does nothing and reports disconnected', async () => {
    const before = await getCalendarState();
    await expect(syncSnapshot(snapshot([item('a1', 9)]), 'auto', now)).resolves.toEqual({
      ok: false,
      reason: 'disconnected',
    });
    expect(fake.log).toEqual([]);
    expect(auth.getValidAccessToken).not.toHaveBeenCalled();
    expect(await getCalendarState()).toEqual(before);
  });

  test('syncSnapshot rejects a malformed snapshot without touching Google', async () => {
    await connectState();
    const bad = { ...snapshot([item('a1', 9)]), windowStartIso: 'not a date' };
    await expect(syncSnapshot(bad, 'manual', now)).resolves.toEqual({ ok: false, reason: 'error' });
    expect(fake.log).toEqual([]);
  });

  test('syncSnapshot recreates the Canvas calendar on 404 using local Intl timeZone, saves setSyncedCalendarId(email, newId), sets notice="calendar-recreated", and finishes sync', async () => {
    await connectState();
    fake.calendars.delete(CAL_ID);
    fake.events.delete(CAL_ID);
    const a = item('a1', 9);

    await expect(syncSnapshot(snapshot([a]), 'manual', now)).resolves.toEqual({ ok: true, eventCount: 1 });
    const newId = await getSyncedCalendarId(EMAIL);
    expect(newId).toMatch(/^new-cal-1@/);
    expect(fake.created).toEqual([{ summary: 'Canvas', description: 'Created by open-canvas', timeZone: LOCAL_TZ }]);
    expect(fake.event(await idOf(a), newId!)).toMatchObject({ summary: bodyOf(a).summary });
    expect(await getCalendarState()).toMatchObject({ status: 'idle', notice: 'calendar-recreated' });
  });

  test('syncSnapshot recreates the calendar when listing answers 404 after getCalendar found it', async () => {
    await connectState();
    fake.hook = (op) => {
      if (op === 'list') {
        fake.calendars.delete(CAL_ID);
        fake.events.delete(CAL_ID);
      }
    };
    const a = item('a1', 9);
    await expect(syncSnapshot(snapshot([a]), 'manual', now)).resolves.toEqual({ ok: true, eventCount: 1 });
    const newId = await getSyncedCalendarId(EMAIL);
    expect(newId).toMatch(/^new-cal-1@/);
    expect(fake.event(await idOf(a), newId!)).toBeDefined();
    expect((await getCalendarState()).notice).toBe('calendar-recreated');
  });

  test('syncSnapshot builds desired set from snapshot window and lists existing events with timeMin=snapshot.windowStartIso and timeMax=windowStart+9w so shrinking the window deletes events beyond the new end', async () => {
    await connectState();
    // Window shrunk from 4 to 2 weeks: an event synced earlier for week 3 is now beyond the end.
    const inside = item('in', 10);
    const beyond = item('far', 7 + 17);
    const beyondId = await seedSynced(beyond);
    // A stray item past the snapshot's own window end is not synced.
    const stray = item('stray', 7 + 15);
    const snap = snapshot([inside, stray], {}, 2);
    // Live settings say 8 weeks; the window still comes from the snapshot.
    await updateCalendarSettings({ windowWeeks: 8 });

    await expect(syncSnapshot(snap, 'settings', now)).resolves.toEqual({ ok: true, eventCount: 1 });

    expect(fake.lists).toEqual([
      { calendarId: CAL_ID, timeMin: snap.windowStartIso, timeMax: addWeeksIso(snap.windowStartIso, 9) },
    ]);
    expect(fake.event(await idOf(inside))?.status).toBe('confirmed');
    expect(fake.event(await idOf(stray))).toBeUndefined();
    expect(fake.event(beyondId)?.status).toBe('cancelled');
  });

  test('syncSnapshot never deletes on an incomplete or empty snapshot (inserts and updates still run)', async () => {
    await connectState();
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const kept = item('kept', 12);
    const keptId = await seedSynced(kept);
    const changed = item('chg', 13);
    const changedId = await seedSynced(changed, { summary: 'old title' });
    const added = item('new', 15);

    const result = await syncSnapshot(snapshot([changed, added], { complete: false }), 'manual', now);
    expect(result).toEqual({ ok: true, eventCount: 2 });
    expect(fake.event(keptId)?.status).toBe('confirmed');
    expect(fake.event(changedId)?.summary).toBe(bodyOf(changed).summary);
    expect(fake.event(await idOf(added))?.status).toBe('confirmed');
    expect(fake.count('delete')).toBe(0);
    expect(info).toHaveBeenCalledTimes(1);
    expect(info.mock.calls[0]!.join(' ')).toMatch(/snapshot incomplete; deletes skipped/);
    expect(info.mock.calls[0]!.join(' ')).not.toContain(ORIGIN);

    // Empty, and a non-boolean `complete` (only `true` counts).
    await syncSnapshot(snapshot([], { complete: false, courses: [] }), 'manual', now);
    // coursesByOrigin is written even for incomplete snapshots.
    expect((await getCalendarState()).coursesByOrigin[ORIGIN]).toEqual([]);
    await syncSnapshot({ ...snapshot([]), complete: 'true' as unknown as boolean }, 'manual', now);
    expect(fake.count('delete')).toBe(0);
    expect(fake.event(keptId)?.status).toBe('confirmed');
  });

  test('updates use a full-body PUT for owned events that differ, and leave other origins alone', async () => {
    await connectState();
    const it = item('u1', 11);
    const id = await seedSynced(it, { summary: 'edited in Google', reminders: { useDefault: true } });
    const other = item('o1', 11);
    const otherId = await idOf(other, OTHER_ORIGIN);
    fake.seed(stored(bodyOf(other, OTHER_ORIGIN), otherId));

    await syncSnapshot(snapshot([it]), 'manual', now);
    expect(fake.updates).toEqual([{ id, body: bodyOf(it) }]);
    expect(fake.event(otherId)?.status).toBe('confirmed');
  });

  test('syncSnapshot 409 conflict: (a) skips when GET shows cancelled and id not in deletedByExtension; (b) updates and clears deletedByExtension when GET shows cancelled and id is in deletedByExtension; (c) updates a past event forward when its item is in the snapshot (extended deadline), while past events absent from the snapshot stay untouched', async () => {
    // Events dated before the window are not listed, so inserting their items hits 409.
    const userDeleted = item('ud', 9);
    const userDeletedId = await seedSynced(item('ud', 2), { status: 'cancelled' });
    const ourDelete = item('od', 10);
    const ourDeleteId = await seedSynced(item('od', 3), { status: 'cancelled' });
    const extended = item('ext', 11);
    const extendedId = await seedSynced(item('ext', 4));
    // Earlier today: listed, owned, in the past, and gone from the snapshot.
    const pastToday = item('pt', 7, { dueAt: localIso(7, 8, 0) });
    const pastTodayId = await seedSynced(pastToday);
    await connectState({ deletedByExtension: { [CAL_ID]: { [ourDeleteId]: NOW.getTime() + 86_400_000 } } });

    const result = await syncSnapshot(snapshot([userDeleted, ourDelete, extended]), 'manual', now);

    expect(result).toEqual({ ok: true, eventCount: 2 });
    // (a) stays deleted
    expect(fake.event(userDeletedId)).toMatchObject({ status: 'cancelled', start: bodyOf(item('ud', 2)).start });
    // (b) un-cancelled with the full body, record cleared
    expect(fake.event(ourDeleteId)).toMatchObject({ ...bodyOf(ourDelete), status: 'confirmed' });
    // (c) moved forward
    expect(fake.event(extendedId)).toMatchObject({ ...bodyOf(extended), status: 'confirmed' });
    expect(fake.updates.map((u) => u.id).sort()).toEqual([ourDeleteId, extendedId].sort());
    expect(fake.event(pastTodayId)?.status).toBe('confirmed');
    expect(fake.count('delete')).toBe(0);
    expect((await getCalendarState()).deletedByExtension).toEqual({});
  });

  test('syncSnapshot 409 conflict: (d) retries the insert once when GET finds no event', async () => {
    await connectState();
    const it = item('race', 9);
    const id = await idOf(it);
    let conflicts = 0;
    fake.hook = (op) => {
      if (op === 'insert' && conflicts++ === 0) {
        throw new GoogleApiError(409, 'duplicate', 'Google API insert failed with HTTP 409');
      }
    };
    await expect(syncSnapshot(snapshot([it]), 'manual', now)).resolves.toEqual({ ok: true, eventCount: 1 });
    expect(fake.log.filter((e) => e.endsWith(id))).toEqual([`insert:${id}`, `get:${id}`, `insert:${id}`]);
    expect(fake.event(id)?.status).toBe('confirmed');
  });

  test('syncSnapshot writes deletedByExtension BEFORE calling deleteEvent, removes un-cancelled ids, and prunes ids past the retention period', async () => {
    const gone = item('gone', 20);
    const goneId = await seedSynced(gone);
    const back = item('back', 21);
    const backId = await seedSynced(back, { status: 'cancelled' });
    const expired = NOW.getTime() - DELETE_RECORD_RETENTION_MS - 1000;
    const recentPast = NOW.getTime() - 1000;
    await connectState({
      deletedByExtension: {
        [CAL_ID]: { [backId]: NOW.getTime() + 1000, oldpast: expired, recentpast: recentPast },
        'other-cal@group.calendar.google.com': { otherold: expired, otherkept: recentPast },
      },
    });
    const recordedAtDelete: Array<number | undefined> = [];
    fake.hook = async (op, id) => {
      if (op === 'delete') recordedAtDelete.push((await getCalendarState()).deletedByExtension[CAL_ID]?.[id]);
    };

    await syncSnapshot(snapshot([back]), 'manual', now);

    const goneEndMs = Date.parse((bodyOf(gone).end as { dateTime: string }).dateTime);
    expect(recordedAtDelete).toEqual([goneEndMs]);
    expect(fake.event(goneId)?.status).toBe('cancelled');
    expect(fake.event(backId)?.status).toBe('confirmed');
    expect((await getCalendarState()).deletedByExtension).toEqual({
      [CAL_ID]: { recentpast: recentPast, [goneId]: goneEndMs },
      'other-cal@group.calendar.google.com': { otherkept: recentPast },
    });
  });

  test('a DELETE that fails (not 404/410) removes its deletedByExtension record and fails the sync', async () => {
    const gone = item('gone', 20);
    const goneId = await seedSynced(gone);
    await connectState();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fake.hook = (op) => {
      if (op === 'delete') throw new GoogleApiError(500, 'backendError', 'Google API DELETE failed with HTTP 500');
    };

    await expect(syncSnapshot(snapshot([item('x', 9)]), 'manual', now)).resolves.toEqual({
      ok: false,
      reason: 'error',
    });
    const state = await getCalendarState();
    expect(state.deletedByExtension).toEqual({});
    expect(state).toMatchObject({ status: 'error', lastError: t.calendar.syncFailed });
    expect(state.lastSyncBySource).toEqual({});
    expect(fake.event(goneId)?.status).toBe('confirmed');
  });

  test('syncSnapshot on mid-batch HTTP 401 aborts queued ops, renews silently once, restarts full list+plan+apply once', async () => {
    await connectState();
    const items = Array.from({ length: 10 }, (_, i) => item(`b${i}`, 9 + i));
    fake.hook = (op) => {
      if (op === 'insert') fake.validTokens.delete(TOKEN_1);
    };

    await expect(syncSnapshot(snapshot(items), 'manual', now)).resolves.toEqual({ ok: true, eventCount: 10 });

    const firstTokenInserts = fake.tokensUsed.filter((c) => c.op === 'insert' && c.token === TOKEN_1).length;
    expect(firstTokenInserts).toBeGreaterThan(0);
    expect(firstTokenInserts).toBeLessThan(items.length);
    expect(auth.clearSessionToken).toHaveBeenCalledTimes(1);
    expect(session.renewals).toBe(1);
    expect(fake.lists).toHaveLength(2);
    expect(fake.tokensUsed.filter((c) => c.op === 'list').map((c) => c.token)).toEqual([TOKEN_1, TOKEN_2]);
    for (const it of items) expect(fake.event(await idOf(it))?.status).toBe('confirmed');
    expect(auth.connectGoogle).not.toHaveBeenCalled();
    expect((await getCalendarState()).status).toBe('idle');
  });

  test('syncSnapshot sets status="reconnect" on a second 401 or a failed renewal', async () => {
    await connectState();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fake.validTokens.clear();
    await expect(syncSnapshot(snapshot([item('a', 9)]), 'manual', now)).resolves.toEqual({
      ok: false,
      reason: 'reconnect',
    });
    expect(auth.clearSessionToken).toHaveBeenCalledTimes(1);
    expect(fake.lists).toHaveLength(0);
    expect(fake.count('getCalendar')).toBe(2);
    let state = await getCalendarState();
    expect(state).toMatchObject({ status: 'reconnect', syncStartedAt: null, lastSyncBySource: {} });
    expect(state.lastError).toEqual(expect.any(String));

    // Renewal itself fails.
    fake.validTokens = new Set([TOKEN_1]);
    session.token = null;
    session.renewFails = true;
    await expect(syncSnapshot(snapshot([item('a', 9)]), 'manual', now)).resolves.toEqual({
      ok: false,
      reason: 'reconnect',
    });
    state = await getCalendarState();
    expect(state.status).toBe('reconnect');
    expect(auth.connectGoogle).not.toHaveBeenCalled();
  });

  test('maps GoogleAuthErrorCode to the sync status', async () => {
    await connectState();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    auth.getValidAccessToken.mockRejectedValueOnce(new GoogleAuthError('workspace-blocked', 'Blocked.'));
    await expect(syncSnapshot(snapshot([item('a', 9)]), 'manual', now)).resolves.toEqual({
      ok: false,
      reason: 'workspace-blocked',
    });
    expect(await getCalendarState()).toMatchObject({ status: 'workspace-blocked', lastError: 'Blocked.' });

    auth.getValidAccessToken.mockRejectedValueOnce(new GoogleAuthError('failed', 'Failed.'));
    await expect(syncSnapshot(snapshot([item('a', 9)]), 'manual', now)).resolves.toEqual({
      ok: false,
      reason: 'error',
    });
    expect((await getCalendarState()).status).toBe('error');
  });

  test('a non-Google error (e.g. SyntaxError from a non-JSON 200) fails the sync with no bookkeeping', async () => {
    await connectState({ lastSyncAt: 1, lastEventCount: 4 });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fake.hook = (op) => {
      if (op === 'list') throw new SyntaxError('Unexpected token < in JSON');
    };
    await expect(syncSnapshot(snapshot([item('a', 9)]), 'manual', now)).resolves.toEqual({
      ok: false,
      reason: 'error',
    });
    expect(await getCalendarState()).toMatchObject({
      status: 'error',
      lastError: t.calendar.syncFailed,
      syncStartedAt: null,
      lastSyncAt: 1,
      lastEventCount: 4,
      lastSyncBySource: {},
      coursesByOrigin: { [ORIGIN]: [COURSE] },
    });
  });

  test('syncSnapshot records syncStartedAt, clears it on finish/error, recovers from a stale (>5 min) syncing status, and serializes overlapping auto-syncs under oc-calendar-sync (second skips via 30-min throttle)', async () => {
    await connectState({ status: 'syncing', syncStartedAt: NOW.getTime() - 6 * 60 * 1000 });
    const seen: Array<{ status: string; syncStartedAt: number | null }> = [];
    let listsInFlight = 0;
    let maxInFlight = 0;
    fake.hook = async (op) => {
      if (op !== 'list') return;
      const { status, syncStartedAt } = await getCalendarState();
      seen.push({ status, syncStartedAt });
      listsInFlight++;
      maxInFlight = Math.max(maxInFlight, listsInFlight);
      await new Promise((r) => setTimeout(r, 5));
      listsInFlight--;
    };

    const snap = snapshot([item('a', 9)]);
    const [first, second] = await Promise.all([syncSnapshot(snap, 'auto', now), syncSnapshot(snap, 'auto', now)]);

    expect(first).toEqual({ ok: true, eventCount: 1 });
    expect(second).toEqual({ ok: true, eventCount: 1 });
    expect(fake.lists).toHaveLength(1);
    expect(maxInFlight).toBe(1);
    expect(seen).toEqual([{ status: 'syncing', syncStartedAt: NOW.getTime() }]);
    expect((await getCalendarState()).syncStartedAt).toBeNull();

    // The throttle lapses after 30 minutes; a manual sync ignores it.
    await syncSnapshot(snap, 'manual', now);
    expect(fake.lists).toHaveLength(2);
    await syncSnapshot(snap, 'auto', () => new Date(NOW.getTime() + SYNC_THROTTLE_MS - 1));
    expect(fake.lists).toHaveLength(2);
    await syncSnapshot(snap, 'auto', () => new Date(NOW.getTime() + SYNC_THROTTLE_MS + 1));
    expect(fake.lists).toHaveLength(3);
  });

  test('the calendar-recreated notice clears on the next successful sync, not on a failed one', async () => {
    await connectState({ notice: 'calendar-recreated' });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fake.hook = (op) => {
      if (op === 'list') throw new GoogleApiError(500, 'backendError', 'Google API GET failed with HTTP 500');
    };
    await syncSnapshot(snapshot([item('a', 9)]), 'manual', now);
    expect((await getCalendarState()).notice).toBe('calendar-recreated');

    fake.hook = () => {};
    await expect(syncSnapshot(snapshot([item('a', 9)]), 'manual', now)).resolves.toEqual({ ok: true, eventCount: 1 });
    expect((await getCalendarState()).notice).toBeNull();
  });

  test('a stale deletedByExtension record on a live event is dropped, so a later user delete stays deleted', async () => {
    const it = item('st', 12);
    const id = await seedSynced(it);
    await connectState({ deletedByExtension: { [CAL_ID]: { [id]: NOW.getTime() + 86_400_000 } } });

    await syncSnapshot(snapshot([it]), 'manual', now);
    expect((await getCalendarState()).deletedByExtension).toEqual({});

    // The user deletes the event in Google.
    fake.event(id)!.status = 'cancelled';
    await expect(syncSnapshot(snapshot([it]), 'manual', now)).resolves.toEqual({ ok: true, eventCount: 0 });
    expect(fake.event(id)?.status).toBe('cancelled');
    expect(fake.updates).toEqual([]);
  });

  test('never deletes when a "complete" snapshot has no courses or no items', async () => {
    await connectState();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const gone = item('g', 15);
    const goneId = await seedSynced(gone);

    await syncSnapshot(snapshot([], { complete: true }), 'manual', now);
    await syncSnapshot(snapshot([item('x', 9, { courseId: null, plannableType: 'calendar_event', startAt: localIso(9, 9, 0) })], { complete: true, courses: [] }), 'manual', now);
    expect(fake.count('delete')).toBe(0);
    expect(fake.event(goneId)?.status).toBe('confirmed');

    // Control: a non-empty complete snapshot without the item does delete it.
    await syncSnapshot(snapshot([item('a', 9)]), 'manual', now);
    expect(fake.event(goneId)?.status).toBe('cancelled');
  });

  test('writes coursesByOrigin for a throttled auto snapshot too', async () => {
    const other: ActiveCourse = { courseId: '2', name: 'Chemistry', courseCode: 'CHEM 210' };
    await connectState({
      lastSyncBySource: { [sourceKey(ORIGIN, USER)]: { at: NOW.getTime() - 1000, eventCount: 7 } },
    });
    await expect(syncSnapshot(snapshot([], { courses: [COURSE, other] }), 'auto', now)).resolves.toEqual({
      ok: true,
      eventCount: 7,
    });
    expect(fake.log).toEqual([]);
    expect((await getCalendarState()).coursesByOrigin).toEqual({ [ORIGIN]: [COURSE, other] });
  });

  test('connect, disconnect and sync take oc-calendar-sync first and never request it while holding oc-storage', async () => {
    const held: string[] = [];
    const requested: string[] = [];
    const violations: string[] = [];
    const request = vi.fn(async (name: string, fn: () => Promise<unknown>) => {
      if (name === 'oc-calendar-sync' && held.length > 0) violations.push(`${name} inside ${held.join(',')}`);
      requested.push(name);
      held.push(name);
      try {
        return await fn();
      } finally {
        held.splice(held.lastIndexOf(name), 1);
      }
    });
    Object.defineProperty(navigator, 'locks', { value: { request }, configurable: true });

    await connectCalendar();
    expect(requested[0]).toBe('oc-calendar-sync');
    requested.length = 0;
    await syncSnapshot(snapshot([item('a', 9)]), 'manual', now);
    expect(requested[0]).toBe('oc-calendar-sync');
    expect(requested.filter((n) => n === 'oc-calendar-sync')).toHaveLength(1);
    requested.length = 0;
    await disconnectCalendar(false);
    expect(requested[0]).toBe('oc-calendar-sync');
    expect(violations).toEqual([]);
  });
});

// =============================================================================================
describe('deletion records over time and across Disconnect', () => {
  const OTHER_CAL = 'other-cal@group.calendar.google.com';

  /** A snapshot fetched at `at`, with the window starting that day. */
  function snapshotAt(at: Date, items: UpcomingItem[], weeks = 4): CanvasSnapshot {
    const { start, end } = computeSyncWindow(at, weeks);
    return {
      ...snapshot(items),
      fetchedAt: at.getTime(),
      windowStartIso: start.toISOString(),
      windowEndIso: end.toISOString(),
    };
  }

  test('Disconnect keeps deletion records when the calendar is kept or its delete fails, and drops a deleted calendar\'s records', async () => {
    const records = { [CAL_ID]: { e1: NOW.getTime() }, [OTHER_CAL]: { e2: NOW.getTime() } };

    await connectState({ deletedByExtension: records });
    await disconnectCalendar(false);
    expect(await getCalendarState()).toEqual({ ...DEFAULT_CALENDAR_STATE, deletedByExtension: records });

    await connectState({ deletedByExtension: records });
    fake.hook = (op) => {
      if (op === 'deleteCalendar') throw new GoogleApiError(500, 'backendError', 'Google API failed with HTTP 500');
    };
    await disconnectCalendar(true);
    expect((await getCalendarState()).deletedByExtension).toEqual(records);

    await connectState({ deletedByExtension: records });
    fake.hook = () => {};
    await disconnectCalendar(true);
    expect(fake.calendars.has(CAL_ID)).toBe(false);
    expect(await getCalendarState()).toEqual({
      ...DEFAULT_CALENDAR_STATE,
      deletedByExtension: { [OTHER_CAL]: { e2: NOW.getTime() } },
    });
  });

  test('an event deleted because its due date moved past the window is un-cancelled once the new date is in the window, after the old date has passed; a user-deleted one stays deleted', async () => {
    await connectState();
    const original = item('mv', 10);
    const userDeletedOriginal = item('ud', 11);
    const id = await idOf(original);
    const udId = await idOf(userDeletedOriginal);
    await syncSnapshot(snapshot([original, userDeletedOriginal]), 'manual', now);
    fake.event(udId)!.status = 'cancelled'; // the user deletes it in Google

    // Canvas moves both due dates to mid-January, past the window (it ends 4 Jan).
    const moved = item('mv', 46);
    const udMoved = item('ud', 47);
    await expect(syncSnapshot(snapshot([moved, udMoved]), 'manual', now)).resolves.toEqual({ ok: true, eventCount: 0 });
    expect(fake.event(id)?.status).toBe('cancelled');

    // 20 Dec: the old due dates (and the old events' ends) have passed, and the new ones are in the
    // window. The old events start before the listed range, so their inserts hit 409.
    const later = new Date(2026, 11, 20, 10, 0);
    await expect(syncSnapshot(snapshotAt(later, [moved, udMoved]), 'manual', () => later)).resolves.toEqual({
      ok: true,
      eventCount: 1,
    });
    expect(fake.event(id)).toMatchObject({ ...bodyOf(moved), status: 'confirmed' });
    expect(fake.event(udId)?.status).toBe('cancelled');
    expect(fake.updates.map((u) => u.id)).toEqual([id]);
    expect((await getCalendarState()).deletedByExtension).toEqual({});
  });

  test('after Disconnect (keep calendar) and reconnecting the same account, an event removed by turning its course off comes back when the course is turned on; a user-deleted one stays deleted', async () => {
    await connectState();
    const a = item('a', 12);
    const ud = item('ud', 13);
    const aId = await idOf(a);
    const udId = await idOf(ud);
    await syncSnapshot(snapshot([a, ud]), 'manual', now);
    fake.event(udId)!.status = 'cancelled'; // the user deletes it in Google

    await updateCalendarSettings({ disabledCourses: { [courseKey(ORIGIN, COURSE.courseId)]: true } });
    await syncSnapshot(snapshot([a, ud]), 'settings', now);
    expect(fake.event(aId)?.status).toBe('cancelled');

    await expect(disconnectCalendar(false)).resolves.toEqual({ ok: true });
    await expect(connectCalendar()).resolves.toEqual({ ok: true, email: EMAIL });
    expect(fake.created).toEqual([]);

    await updateCalendarSettings({ disabledCourses: {} });
    await expect(syncSnapshot(snapshot([a, ud]), 'settings', now)).resolves.toEqual({ ok: true, eventCount: 1 });
    expect(fake.event(aId)).toMatchObject({ ...bodyOf(a), status: 'confirmed' });
    expect(fake.event(udId)?.status).toBe('cancelled');
    expect((await getCalendarState()).deletedByExtension).toEqual({});
  });
});

// =============================================================================================
describe('Canvas tabs', () => {
  type FakeTab = { id: number; url: string; active: boolean; lastAccessed?: number };

  function mockTabs(tabs: FakeTab[], customSites: string[] = []) {
    vi.spyOn(browser.runtime, 'getManifest').mockReturnValue({
      manifest_version: 3,
      name: 'open-canvas',
      version: '0.1.0',
      host_permissions: ['https://*.instructure.com/*'],
    } as ReturnType<typeof browser.runtime.getManifest>);
    vi.spyOn(browser.permissions, 'getAll').mockResolvedValue({ origins: customSites, permissions: [] } as never);
    return vi.spyOn(browser.tabs, 'query').mockResolvedValue(tabs as never);
  }

  function replyWith(replies: Record<number, SnapshotReply | undefined | Error>) {
    return vi.spyOn(browser.tabs, 'sendMessage').mockImplementation((async (tabId: number) => {
      const reply = replies[tabId];
      if (reply instanceof Error) throw reply;
      return reply;
    }) as never);
  }

  test('hasOpenCanvasTab queries instructure and granted custom sites', async () => {
    const query = mockTabs([], ['https://canvas.school.edu/*']);
    await expect(hasOpenCanvasTab()).resolves.toBe(false);
    expect(query).toHaveBeenCalledWith({ url: ['https://*.instructure.com/*', 'https://canvas.school.edu/*'] });

    mockTabs([{ id: 3, url: `${ORIGIN}/courses`, active: false }]);
    await expect(hasOpenCanvasTab()).resolves.toBe(true);
  });

  test('requestSyncFromOpenCanvasTabs selects only the most recently active tab per distinct origin, verifies each replied snapshot.origin matches that tab URL origin, reconciles origins sequentially under oc-calendar-sync, and returns no-canvas-tab if none respond', async () => {
    await connectState();
    mockTabs(
      [
        { id: 1, url: `${ORIGIN}/courses/1`, active: false, lastAccessed: 900 },
        { id: 2, url: `${ORIGIN}/`, active: true, lastAccessed: 100 },
        { id: 3, url: `${OTHER_ORIGIN}/a`, active: false, lastAccessed: 200 },
        { id: 4, url: `${OTHER_ORIGIN}/b`, active: false, lastAccessed: 300 },
        { id: 5, url: `${OTHER_ORIGIN}/c`, active: false },
      ],
      [`${OTHER_ORIGIN}/*`],
    );
    const a = item('a', 9);
    const b = item('b', 10, { url: `${OTHER_ORIGIN}/courses/1/assignments/b` });
    const send = replyWith({
      2: { ok: true, snapshot: snapshot([a]) },
      4: { ok: true, snapshot: snapshot([b], { origin: OTHER_ORIGIN }) },
    });
    let listsInFlight = 0;
    let maxInFlight = 0;
    fake.hook = async (op) => {
      if (op !== 'list') return;
      listsInFlight++;
      maxInFlight = Math.max(maxInFlight, listsInFlight);
      await new Promise((r) => setTimeout(r, 5));
      listsInFlight--;
    };

    await expect(requestSyncFromOpenCanvasTabs(true, 'manual')).resolves.toEqual({ ok: true, eventCount: 2 });

    expect(send.mock.calls.map((c) => c[0]).sort()).toEqual([2, 4]);
    for (const call of send.mock.calls) {
      expect(call[1]).toEqual({ type: 'oc/calendar-request-snapshot', bypassCache: true });
    }
    expect(fake.lists).toHaveLength(2);
    expect(maxInFlight).toBe(1);
    expect(fake.event(await idOf(a))?.status).toBe('confirmed');
    expect(fake.event(await idOf(b, OTHER_ORIGIN))?.status).toBe('confirmed');
    const state = await getCalendarState();
    expect(Object.keys(state.lastSyncBySource).sort()).toEqual(
      [sourceKey(ORIGIN, USER), sourceKey(OTHER_ORIGIN, USER)].sort(),
    );
  });

  test('requestSyncFromOpenCanvasTabs falls back to the next most recent tab of an origin when a tab gives no usable reply', async () => {
    await connectState();
    mockTabs([
      { id: 1, url: `${ORIGIN}/courses/1/quizzes/5/take`, active: true },
      { id: 2, url: `${ORIGIN}/about`, active: false, lastAccessed: 900 },
      { id: 3, url: `${ORIGIN}/`, active: false, lastAccessed: 800 },
      { id: 4, url: `${ORIGIN}/courses`, active: false, lastAccessed: 700 },
      { id: 5, url: `${ORIGIN}/courses/2`, active: false, lastAccessed: 600 },
    ]);
    const a = item('a', 9);
    const send = replyWith({
      1: { ok: false, reason: 'not-canvas' },
      2: new Error('Could not establish connection'),
      3: undefined,
      4: { ok: true, snapshot: snapshot([a]) },
      5: { ok: true, snapshot: snapshot([a]) },
    });

    await expect(requestSyncFromOpenCanvasTabs(true, 'manual')).resolves.toEqual({ ok: true, eventCount: 1 });
    expect(send.mock.calls.map((c) => c[0])).toEqual([1, 2, 3, 4]);
    expect(fake.lists).toHaveLength(1);
    expect(fake.event(await idOf(a))?.status).toBe('confirmed');
  });

  test('requestSyncFromOpenCanvasTabs reports no-canvas-tab only after every tab of the origin gave no usable reply', async () => {
    await connectState();
    mockTabs([
      { id: 1, url: `${ORIGIN}/courses/1/quizzes/5/take`, active: true },
      { id: 2, url: `${ORIGIN}/about`, active: false },
    ]);
    const send = replyWith({ 1: { ok: false, reason: 'not-canvas' }, 2: { ok: false, reason: 'not-canvas' } });
    await expect(requestSyncFromOpenCanvasTabs(true, 'manual')).resolves.toEqual({
      ok: false,
      reason: 'no-canvas-tab',
    });
    expect(send.mock.calls.map((c) => c[0])).toEqual([1, 2]);
    expect(fake.log).toEqual([]);
  });

  test('requestSyncFromOpenCanvasTabs tries every origin when one fails and reports the first failure', async () => {
    await connectState();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockTabs(
      [
        { id: 1, url: `${ORIGIN}/`, active: true },
        { id: 2, url: `${OTHER_ORIGIN}/`, active: false },
      ],
      [`${OTHER_ORIGIN}/*`],
    );
    const a = item('a', 9);
    const b = item('b', 10);
    replyWith({
      1: { ok: true, snapshot: snapshot([a]) },
      2: { ok: true, snapshot: snapshot([b], { origin: OTHER_ORIGIN }) },
    });
    const failId = await idOf(a);
    fake.hook = (op, id) => {
      if (op === 'insert' && id === failId) {
        throw new GoogleApiError(500, 'backendError', 'Google API POST failed with HTTP 500');
      }
    };

    await expect(requestSyncFromOpenCanvasTabs(true, 'manual')).resolves.toEqual({ ok: false, reason: 'error' });
    expect(fake.lists).toHaveLength(2);
    expect(fake.event(await idOf(b, OTHER_ORIGIN))?.status).toBe('confirmed');
    expect(Object.keys((await getCalendarState()).lastSyncBySource)).toEqual([sourceKey(OTHER_ORIGIN, USER)]);
  });

  test('a snapshot whose origin does not match its tab, a missing reply, or a failed send is not synced', async () => {
    await connectState();
    mockTabs(
      [
        { id: 1, url: `${ORIGIN}/`, active: true },
        { id: 2, url: `${OTHER_ORIGIN}/`, active: false },
        { id: 3, url: 'https://third.instructure.com/', active: false },
      ],
      [`${OTHER_ORIGIN}/*`],
    );
    replyWith({
      1: { ok: true, snapshot: snapshot([item('a', 9)], { origin: OTHER_ORIGIN }) },
      2: undefined,
      3: new Error('Could not establish connection'),
    });
    await expect(requestSyncFromOpenCanvasTabs(true, 'settings')).resolves.toEqual({
      ok: false,
      reason: 'no-canvas-tab',
    });
    expect(fake.log).toEqual([]);
  });

  test('requestSyncFromOpenCanvasTabs reports no-canvas-tab without tabs, error when Canvas fetches failed, and disconnected when not connected', async () => {
    mockTabs([{ id: 1, url: `${ORIGIN}/`, active: true }]);
    const send = replyWith({ 1: { ok: false, reason: 'fetch-failed' } });
    await expect(requestSyncFromOpenCanvasTabs(true, 'manual')).resolves.toEqual({
      ok: false,
      reason: 'disconnected',
    });
    expect(send).not.toHaveBeenCalled();

    await connectState();
    await expect(requestSyncFromOpenCanvasTabs(true, 'manual')).resolves.toEqual({ ok: false, reason: 'error' });

    mockTabs([]);
    await expect(requestSyncFromOpenCanvasTabs(true, 'manual')).resolves.toEqual({
      ok: false,
      reason: 'no-canvas-tab',
    });
  });
});
