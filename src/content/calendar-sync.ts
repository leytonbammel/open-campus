import { browser } from 'wxt/browser';
import { SYNC_THROTTLE_MS } from '../lib/calendar/config';
import { computeSyncWindow } from '../lib/calendar/mapper';
import { isCanvasDocument, isLockdownBrowser, isQuizTakingUrl } from '../lib/canvas/detect';
import { getActiveCourses, getCalendarPlannerItems } from '../lib/canvas/endpoints';
import { getSelfId } from '../lib/canvas/self';
import type { ActiveCourse, UpcomingItem } from '../lib/canvas/types';
import type { CanvasSnapshot, OcMessage, SnapshotReply } from '../lib/messages';
import { getCalendarSettings, getCalendarState, sourceKey } from '../lib/storage/calendar-store';

function dedupeItems(items: readonly UpcomingItem[]): UpcomingItem[] {
  const seen = new Set<string>();
  const out: UpcomingItem[] = [];
  for (const item of items) {
    const key = `${item.plannableType}\0${item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function dedupeCourses(courses: readonly ActiveCourse[]): ActiveCourse[] {
  const seen = new Set<string>();
  const out: ActiveCourse[] = [];
  for (const course of courses) {
    if (seen.has(course.courseId)) continue;
    seen.add(course.courseId);
    out.push(course);
  }
  return out;
}

function isAllowedCanvasPage(doc: Document, win: Window): boolean {
  if (!isCanvasDocument(doc)) return false;
  let url: URL;
  try {
    url = new URL(win.location.href);
  } catch {
    return false;
  }
  if (url.origin === 'null' || url.origin.length === 0) return false;
  if (isQuizTakingUrl(url) || isLockdownBrowser(win.navigator.userAgent)) return false;
  return true;
}

function scheduleDeferred(win: Window, cb: () => void): () => void {
  const idleWin = win as Window & {
    requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  if (typeof idleWin.requestIdleCallback === 'function') {
    const id = idleWin.requestIdleCallback(cb, { timeout: 2000 });
    return () => idleWin.cancelIdleCallback?.(id);
  }
  const id = win.setTimeout(cb, 0);
  return () => win.clearTimeout(id);
}

/**
 * Fetches the signed-in Canvas user, active courses, and planner items for the sync window.
 * Rejects if any fetch fails. `complete` is true only when both paginated fetches report
 * `complete === true` and both raw result lists are non-empty.
 */
export async function gatherCanvasSnapshot(options: {
  windowWeeks: number;
  bypassCache: boolean;
  now?: Date;
}): Promise<CanvasSnapshot> {
  const now = options.now ?? new Date();
  const { start, end } = computeSyncWindow(now, options.windowWeeks);

  const [userId, coursesResult, plannerResult] = await Promise.all([
    getSelfId(),
    getActiveCourses({ bypassCache: options.bypassCache }),
    getCalendarPlannerItems(start, end, { bypassCache: options.bypassCache }),
  ]);

  const rawCourses = Array.isArray(coursesResult?.items) ? coursesResult.items : [];
  const rawItems = Array.isArray(plannerResult?.items) ? plannerResult.items : [];
  const complete =
    coursesResult?.complete === true &&
    plannerResult?.complete === true &&
    rawCourses.length > 0 &&
    rawItems.length > 0;

  return {
    origin: location.origin,
    userId,
    fetchedAt: now.getTime(),
    windowStartIso: start.toISOString(),
    windowEndIso: end.toISOString(),
    complete,
    courses: dedupeCourses(rawCourses),
    items: dedupeItems(rawItems),
  };
}

/**
 * Registers the snapshot request message listener and schedules an automatic post-load
 * Canvas snapshot sync when Google Calendar is connected and the last sync for this
 * origin and user is older than `SYNC_THROTTLE_MS`. Returns a cleanup function.
 */
export function startCalendarSync(doc: Document = document, win: Window = window): () => void {
  let stopped = false;
  let cancelScheduled: (() => void) | null = null;
  let onLoad: (() => void) | null = null;

  const onMessage = (
    message: unknown,
    sender: { tab?: unknown } | undefined,
    sendResponse: (response: unknown) => void,
  ): boolean | undefined => {
    const msg = message as Partial<OcMessage> | null;
    if (msg?.type !== 'oc/calendar-request-snapshot' || sender?.tab) return undefined;

    if (!isAllowedCanvasPage(doc, win)) {
      const reply: SnapshotReply = { ok: false, reason: 'not-canvas' };
      sendResponse(reply);
      return undefined;
    }

    const bypassCache = msg.bypassCache === true;
    void getCalendarSettings()
      .then((settings) =>
        gatherCanvasSnapshot({ windowWeeks: settings.windowWeeks, bypassCache }),
      )
      .then(
        (snapshot): SnapshotReply => ({ ok: true, snapshot }),
        (): SnapshotReply => ({ ok: false, reason: 'fetch-failed' }),
      )
      .then(sendResponse);
    return true;
  };

  browser.runtime.onMessage.addListener(onMessage);

  const runAutoSync = async (): Promise<void> => {
    if (stopped || !isAllowedCanvasPage(doc, win)) return;
    try {
      const state = await getCalendarState();
      if (stopped || !state.connected) return;

      const userId = await getSelfId();
      if (stopped) return;

      const key = sourceKey(win.location.origin, userId);
      const lastSync = state.lastSyncBySource[key];
      if (lastSync && Date.now() - lastSync.at < SYNC_THROTTLE_MS) return;

      const settings = await getCalendarSettings();
      if (stopped) return;

      const snapshot = await gatherCanvasSnapshot({
        windowWeeks: settings.windowWeeks,
        bypassCache: false,
      });
      if (stopped) return;

      const msg: OcMessage = {
        type: 'oc/calendar-snapshot',
        snapshot,
        trigger: 'auto',
      };
      await browser.runtime.sendMessage(msg);
    } catch {
      // Any fetch or messaging failure aborts auto-sync without sending a snapshot.
    }
  };

  const scheduleRun = () => {
    if (stopped) return;
    cancelScheduled = scheduleDeferred(win, () => {
      cancelScheduled = null;
      void runAutoSync();
    });
  };

  if (doc.readyState === 'complete') {
    scheduleRun();
  } else {
    onLoad = () => {
      onLoad = null;
      scheduleRun();
    };
    win.addEventListener('load', onLoad, { once: true });
  }

  return () => {
    stopped = true;
    browser.runtime.onMessage.removeListener(onMessage);
    if (onLoad) {
      win.removeEventListener('load', onLoad);
      onLoad = null;
    }
    if (cancelScheduled) {
      cancelScheduled();
      cancelScheduled = null;
    }
  };
}
