import { browser, type Browser } from 'wxt/browser';
import type { CalendarActionResult, CalendarErrorReason, CanvasSnapshot, OcMessage } from '../messages';
import { listCustomSites } from '../sites';
import {
  CALENDAR_SYNC_LOCK,
  DEFAULT_CALENDAR_STATE,
  getCalendarSettings,
  getCalendarState,
  getSyncedCalendarId,
  setSyncedCalendarId,
  sourceKey,
  updateCalendarState,
  type CalendarState,
  type CalendarSyncStatus,
} from '../storage/calendar-store';
import { withNamedLock } from '../storage/lock';
import { t } from '../strings';
import { CALENDAR_DESCRIPTION_MARKER, CALENDAR_SUMMARY, SYNC_THROTTLE_MS } from './config';
import { deriveEventId } from './event-id';
import {
  GoogleApiError,
  GoogleUnauthorizedError,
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
} from './google-api';
import {
  GoogleAuthError,
  bindSessionTokenAccount,
  clearSessionToken,
  connectGoogle,
  getValidAccessToken,
  revokeGoogleToken,
  type GoogleAuthErrorCode,
  type SessionToken,
} from './google-auth';
import { addWeeksIso, eventStartMs, isSyncableItem, mapItemToEventBody, type GoogleEventBody } from './mapper';
import {
  computeReconcilePlan,
  isDeleteRecordExpired,
  type DesiredEvent,
  type ExistingGoogleEvent,
  type ReconcileOp,
} from './reconcile';

// The background worker's calendar sync: connecting and disconnecting Google, and reconciling
// Canvas snapshots against the extension's "Canvas" calendar. Connect, disconnect and each sync
// hold CALENDAR_SYNC_LOCK for their whole run (the store's own oc-storage lock nests inside it).
// Only connectCalendar may open a Google sign-in window; everything else renews silently.
// Access tokens are never logged.

/**
 * Events are listed this many weeks past the window start: one more than the longest window,
 * so events left beyond the end when the user shrinks the window are still seen and deleted.
 */
const LIST_SPAN_WEEKS = 9;
const CANVAS_TAB_PATTERNS: readonly string[] = ['https://*.instructure.com/*'];

const AUTH_REASONS: Record<GoogleAuthErrorCode, CalendarErrorReason> = {
  'not-configured': 'not-configured',
  cancelled: 'cancelled',
  'workspace-blocked': 'workspace-blocked',
  'reconnect-required': 'reconnect',
  failed: 'error',
};

interface Failure {
  reason: CalendarErrorReason;
  message: string;
}

/**
 * The reason and user-facing message for a failure. Only GoogleAuthError messages are user copy
 * (from strings.ts); any other error gets `fallbackMessage`, never its developer text.
 */
function describeFailure(err: unknown, fallbackMessage: string): Failure {
  if (err instanceof GoogleAuthError) return { reason: AUTH_REASONS[err.code], message: err.message };
  return { reason: 'error', message: fallbackMessage };
}

/** A log line for a failure: the reason plus Google's status, never a message that could carry data. */
function logFailure(what: string, reason: CalendarErrorReason, err: unknown): void {
  const detail = err instanceof GoogleApiError ? `, HTTP ${err.status}${err.reason ? ` ${err.reason}` : ''}` : '';
  console.warn(`open-campus: ${what} failed (${reason}${detail})`);
}

function statusFor(reason: CalendarErrorReason): CalendarSyncStatus {
  if (reason === 'reconnect' || reason === 'workspace-blocked') return reason;
  return 'error';
}

function reconnectRequired(): GoogleAuthError {
  return new GoogleAuthError('reconnect-required', t.calendar.auth.reconnectRequired);
}

function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function isOrigin(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    return new URL(value).origin === value;
  } catch {
    return false;
  }
}

/** Shape check for snapshots arriving by message. `complete` is checked strictly where it gates deletes. */
export function isCanvasSnapshot(value: unknown): value is CanvasSnapshot {
  if (typeof value !== 'object' || value === null) return false;
  const s = value as Record<string, unknown>;
  if (!isOrigin(s.origin) || typeof s.userId !== 'string' || s.userId.length === 0) return false;
  if (!Array.isArray(s.courses) || !Array.isArray(s.items)) return false;
  if (typeof s.windowStartIso !== 'string' || typeof s.windowEndIso !== 'string') return false;
  const start = Date.parse(s.windowStartIso);
  const end = Date.parse(s.windowEndIso);
  return Number.isFinite(start) && Number.isFinite(end) && start < end;
}

