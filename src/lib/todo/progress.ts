import type { ActiveCourse, CourseAssignment, UpcomingItem } from '../canvas/types';
import { courseKey } from '../storage/calendar-store';
import type { ProgressTimeframe, TodoSettings } from '../storage/todo-settings';
import { todoItemKey } from './model';
import { resolveSidebarWindow } from './window';

export interface CourseProgress {
  courseId: string;
  courseLabel: string;
  courseName: string;
  completed: number;
  total: number;
  percent: number;
}

export interface BuildCourseProgressInput {
  courses: ReadonlyMap<string, ActiveCourse>;
  courseAssignments: ReadonlyMap<string, readonly CourseAssignment[]>;
  plannerItems: readonly UpcomingItem[];
  checked?: ReadonlyMap<string, boolean>;
  origin: string;
  settings: Pick<
    TodoSettings,
    'progressTimeframe' | 'progressHideIdleCourses' | 'disabledProgressCourses'
  > & {
    lookbackDays?: number;
    upcomingDays?: number;
  };
  now: Date;
}

/**
 * Returns the inclusive local `[from, to]` rolling window for `'day'`, `'week'` (±7d),
 * `'month'` (±30d), or `'custom'` (`lookbackDays` back & `upcomingDays` ahead),
 * or `null` for `'semester'` (all published graded assignments in the active course).
 */
export function computeProgressWindow(
  now: Date,
  timeframe: ProgressTimeframe,
  custom?: { lookbackDays: number; upcomingDays: number },
): { from: Date; to: Date } | null {
  const win = resolveSidebarWindow(now, {
    progressTimeframe: timeframe,
    lookbackDays: custom?.lookbackDays ?? 14,
    upcomingDays: custom?.upcomingDays ?? 14,
  });
  return win.isSemester ? null : { from: win.from, to: win.to };
}

export function buildCourseProgress(input: BuildCourseProgressInput): CourseProgress[] {
  const { courses, courseAssignments, plannerItems, checked, origin, settings, now } = input;
  const disabled = new Set(settings.disabledProgressCourses);
  const window = computeProgressWindow(now, settings.progressTimeframe, {
    lookbackDays: settings.lookbackDays ?? 14,
    upcomingDays: settings.upcomingDays ?? 14,
  });
  const fromMs = window ? window.from.getTime() : null;
  const toMs = window ? window.to.getTime() : null;

  const plannerMarkedComplete = new Set<string>();
  for (const item of plannerItems) {
    if (!item.isGraded || !item.markedComplete) continue;
    plannerMarkedComplete.add(todoItemKey(item));
    plannerMarkedComplete.add(`${item.plannableType}:${item.id}`);
  }

  const results: CourseProgress[] = [];

  for (const course of courses.values()) {
    if (origin && disabled.has(courseKey(origin, course.courseId))) continue;

    const assignments = courseAssignments.get(course.courseId) ?? [];
    let total = 0;
    let completed = 0;

    for (const a of assignments) {
      if (a.gradingType === 'not_graded') continue;

      if (fromMs !== null && toMs !== null) {
        if (!a.dueAt) continue;
        const dueMs = Date.parse(a.dueAt);
        if (!Number.isFinite(dueMs) || dueMs < fromMs || dueMs > toMs) continue;
      }

      total += 1;

      const primaryKey = `assignment:${a.id}`;
      const secondaryKey = `${a.plannableType}:${a.plannableId}`;
      const checkedVal = checked?.has(primaryKey)
        ? checked.get(primaryKey)
        : checked?.get(secondaryKey);

      const sub = a.submission;
      const submittedOrGraded =
        sub?.submitted === true || sub?.graded === true || sub?.excused === true;
      const markedComplete =
        plannerMarkedComplete.has(primaryKey) || plannerMarkedComplete.has(secondaryKey);

      const isDone =
        checkedVal === true
          ? true
          : checkedVal === false
            ? submittedOrGraded
            : submittedOrGraded || markedComplete;

      if (isDone) completed += 1;
    }

    if (total === 0 && settings.progressHideIdleCourses) continue;

    results.push({
      courseId: course.courseId,
      courseLabel: course.courseCode.trim() || course.name.trim(),
      courseName: course.name.trim() || course.courseCode.trim(),
      completed,
      total,
      percent: total === 0 ? 0 : Math.round((completed / total) * 100),
    });
  }

  results.sort(
    (a, b) =>
      a.courseLabel.localeCompare(b.courseLabel, undefined, { sensitivity: 'base' }) ||
      a.courseId.localeCompare(b.courseId),
  );

  return results;
}
