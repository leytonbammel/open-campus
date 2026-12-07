import { invalidateCached } from '../../lib/canvas/cache';
import {
  getActiveCourses,
  getCalendarPlannerItems,
  getCourseAnnouncements,
  getCoursesAssignments,
  getMissingSubmissions,
} from '../../lib/canvas/endpoints';
import type {
  ActiveCourse,
  CourseAnnouncement,
  CourseAssignment,
  UpcomingItem,
} from '../../lib/canvas/types';
import { setPlannerComplete } from '../../lib/canvas/write';
import {
  DEFAULT_TODO_SETTINGS,
  getTodoSettings,
  watchTodoSettings,
  type TodoSettings,
} from '../../lib/storage/todo-settings';
import { t } from '../../lib/strings';
import {
  buildAnnouncementsList,
  computeAnnouncementsWindow,
} from '../../lib/todo/announcements';
import { buildCompletedModel, type CompletedModel } from '../../lib/todo/completed';
import {
  buildTodoModel,
  type TodoItem,
  type TodoModel,
} from '../../lib/todo/model';
import { buildCourseProgress, type CourseProgress } from '../../lib/todo/progress';
import { resolveSidebarWindow } from '../../lib/todo/window';
import { mergeKnownCoursesFromActive } from '../cards/known-courses';

export type TodoStoreStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface TodoStoreState {
  status: TodoStoreStatus;
  model: TodoModel;
  courses: ReadonlyMap<string, ActiveCourse>;
  writeError: string | null;
  announcementsStatus: TodoStoreStatus;
  announcements: CourseAnnouncement[];
  assignmentsStatus: TodoStoreStatus;
  completed: CompletedModel;
  progress: CourseProgress[];
}

export interface TodoStore {
  getState(): TodoStoreState;
  subscribe(listener: (state: TodoStoreState) => void): () => void;
  ensureLoaded(): Promise<void>;
  refresh(options?: { bypassCache?: boolean }): Promise<void>;
  toggle(key: string, checked: boolean): Promise<boolean>;
  dispose(): void;
}

const EMPTY_MODEL: TodoModel = { missing: [], upcoming: [] };
const EMPTY_COMPLETED: CompletedModel = { graded: [], ungraded: [], combined: [] };

function currentOrigin(): string {
  try {
    const origin = globalThis.location?.origin ?? '';
    return origin && origin !== 'null' ? origin : '';
  } catch {
    return '';
  }
}

