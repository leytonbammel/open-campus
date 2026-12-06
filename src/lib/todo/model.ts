import type { PlannableType, UpcomingItem } from '../canvas/types';
import type { TodoSettings } from '../storage/todo-settings';

export type TodoSection = 'missing' | 'upcoming';

export interface TodoItem {
  key: string;
  plannableType: PlannableType;
  id: string;
  assignmentId: string | null;
  courseId: string;
  title: string;
  dueAt: string;
  url: string;
  overrideId: string | null;
  section: TodoSection;
  checked: boolean;
}

export interface TodoModel {
  missing: TodoItem[];
  upcoming: TodoItem[];
}

export interface CourseTodoCounts {
  upcoming: number;
  missing: number;
}

export interface BuildTodoModelInput {
  plannerItems: readonly UpcomingItem[];
  canvasMissing: readonly UpcomingItem[];
  settings: Pick<TodoSettings, 'upcomingDays' | 'lookbackDays' | 'includeCanvasMissing'>;
  now: Date;
  checked?: ReadonlyMap<string, boolean>;
}

const ELIGIBLE_TYPES: ReadonlySet<PlannableType> = new Set([
  'assignment',
  'quiz',
  'discussion_topic',
]);

export function todoItemKey(
  item: Pick<UpcomingItem, 'plannableType' | 'id' | 'assignmentId'>,
): string {
  return item.assignmentId
    ? `assignment:${item.assignmentId}`
    : `${item.plannableType}:${item.id}`;
}

export function computeTodoFetchWindow(
  now: Date,
  settings: Pick<TodoSettings, 'upcomingDays' | 'lookbackDays'>,
): { from: Date; to: Date } {
  const from = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - settings.lookbackDays,
    0,
    0,
    0,
    0,
  );
  const to = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + settings.upcomingDays,
    23,
    59,
    59,
    999,
  );
  return { from, to };
}

function isGradedWork(item: UpcomingItem): boolean {
  return ELIGIBLE_TYPES.has(item.plannableType) && item.isGraded;
}

function itemIdentifiers(item: UpcomingItem): string[] {
  const ids = [`${item.plannableType}:${item.id}`];
  if (item.assignmentId) ids.push(`assignment:${item.assignmentId}`);
  return ids;
}

function isSeen(seen: ReadonlySet<string>, item: UpcomingItem): boolean {
  for (const id of itemIdentifiers(item)) {
    if (seen.has(id)) return true;
  }
  return false;
}

function markSeen(seen: Set<string>, item: UpcomingItem): void {
  for (const id of itemIdentifiers(item)) {
    seen.add(id);
  }
}

function toTodoItem(
  item: UpcomingItem,
  courseId: string,
  dueAt: string,
  section: TodoSection,
  checked?: ReadonlyMap<string, boolean>,
): TodoItem {
  const key = todoItemKey(item);
  return {
    key,
    plannableType: item.plannableType,
    id: item.id,
    assignmentId: item.assignmentId,
    courseId,
    title: item.title,
    dueAt,
    url: item.url,
    overrideId: item.overrideId,
    section,
    checked: checked?.get(key) === true,
  };
}

function compareEntries(
  a: { item: TodoItem; dueMs: number },
  b: { item: TodoItem; dueMs: number },
): number {
  if (a.dueMs !== b.dueMs) return a.dueMs - b.dueMs;
  const titleCmp = a.item.title.localeCompare(b.item.title, undefined, { sensitivity: 'base' });
  if (titleCmp !== 0) return titleCmp;
  return a.item.key.localeCompare(b.item.key);
}

export function buildTodoModel(input: BuildTodoModelInput): TodoModel {
  const { plannerItems, canvasMissing, settings, now, checked } = input;
  const nowMs = now.getTime();
  const { from, to } = computeTodoFetchWindow(now, settings);
  const lookbackStartMs = from.getTime();
  const upcomingEndMs = to.getTime();

  const seen = new Set<string>();
  const missingEntries: Array<{ item: TodoItem; dueMs: number }> = [];
  const upcomingEntries: Array<{ item: TodoItem; dueMs: number }> = [];

  for (const item of plannerItems) {
    if (!isGradedWork(item)) continue;
    if (isSeen(seen, item)) continue;
    // Record graded planner items even if completed so a stale missing_submissions copy
    // never resurrects already-submitted or completed work.
    markSeen(seen, item);

    if (item.completed || item.courseId === null || item.dueAt === null) continue;
    const dueMs = Date.parse(item.dueAt);
    if (!Number.isFinite(dueMs)) continue;

    if (dueMs < nowMs) {
      if (dueMs >= lookbackStartMs || item.missing) {
        missingEntries.push({
          item: toTodoItem(item, item.courseId, item.dueAt, 'missing', checked),
          dueMs,
        });
      }
    } else if (dueMs <= upcomingEndMs) {
      upcomingEntries.push({
        item: toTodoItem(item, item.courseId, item.dueAt, 'upcoming', checked),
        dueMs,
      });
    }
  }

  if (settings.includeCanvasMissing) {
    for (const item of canvasMissing) {
      if (!isGradedWork(item)) continue;
      if (isSeen(seen, item)) continue;
      markSeen(seen, item);

      if (item.completed || item.courseId === null || item.dueAt === null) continue;
      const dueMs = Date.parse(item.dueAt);
      if (!Number.isFinite(dueMs) || dueMs >= nowMs) continue;

      missingEntries.push({
        item: toTodoItem(item, item.courseId, item.dueAt, 'missing', checked),
        dueMs,
      });
    }
  }

  missingEntries.sort(compareEntries);
  upcomingEntries.sort(compareEntries);

  return {
    missing: missingEntries.map((e) => e.item),
    upcoming: upcomingEntries.map((e) => e.item),
  };
}

export function countsByCourse(model: TodoModel): Map<string, CourseTodoCounts> {
  const counts = new Map<string, CourseTodoCounts>();
  const bump = (courseId: string, field: 'upcoming' | 'missing') => {
    let entry = counts.get(courseId);
    if (!entry) {
      entry = { upcoming: 0, missing: 0 };
      counts.set(courseId, entry);
    }
    entry[field] += 1;
  };

  for (const item of model.missing) {
    if (!item.checked) bump(item.courseId, 'missing');
  }
  for (const item of model.upcoming) {
    if (!item.checked) bump(item.courseId, 'upcoming');
  }

  return counts;
}
