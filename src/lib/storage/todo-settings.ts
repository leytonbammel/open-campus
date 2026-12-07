import { browser } from 'wxt/browser';
import { isValidWidgetFont } from '../themes/fonts';
import { withStorageLock } from './lock';
import { mergeValid, readSync, writeSync, type Validators } from './settings';

export type ProgressTimeframe = 'day' | 'week' | 'month' | 'semester' | 'custom';
export type CompletedSortDirection = 'desc' | 'asc';

export interface TodoSettings {
  enabled: boolean;
  upcomingDays: number;
  lookbackDays: number;
  includeCanvasMissing: boolean;
  font: string | null;
  fontSize: number;
  showAnnouncementsTab: boolean;
  announcementsDays: number;
  showAnnouncementSnippets: boolean;
  /** Keyed by `${origin}|${courseId}` (see `courseKey` in `calendar-store.ts`). */
  disabledAnnouncementCourses: string[];
  showCompletedTab: boolean;
  completedDays: number;
  completedSortDirection: CompletedSortDirection;
  completedGradedFirst: boolean;
  completedShowScores: boolean;
  showProgressBars: boolean;
  progressTimeframe: ProgressTimeframe;
  progressHideIdleCourses: boolean;
  /** Keyed by `${origin}|${courseId}` (see `courseKey` in `calendar-store.ts`). */
  disabledProgressCourses: string[];
}

export const UPCOMING_DAYS_MIN = 0;
export const UPCOMING_DAYS_MAX = 180;
export const LOOKBACK_DAYS_MIN = 0;
export const LOOKBACK_DAYS_MAX = 180;
export const ANNOUNCEMENTS_DAYS_MIN = 1;
export const ANNOUNCEMENTS_DAYS_MAX = 90;
export const COMPLETED_DAYS_MIN = 1;
export const COMPLETED_DAYS_MAX = 90;
export const TODO_FONT_SIZE_MIN = 11;
export const TODO_FONT_SIZE_MAX = 18;
export const DEFAULT_TODO_FONT_SIZE = 16;

export const PROGRESS_TIMEFRAMES: readonly ProgressTimeframe[] = [
  'day',
  'week',
  'month',
  'semester',
  'custom',
];
export const COMPLETED_SORT_DIRECTIONS: readonly CompletedSortDirection[] = ['desc', 'asc'];

export const DEFAULT_TODO_SETTINGS: TodoSettings = {
  enabled: true,
  upcomingDays: 14,
  lookbackDays: 14,
  includeCanvasMissing: true,
  font: null,
  fontSize: DEFAULT_TODO_FONT_SIZE,
  showAnnouncementsTab: true,
  announcementsDays: 14,
  showAnnouncementSnippets: true,
  disabledAnnouncementCourses: [],
  showCompletedTab: true,
  completedDays: 14,
  completedSortDirection: 'desc',
  completedGradedFirst: true,
  completedShowScores: true,
  showProgressBars: true,
  progressTimeframe: 'week',
  progressHideIdleCourses: true,
  disabledProgressCourses: [],
};

const TODO_SETTINGS_KEY = 'todoSettings';
const MAX_COURSE_FILTER_ENTRIES = 100;

const bool = (v: unknown) => (typeof v === 'boolean' ? v : undefined);

function clampedInt(min: number, max: number) {
  return (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isFinite(v)
      ? Math.min(max, Math.max(min, Math.round(v)))
      : undefined;
}

function isValidCourseKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const sep = value.indexOf('|');
  if (sep <= 0 || sep === value.length - 1) return false;
  const origin = value.slice(0, sep);
  const courseId = value.slice(sep + 1);
  if (!courseId.trim()) return false;
  try {
    const parsed = new URL(origin);
    return parsed.protocol === 'https:' && parsed.origin === origin;
  } catch {
    return false;
  }
}

function validatedCourseKeyList(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of v) {
    if (!isValidCourseKey(item) || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
    if (out.length >= MAX_COURSE_FILTER_ENTRIES) break;
  }
  return out;
}

const TODO_SETTINGS_VALIDATORS: Validators<TodoSettings> = {
  enabled: bool,
  upcomingDays: clampedInt(UPCOMING_DAYS_MIN, UPCOMING_DAYS_MAX),
  lookbackDays: clampedInt(LOOKBACK_DAYS_MIN, LOOKBACK_DAYS_MAX),
  includeCanvasMissing: bool,
  font: (v) => (isValidWidgetFont(v) ? v : undefined),
  fontSize: clampedInt(TODO_FONT_SIZE_MIN, TODO_FONT_SIZE_MAX),
  showAnnouncementsTab: bool,
  announcementsDays: clampedInt(ANNOUNCEMENTS_DAYS_MIN, ANNOUNCEMENTS_DAYS_MAX),
  showAnnouncementSnippets: bool,
  disabledAnnouncementCourses: validatedCourseKeyList,
  showCompletedTab: bool,
  completedDays: clampedInt(COMPLETED_DAYS_MIN, COMPLETED_DAYS_MAX),
  completedSortDirection: (v) => COMPLETED_SORT_DIRECTIONS.find((d) => d === v),
  completedGradedFirst: bool,
  completedShowScores: bool,
  showProgressBars: bool,
  progressTimeframe: (v) => PROGRESS_TIMEFRAMES.find((tf) => tf === v),
  progressHideIdleCourses: bool,
  disabledProgressCourses: validatedCourseKeyList,
};

export async function getTodoSettings(): Promise<TodoSettings> {
  return mergeValid(
    DEFAULT_TODO_SETTINGS,
    await readSync(TODO_SETTINGS_KEY),
    TODO_SETTINGS_VALIDATORS,
  );
}

export function updateTodoSettings(patch: Partial<TodoSettings>): Promise<TodoSettings> {
  return withStorageLock(async () => {
    const next = mergeValid(await getTodoSettings(), patch, TODO_SETTINGS_VALIDATORS);
    await writeSync(TODO_SETTINGS_KEY, next);
    return next;
  });
}

export function watchTodoSettings(cb: (settings: TodoSettings) => void): () => void {
  let active = true;
  const listener = (changes: Record<string, unknown>, area: string) => {
    if (area !== 'sync' || !(TODO_SETTINGS_KEY in changes)) return;
    getTodoSettings()
      .then((settings) => {
        if (active) cb(settings);
      })
      .catch((err: unknown) => {
        console.error('open-campus: todo settings watcher failed', err);
      });
  };
  browser.storage.onChanged.addListener(listener);
  return () => {
    active = false;
    browser.storage.onChanged.removeListener(listener);
  };
}