// ---------------------------------------------------------------------------------------------
// The "Canvas" calendar
// ---------------------------------------------------------------------------------------------

async function createCanvasCalendar(token: string, email: string): Promise<string> {
  const calendar = await createCalendar(token, CALENDAR_SUMMARY, CALENDAR_DESCRIPTION_MARKER, localTimeZone());
  await setSyncedCalendarId(email, calendar.id);
  return calendar.id;
}

/**
 * The account's Canvas calendar id. Google won't let the extension list calendars, so the id
 * stored in storage.sync is the only lookup; a stored calendar that is gone is recreated.
 */
async function resolveCanvasCalendar(token: string, email: string): Promise<{ id: string; recreated: boolean }> {
  const storedId = await getSyncedCalendarId(email);
  if (storedId !== null && (await getCalendar(token, storedId)) !== null) return { id: storedId, recreated: false };
  return { id: await createCanvasCalendar(token, email), recreated: storedId !== null };
}

function sameAccount(a: string | null, b: string): boolean {
  return a !== null && a.trim().toLowerCase() === b.trim().toLowerCase();
}

// ---------------------------------------------------------------------------------------------
// Connect and disconnect
// ---------------------------------------------------------------------------------------------

async function failConnect(err: unknown): Promise<CalendarActionResult> {
  const { reason, message } = describeFailure(err, t.calendar.auth.failed);
  await updateCalendarState(
    reason === 'workspace-blocked' ? { status: 'workspace-blocked', lastError: message } : { lastError: message },
  );
  return { ok: false, reason };
}

/**
 * Interactive sign-in. Call only for a user's click in the side panel or popup. The sign-in window
 * is open before CALENDAR_SYNC_LOCK is taken, so it never holds up a sync; the calendar and state
 * work after it runs under the lock.
 */
export async function connectCalendar(): Promise<CalendarActionResult> {
  let session: SessionToken;
  try {
    session = await connectGoogle();
  } catch (err) {
    return withNamedLock(CALENDAR_SYNC_LOCK, () => failConnect(err));
  }
  return withNamedLock(CALENDAR_SYNC_LOCK, () => finishConnect(session.accessToken));
}

async function finishConnect(token: string): Promise<CalendarActionResult> {
  const prev = await getCalendarState();
  let email: string | null = null;
  try {
    email = await fetchAccountEmail(token);
    if (!email) throw new GoogleAuthError('failed', t.calendar.auth.failed);
    const { recreated } = await resolveCanvasCalendar(token, email);
    await bindSessionTokenAccount(token, email);
    await updateCalendarState((current) => ({
      // Another account's sync records don't apply to this one. Deletion records are keyed by
      // calendar id, so they are always kept: a reconnect can still bring back our deletions.
      ...(sameAccount(current.accountEmail, email!)
        ? current
        : { ...DEFAULT_CALENDAR_STATE, deletedByExtension: current.deletedByExtension }),
      connected: true,
      accountEmail: email!,
      status: 'idle',
      syncStartedAt: null,
      lastError: null,
      notice: recreated ? 'calendar-recreated' : null,
    }));
    return { ok: true, email };
  } catch (err) {
    // The new sign-in's token must not outlive a failed connect: background syncs for the
    // connected account would otherwise pick it up. A token for another (or an unknown)
    // account is revoked; one for the connected account is just dropped.
    if (email === null || !sameAccount(prev.accountEmail, email)) await revokeGoogleToken(token);
    else await clearSessionToken();
    return failConnect(err);
  }
}

