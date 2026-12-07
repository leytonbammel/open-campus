import type { CourseAssignment, UpcomingItem } from '../canvas/types';
import type { CompletedSortDirection, ProgressTimeframe, TodoSettings } from '../storage/todo-settings';
import { todoItemKey } from './model';
import { resolveSidebarWindow } from './window';

export type CompletedStatus = 'graded' | 'ungraded';

export interface CompletedItem {
  key: string;
  courseId: string;
  title: string;
  url: string;
  status: CompletedStatus;
  finishedAt: string;
  score: number | null;
  pointsPossible: number | null;
  grade: string | null;
  excused: boolean;
}

export interface CompletedModel {
  graded: CompletedItem[];
  ungraded: CompletedItem[];
  combined: CompletedItem[];
}

export interface BuildCompletedInput {
  courseAssignments: ReadonlyMap<string, readonly CourseAssignment[]>;
  plannerItems: readonly UpcomingItem[];
  checked?: ReadonlyMap<string, boolean>;
  settings: Pick<TodoSettings, 'completedSortDirection'> & {
    completedDays?: number;
    progressTimeframe?: ProgressTimeframe;
    lookbackDays?: number;
    upcomingDays?: number;
  };
  now: Date;
}

function startOfLocalDayMinus(now: Date, days: number): number {
  return new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - days,
    0,
    0,
    0,
    0,
  ).getTime();
}