export function createTodoStore(now: () => Date = () => new Date()): TodoStore {
  let disposed = false;
  let settings: TodoSettings = DEFAULT_TODO_SETTINGS;
  let status: TodoStoreStatus = 'idle';
  let writeError: string | null = null;
  let courses: Map<string, ActiveCourse> = new Map();
  let plannerItems: UpcomingItem[] = [];
  let canvasMissing: UpcomingItem[] = [];
  let fetchedPastDays = -1;
  let fetchedNextDays = -1;
  let fetchedIncludeMissing = false;

  let announcementsStatus: TodoStoreStatus = 'idle';
  let rawAnnouncements: CourseAnnouncement[] = [];
  let fetchedAnnouncementsDays = -1;
  let announcementsSeq = 0;

  let assignmentsStatus: TodoStoreStatus = 'idle';
  let courseAssignments: Map<string, CourseAssignment[]> = new Map();
  let assignmentsLoaded = false;
  let assignmentsSeq = 0;

  const checkedOverlay = new Map<string, boolean>();
  const overrideIds = new Map<string, string>();
  const toggleSeq = new Map<string, number>();
  const listeners = new Set<(state: TodoStoreState) => void>();

  let model: TodoModel = EMPTY_MODEL;
  let announcements: CourseAnnouncement[] = [];
  let completed: CompletedModel = EMPTY_COMPLETED;
  let progress: CourseProgress[] = [];
  let inFlight: Promise<void> | null = null;
  let loadSeq = 0;

  let snapshot: TodoStoreState = {
    status,
    model,
    courses,
    writeError,
    announcementsStatus,
    announcements,
    assignmentsStatus,
    completed,
    progress,
  };

  function applyOverrideIds(items: readonly UpcomingItem[]): UpcomingItem[] {
    if (overrideIds.size === 0) return items as UpcomingItem[];
    return items.map((item) => {
      const key = item.assignmentId
        ? `assignment:${item.assignmentId}`
        : `${item.plannableType}:${item.id}`;
      const saved = overrideIds.get(key);
      return saved && saved !== item.overrideId ? { ...item, overrideId: saved } : item;
    });
  }

  function rebuildAndNotify(): void {
    const currentNow = now();
    const origin = currentOrigin();
    const hydratedPlanner = applyOverrideIds(plannerItems);

    model =
      status === 'ready'
        ? buildTodoModel({
            plannerItems: hydratedPlanner,
            canvasMissing: applyOverrideIds(canvasMissing),
            settings,
            now: currentNow,
            checked: checkedOverlay,
          })
        : EMPTY_MODEL;

    announcements =
      announcementsStatus === 'ready'
        ? buildAnnouncementsList({
            announcements: rawAnnouncements,
            origin,
            disabledCourseKeys: settings.disabledAnnouncementCourses,
            progressTimeframe: settings.progressTimeframe,
            lookbackDays: settings.lookbackDays,
            upcomingDays: settings.upcomingDays,
            now: currentNow,
          })
        : [];

    completed =
      assignmentsStatus === 'ready'
        ? buildCompletedModel({
            courseAssignments,
            plannerItems: hydratedPlanner,
            checked: checkedOverlay,
            settings,
            now: currentNow,
          })
        : EMPTY_COMPLETED;

    progress =
      assignmentsStatus === 'ready'
        ? buildCourseProgress({
            courses,
            courseAssignments,
            plannerItems: hydratedPlanner,
            checked: checkedOverlay,
            origin,
            settings,
            now: currentNow,
          })
        : [];

    snapshot = {
      status,
      model,
      courses,
      writeError,
      announcementsStatus,
      announcements,
      assignmentsStatus,
      completed,
      progress,
    };
    for (const listener of Array.from(listeners)) {
      listener(snapshot);
    }
  }

  function findItemByKey(key: string): TodoItem | undefined {
    return (
      model.missing.find((item) => item.key === key) ??
      model.upcoming.find((item) => item.key === key)
    );
  }

  async function loadAnnouncements(
    courseIds: readonly string[],
    targetDays: number,
    bypassCache: boolean,
  ): Promise<void> {
    if (disposed) return;
    const seq = ++announcementsSeq;
    const hadReady = announcementsStatus === 'ready';
    if (!hadReady) {
      announcementsStatus = 'loading';
      rebuildAndNotify();
    }
    try {
      const { from, to } = computeAnnouncementsWindow(now(), targetDays);
      const fetchOpts = bypassCache ? { bypassCache: true } : undefined;
      const res = await getCourseAnnouncements(courseIds, from, to, fetchOpts);
      if (disposed || seq !== announcementsSeq) return;
      rawAnnouncements = res.items;
      fetchedAnnouncementsDays = targetDays;
      announcementsStatus = 'ready';
      rebuildAndNotify();
    } catch (err: unknown) {
      if (disposed || seq !== announcementsSeq) return;
      console.error('open-campus: failed to load announcements', err);
      if (!hadReady) {
        announcementsStatus = 'error';
      }
      rebuildAndNotify();
    }
  }

  async function loadCourseAssignments(
    courseIds: readonly string[],
    bypassCache: boolean,
  ): Promise<void> {
    if (disposed) return;
    const seq = ++assignmentsSeq;
    const hadReady = assignmentsStatus === 'ready';
    if (!hadReady) {
      assignmentsStatus = 'loading';
      rebuildAndNotify();
    }
    try {
      const fetchOpts = bypassCache ? { bypassCache: true } : undefined;
      const map = await getCoursesAssignments(courseIds, fetchOpts);
      if (disposed || seq !== assignmentsSeq) return;
      courseAssignments = map;
      assignmentsLoaded = true;
      assignmentsStatus = 'ready';
      rebuildAndNotify();
    } catch (err: unknown) {
      if (disposed || seq !== assignmentsSeq) return;
      console.error('open-campus: failed to load course assignments', err);
      if (!hadReady) {
        assignmentsStatus = 'error';
      }
      rebuildAndNotify();
    }
  }

  async function runLoad(bypassCache: boolean): Promise<void> {
    if (disposed) return;
    const seq = ++loadSeq;
    const hadReady = status === 'ready';
    if (!hadReady) {
      status = 'loading';
    }
    if (bypassCache) {
      writeError = null;
    }
    rebuildAndNotify();

    try {
      const nextSettings = await getTodoSettings();
      if (disposed || seq !== loadSeq) return;
      settings = nextSettings;

      const win = resolveSidebarWindow(now(), nextSettings);
      const fetchOpts = bypassCache ? { bypassCache: true } : undefined;

      const [coursesRes, plannerRes] = await Promise.all([
        getActiveCourses(fetchOpts),
        getCalendarPlannerItems(win.from, win.to, fetchOpts),
      ]);
      if (disposed || seq !== loadSeq) return;

      const courseIds = coursesRes.items.map((c) => c.courseId);
      const origin = currentOrigin();
      if (origin && coursesRes.items.length > 0) {
        void mergeKnownCoursesFromActive(origin, coursesRes.items);
      }

      // Kick off secondary data fetches in parallel without blocking core To-do readiness.
      if (nextSettings.showAnnouncementsTab) {
        void loadAnnouncements(courseIds, win.pastDays, bypassCache);
      }
      if (nextSettings.showCompletedTab || nextSettings.showProgressBars) {
        void loadCourseAssignments(courseIds, bypassCache);
      }

      const missingRes = nextSettings.includeCanvasMissing
        ? await getMissingSubmissions(courseIds, fetchOpts)
        : { items: [], complete: true };
      if (disposed || seq !== loadSeq) return;

      courses = new Map(coursesRes.items.map((c) => [c.courseId, c]));
      plannerItems = plannerRes.items;
      canvasMissing = missingRes.items;
      fetchedPastDays = win.pastDays;
      fetchedNextDays = win.nextDays;
      fetchedIncludeMissing = nextSettings.includeCanvasMissing;
      if (bypassCache) {
        checkedOverlay.clear();
      }
      status = 'ready';
      rebuildAndNotify();
    } catch (err: unknown) {
      if (disposed || seq !== loadSeq) return;
      console.error('open-campus: failed to load to-do items', err);
      if (!hadReady) {
        status = 'error';
      }
      rebuildAndNotify();
    }
  }

  const stopWatch = watchTodoSettings((next) => {
    if (disposed) return;
    settings = next;
    if (status !== 'ready') return;

    const nextWin = resolveSidebarWindow(now(), next);
    const needsCoreRefetch =
      nextWin.pastDays > fetchedPastDays ||
      nextWin.nextDays > fetchedNextDays ||
      (next.includeCanvasMissing && !fetchedIncludeMissing);

    if (needsCoreRefetch) {
      void refresh();
      return;
    }

    const courseIds = Array.from(courses.keys());
    if (
      next.showAnnouncementsTab &&
      (announcementsStatus === 'idle' ||
        announcementsStatus === 'error' ||
        nextWin.pastDays > fetchedAnnouncementsDays)
    ) {
      void loadAnnouncements(courseIds, nextWin.pastDays, false);
    }
    if ((next.showCompletedTab || next.showProgressBars) && !assignmentsLoaded) {
      void loadCourseAssignments(courseIds, false);
    }

    rebuildAndNotify();
  });

  async function ensureLoaded(): Promise<void> {
    if (disposed || status === 'ready') return;
    if (inFlight) return inFlight;
    const p = runLoad(false).finally(() => {
      if (inFlight === p) inFlight = null;
    });
    inFlight = p;
    return p;
  }

  async function refresh(options?: { bypassCache?: boolean }): Promise<void> {
    if (disposed) return;
    const p = runLoad(options?.bypassCache === true).finally(() => {
      if (inFlight === p) inFlight = null;
    });
    inFlight = p;
    return p;
  }

  async function toggle(key: string, checked: boolean): Promise<boolean> {
    if (disposed || status !== 'ready') return false;
    const item = findItemByKey(key);
    if (!item) return false;

    const seq = (toggleSeq.get(key) ?? 0) + 1;
    toggleSeq.set(key, seq);

    const prevChecked = checkedOverlay.get(key);
    checkedOverlay.set(key, checked);
    writeError = null;
    rebuildAndNotify();

    try {
      const overrideId = overrideIds.get(key) ?? item.overrideId;
      const result = await setPlannerComplete(
        {
          plannableType: item.plannableType,
          id: item.id,
          overrideId,
        },
        checked,
      );
      if (disposed) return true;
      overrideIds.set(key, result.overrideId);
      rebuildAndNotify();
      await invalidateCached(['planner:', 'missing:', 'course_assignments:']);
      return true;
    } catch (err: unknown) {
      if (disposed) return false;
      console.error('open-campus: failed to update planner override', err);
      if (toggleSeq.get(key) === seq) {
        if (prevChecked === undefined) {
          checkedOverlay.delete(key);
        } else {
          checkedOverlay.set(key, prevChecked);
        }
      }
      writeError = t.todo.writeError;
      rebuildAndNotify();
      return false;
    }
  }

  return {
    getState: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    ensureLoaded,
    refresh,
    toggle,
    dispose() {
      if (disposed) return;
      disposed = true;
      stopWatch();
      listeners.clear();
    },
  };
}

let sharedStore: TodoStore | null = null;

export function getTodoStore(): TodoStore {
  sharedStore ??= createTodoStore();
  return sharedStore;
}

export function resetTodoStoreForTest(): void {
  if (sharedStore) {
    sharedStore.dispose();
    sharedStore = null;
  }
}
