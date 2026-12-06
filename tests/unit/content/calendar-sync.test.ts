import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { gatherCanvasSnapshot, startCalendarSync } from '../../../src/content/calendar-sync';
import { SYNC_THROTTLE_MS } from '../../../src/lib/calendar/config';
import { computeSyncWindow } from '../../../src/lib/calendar/mapper';
import * as endpoints from '../../../src/lib/canvas/endpoints';
import * as selfModule from '../../../src/lib/canvas/self';
import type { ActiveCourse, UpcomingItem } from '../../../src/lib/canvas/types';
import type { SnapshotReply } from '../../../src/lib/messages';
import {
  DEFAULT_CALENDAR_SETTINGS,
  DEFAULT_CALENDAR_STATE,
  sourceKey,
  updateCalendarSettings,
  updateCalendarState,
} from '../../../src/lib/storage/calendar-store';

const ORIGIN = 'https://school.instructure.com';

interface HappyDomWindow {
  happyDOM?: {
    setURL: (url: string) => void;
  };
}

let stops: Array<() => void> = [];

function track(stop: () => void): () => void {
  stops.push(stop);
  return stop;
}

function setCanvasDom(isCanvas = true): void {
  document.body.innerHTML = isCanvas ? '<div id="application" class="ic-app"></div>' : '<div>Other</div>';
}

function setUrl(path = '/'): void {
  (window as unknown as HappyDomWindow).happyDOM?.setURL(`${ORIGIN}${path}`);
}

function makeCourse(overrides: Partial<ActiveCourse> = {}): ActiveCourse {
  return {
    courseId: '101',
    name: 'Biology 101',
    courseCode: 'BIO 101',
    ...overrides,
  };
}

function makeItem(overrides: Partial<UpcomingItem> = {}): UpcomingItem {
  return {
    id: '501',
    plannableType: 'assignment',
    courseId: '101',
    assignmentId: null,
    overrideId: null,
    markedComplete: false,
    title: 'Lab Report',
    dueAt: '2026-12-10T23:59:00Z',
    startAt: null,
    endAt: null,
    allDay: false,
    location: null,
    isGraded: true,
    completed: false,
    url: `${ORIGIN}/courses/101/assignments/501`,
    done: false,
    missing: false,
    ...overrides,
  };
}

async function flushAsync(): Promise<void> {
  await new Promise<void>((r) => setTimeout(r, 0));
  await new Promise<void>((r) => setTimeout(r, 0));
  await new Promise<void>((r) => setTimeout(r, 0));
}

async function sendSnapshotRequest(bypassCache: boolean): Promise<SnapshotReply> {
  return new Promise<SnapshotReply>((resolve) => {
    void fakeBrowser.runtime.onMessage.trigger(
      { type: 'oc/calendar-request-snapshot', bypassCache },
      {},
      (reply: unknown) => resolve(reply as SnapshotReply),
    );
  });
}

beforeEach(async () => {
  fakeBrowser.reset();
  stops = [];
  vi.restoreAllMocks();
  setUrl('/');
  setCanvasDom(true);
  await updateCalendarSettings(DEFAULT_CALENDAR_SETTINGS);
  await updateCalendarState(DEFAULT_CALENDAR_STATE);
});