function roundOneDecimal(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function formatCompletedScore(
  item: Pick<CompletedItem, 'score' | 'pointsPossible' | 'grade' | 'excused'>,
): string | null {
  if (item.excused) return 'Excused';
  if (item.score !== null && Number.isFinite(item.score)) {
    const scoreStr = roundOneDecimal(item.score);
    if (item.pointsPossible !== null && Number.isFinite(item.pointsPossible) && item.pointsPossible > 0) {
      const possibleStr = roundOneDecimal(item.pointsPossible);
      const pctStr = roundOneDecimal((item.score / item.pointsPossible) * 100);
      return `${scoreStr}/${possibleStr} · ${pctStr}%`;
    }
    return `${scoreStr} pts`;
  }
  if (item.grade !== null && item.grade.trim().length > 0) {
    return item.grade.trim();
  }
  return null;
}

function assignmentKeys(a: CourseAssignment): string[] {
  const keys = [`assignment:${a.id}`];
  const secondary = `${a.plannableType}:${a.plannableId}`;
  if (secondary !== keys[0]) keys.push(secondary);
  return keys;
}

function compareEntries(
  a: { item: CompletedItem; finishedMs: number },
  b: { item: CompletedItem; finishedMs: number },
  direction: CompletedSortDirection,
): number {
  if (a.finishedMs !== b.finishedMs) {
    return direction === 'asc' ? a.finishedMs - b.finishedMs : b.finishedMs - a.finishedMs;
  }
  const titleCmp = a.item.title.localeCompare(b.item.title, undefined, { sensitivity: 'base' });
  if (titleCmp !== 0) return titleCmp;
  return a.item.key.localeCompare(b.item.key);
}

export function buildCompletedModel(input: BuildCompletedInput): CompletedModel {
  const { courseAssignments, plannerItems, checked, settings, now } = input;
  let sinceMs: number;
  if (settings.progressTimeframe !== undefined) {
    const win = resolveSidebarWindow(now, {
      progressTimeframe: settings.progressTimeframe,
      lookbackDays: settings.lookbackDays ?? settings.completedDays ?? 14,
      upcomingDays: settings.upcomingDays ?? 14,
    });
    sinceMs = win.isSemester ? Number.NEGATIVE_INFINITY : win.from.getTime();
  } else {
    sinceMs = startOfLocalDayMinus(now, settings.completedDays ?? settings.lookbackDays ?? 14);
  }
  const nowIso = now.toISOString();

  const plannerMarkedComplete = new Set<string>();
  for (const item of plannerItems) {
    if (!item.isGraded) continue;
    if (item.markedComplete) {
      plannerMarkedComplete.add(todoItemKey(item));
      plannerMarkedComplete.add(`${item.plannableType}:${item.id}`);
    }
  }

  const seen = new Set<string>();
  const gradedEntries: Array<{ item: CompletedItem; finishedMs: number }> = [];
  const ungradedEntries: Array<{ item: CompletedItem; finishedMs: number }> = [];

  for (const assignments of courseAssignments.values()) {
    for (const a of assignments) {
      if (a.gradingType === 'not_graded') continue;
      const keys = assignmentKeys(a);
      const primaryKey = keys[0]!;
      if (keys.some((k) => seen.has(k))) continue;

      let checkedVal: boolean | undefined;
      for (const k of keys) {
        if (checked?.has(k)) {
          checkedVal = checked.get(k);
          break;
        }
      }

      const sub = a.submission;
      const isGraded = sub?.graded === true || sub?.excused === true;
      const isPlannerDone = keys.some((k) => plannerMarkedComplete.has(k));
      const isUngradedFinished =
        !isGraded &&
        (checkedVal === true ||
          sub?.submitted === true ||
          (isPlannerDone && checkedVal !== false));

      if (!isGraded && !isUngradedFinished) continue;

      let finishedAt: string | null = null;
      if (isGraded) {
        finishedAt = sub?.gradedAt ?? sub?.submittedAt ?? a.dueAt;
      } else if (checkedVal === true && !sub?.submittedAt) {
        finishedAt = nowIso;
      } else {
        finishedAt = sub?.submittedAt ?? a.dueAt;
      }

      if (!finishedAt) continue;
      const finishedMs = Date.parse(finishedAt);
      if (!Number.isFinite(finishedMs) || finishedMs < sinceMs) continue;

      for (const k of keys) seen.add(k);

      const entry = {
        finishedMs,
        item: {
          key: primaryKey,
          courseId: a.courseId,
          title: a.title,
          url: a.url,
          status: isGraded ? ('graded' as const) : ('ungraded' as const),
          finishedAt,
          score: sub?.score ?? null,
          pointsPossible: a.pointsPossible,
          grade: sub?.grade ?? null,
          excused: sub?.excused === true,
        },
      };

      if (isGraded) gradedEntries.push(entry);
      else ungradedEntries.push(entry);
    }
  }

  for (const item of plannerItems) {
    if (!item.isGraded || item.courseId === null) continue;
    const key = todoItemKey(item);
    const altKey = `${item.plannableType}:${item.id}`;
    if (seen.has(key) || seen.has(altKey)) continue;

    const checkedVal = checked?.get(key) ?? checked?.get(altKey);
    const isCompleted = checkedVal === true || (item.completed && checkedVal !== false);
    if (!isCompleted) continue;

    const finishedAt = checkedVal === true ? nowIso : item.dueAt;
    if (!finishedAt) continue;
    const finishedMs = Date.parse(finishedAt);
    if (!Number.isFinite(finishedMs) || finishedMs < sinceMs) continue;

    seen.add(key);
    seen.add(altKey);

    ungradedEntries.push({
      finishedMs,
      item: {
        key,
        courseId: item.courseId,
        title: item.title,
        url: item.url,
        status: 'ungraded',
        finishedAt,
        score: null,
        pointsPossible: null,
        grade: null,
        excused: false,
      },
    });
  }

  const cmp = (
    a: { item: CompletedItem; finishedMs: number },
    b: { item: CompletedItem; finishedMs: number },
  ) => compareEntries(a, b, settings.completedSortDirection);

  gradedEntries.sort(cmp);
  ungradedEntries.sort(cmp);
  const combinedEntries = [...gradedEntries, ...ungradedEntries].sort(cmp);

  return {
    graded: gradedEntries.map((e) => e.item),
    ungraded: ungradedEntries.map((e) => e.item),
    combined: combinedEntries.map((e) => e.item),
  };
}
