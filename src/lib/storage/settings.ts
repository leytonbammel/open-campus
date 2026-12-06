import { browser } from 'wxt/browser';
import { isValidTime, type DarkMode, type Schedule } from '../themes/dark-mode';
import { isValidWidgetFont } from '../themes/fonts';
import { DEFAULT_DARK_ID, DEFAULT_LIGHT_ID } from '../themes/presets';
import { isHexColor, isSafeImageUrl } from '../themes/schema';
import { withStorageLock } from './lock';

export type { DarkMode, Schedule };

export interface Settings {
  themingEnabled: boolean;
  lightThemeId: string;
  darkThemeId: string;
  darkMode: DarkMode;
  darkSchedule: Schedule;
}

export const DEFAULT_SETTINGS: Settings = {
  themingEnabled: false,
  lightThemeId: DEFAULT_LIGHT_ID,
  darkThemeId: DEFAULT_DARK_ID,
  darkMode: 'device',
  darkSchedule: { start: '20:00', end: '07:00' },
};

export const CARD_FONT_SIZE_MIN = 10;
export const CARD_FONT_SIZE_MAX = 18;
export const DEFAULT_CARD_FONT_SIZE = 12;

export interface CardSettings {
  perCardColors: Record<string, string>;
  perCardImages: Record<string, string>;
  useThemePalette: boolean;
  useThemeImages: boolean;
  gradient: boolean;
  condensed: boolean;
  hideOverlay: boolean;
  showGrades: boolean;
  gradesOnHover: boolean;
  showCounts: boolean;
  showAssignments: boolean;
  assignmentCount: number;
  showPastDue: boolean;
  fullWidth: boolean;
  font: string | null;
  fontSize: number;
}

export const DEFAULT_CARD_SETTINGS: CardSettings = {
  perCardColors: {},
  perCardImages: {},
  useThemePalette: true,
  useThemeImages: true,
  gradient: false,
  condensed: false,
  hideOverlay: false,
  showGrades: false,
  gradesOnHover: false,
  showCounts: false,
  showAssignments: false,
  assignmentCount: 3,
  showPastDue: false,
  fullWidth: false,
  font: null,
  fontSize: DEFAULT_CARD_FONT_SIZE,
};

export class SettingsTooLargeError extends Error {
  constructor(key: string) {
    super(`${key} exceeds ${SYNC_ITEM_MAX_BYTES} bytes`);
    this.name = 'SettingsTooLargeError';
  }
}

const SETTINGS_KEY = 'settings';
const CARD_SETTINGS_KEY = 'cardSettings';
const SYNC_ITEM_MAX_BYTES = 8000;
const ASSIGNMENT_COUNT_MIN = 1;
const ASSIGNMENT_COUNT_MAX = 10;
const DARK_MODES: readonly DarkMode[] = ['always', 'never', 'device', 'schedule'];

// Each validator returns the cleaned value, or undefined to drop it.
export type Validators<T> = { [K in keyof T]-?: (value: unknown) => T[K] | undefined };

export function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

const bool = (v: unknown) => (typeof v === 'boolean' ? v : undefined);
const nonEmptyString = (v: unknown) => (typeof v === 'string' && v.length > 0 ? v : undefined);

function filteredRecord(isValid: (v: unknown) => v is string) {
  return (v: unknown): Record<string, string> | undefined => {
    if (!isRecord(v)) return undefined;
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(v)) if (isValid(value)) out[key] = value;
    return out;
  };
}

const SETTINGS_VALIDATORS: Validators<Settings> = {
  themingEnabled: bool,
  lightThemeId: nonEmptyString,
  darkThemeId: nonEmptyString,
  darkMode: (v) => DARK_MODES.find((m) => m === v),
  darkSchedule: (v) =>
    isRecord(v) && isValidTime(v.start) && isValidTime(v.end) ? { start: v.start, end: v.end } : undefined,
};

const CARD_SETTINGS_VALIDATORS: Validators<CardSettings> = {
  perCardColors: filteredRecord(isHexColor),
  perCardImages: filteredRecord(isSafeImageUrl),
  useThemePalette: bool,
  useThemeImages: bool,
  gradient: bool,
  condensed: bool,
  hideOverlay: bool,
  showGrades: bool,
  gradesOnHover: bool,
  showCounts: bool,
  showAssignments: bool,
  assignmentCount: (v) =>
    typeof v === 'number' && Number.isFinite(v)
      ? Math.min(ASSIGNMENT_COUNT_MAX, Math.max(ASSIGNMENT_COUNT_MIN, Math.round(v)))
      : undefined,
  showPastDue: bool,
  fullWidth: bool,
  font: (v) => (isValidWidgetFont(v) ? v : undefined),
  fontSize: (v) =>
    typeof v === 'number' && Number.isFinite(v)
      ? Math.min(CARD_FONT_SIZE_MAX, Math.max(CARD_FONT_SIZE_MIN, Math.round(v)))
      : undefined,
};

export function mergeValid<T extends object>(base: T, input: unknown, validators: Validators<T>): T {
  const out = structuredClone(base);
  if (!isRecord(input)) return out;
  for (const key of Object.keys(validators) as (keyof T & string)[]) {
    if (!Object.hasOwn(input, key)) continue;
    const value = validators[key](input[key]);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

export async function readSync(key: string): Promise<unknown> {
  const items = await browser.storage.sync.get(key);
  return items[key];
}

export async function writeSync(key: string, value: unknown): Promise<void> {
  if (new TextEncoder().encode(JSON.stringify(value)).length > SYNC_ITEM_MAX_BYTES) {
    throw new SettingsTooLargeError(key);
  }
  await browser.storage.sync.set({ [key]: value });
}

export async function getSettings(): Promise<Settings> {
  return mergeValid(DEFAULT_SETTINGS, await readSync(SETTINGS_KEY), SETTINGS_VALIDATORS);
}

export function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  return withStorageLock(() => updateSettingsUnlocked(patch));
}

/** For callers already holding the storage lock (see `withStorageLock`). */
export async function updateSettingsUnlocked(patch: Partial<Settings>): Promise<Settings> {
  const next = mergeValid(await getSettings(), patch, SETTINGS_VALIDATORS);
  await writeSync(SETTINGS_KEY, next);
  return next;
}

export async function getCardSettings(): Promise<CardSettings> {
  return mergeValid(DEFAULT_CARD_SETTINGS, await readSync(CARD_SETTINGS_KEY), CARD_SETTINGS_VALIDATORS);
}

export function updateCardSettings(patch: Partial<CardSettings>): Promise<CardSettings> {
  return withStorageLock(async () => {
    const next = mergeValid(await getCardSettings(), patch, CARD_SETTINGS_VALIDATORS);
    await writeSync(CARD_SETTINGS_KEY, next);
    return next;
  });
}

export function watchSettings(cb: (s: Settings, c: CardSettings) => void): () => void {
  let active = true;
  const listener = (changes: Record<string, unknown>, area: string) => {
    if (area !== 'sync' || !(SETTINGS_KEY in changes || CARD_SETTINGS_KEY in changes)) return;
    Promise.all([getSettings(), getCardSettings()])
      .then(([s, c]) => {
        if (active) cb(s, c);
      })
      .catch((err: unknown) => {
        console.error('open-canvas: settings watcher failed', err);
      });
  };
  browser.storage.onChanged.addListener(listener);
  return () => {
    active = false;
    browser.storage.onChanged.removeListener(listener);
  };
}
