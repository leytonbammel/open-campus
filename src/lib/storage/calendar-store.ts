import { browser } from 'wxt/browser';
import {
  DEFAULT_REMINDERS_MINUTES,
  DEFAULT_WINDOW_WEEKS,
  MAX_REMINDER_MINUTES,
  MAX_REMINDERS,
  MAX_WINDOW_WEEKS,
  MIN_WINDOW_WEEKS,
  STALE_SYNC_MS,
} from '../calendar/config';
import type { ActiveCourse } from '../canvas/types';
import { withStorageLock } from './lock';
import { isRecord, mergeValid, readSync, writeSync, type Validators } from './settings';

/**
 * Web Lock held for a whole calendar sync (one sync at a time per browser). It is the outer lock:
 * a sync may call the locked functions below (which take `oc-storage` via `withStorageLock`), but
 * code holding `oc-storage` must never request this lock. See `withNamedLock`.
 */
export const CALENDAR_SYNC_LOCK = 'oc-calendar-sync';

export function courseKey(origin: string, courseId: string): string {
  return `${origin}|${courseId}`;
}

export function sourceKey(origin: string, userId: string): string {
  return `${origin}|${userId}`;
}

export interface CalendarSettings {
  remindersMinutes: number[];
  windowWeeks: number;
  /** Keyed by `courseKey(origin, courseId)`. */
  disabledCourses: Record<string, true>;
}

export const DEFAULT_CALENDAR_SETTINGS: CalendarSettings = {
  remindersMinutes: [...DEFAULT_REMINDERS_MINUTES],
  windowWeeks: DEFAULT_WINDOW_WEEKS,
  disabledCourses: {},
};

export type CalendarSyncStatus =
  | 'disconnected'
  | 'idle'
  | 'syncing'
  | 'reconnect'
  | 'workspace-blocked'
  | 'error';
export type CalendarNotice = 'calendar-recreated' | 'calendar-delete-failed' | null;
export interface SourceSyncRecord {
  at: number;
  eventCount: number;
}
export interface CalendarState {
  connected: boolean;
  accountEmail: string | null;
  status: CalendarSyncStatus;
  syncStartedAt: number | null; // set when status === 'syncing'; cleared on completion/error
  notice: CalendarNotice;
  lastError: string | null;
  lastSyncAt: number | null;
  lastEventCount: number;
  /** Last successful sync per Canvas origin and user, keyed by `sourceKey(origin, userId)`. */
  lastSyncBySource: Record<string, SourceSyncRecord>;
  coursesByOrigin: Record<string, ActiveCourse[]>;
  /**
   * Events this extension deleted (see the spec's "Reconciling"): calendar id → Google event id →
   * epoch ms, the later of the event's old end and the deletion. Keyed by calendar so another
   * account's calendar never matches; kept across Disconnect unless the calendar is deleted.
   */
  deletedByExtension: Record<string, Record<string, number>>;
}

export const DEFAULT_CALENDAR_STATE: CalendarState = {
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
};

const CALENDAR_SETTINGS_KEY = 'calendarSettings'; // storage.sync
const CALENDAR_IDS_KEY = 'calendarIds'; // storage.sync
const CALENDAR_STATE_KEY = 'calendarState'; // storage.local

const SYNC_STATUSES: readonly CalendarSyncStatus[] = [
  'disconnected',
  'idle',
  'syncing',
  'reconnect',
  'workspace-blocked',
  'error',
];
const NOTICES: readonly CalendarNotice[] = ['calendar-recreated', 'calendar-delete-failed'];

export function isSyncStale(state: CalendarState, nowMs: number = Date.now()): boolean {
  return state.status === 'syncing' && (!state.syncStartedAt || nowMs - state.syncStartedAt > STALE_SYNC_MS);
}

