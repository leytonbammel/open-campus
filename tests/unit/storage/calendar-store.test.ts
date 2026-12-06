import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  CALENDAR_SYNC_LOCK,
  DEFAULT_CALENDAR_SETTINGS,
  DEFAULT_CALENDAR_STATE,
  courseKey,
  getCalendarSettings,
  getCalendarState,
  getSyncedCalendarId,
  isSyncStale,
  setSyncedCalendarId,
  sourceKey,
  updateCalendarSettings,
  updateCalendarState,
  watchCalendar,
} from '../../../src/lib/storage/calendar-store';
import { SettingsTooLargeError } from '../../../src/lib/storage/settings';

const ORIGIN = 'https://canvas.example.edu';

beforeEach(() => {
  fakeBrowser.reset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('keys and constants', () => {
  test('course and source keys join origin and id with a pipe', () => {
    expect(CALENDAR_SYNC_LOCK).toBe('oc-calendar-sync');
    expect(courseKey(ORIGIN, '101')).toBe('https://canvas.example.edu|101');
    expect(sourceKey(ORIGIN, '42')).toBe('https://canvas.example.edu|42');
  });
});

describe('calendar settings', () => {
  test('returns pinned defaults', async () => {
    expect(await getCalendarSettings()).toEqual({
      remindersMinutes: [10080, 1440, 360, 60],
      windowWeeks: 4,
      disabledCourses: {},
    });
    expect(DEFAULT_CALENDAR_SETTINGS).toEqual(await getCalendarSettings());
    expect(await getCalendarState()).toMatchObject({
      connected: false,
      status: 'disconnected',
      syncStartedAt: null,
    });
  });

  test('sanitizes remindersMinutes (max 5, 0..40320, deduped, sorted desc; empty [] allowed)', async () => {
    const next = await updateCalendarSettings({
      remindersMinutes: [-5, 60, 60, 40321, 40320, 1440, 360, 10080, 30],
    });
    expect(next.remindersMinutes).toEqual([40320, 10080, 1440, 360, 60]);
    expect(await getCalendarSettings()).toEqual(next);
    expect((await updateCalendarSettings({ remindersMinutes: [] })).remindersMinutes).toEqual([]);
    expect((await updateCalendarSettings({ remindersMinutes: [0, 59.6] })).remindersMinutes).toEqual([60, 0]);
  });

  test('clamps windowWeeks to 1..8, validates origin|courseId keys, guards 8000-byte sync limit', async () => {
    expect((await updateCalendarSettings({ windowWeeks: 0 })).windowWeeks).toBe(1);
    expect((await updateCalendarSettings({ windowWeeks: 12 })).windowWeeks).toBe(8);
    expect((await updateCalendarSettings({ windowWeeks: Number.NaN })).windowWeeks).toBe(8);

    const next = await updateCalendarSettings({
      disabledCourses: {
        [courseKey(ORIGIN, '101')]: true,
        '101': true,
        'not a url|5': true,
        'https://canvas.example.edu/|7': true,
        'https://canvas.example.edu|': true,
        'https://canvas.example.edu|1|2': true,
        [courseKey(ORIGIN, '202')]: false as unknown as true,
      },
    });
    expect(next.disabledCourses).toEqual({ 'https://canvas.example.edu|101': true });

    const huge = Object.fromEntries(
      Array.from({ length: 300 }, (_, i) => [courseKey(ORIGIN, String(100000 + i)), true as const]),
    );
    await expect(updateCalendarSettings({ disabledCourses: huge })).rejects.toBeInstanceOf(
      SettingsTooLargeError,
    );
    expect((await getCalendarSettings()).disabledCourses).toEqual({ 'https://canvas.example.edu|101': true });
  });

  test('drops corrupt stored values key by key', async () => {
    await fakeBrowser.storage.sync.set({
      calendarSettings: { remindersMinutes: 'soon', windowWeeks: 6, disabledCourses: ['x'] },
    });
    expect(await getCalendarSettings()).toEqual({ ...DEFAULT_CALENDAR_SETTINGS, windowWeeks: 6 });
  });

  test('concurrent settings updates all land', async () => {
    await Promise.all([
      updateCalendarSettings({ windowWeeks: 2 }),
      updateCalendarSettings({ remindersMinutes: [30] }),
      updateCalendarSettings({ disabledCourses: { [courseKey(ORIGIN, '9')]: true } }),
    ]);
    expect(await getCalendarSettings()).toEqual({
      remindersMinutes: [30],
      windowWeeks: 2,
      disabledCourses: { 'https://canvas.example.edu|9': true },
    });
  });
});

describe('synced calendar ids', () => {
  test('stores calendarIds keyed by normalized Google email in chrome.storage.sync separate from calendarSettings', async () => {
    await setSyncedCalendarId('Student@Gmail.com', 'cal-1');
    await setSyncedCalendarId('other@gmail.com', 'cal-2');
    expect(await getSyncedCalendarId('student@gmail.com')).toBe('cal-1');
    expect(await getSyncedCalendarId('  STUDENT@gmail.com ')).toBe('cal-1');

    const stored = await fakeBrowser.storage.sync.get(['calendarIds', 'calendarSettings']);
    expect(stored.calendarIds).toEqual({ 'student@gmail.com': 'cal-1', 'other@gmail.com': 'cal-2' });
    expect(stored.calendarSettings).toBeUndefined();

    await setSyncedCalendarId('student@gmail.com', null);
    expect(await getSyncedCalendarId('student@gmail.com')).toBeNull();
    expect(await getSyncedCalendarId('other@gmail.com')).toBe('cal-2');
    expect(await getSyncedCalendarId('nobody@gmail.com')).toBeNull();
  });

  test('ignores corrupt stored entries', async () => {
    await fakeBrowser.storage.sync.set({ calendarIds: { 'a@b.com': 5, 'c@d.com': 'cal-3' } });
    expect(await getSyncedCalendarId('a@b.com')).toBeNull();
    expect(await getSyncedCalendarId('c@d.com')).toBe('cal-3');
    await fakeBrowser.storage.sync.set({ calendarIds: 'garbage' });
    expect(await getSyncedCalendarId('c@d.com')).toBeNull();
  });

  test('concurrent calendar id writes all land', async () => {
    await Promise.all([
      setSyncedCalendarId('a@x.com', 'cal-a'),
      setSyncedCalendarId('b@x.com', 'cal-b'),
      setSyncedCalendarId('c@x.com', 'cal-c'),
    ]);
    expect(await getSyncedCalendarId('a@x.com')).toBe('cal-a');
    expect(await getSyncedCalendarId('b@x.com')).toBe('cal-b');
    expect(await getSyncedCalendarId('c@x.com')).toBe('cal-c');
  });
});

describe('calendar state', () => {
  test('isSyncStale returns true when status is syncing and syncStartedAt is null or older than 5 minutes', () => {
    const t0 = 1_000_000;
    expect(isSyncStale({ ...DEFAULT_CALENDAR_STATE, status: 'syncing', syncStartedAt: t0 }, t0 + 5 * 60_000)).toBe(false);
    expect(isSyncStale({ ...DEFAULT_CALENDAR_STATE, status: 'syncing', syncStartedAt: t0 }, t0 + 5 * 60_000 + 1)).toBe(true);
    expect(isSyncStale({ ...DEFAULT_CALENDAR_STATE, status: 'syncing', syncStartedAt: null }, t0)).toBe(true);
    expect(isSyncStale({ ...DEFAULT_CALENDAR_STATE, status: 'idle', syncStartedAt: null }, t0)).toBe(false);
  });

  test('pinned default state', () => {
    expect(DEFAULT_CALENDAR_STATE).toEqual({
      connected: false,
      accountEmail: null,
      status: 'disconnected',
      syncStartedAt: null,
      notice: null,
      lastError: null,
      lastSyncAt: null,
      lastEventCount: 0,
      lastSyncBySource: {},
      coursesByOrigin: {},
      deletedByExtension: {},
    });
  });

  test('persists every bookkeeping field in storage.local', async () => {
    const full = {
      connected: true,
      accountEmail: 'student@gmail.com',
      status: 'syncing' as const,
      syncStartedAt: 500,
      notice: 'calendar-recreated' as const,
      lastError: 'quota',
      lastSyncAt: 400,
      lastEventCount: 23,
      lastSyncBySource: { [sourceKey(ORIGIN, '42')]: { at: 400, eventCount: 23 } },
      coursesByOrigin: { [ORIGIN]: [{ courseId: '101', name: 'Biology', courseCode: 'BIO 101' }] },
      deletedByExtension: { 'cal-1@group.calendar.google.com': { abc123: 1_700_000_000_000 } },
    };
    expect(await updateCalendarState(full)).toEqual(full);
    expect(await getCalendarState()).toEqual(full);
    const stored = await fakeBrowser.storage.local.get('calendarState');
    expect(stored.calendarState).toEqual(full);
    expect(await fakeBrowser.storage.sync.get('calendarState')).toEqual({});
  });

  test('drops the old flat deletedByExtension shape (event id → ms) without failing', async () => {
    await fakeBrowser.storage.local.set({
      calendarState: { connected: true, deletedByExtension: { e1: 10, e2: 20 } },
    });
    expect(await getCalendarState()).toEqual({ ...DEFAULT_CALENDAR_STATE, connected: true });
  });

  test('clears syncStartedAt whenever status is not syncing', async () => {
    await updateCalendarState({ status: 'syncing', syncStartedAt: 123 });
    expect((await getCalendarState()).syncStartedAt).toBe(123);
    const next = await updateCalendarState({ status: 'idle' });
    expect(next.syncStartedAt).toBeNull();
  });

  test('drops corrupt stored and patched values', async () => {
    await fakeBrowser.storage.local.set({
      calendarState: {
        connected: 'yes',
        status: 'bogus',
        notice: 'calendar-recreated',
        lastEventCount: -3,
        lastSyncBySource: { good: { at: 1, eventCount: 2 }, bad: { at: 'x', eventCount: 2 } },
        coursesByOrigin: { [ORIGIN]: [{ courseId: '1', name: 'A', courseCode: 'A1' }, { courseId: 2 }], bad: 'x' },
        deletedByExtension: { cal1: { e1: 10, e2: 'never' }, cal2: 'x' },
      },
    });
    expect(await getCalendarState()).toEqual({
      ...DEFAULT_CALENDAR_STATE,
      notice: 'calendar-recreated',
      lastSyncBySource: { good: { at: 1, eventCount: 2 } },
      coursesByOrigin: { [ORIGIN]: [{ courseId: '1', name: 'A', courseCode: 'A1' }] },
      deletedByExtension: { cal1: { e1: 10 } },
    });
    const next = await updateCalendarState({ status: 'nope' as never, lastError: 'boom' });
    expect(next.status).toBe('disconnected');
    expect(next.lastError).toBe('boom');
  });

  test('serializes concurrent updateCalendarState calls and fires watchCalendar until unsubscribed', async () => {
    const cb = vi.fn();
    const unsubscribe = watchCalendar(cb);

    await Promise.all(
      Array.from({ length: 10 }, () =>
        updateCalendarState((prev) => ({ ...prev, lastEventCount: prev.lastEventCount + 1 })),
      ),
    );
    expect((await getCalendarState()).lastEventCount).toBe(10);
    await vi.waitFor(() => expect(cb).toHaveBeenCalled());
    await vi.waitFor(() =>
      expect(cb).toHaveBeenLastCalledWith(DEFAULT_CALENDAR_SETTINGS, { ...DEFAULT_CALENDAR_STATE, lastEventCount: 10 }),
    );

    cb.mockClear();
    await updateCalendarSettings({ windowWeeks: 3 });
    await vi.waitFor(() => expect(cb).toHaveBeenCalledTimes(1));
    expect(cb).toHaveBeenLastCalledWith(
      { ...DEFAULT_CALENDAR_SETTINGS, windowWeeks: 3 },
      { ...DEFAULT_CALENDAR_STATE, lastEventCount: 10 },
    );

    // Unrelated keys and calendarIds do not fire the watcher.
    await fakeBrowser.storage.sync.set({ unrelated: 1 });
    await fakeBrowser.storage.local.set({ calendarSettings: {} });
    await setSyncedCalendarId('a@b.com', 'cal');
    unsubscribe();
    await updateCalendarState({ lastError: 'late' });
    await new Promise((r) => setTimeout(r, 10));
    expect(cb).toHaveBeenCalledTimes(1);
  });

  test('watchCalendar logs read failures instead of leaving an unhandled rejection', async () => {
    const cb = vi.fn();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    watchCalendar(cb);
    vi.spyOn(fakeBrowser.storage.local, 'get').mockRejectedValue(new Error('read failed'));

    await fakeBrowser.storage.local.set({ calendarState: { connected: true } });
    await vi.waitFor(() => expect(error).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 10));
    expect(cb).not.toHaveBeenCalled();
  });
});