afterEach(() => {
  for (const stop of stops) stop();
  stops = [];
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('gatherCanvasSnapshot', () => {
  test('gatherCanvasSnapshot sets complete:true only when both fetches are complete AND both courses and items are non-empty', async () => {
    const now = new Date('2026-12-05T15:00:00Z');
    const expectedWindow = computeSyncWindow(now, 4);
    const course = makeCourse();
    const item = makeItem();

    vi.spyOn(selfModule, 'getSelfId').mockResolvedValue('42');
    const getCourses = vi
      .spyOn(endpoints, 'getActiveCourses')
      .mockResolvedValue({ items: [course], complete: true });
    const getPlanner = vi
      .spyOn(endpoints, 'getCalendarPlannerItems')
      .mockResolvedValue({ items: [item], complete: true });

    const completeSnap = await gatherCanvasSnapshot({ windowWeeks: 4, bypassCache: true, now });

    expect(getCourses).toHaveBeenCalledWith({ bypassCache: true });
    expect(getPlanner).toHaveBeenCalledWith(expectedWindow.start, expectedWindow.end, {
      bypassCache: true,
    });
    expect(completeSnap).toEqual({
      origin: ORIGIN,
      userId: '42',
      fetchedAt: now.getTime(),
      windowStartIso: expectedWindow.start.toISOString(),
      windowEndIso: expectedWindow.end.toISOString(),
      complete: true,
      courses: [course],
      items: [item],
    });

    // courses.complete === false -> complete: false
    getCourses.mockResolvedValueOnce({ items: [course], complete: false });
    getPlanner.mockResolvedValueOnce({ items: [item], complete: true });
    expect((await gatherCanvasSnapshot({ windowWeeks: 4, bypassCache: false, now })).complete).toBe(false);

    // planner.complete === false -> complete: false
    getCourses.mockResolvedValueOnce({ items: [course], complete: true });
    getPlanner.mockResolvedValueOnce({ items: [item], complete: false });
    expect((await gatherCanvasSnapshot({ windowWeeks: 4, bypassCache: false, now })).complete).toBe(false);

    // corrupted cache: courses.complete === undefined -> complete: false
    getCourses.mockResolvedValueOnce({ items: [course], complete: undefined as unknown as boolean });
    getPlanner.mockResolvedValueOnce({ items: [item], complete: true });
    expect((await gatherCanvasSnapshot({ windowWeeks: 4, bypassCache: false, now })).complete).toBe(false);

    // corrupted cache: planner.complete === undefined -> complete: false
    getCourses.mockResolvedValueOnce({ items: [course], complete: true });
    getPlanner.mockResolvedValueOnce({ items: [item], complete: undefined as unknown as boolean });
    expect((await gatherCanvasSnapshot({ windowWeeks: 4, bypassCache: false, now })).complete).toBe(false);

    // empty courses -> complete: false
    getCourses.mockResolvedValueOnce({ items: [], complete: true });
    getPlanner.mockResolvedValueOnce({ items: [item], complete: true });
    expect((await gatherCanvasSnapshot({ windowWeeks: 4, bypassCache: false, now })).complete).toBe(false);

    // empty planner items -> complete: false
    getCourses.mockResolvedValueOnce({ items: [course], complete: true });
    getPlanner.mockResolvedValueOnce({ items: [], complete: true });
    expect((await gatherCanvasSnapshot({ windowWeeks: 4, bypassCache: false, now })).complete).toBe(false);
  });

  test('deduplicates snapshot items by (plannableType, id) while keeping distinct types with the same id', async () => {
    vi.spyOn(selfModule, 'getSelfId').mockResolvedValue('42');
    vi.spyOn(endpoints, 'getActiveCourses').mockResolvedValue({
      items: [makeCourse({ courseId: '101' }), makeCourse({ courseId: '101' })],
      complete: true,
    });
    const assignmentFirst = makeItem({ id: '10', plannableType: 'assignment', title: 'HW 1' });
    const assignmentDup = makeItem({ id: '10', plannableType: 'assignment', title: 'HW 1 dup' });
    const quizSameId = makeItem({ id: '10', plannableType: 'quiz', title: 'Quiz 1' });
    vi.spyOn(endpoints, 'getCalendarPlannerItems').mockResolvedValue({
      items: [assignmentFirst, assignmentDup, quizSameId],
      complete: true,
    });

    const snapshot = await gatherCanvasSnapshot({ windowWeeks: 4, bypassCache: false });

    expect(snapshot.courses).toHaveLength(1);
    expect(snapshot.items).toEqual([assignmentFirst, quizSameId]);
    expect(snapshot.complete).toBe(true);
  });

  test('rejects when any Canvas fetch throws', async () => {
    vi.spyOn(selfModule, 'getSelfId').mockRejectedValueOnce(new Error('self failed'));
    vi.spyOn(endpoints, 'getActiveCourses').mockResolvedValue({ items: [makeCourse()], complete: true });
    vi.spyOn(endpoints, 'getCalendarPlannerItems').mockResolvedValue({ items: [makeItem()], complete: true });

    await expect(gatherCanvasSnapshot({ windowWeeks: 4, bypassCache: false })).rejects.toThrow('self failed');

    vi.spyOn(selfModule, 'getSelfId').mockResolvedValue('42');
    vi.spyOn(endpoints, 'getActiveCourses').mockRejectedValueOnce(new Error('courses failed'));
    await expect(gatherCanvasSnapshot({ windowWeeks: 4, bypassCache: false })).rejects.toThrow('courses failed');

    vi.spyOn(endpoints, 'getCalendarPlannerItems').mockRejectedValueOnce(new Error('planner failed'));
    await expect(gatherCanvasSnapshot({ windowWeeks: 4, bypassCache: false })).rejects.toThrow('planner failed');
  });
});

describe('startCalendarSync', () => {
  test('never sends oc/calendar-snapshot when any Canvas fetch throws', async () => {
    await updateCalendarState({ connected: true, status: 'idle' });
    const sendSpy = vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);

    vi.spyOn(selfModule, 'getSelfId').mockResolvedValue('42');
    vi.spyOn(endpoints, 'getActiveCourses').mockResolvedValue({ items: [makeCourse()], complete: true });
    vi.spyOn(endpoints, 'getCalendarPlannerItems').mockRejectedValueOnce(new Error('planner boom'));

    track(startCalendarSync(document, window));
    await flushAsync();
    expect(sendSpy).not.toHaveBeenCalled();

    // Also test getActiveCourses throwing
    vi.spyOn(endpoints, 'getActiveCourses').mockRejectedValueOnce(new Error('courses boom'));
    vi.spyOn(endpoints, 'getCalendarPlannerItems').mockResolvedValue({ items: [makeItem()], complete: true });
    track(startCalendarSync(document, window));
    await flushAsync();
    expect(sendSpy).not.toHaveBeenCalled();

    // Also test getSelfId throwing
    vi.spyOn(selfModule, 'getSelfId').mockRejectedValueOnce(new Error('self boom'));
    track(startCalendarSync(document, window));
    await flushAsync();
    expect(sendSpy).not.toHaveBeenCalled();
  });

  test('auto-syncs after page load when connected and last sync for origin|userId is older than 30 min', async () => {
    const staleAt = Date.now() - SYNC_THROTTLE_MS - 60_000;
    await updateCalendarState({
      connected: true,
      status: 'idle',
      lastSyncBySource: {
        [sourceKey(ORIGIN, '42')]: { at: staleAt, eventCount: 3 },
      },
    });
    await updateCalendarSettings({ windowWeeks: 6 });

    vi.spyOn(selfModule, 'getSelfId').mockResolvedValue('42');
    const getCourses = vi
      .spyOn(endpoints, 'getActiveCourses')
      .mockResolvedValue({ items: [makeCourse()], complete: true });
    const getPlanner = vi
      .spyOn(endpoints, 'getCalendarPlannerItems')
      .mockResolvedValue({ items: [makeItem()], complete: true });
    const sendSpy = vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);

    track(startCalendarSync(document, window));
    await flushAsync();

    expect(getCourses).toHaveBeenCalledWith({ bypassCache: false });
    expect(getPlanner).toHaveBeenCalledWith(expect.any(Date), expect.any(Date), { bypassCache: false });
    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(sendSpy).toHaveBeenCalledWith({
      type: 'oc/calendar-snapshot',
      trigger: 'auto',
      snapshot: expect.objectContaining({
        origin: ORIGIN,
        userId: '42',
        complete: true,
        courses: [makeCourse()],
        items: [makeItem()],
      }),
    });
  });

  test('skips auto-sync when disconnected or last sync for origin|userId is within 30 min', async () => {
    vi.spyOn(selfModule, 'getSelfId').mockResolvedValue('42');
    const getCourses = vi
      .spyOn(endpoints, 'getActiveCourses')
      .mockResolvedValue({ items: [makeCourse()], complete: true });
    const getPlanner = vi
      .spyOn(endpoints, 'getCalendarPlannerItems')
      .mockResolvedValue({ items: [makeItem()], complete: true });
    const sendSpy = vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);

    // Case 1: disconnected
    await updateCalendarState({ connected: false, status: 'disconnected' });
    track(startCalendarSync(document, window));
    await flushAsync();
    expect(sendSpy).not.toHaveBeenCalled();
    expect(getCourses).not.toHaveBeenCalled();
    expect(getPlanner).not.toHaveBeenCalled();

    // Case 2: connected, but synced 10 minutes ago for this origin|userId
    await updateCalendarState({
      connected: true,
      status: 'idle',
      lastSyncBySource: {
        [sourceKey(ORIGIN, '42')]: { at: Date.now() - 10 * 60 * 1000, eventCount: 5 },
      },
    });
    track(startCalendarSync(document, window));
    await flushAsync();
    expect(sendSpy).not.toHaveBeenCalled();
    expect(getCourses).not.toHaveBeenCalled();
    expect(getPlanner).not.toHaveBeenCalled();

    // Case 3: connected, another user on same origin synced 1 minute ago -> current user still syncs
    await updateCalendarState({
      connected: true,
      status: 'idle',
      lastSyncBySource: {
        [sourceKey(ORIGIN, '99')]: { at: Date.now() - 60 * 1000, eventCount: 5 },
      },
    });
    track(startCalendarSync(document, window));
    await flushAsync();
    expect(sendSpy).toHaveBeenCalledTimes(1);
  });

  test('skips auto-sync on non-Canvas docs, quiz-taking pages, and LockDown Browser', async () => {
    await updateCalendarState({ connected: true, status: 'idle' });
    const getSelf = vi.spyOn(selfModule, 'getSelfId').mockResolvedValue('42');
    const sendSpy = vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);

    // Non-Canvas document
    setCanvasDom(false);
    track(startCalendarSync(document, window));
    await flushAsync();
    expect(getSelf).not.toHaveBeenCalled();
    expect(sendSpy).not.toHaveBeenCalled();

    // Quiz-taking URL
    setCanvasDom(true);
    setUrl('/courses/101/quizzes/77/take');
    track(startCalendarSync(document, window));
    await flushAsync();
    expect(getSelf).not.toHaveBeenCalled();
    expect(sendSpy).not.toHaveBeenCalled();

    // LockDown Browser
    setUrl('/');
    const fakeWin = Object.create(window, {
      navigator: { value: { userAgent: 'Mozilla/5.0 Respondus LockDown Browser' } },
      location: { value: window.location },
      setTimeout: { value: window.setTimeout.bind(window) },
      clearTimeout: { value: window.clearTimeout.bind(window) },
      addEventListener: { value: window.addEventListener.bind(window) },
      removeEventListener: { value: window.removeEventListener.bind(window) },
    }) as Window;
    track(startCalendarSync(document, fakeWin));
    await flushAsync();
    expect(getSelf).not.toHaveBeenCalled();
    expect(sendSpy).not.toHaveBeenCalled();
  });

  test('waits for window load event before auto-syncing when document is not yet complete', async () => {
    await updateCalendarState({ connected: true, status: 'idle' });
    vi.spyOn(selfModule, 'getSelfId').mockResolvedValue('42');
    vi.spyOn(endpoints, 'getActiveCourses').mockResolvedValue({ items: [makeCourse()], complete: true });
    vi.spyOn(endpoints, 'getCalendarPlannerItems').mockResolvedValue({ items: [makeItem()], complete: true });
    const sendSpy = vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);

    const readyStateSpy = vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive');
    try {
      track(startCalendarSync(document, window));
      await flushAsync();
      expect(sendSpy).not.toHaveBeenCalled();

      window.dispatchEvent(new Event('load'));
      await flushAsync();
      expect(sendSpy).toHaveBeenCalledTimes(1);
    } finally {
      readyStateSpy.mockRestore();
    }
  });

  test('a snapshot request that arrives while the page is loading is answered after the load event', async () => {
    vi.spyOn(selfModule, 'getSelfId').mockResolvedValue('42');
    const getCourses = vi
      .spyOn(endpoints, 'getActiveCourses')
      .mockResolvedValue({ items: [makeCourse()], complete: true });
    vi.spyOn(endpoints, 'getCalendarPlannerItems').mockResolvedValue({ items: [makeItem()], complete: true });
    // At document_start the body isn't parsed yet, so the page doesn't look like Canvas.
    setCanvasDom(false);
    const readyStateSpy = vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    try {
      track(startCalendarSync(document, window));
      let reply: SnapshotReply | null = null;
      void sendSnapshotRequest(false).then((r) => {
        reply = r;
      });
      await flushAsync();
      expect(reply).toBeNull();
      expect(getCourses).not.toHaveBeenCalled();

      setCanvasDom(true);
      readyStateSpy.mockReturnValue('complete');
      window.dispatchEvent(new Event('load'));
      await flushAsync();
      expect(reply).toMatchObject({ ok: true, snapshot: { origin: ORIGIN, userId: '42' } });
      expect(getCourses).toHaveBeenCalledWith({ bypassCache: false });
    } finally {
      readyStateSpy.mockRestore();
    }
  });

  test('a snapshot request gives up with "not-canvas" when the page does not load in time', async () => {
    const getSelf = vi.spyOn(selfModule, 'getSelfId').mockResolvedValue('42');
    const timers: Array<{ cb: () => void; ms: number }> = [];
    const fakeWin = Object.create(window, {
      navigator: { value: window.navigator },
      location: { value: window.location },
      setTimeout: {
        value: (cb: () => void, ms: number) => {
          timers.push({ cb, ms });
          return timers.length;
        },
      },
      clearTimeout: { value: () => {} },
      addEventListener: { value: () => {} },
      removeEventListener: { value: () => {} },
    }) as Window;
    const readyStateSpy = vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive');
    try {
      track(startCalendarSync(document, fakeWin));
      const replied = sendSnapshotRequest(true);
      await flushAsync();
      const wait = timers.find((t) => t.ms === 15_000);
      expect(wait).toBeDefined();
      wait!.cb();
      await expect(replied).resolves.toEqual({ ok: false, reason: 'not-canvas' });
      expect(getSelf).not.toHaveBeenCalled();
    } finally {
      readyStateSpy.mockRestore();
    }
  });

  test('replies to oc/calendar-request-snapshot with { ok: true, snapshot } using bypassCache on Canvas docs, and { ok: false, reason: "not-canvas" | "fetch-failed" } otherwise', async () => {
    vi.spyOn(selfModule, 'getSelfId').mockResolvedValue('42');
    const getCourses = vi
      .spyOn(endpoints, 'getActiveCourses')
      .mockResolvedValue({ items: [makeCourse()], complete: true });
    const getPlanner = vi
      .spyOn(endpoints, 'getCalendarPlannerItems')
      .mockResolvedValue({ items: [makeItem()], complete: true });

    const stop = track(startCalendarSync(document, window));

    // 1. Canvas doc with bypassCache: true -> { ok: true, snapshot }
    const okReply = await sendSnapshotRequest(true);
    expect(okReply.ok).toBe(true);
    if (okReply.ok) {
      expect(okReply.snapshot.origin).toBe(ORIGIN);
      expect(okReply.snapshot.userId).toBe('42');
      expect(okReply.snapshot.complete).toBe(true);
    }
    expect(getCourses).toHaveBeenCalledWith({ bypassCache: true });
    expect(getPlanner).toHaveBeenCalledWith(expect.any(Date), expect.any(Date), { bypassCache: true });

    // 2. Fetch throws -> { ok: false, reason: 'fetch-failed' }
    getPlanner.mockRejectedValueOnce(new Error('network error'));
    const failReply = await sendSnapshotRequest(true);
    expect(failReply).toEqual({ ok: false, reason: 'fetch-failed' });

    // 3. Non-Canvas doc -> { ok: false, reason: 'not-canvas' }
    setCanvasDom(false);
    const notCanvasReply = await sendSnapshotRequest(true);
    expect(notCanvasReply).toEqual({ ok: false, reason: 'not-canvas' });

    // 4. Quiz-taking URL -> { ok: false, reason: 'not-canvas' }
    setCanvasDom(true);
    setUrl('/courses/101/quizzes/5/take');
    const quizReply = await sendSnapshotRequest(true);
    expect(quizReply).toEqual({ ok: false, reason: 'not-canvas' });

    stop();
  });
});