function isCourseKey(key: string): boolean {
  const sep = key.indexOf('|');
  if (sep <= 0) return false;
  const origin = key.slice(0, sep);
  const courseId = key.slice(sep + 1);
  if (courseId.trim().length === 0 || courseId.includes('|')) return false;
  try {
    return new URL(origin).origin === origin;
  } catch {
    return false;
  }
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const finiteOrNull = (v: unknown) => (v === null ? null : finite(v) ? v : undefined);
const stringOrNull = (v: unknown) => (v === null || typeof v === 'string' ? v : undefined);

function validRecord<V>(clean: (v: unknown) => V | undefined) {
  return (v: unknown): Record<string, V> | undefined => {
    if (!isRecord(v)) return undefined;
    const out: Record<string, V> = {};
    for (const [key, value] of Object.entries(v)) {
      const cleaned = clean(value);
      if (cleaned !== undefined) out[key] = cleaned;
    }
    return out;
  };
}

function cleanActiveCourses(v: unknown): ActiveCourse[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v.flatMap((c: unknown) =>
    isRecord(c) && typeof c.courseId === 'string' && typeof c.name === 'string' && typeof c.courseCode === 'string'
      ? [{ courseId: c.courseId, name: c.name, courseCode: c.courseCode }]
      : [],
  );
}

const CALENDAR_SETTINGS_VALIDATORS: Validators<CalendarSettings> = {
  // Whole minutes in 0..MAX_REMINDER_MINUTES, deduped, sorted longest first, at most MAX_REMINDERS.
  remindersMinutes: (v) => {
    if (!Array.isArray(v)) return undefined;
    const minutes = v
      .filter(finite)
      .map((m) => Math.round(m))
      .filter((m) => m >= 0 && m <= MAX_REMINDER_MINUTES);
    return [...new Set(minutes)].sort((a, b) => b - a).slice(0, MAX_REMINDERS);
  },
  windowWeeks: (v) =>
    finite(v) ? Math.min(MAX_WINDOW_WEEKS, Math.max(MIN_WINDOW_WEEKS, Math.round(v))) : undefined,
  disabledCourses: (v) => {
    if (!isRecord(v)) return undefined;
    const out: Record<string, true> = {};
    for (const [key, value] of Object.entries(v)) if (value === true && isCourseKey(key)) out[key] = true;
    return out;
  },
};

const CALENDAR_STATE_VALIDATORS: Validators<CalendarState> = {
  connected: (v) => (typeof v === 'boolean' ? v : undefined),
  accountEmail: stringOrNull,
  status: (v) => SYNC_STATUSES.find((s) => s === v),
  syncStartedAt: finiteOrNull,
  notice: (v) => (v === null ? null : NOTICES.find((n) => n === v)),
  lastError: stringOrNull,
  lastSyncAt: finiteOrNull,
  lastEventCount: (v) => (finite(v) && v >= 0 ? Math.round(v) : undefined),
  lastSyncBySource: validRecord((r) =>
    isRecord(r) && finite(r.at) && finite(r.eventCount) ? { at: r.at, eventCount: r.eventCount } : undefined,
  ),
  coursesByOrigin: validRecord(cleanActiveCourses),
  // The pre-release flat shape (event id → ms) has no inner records, so it is dropped here.
  deletedByExtension: validRecord(validRecord((t) => (finite(t) ? t : undefined))),
};

export async function getCalendarSettings(): Promise<CalendarSettings> {
  return mergeValid(DEFAULT_CALENDAR_SETTINGS, await readSync(CALENDAR_SETTINGS_KEY), CALENDAR_SETTINGS_VALIDATORS);
}

/** Rejects with `SettingsTooLargeError` (nothing written) if the result exceeds the sync item limit. */
export function updateCalendarSettings(patch: Partial<CalendarSettings>): Promise<CalendarSettings> {
  return withStorageLock(async () => {
    const next = mergeValid(await getCalendarSettings(), patch, CALENDAR_SETTINGS_VALIDATORS);
    await writeSync(CALENDAR_SETTINGS_KEY, next);
    return next;
  });
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

const cleanCalendarIds = validRecord((id) => (typeof id === 'string' && id.length > 0 ? id : undefined));

async function readCalendarIds(): Promise<Record<string, string>> {
  return cleanCalendarIds(await readSync(CALENDAR_IDS_KEY)) ?? {};
}

/**
 * The id of the calendar this extension created for `email`. Google won't let the extension list
 * calendars, so this record (in storage.sync) is the only way to find the calendar again.
 */
export async function getSyncedCalendarId(email: string): Promise<string | null> {
  const ids = await readCalendarIds();
  const key = normalizeEmail(email);
  return Object.hasOwn(ids, key) ? (ids[key] ?? null) : null;
}

/** Stores the calendar id for `email`, or forgets it when `calendarId` is null. */
export function setSyncedCalendarId(email: string, calendarId: string | null): Promise<void> {
  return withStorageLock(async () => {
    const ids = await readCalendarIds();
    const key = normalizeEmail(email);
    if (calendarId === null) delete ids[key];
    else ids[key] = calendarId;
    await writeSync(CALENDAR_IDS_KEY, ids);
  });
}

function cleanCalendarState(base: CalendarState, input: unknown): CalendarState {
  const state = mergeValid(base, input, CALENDAR_STATE_VALIDATORS);
  if (state.status !== 'syncing') state.syncStartedAt = null;
  return state;
}

export async function getCalendarState(): Promise<CalendarState> {
  const items = await browser.storage.local.get(CALENDAR_STATE_KEY);
  return cleanCalendarState(DEFAULT_CALENDAR_STATE, items[CALENDAR_STATE_KEY]);
}

/**
 * Applies a patch (merged over the current state) or an updater (whose result replaces it). Invalid
 * fields are dropped, and `syncStartedAt` is cleared whenever `status` is not `'syncing'`.
 */
export function updateCalendarState(
  updater: Partial<CalendarState> | ((prev: CalendarState) => CalendarState),
): Promise<CalendarState> {
  return withStorageLock(async () => {
    const prev = await getCalendarState();
    const next =
      typeof updater === 'function'
        ? cleanCalendarState(DEFAULT_CALENDAR_STATE, updater(prev))
        : cleanCalendarState(prev, updater);
    await browser.storage.local.set({ [CALENDAR_STATE_KEY]: next });
    return next;
  });
}

/** Calls `cb` with fresh settings and state when either changes. `calendarIds` changes do not fire it. */
export function watchCalendar(cb: (settings: CalendarSettings, state: CalendarState) => void): () => void {
  let active = true;
  const listener = (changes: Record<string, unknown>, area: string) => {
    const relevant =
      (area === 'sync' && CALENDAR_SETTINGS_KEY in changes) || (area === 'local' && CALENDAR_STATE_KEY in changes);
    if (!relevant) return;
    Promise.all([getCalendarSettings(), getCalendarState()])
      .then(([settings, state]) => {
        if (active) cb(settings, state);
      })
      .catch((err: unknown) => {
        console.error('open-campus: calendar watcher failed', err);
      });
  };
  browser.storage.onChanged.addListener(listener);
  return () => {
    active = false;
    browser.storage.onChanged.removeListener(listener);
  };
}
