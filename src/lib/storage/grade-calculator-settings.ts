import { browser } from 'wxt/browser';
import { isValidWidgetFont } from '../themes/fonts';
import { withStorageLock } from './lock';
import { mergeValid, readSync, writeSync, type Validators } from './settings';

export interface GradeCalculatorSettings {
  enabled: boolean;
  defaultTargetPercent: number;
  showPresets: boolean;
  showGroupBreakdown: boolean;
  font: string | null;
  fontSize: number;
}

export const TARGET_PERCENT_MIN = 1;
export const TARGET_PERCENT_MAX = 120;
export const GRADE_CALC_FONT_SIZE_MIN = 11;
export const GRADE_CALC_FONT_SIZE_MAX = 18;
export const DEFAULT_GRADE_CALC_FONT_SIZE = 14;

export const DEFAULT_GRADE_CALCULATOR_SETTINGS: GradeCalculatorSettings = {
  enabled: true,
  defaultTargetPercent: 90,
  showPresets: true,
  showGroupBreakdown: true,
  font: null,
  fontSize: DEFAULT_GRADE_CALC_FONT_SIZE,
};

const GRADE_CALC_SETTINGS_KEY = 'gradeCalculatorSettings';

const bool = (v: unknown) => (typeof v === 'boolean' ? v : undefined);

function clampedInt(min: number, max: number) {
  return (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isFinite(v)
      ? Math.min(max, Math.max(min, Math.round(v)))
      : undefined;
}

function clampedTenths(min: number, max: number) {
  return (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isFinite(v)
      ? Math.min(max, Math.max(min, Math.round(v * 10) / 10))
      : undefined;
}

const GRADE_CALC_VALIDATORS: Validators<GradeCalculatorSettings> = {
  enabled: bool,
  defaultTargetPercent: clampedTenths(TARGET_PERCENT_MIN, TARGET_PERCENT_MAX),
  showPresets: bool,
  showGroupBreakdown: bool,
  font: (v) => (isValidWidgetFont(v) ? v : undefined),
  fontSize: clampedInt(GRADE_CALC_FONT_SIZE_MIN, GRADE_CALC_FONT_SIZE_MAX),
};

export async function getGradeCalculatorSettings(): Promise<GradeCalculatorSettings> {
  return mergeValid(
    DEFAULT_GRADE_CALCULATOR_SETTINGS,
    await readSync(GRADE_CALC_SETTINGS_KEY),
    GRADE_CALC_VALIDATORS,
  );
}

export function updateGradeCalculatorSettings(
  patch: Partial<GradeCalculatorSettings>,
): Promise<GradeCalculatorSettings> {
  return withStorageLock(async () => {
    const next = mergeValid(
      await getGradeCalculatorSettings(),
      patch,
      GRADE_CALC_VALIDATORS,
    );
    await writeSync(GRADE_CALC_SETTINGS_KEY, next);
    return next;
  });
}

export function watchGradeCalculatorSettings(
  cb: (settings: GradeCalculatorSettings) => void,
): () => void {
  let active = true;
  const listener = (changes: Record<string, unknown>, area: string) => {
    if (area !== 'sync' || !(GRADE_CALC_SETTINGS_KEY in changes)) return;
    getGradeCalculatorSettings()
      .then((settings) => {
        if (active) cb(settings);
      })
      .catch((err: unknown) => {
        console.error('open-campus: grade calculator settings watcher failed', err);
      });
  };
  browser.storage.onChanged.addListener(listener);
  return () => {
    active = false;
    browser.storage.onChanged.removeListener(listener);
  };
}
