import { invalidateCached } from '../../lib/canvas/cache';
import {
  getActiveCourses,
  getCalendarPlannerItems,
  getMissingSubmissions,
} from '../../lib/canvas/endpoints';
import type { ActiveCourse, UpcomingItem } from '../../lib/canvas/types';
import { setPlannerComplete } from '../../lib/canvas/write';
import {
  DEFAULT_TODO_SETTINGS,
  getTodoSettings,
  watchTodoSettings,
  type TodoSettings,
} from '../../lib/storage/todo-settings';
import { t } from '../../lib/strings';
import {
  buildTodoModel,
  computeTodoFetchWindow,
  type TodoItem,
  type TodoModel,
} from '../../lib/todo/model';

export type TodoStoreStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface TodoStoreState {
  status: TodoStoreStatus;
  model: TodoModel;
  courses: ReadonlyMap<string, ActiveCourse>;
  writeError: string | null;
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

export function createTodoStore(now: () => Date = () => new Date()): TodoStore {
  let disposed = false;
  let settings: TodoSettings = DEFAULT_TODO_SETTINGS;
  let status: TodoStoreStatus = 'idle';
  let writeError: string | null = null;
  let courses: Map<string, ActiveCourse> = new Map();
  let plannerItems: UpcomingItem[] = [];
  let canvasMissing: UpcomingItem[] = [];
  let fetchedLookbackDays = 0;
  let fetchedUpcomingDays = 0;
  let fetchedIncludeMissing = false;

  const checkedOverlay = new Map<string, boolean>();
  const overrideIds = new Map<string, string>();
  const toggleSeq = new Map<string, number>();
  const listeners = new Set<(state: TodoStoreState) => void>();

  let model: TodoModel = EMPTY_MODEL;
  let inFlight: Promise<void> | null = null;
  let loadSeq = 0;

  let snapshot: TodoStoreState = {
    status,
    model,
    courses,
    writeError,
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
    model =
      status === 'ready'
        ? buildTodoModel({
            plannerItems: applyOverrideIds(plannerItems),
            canvasMissing: applyOverrideIds(canvasMissing),
            settings,
            now: now(),
            checked: checkedOverlay,
          })
        : EMPTY_MODEL;
    snapshot = {
      status,
      model,
      courses,
      writeError,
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

      const { from, to } = computeTodoFetchWindow(now(), nextSettings);
      const fetchOpts = bypassCache ? { bypassCache: true } : undefined;

      const [coursesRes, plannerRes] = await Promise.all([
        getActiveCourses(fetchOpts),
        getCalendarPlannerItems(from, to, fetchOpts),
      ]);
      if (disposed || seq !== loadSeq) return;

      const courseIds = coursesRes.items.map((c) => c.courseId);
      const missingRes = nextSettings.includeCanvasMissing
        ? await getMissingSubmissions(courseIds, fetchOpts)
        : { items: [], complete: true };
      if (disposed || seq !== loadSeq) return;

      courses = new Map(coursesRes.items.map((c) => [c.courseId, c]));
      plannerItems = plannerRes.items;
      canvasMissing = missingRes.items;
      fetchedLookbackDays = nextSettings.lookbackDays;
      fetchedUpcomingDays = nextSettings.upcomingDays;
      fetchedIncludeMissing = nextSettings.includeCanvasMissing;
      if (bypassCache) {
        checkedOverlay.clear();
      }
      status = 'ready';
      rebuildAndNotify();
    } catch (err: unknown) {
      if (disposed || seq !== loadSeq) return;
      console.error('open-canvas: failed to load to-do items', err);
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

    const needsRefetch =
      next.lookbackDays > fetchedLookbackDays ||
      next.upcomingDays > fetchedUpcomingDays ||
      (next.includeCanvasMissing && !fetchedIncludeMissing);

    if (needsRefetch) {
      void refresh();
    } else {
      rebuildAndNotify();
    }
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
      await invalidateCached(['planner:', 'missing:']);
      return true;
    } catch (err: unknown) {
      if (disposed) return false;
      console.error('open-canvas: failed to update planner override', err);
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
