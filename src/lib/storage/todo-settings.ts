import { browser } from 'wxt/browser';
import { isValidWidgetFont } from '../themes/fonts';
import { withStorageLock } from './lock';
import { mergeValid, readSync, writeSync, type Validators } from './settings';

export interface TodoSettings {
  enabled: boolean;
  upcomingDays: number;
  lookbackDays: number;
  includeCanvasMissing: boolean;
  font: string | null;
  fontSize: number;
}

export const UPCOMING_DAYS_MIN = 1;
export const UPCOMING_DAYS_MAX = 28;
export const LOOKBACK_DAYS_MIN = 1;
export const LOOKBACK_DAYS_MAX = 60;
export const TODO_FONT_SIZE_MIN = 11;
export const TODO_FONT_SIZE_MAX = 18;
export const DEFAULT_TODO_FONT_SIZE = 13;

export const DEFAULT_TODO_SETTINGS: TodoSettings = {
  enabled: false,
  upcomingDays: 14,
  lookbackDays: 14,
  includeCanvasMissing: true,
  font: null,
  fontSize: DEFAULT_TODO_FONT_SIZE,
};

const TODO_SETTINGS_KEY = 'todoSettings';

const bool = (v: unknown) => (typeof v === 'boolean' ? v : undefined);

function clampedInt(min: number, max: number) {
  return (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isFinite(v)
      ? Math.min(max, Math.max(min, Math.round(v)))
      : undefined;
}

const TODO_SETTINGS_VALIDATORS: Validators<TodoSettings> = {
  enabled: bool,
  upcomingDays: clampedInt(UPCOMING_DAYS_MIN, UPCOMING_DAYS_MAX),
  lookbackDays: clampedInt(LOOKBACK_DAYS_MIN, LOOKBACK_DAYS_MAX),
  includeCanvasMissing: bool,
  font: (v) => (isValidWidgetFont(v) ? v : undefined),
  fontSize: clampedInt(TODO_FONT_SIZE_MIN, TODO_FONT_SIZE_MAX),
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
        console.error('open-canvas: todo settings watcher failed', err);
      });
  };
  browser.storage.onChanged.addListener(listener);
  return () => {
    active = false;
    browser.storage.onChanged.removeListener(listener);
  };
}