/** Deletes the account's Canvas calendar (none on record counts as done); false when that failed. */
async function deleteCanvasCalendar(token: string | null, email: string | null): Promise<boolean> {
  if (email === null) return true;
  try {
    const calendarId = await getSyncedCalendarId(email);
    if (calendarId === null) return true;
    if (token === null) return false;
    await deleteCalendar(token, calendarId);
    await setSyncedCalendarId(email, null);
    await updateCalendarState((prev) => {
      const { [calendarId]: _deleted, ...deletedByExtension } = prev.deletedByExtension;
      return { ...prev, deletedByExtension };
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Revokes Google access and clears the local account state. With `deleteCalendarFlag`, deletes the
 * Canvas calendar first; if that fails the disconnect still happens, with a notice telling the
 * user to remove the calendar in Google. Deletion records of a calendar that still exists are
 * kept, so events this extension deleted can come back after a reconnect. Never opens a sign-in
 * window.
 */
export function disconnectCalendar(deleteCalendarFlag: boolean): Promise<CalendarActionResult> {
  return withNamedLock(CALENDAR_SYNC_LOCK, async () => {
    const { accountEmail } = await getCalendarState();
    // A fresh token makes the revoke effective; silent renewal only.
    const token = await getValidAccessToken(accountEmail).catch(() => null);
    const deleteFailed = deleteCalendarFlag && !(await deleteCanvasCalendar(token, accountEmail));
    await revokeGoogleToken(token);
    await updateCalendarState((prev) => ({
      ...DEFAULT_CALENDAR_STATE,
      deletedByExtension: prev.deletedByExtension,
      notice: deleteFailed ? 'calendar-delete-failed' : null,
    }));
    return { ok: true };
  });
}

// ---------------------------------------------------------------------------------------------
// Sync
// ---------------------------------------------------------------------------------------------

type DeleteRecords = CalendarState['deletedByExtension'];

/** The calendar's records of events this extension deleted: event id → epoch ms. */
function recordsOf(state: CalendarState, calendarId: string): Readonly<Record<string, number>> {
  return state.deletedByExtension[calendarId] ?? {};
}

function hasExpiredRecords(all: DeleteRecords, nowMs: number): boolean {
  return Object.values(all).some((records) => Object.values(records).some((ms) => isDeleteRecordExpired(ms, nowMs)));
}

/**
 * Forgets `ids` from the calendar's deletion records and, given `nowMs`, every calendar's expired
 * records. A calendar left with no records is dropped.
 */
function forgetDeletedIds(calendarId: string, ids: readonly string[], nowMs?: number): Promise<unknown> {
  return updateCalendarState((prev) => {
    const deletedByExtension: DeleteRecords = {};
    for (const [calId, records] of Object.entries(prev.deletedByExtension)) {
      const kept = Object.entries(records).filter(
        ([id, ms]) =>
          !(calId === calendarId && ids.includes(id)) && !(nowMs !== undefined && isDeleteRecordExpired(ms, nowMs)),
      );
      if (kept.length > 0) deletedByExtension[calId] = Object.fromEntries(kept);
    }
    return { ...prev, deletedByExtension };
  });
}

function isConflict(err: unknown): boolean {
  return err instanceof GoogleApiError && err.status === 409;
}

type OpOutcome = 'applied' | 'skipped';

/**
 * Inserts the event. A 409 means the id is taken, often by an event outside the listed window:
 * a cancelled one stays deleted unless this extension deleted it; anything else is updated
 * (a past event whose item is back moves forward). If the event is gone by the time it is
 * read, the id is free again and the insert is retried once.
 */
async function insertOrResolveConflict(
  token: string,
  calendarId: string,
  id: string,
  body: GoogleEventBody,
): Promise<OpOutcome> {
  try {
    await insertEvent(token, calendarId, id, body);
    return 'applied';
  } catch (err) {
    if (!isConflict(err)) throw err;
  }
  const current = await getEvent(token, calendarId, id);
  if (current === null) {
    await insertEvent(token, calendarId, id, body);
    return 'applied';
  }
  if (current.status === 'cancelled') {
    if (!Object.hasOwn(recordsOf(await getCalendarState(), calendarId), id)) return 'skipped'; // the user deleted it
    await updateEvent(token, calendarId, id, body);
    await forgetDeletedIds(calendarId, [id]);
    return 'applied';
  }
  await updateEvent(token, calendarId, id, body);
  return 'applied';
}

async function applyOp(token: string, calendarId: string, op: ReconcileOp, now: () => Date): Promise<OpOutcome> {
  switch (op.kind) {
    case 'insert':
      return insertOrResolveConflict(token, calendarId, op.id, op.body);
    case 'update':
      await updateEvent(token, calendarId, op.id, op.body);
      if (op.uncancel) await forgetDeletedIds(calendarId, [op.id]);
      return 'applied';
    case 'delete': {
      // Recorded first, so a crash mid-delete can't leave our delete looking like the user's.
      // The record's time is the later of the event's end and the deletion; see DELETE_RECORD_RETENTION_MS.
      const recordedMs = Math.max(op.endTimeMs, now().getTime());
      await updateCalendarState((prev) => ({
        ...prev,
        deletedByExtension: {
          ...prev.deletedByExtension,
          [calendarId]: { ...prev.deletedByExtension[calendarId], [op.id]: recordedMs },
        },
      }));
      try {
        await deleteEvent(token, calendarId, op.id); // 404/410 count as deleted
      } catch (err) {
        await forgetDeletedIds(calendarId, [op.id]);
        throw err;
      }
      return 'applied';
    }
  }
}

/** The events the snapshot asks for: syncable items of enabled courses, starting inside its window. */
async function buildDesiredEvents(snapshot: CanvasSnapshot): Promise<DesiredEvent[]> {
  const { origin, userId } = snapshot;
  const settings = await getCalendarSettings();
  const coursesById = new Map(snapshot.courses.map((c) => [c.courseId, c]));
  const activeCourseIds = new Set(coursesById.keys());
  const windowStartMs = Date.parse(snapshot.windowStartIso);
  const windowEndMs = Date.parse(snapshot.windowEndIso);

  const desired: DesiredEvent[] = [];
  const seen = new Set<string>();
  for (const item of snapshot.items) {
    if (!isSyncableItem(item, activeCourseIds, settings.disabledCourses, origin)) continue;
    const body = mapItemToEventBody({
      item,
      course: item.courseId === null ? null : (coursesById.get(item.courseId) ?? null),
      origin,
      userId,
      remindersMinutes: settings.remindersMinutes,
    });
    const startMs = eventStartMs(body.start);
    if (!(startMs >= windowStartMs && startMs <= windowEndMs)) continue;
    const id = await deriveEventId(origin, userId, item.plannableType, item.id);
    if (seen.has(id)) continue;
    seen.add(id);
    desired.push({ id, body });
  }
  return desired;
}

/**
 * One pass: find the calendar, list its events in the window, plan, apply. Resolves with the
 * number of events the snapshot now has in Google. A rejected token surfaces as
 * GoogleUnauthorizedError, after which nothing further is started.
 */
async function reconcileOnce(
  token: string,
  email: string,
  snapshot: CanvasSnapshot,
  snapshotComplete: boolean,
  progress: SyncProgress,
  now: () => Date,
): Promise<number> {
  let { id: calendarId, recreated } = await resolveCanvasCalendar(token, email);
  const timeMax = addWeeksIso(snapshot.windowStartIso, LIST_SPAN_WEEKS);
  let existing: ExistingGoogleEvent[];
  try {
    existing = await listEventsInWindow(token, calendarId, snapshot.windowStartIso, timeMax);
  } catch (err) {
    // The calendar was deleted after getCalendar found it.
    if (!(err instanceof GoogleApiError && (err.status === 404 || err.status === 410))) throw err;
    calendarId = await createCanvasCalendar(token, email);
    recreated = true;
    existing = [];
  }
  if (recreated) {
    progress.recreated = true;
    await updateCalendarState({ notice: 'calendar-recreated' });
  }

  const desired = await buildDesiredEvents(snapshot);
  // A record for an event Google lists as live is stale (a crash between the record and the
  // DELETE or after an un-cancel, or the user restored it): keeping it would let a later
  // user delete look like ours and be undone.
  const state = await getCalendarState();
  const deletedByExtension = recordsOf(state, calendarId);
  const staleIds = existing
    .filter((e) => e.status !== 'cancelled' && Object.hasOwn(deletedByExtension, e.id))
    .map((e) => e.id);
  const planNow = now();
  const plan = computeReconcilePlan({
    origin: snapshot.origin,
    userId: snapshot.userId,
    now: planNow,
    snapshotComplete,
    desired,
    existing,
    deletedByExtension,
  });
  // Expired records of other calendars (another account's, or one deleted in Google) go too.
  const forget = [...staleIds, ...plan.pruneDeletedIds];
  if (forget.length > 0 || hasExpiredRecords(state.deletedByExtension, planNow.getTime())) {
    await forgetDeletedIds(calendarId, forget, planNow.getTime());
  }

  const outcomes = await runWithConcurrency(plan.ops.map((op) => () => applyOp(token, calendarId, op, now)));

  // Events the user deleted in Google stay deleted, so they don't count.
  const existingById = new Map(existing.map((e) => [e.id, e]));
  const userDeleted = desired.filter(
    ({ id }) => existingById.get(id)?.status === 'cancelled' && !Object.hasOwn(deletedByExtension, id),
  ).length;
  const skipped = outcomes.filter((o) => o === 'skipped').length;
  return desired.length - userDeleted - skipped;
}

interface SyncProgress {
  /** Set once the sync had to recreate the Canvas calendar. */
  recreated: boolean;
}

/** Runs the pass; on a rejected token, renews silently once and starts over (list and plan again). */
async function reconcileWithRenewal(
  email: string,
  snapshot: CanvasSnapshot,
  snapshotComplete: boolean,
  progress: SyncProgress,
  now: () => Date,
): Promise<number> {
  for (let attempt = 0; ; attempt++) {
    const token = await getValidAccessToken(email);
    try {
      return await reconcileOnce(token, email, snapshot, snapshotComplete, progress, now);
    } catch (err) {
      if (!(err instanceof GoogleUnauthorizedError)) throw err;
      if (attempt > 0) throw reconnectRequired();
      await clearSessionToken(); // the next getValidAccessToken renews silently
    }
  }
}

async function runSync(
  snapshot: CanvasSnapshot,
  trigger: 'auto' | 'manual' | 'settings',
  now: () => Date,
): Promise<CalendarActionResult> {
  const state = await getCalendarState();
  if (!state.connected) return { ok: false, reason: 'disconnected' };

  // Written for every snapshot, throttled or not: the side panel lists courses from it.
  const withCourses = (prev: CalendarState): CalendarState => ({
    ...prev,
    coursesByOrigin: { ...prev.coursesByOrigin, [snapshot.origin]: snapshot.courses },
  });
  const key = sourceKey(snapshot.origin, snapshot.userId);
  const last = state.lastSyncBySource[key];
  if (trigger === 'auto' && last && now().getTime() - last.at < SYNC_THROTTLE_MS) {
    await updateCalendarState(withCourses);
    return { ok: true, eventCount: last.eventCount };
  }

  // This lock is held for the whole sync, so a 'syncing' status found here (stale or not) was
  // left by a worker that stopped mid-sync and is safe to replace.
  await updateCalendarState((prev) => ({ ...withCourses(prev), status: 'syncing', syncStartedAt: now().getTime() }));
  // Deletes need a complete snapshot. An empty one (no courses or no items) never counts as
  // complete, whatever the content script said.
  const snapshotComplete =
    snapshot.complete === true && snapshot.courses.length > 0 && snapshot.items.length > 0;
  if (!snapshotComplete) console.info('open-campus: calendar snapshot incomplete; deletes skipped');

  const progress: SyncProgress = { recreated: false };
  try {
    if (state.accountEmail === null) throw reconnectRequired();
    const eventCount = await reconcileWithRenewal(state.accountEmail, snapshot, snapshotComplete, progress, now);
    const at = now().getTime();
    await updateCalendarState((prev) => ({
      ...prev,
      status: 'idle',
      lastError: null,
      lastSyncAt: at,
      lastEventCount: eventCount,
      lastSyncBySource: { ...prev.lastSyncBySource, [key]: { at, eventCount } },
      // A 'calendar-recreated' notice lasts until the next successful sync.
      notice: progress.recreated ? 'calendar-recreated' : prev.notice === 'calendar-recreated' ? null : prev.notice,
    }));
    return { ok: true, eventCount };
  } catch (err) {
    const { reason, message } = describeFailure(err, t.calendar.syncFailed);
    logFailure('calendar sync', reason, err);
    await updateCalendarState({ status: statusFor(reason), lastError: message });
    return { ok: false, reason };
  }
}

/**
 * Reconciles one Canvas snapshot (one origin and user) against the Canvas calendar. Deletes
 * happen only for a snapshot whose `complete` is exactly true. 'auto' syncs are skipped within
 * SYNC_THROTTLE_MS of the source's last successful sync.
 */
export function syncSnapshot(
  snapshot: CanvasSnapshot,
  trigger: 'auto' | 'manual' | 'settings',
  now: () => Date = () => new Date(),
): Promise<CalendarActionResult> {
  if (!isCanvasSnapshot(snapshot)) return Promise.resolve({ ok: false, reason: 'error' });
  return withNamedLock(CALENDAR_SYNC_LOCK, () => runSync(snapshot, trigger, now));
}

// ---------------------------------------------------------------------------------------------
// Canvas tabs
// ---------------------------------------------------------------------------------------------

interface CanvasTab {
  tabId: number;
  origin: string;
}

interface CanvasOrigin {
  origin: string;
  /** The origin's open tabs, most recently active first. */
  tabs: CanvasTab[];
}

function tabOrigin(tab: Browser.tabs.Tab): string | null {
  if (tab.id === undefined || !tab.url) return null;
  try {
    return new URL(tab.url).origin;
  } catch {
    return null;
  }
}

/** Most recently active first: the active tab, then by last access, then the newest tab id. */
function moreRecent(a: Browser.tabs.Tab, b: Browser.tabs.Tab): boolean {
  if (a.active !== b.active) return a.active;
  const accessedA = a.lastAccessed ?? 0;
  const accessedB = b.lastAccessed ?? 0;
  if (accessedA !== accessedB) return accessedA > accessedB;
  return (a.id ?? 0) > (b.id ?? 0);
}

/** The open Canvas tabs grouped by origin, each origin's most recently active tab first. */
async function canvasTabsByOrigin(): Promise<CanvasOrigin[]> {
  const patterns = [...CANVAS_TAB_PATTERNS, ...(await listCustomSites())];
  const tabs = await browser.tabs.query({ url: patterns });
  const byOrigin = new Map<string, Browser.tabs.Tab[]>();
  for (const tab of tabs) {
    const origin = tabOrigin(tab);
    if (origin === null) continue;
    byOrigin.set(origin, [...(byOrigin.get(origin) ?? []), tab]);
  }
  return [...byOrigin].map(([origin, originTabs]) => ({
    origin,
    tabs: originTabs
      .sort((a, b) => (moreRecent(a, b) ? -1 : moreRecent(b, a) ? 1 : 0))
      .map((tab) => ({ origin, tabId: tab.id! })),
  }));
}

export async function hasOpenCanvasTab(): Promise<boolean> {
  return (await canvasTabsByOrigin()).length > 0;
}

/** The tab's snapshot, 'fetch-failed' when its Canvas fetches failed, or null for no usable reply. */
async function requestSnapshot(
  { tabId, origin }: CanvasTab,
  bypassCache: boolean,
): Promise<CanvasSnapshot | 'fetch-failed' | null> {
  const message: OcMessage = { type: 'oc/calendar-request-snapshot', bypassCache };
  let reply: unknown;
  try {
    reply = await browser.tabs.sendMessage(tabId, message);
  } catch {
    return null;
  }
  if (typeof reply !== 'object' || reply === null) return null;
  const { ok, snapshot, reason } = reply as { ok?: unknown; snapshot?: unknown; reason?: unknown };
  if (ok === true && isCanvasSnapshot(snapshot) && snapshot.origin === origin) return snapshot;
  return ok === false && reason === 'fetch-failed' ? 'fetch-failed' : null;
}

/**
 * The origin's snapshot from its most recently active tab that gives a usable reply: a tab on a
 * quiz or non-Canvas page, or one without the content script, is passed over for the next one.
 * A tab whose Canvas fetches failed ends the search with 'fetch-failed'.
 */
async function requestOriginSnapshot(
  { tabs }: CanvasOrigin,
  bypassCache: boolean,
): Promise<CanvasSnapshot | 'fetch-failed' | null> {
  for (const tab of tabs) {
    const snapshot = await requestSnapshot(tab, bypassCache);
    if (snapshot !== null) return snapshot;
  }
  return null;
}

/**
 * Asks each origin's Canvas tabs for a fresh snapshot (see requestOriginSnapshot) and syncs each
 * origin in turn, every origin even after one fails. Resolves with the first failure, else
 * 'no-canvas-tab' when no tab gave a usable snapshot ('error' if a tab's Canvas fetches failed).
 */
export async function requestSyncFromOpenCanvasTabs(
  bypassCache: boolean,
  trigger: 'manual' | 'settings',
): Promise<CalendarActionResult> {
  if (!(await getCalendarState()).connected) return { ok: false, reason: 'disconnected' };

  let synced = false;
  let fetchFailed = false;
  let firstFailure: CalendarActionResult | null = null;
  let eventCount = 0;
  for (const origin of await canvasTabsByOrigin()) {
    const snapshot = await requestOriginSnapshot(origin, bypassCache);
    if (snapshot === 'fetch-failed') fetchFailed = true;
    if (snapshot === null || snapshot === 'fetch-failed') continue;
    const result = await syncSnapshot(snapshot, trigger);
    if (!result.ok) {
      firstFailure ??= result;
      continue;
    }
    synced = true;
    eventCount += result.eventCount ?? 0;
  }
  if (firstFailure) return firstFailure;
  if (synced) return { ok: true, eventCount };
  return { ok: false, reason: fetchFailed ? 'error' : 'no-canvas-tab' };
}
